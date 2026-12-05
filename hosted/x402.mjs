// x402 v2 seller side for the paid done-check route (POST /x402/check), written by hand against @x402/core 2.31.0:
// headers PAYMENT-REQUIRED (402, base64 JSON PaymentRequired), PAYMENT-SIGNATURE (request, base64 JSON PaymentPayload),
// PAYMENT-RESPONSE (200, base64 JSON SettleResponse). Facilitator calls: POST {url}/verify and {url}/settle with
// {x402Version: 2, paymentPayload, paymentRequirements}. Scheme "exact" (EIP-3009 transferWithAuthorization) on Base mainnet.
// No keys here: the buyer signs, the public facilitator submits the transfer and pays the gas.

export const X402_NETWORK = "eip155:8453";                                   // Base mainnet
export const X402_ASSET = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";      // USDC on Base (EIP-712 domain "USD Coin", version "2")
export const X402_AMOUNT = "10000";                                          // $0.01 in USDC base units (6 decimals)
export const X402_TIMEOUT = 120;                                             // maxTimeoutSeconds
export const DEFAULT_FACILITATOR = "https://facilitator.payai.network";
const MAX_HEADER = 8192, MAX_FAC_RESPONSE = 16384;

export const isAddress = (a) => typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a) && !/^0x0{40}$/.test(a);

/** The one payment option this route accepts. payTo comes from env X402_PAY_TO; null if it is unset or not an address. */
export function requirements(payTo) {
  if (!isAddress(payTo)) return null;
  return { scheme: "exact", network: X402_NETWORK, asset: X402_ASSET, amount: X402_AMOUNT, payTo, maxTimeoutSeconds: X402_TIMEOUT,
    extra: { name: "USD Coin", version: "2" } };
}
export function paymentRequired(req, url, error) {
  return { x402Version: 2, ...(error ? { error } : {}),
    resource: { url, description: "Done-check: a paid Telegraph Miner judges a result against its task (SUBMIT / FIX / HOLD, with a receipt)", mimeType: "application/json" },
    accepts: [req] };
}

// base64 of UTF-8 JSON, the same encoding as @x402/core safeBase64Encode / safeBase64Decode.
export function b64json(o) { const b = new TextEncoder().encode(JSON.stringify(o)); let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); }
export function unb64json(s) {
  if (typeof s !== "string" || !s || s.length > MAX_HEADER || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) return null;
  try { const bin = atob(s), u = Uint8Array.from(bin, (c) => c.charCodeAt(0)); const o = JSON.parse(new TextDecoder().decode(u));
    return o && typeof o === "object" && !Array.isArray(o) ? o : null; } catch { return null; }
}

/** Exact structural equality (key order ignored, no extra or missing keys). */
export function sameJson(a, b) {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && sameJson(a[k], b[k]));
}

/** Checks a decoded PAYMENT-SIGNATURE payload against our requirements BEFORE anything leaves the worker.
 *  Returns { ok, nonce } or { ok: false, error }. The facilitator checks the signature and the balance; this checks that the buyer
 *  echoed exactly what we asked for, and that the authorization pays us that amount within the timeout window. */
export function checkPayload(p, req, now = Math.floor(Date.now() / 1000)) {
  if (!p) return { ok: false, error: "PAYMENT-SIGNATURE is not base64 JSON" };
  if (p.x402Version !== 2) return { ok: false, error: "x402Version must be 2" };
  if (!sameJson(p.accepted, req)) return { ok: false, error: "accepted does not match this route's payment requirements" };
  const a = p.payload?.authorization, sig = p.payload?.signature;
  if (!a || typeof a !== "object" || typeof sig !== "string" || !/^0x[0-9a-fA-F]{130,}$/.test(sig) || sig.length > 2000) return { ok: false, error: "payload must be an EIP-3009 authorization with a signature" };
  if (!isAddress(a.from) || !isAddress(a.to) || a.to.toLowerCase() !== req.payTo.toLowerCase()) return { ok: false, error: "authorization does not pay this route's payTo" };
  if (a.value !== req.amount) return { ok: false, error: "authorization value is not the price" };
  if (typeof a.nonce !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(a.nonce)) return { ok: false, error: "authorization nonce must be 32 bytes hex" };
  const va = Number(a.validAfter), vb = Number(a.validBefore);
  // validBefore must be close to now + maxTimeoutSeconds (as the official client signs it): long enough to judge and then settle,
  // short enough that a used nonce can be forgotten soon after.
  if (!/^\d{1,12}$/.test(String(a.validAfter)) || !/^\d{1,12}$/.test(String(a.validBefore)) || va > now || vb < now + req.maxTimeoutSeconds - 15 || vb > now + req.maxTimeoutSeconds + 30)
    return { ok: false, error: `authorization must be valid now and expire ${req.maxTimeoutSeconds} s from now (validBefore = now + maxTimeoutSeconds)` };
  return { ok: true, nonce: a.nonce.toLowerCase(), payer: a.from.toLowerCase(), vb };
}

async function readCappedText(res, max) {
  if (!res.body) return "";
  const reader = res.body.getReader(), parts = []; let n = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.byteLength; if (n > max) { try { await reader.cancel(); } catch {} throw new Error("facilitator response too large"); } parts.push(value); }
  const all = new Uint8Array(n); let o = 0; for (const p of parts) { all.set(p, o); o += p.byteLength; }
  return new TextDecoder().decode(all);
}
/** Outbound POST that never follows a redirect. Cloudflare Workers refuse the "error" redirect mode unless a compatibility flag is
 *  set (it threw on every live buy on 5 Dec), so we ask for "manual" and treat any 3xx, or an opaque redirect, as a failure. */
export async function postNoRedirect(fetchImpl, url, body, ms) {
  const res = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json" }, redirect: "manual", body, signal: AbortSignal.timeout(ms) });
  if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) throw new Error(`redirect (HTTP ${res.status}) refused`);
  return res;
}
/** POST {fac}/{verify|settle}. Returns the parsed JSON (also for non-2xx answers that carry JSON), or { error }. Never throws. */
export async function facilitator(fac, op, paymentPayload, paymentRequirements, fetchImpl = fetch, ms = 20000) {
  try {
    const res = await postNoRedirect(fetchImpl, `${fac}/${op}`, JSON.stringify({ x402Version: 2, paymentPayload, paymentRequirements }), ms);
    const t = await readCappedText(res, MAX_FAC_RESPONSE);
    let j; try { j = JSON.parse(t); } catch { return { error: `facilitator ${op}: HTTP ${res.status}, not JSON` }; }
    if (!j || typeof j !== "object") return { error: `facilitator ${op}: HTTP ${res.status}` };
    return { ...j, http: res.status };
  } catch { return { error: `facilitator ${op}: no answer (timeout or network)` }; }
}
export const isTxHash = (h) => typeof h === "string" && /^0x[0-9a-fA-F]{64}$/.test(h);
export const facilitatorUrl = (env) => { const f = String(env.X402_FACILITATOR || DEFAULT_FACILITATOR).replace(/\/+$/, ""); return /^https:\/\/[a-z0-9.-]+(:\d+)?(\/[\w./-]*)?$/i.test(f) || /^http:\/\/127\.0\.0\.1:\d+$/.test(f) ? f : null; };

/** Facilitator error codes are echoed only when they look like codes (letters, digits, underscore); anything else is "rejected". */
export const facCode = (x) => (typeof x === "string" && /^[a-z0-9_]{1,64}$/i.test(x) ? x : "rejected");

/** Judging window for a payment that expires at vb (unix s). Judging must stop SETTLE_MARGIN s before vb, and at most maxMs after
 *  now: the default (15 s judging + at most 10 s settling) keeps a whole paid run inside the ~30 s Cloudflare keeps a request's
 *  waitUntil work alive after a disconnect. Returns { deadlineMs, ok }; ok is false when less than MIN_JUDGE s are left, and the
 *  check is then refused before judging (never overrun: a refused or held check is better than an unbooked one). */
export const SETTLE_MARGIN = 20, MIN_JUDGE = 10, JUDGE_MAX_MS = 15000, SETTLE_MAX_MS = 10000;
export function judgeWindow(vb, nowMs = Date.now(), maxMs = JUDGE_MAX_MS) {
  const deadlineMs = Math.min(vb * 1000 - SETTLE_MARGIN * 1000, nowMs + maxMs);
  return { deadlineMs, ok: deadlineMs - nowMs >= Math.min(MIN_JUDGE * 1000, maxMs) };
}

// ---- Base chain reads (public RPCs, read only): confirm a settle tx, and find out what happened to an authorization. ----
export const DEFAULT_BASE_RPC = ["https://mainnet.base.org", "https://base-rpc.publicnode.com"];
const BASE_CHAIN_ID = "0x2105";   // 8453
const T_TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const T_AUTH_USED = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
const SEL_AUTH_STATE = "0xe94a0102";   // authorizationState(address,bytes32)
const pad32 = (addr) => "0x" + addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");
export const rpcList = (env) => { const l = String(env.X402_BASE_RPC || "").split(",").map((x) => x.trim()).filter((x) => /^https:\/\/[a-z0-9.-]+(:\d+)?(\/[\w./-]*)?$/i.test(x)); return l.length ? l.slice(0, 3) : DEFAULT_BASE_RPC; };
const chainOk = new Map();   // rpc url -> true once it answered eth_chainId 0x2105 (checked once per isolate)
async function call1(u, method, params, fetchImpl) {
  try {
    const res = await postNoRedirect(fetchImpl, u, JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), 8000);
    const j = JSON.parse(await readCappedText(res, 262144));
    if (j && "result" in j && !j.error) return { result: j.result };
  } catch {}
  return { error: "no answer" };
}
/** One RPC, only if it is Base mainnet. Returns { result } or { error }. */
export async function rpcAt(u, method, params, fetchImpl = fetch) {
  if (!chainOk.get(u)) { const c = await call1(u, "eth_chainId", [], fetchImpl); if (String(c.result).toLowerCase() !== BASE_CHAIN_ID) return { error: "not Base mainnet" }; chainOk.set(u, true); }
  return call1(u, method, params, fetchImpl);
}
/** First Base RPC that answers wins. */
export async function rpc(rpcs, method, params, fetchImpl = fetch) {
  for (const u of rpcs) { const r = await rpcAt(u, method, params, fetchImpl); if (!r.error) return r; }
  return { error: "no RPC answered" };
}
const hexN = (x) => { try { return BigInt(x); } catch { return null; } };
const isLog = (l, topic0) => String(l?.address).toLowerCase() === X402_ASSET.toLowerCase() && Array.isArray(l.topics) && l.topics.length === 3 && String(l.topics[0]).toLowerCase() === topic0;
/** Confirms on Base that tx is the transferWithAuthorization of THIS authorization paying us: status 1, a USDC AuthorizationUsed(from,
 *  nonce) log, and the USDC Transfer(from -> payTo, amount) log right after it (logIndex + 1), as FiatToken emits them.
 *  Returns true / false (tx exists but is not this payment) / null (not known yet, or no Base RPC answered). */
export async function confirmTransfer(rpcs, tx, from, payTo, amount, nonce, fetchImpl = fetch) {
  if (!isTxHash(tx) || !/^0x[0-9a-fA-F]{64}$/.test(String(nonce))) return false;
  const r = await rpc(rpcs, "eth_getTransactionReceipt", [tx], fetchImpl);
  if (r.error || !r.result) return null;
  if (r.result.status !== "0x1") return false;
  const logs = Array.isArray(r.result.logs) ? r.result.logs : [], want = BigInt(amount);
  return logs.some((u) => isLog(u, T_AUTH_USED) && String(u.topics[1]).toLowerCase() === pad32(from) && String(u.topics[2]).toLowerCase() === nonce.toLowerCase()
    && logs.some((t) => isLog(t, T_TRANSFER) && hexN(t.logIndex) !== null && hexN(u.logIndex) !== null && hexN(t.logIndex) === hexN(u.logIndex) + 1n
      && String(t.topics[1]).toLowerCase() === pad32(from) && String(t.topics[2]).toLowerCase() === pad32(payTo) && hexN(t.data) === want));
}
/** What happened to an EIP-3009 authorization on Base, read at one fixed block on every RPC:
 *  { state: "unused" | "used" | "unknown", tx?, block }. "used" if ANY Base RPC says used (a lagging RPC can't hide a payment);
 *  "unused" only if every RPC that answered says unused; any failed read is "unknown", never "not found". With "used", tx is the
 *  transaction holding AuthorizationUsed(from, nonce) in the last ~20 min of blocks (null if none: cancelled or older). */
export async function authorizationOutcome(rpcs, from, nonce, fetchImpl = fetch) {
  const bn = await rpc(rpcs, "eth_blockNumber", [], fetchImpl), block = hexN(bn.result);
  if (bn.error || block === null) return { state: "unknown" };
  const tag = "0x" + block.toString(16), data = SEL_AUTH_STATE + pad32(from).slice(2) + nonce.toLowerCase().slice(2);
  const answers = await Promise.all(rpcs.map((u) => rpcAt(u, "eth_call", [{ to: X402_ASSET, data }, tag], fetchImpl)));
  const vals = answers.filter((a) => !a.error && typeof a.result === "string").map((a) => hexN(a.result)).filter((v) => v !== null);
  if (!vals.length) return { state: "unknown", block: tag };
  if (!vals.some((v) => v !== 0n)) return vals.length === rpcs.length ? { state: "unused", block: tag } : { state: "unknown", block: tag };
  const fromB = "0x" + (block > 600n ? block - 600n : 0n).toString(16);
  for (const u of rpcs) {
    const lg = await rpcAt(u, "eth_getLogs", [{ address: X402_ASSET, fromBlock: fromB, toBlock: tag, topics: [T_AUTH_USED, pad32(from), nonce.toLowerCase()] }], fetchImpl);
    if (!lg.error && Array.isArray(lg.result)) return { state: "used", tx: lg.result.find((l) => isTxHash(l.transactionHash))?.transactionHash?.toLowerCase() || null, block: tag };
  }
  return { state: "unknown", block: tag };   // used, but the logs could not be read
}
/** The message a payer signs (personal_sign) to fetch a stored result: GET /x402/result/<nonce> with header X-RESULT-SIGNATURE. */
export const resultMessage = (nonce) => `donecheck x402 result ${String(nonce).toLowerCase()}`;
