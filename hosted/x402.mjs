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
/** POST {fac}/{verify|settle}. Returns the parsed JSON (also for non-2xx answers that carry JSON), or { error }. Never throws. */
export async function facilitator(fac, op, paymentPayload, paymentRequirements, fetchImpl = fetch, ms = 20000) {
  try {
    const res = await fetchImpl(`${fac}/${op}`, { method: "POST", headers: { "content-type": "application/json" }, redirect: "error",
      body: JSON.stringify({ x402Version: 2, paymentPayload, paymentRequirements }), signal: AbortSignal.timeout(ms) });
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

/** Judging window for a payment that expires at vb (unix s): judging must stop SETTLE_MARGIN s before vb so the settle can start
 *  in time, and at most maxMs after now. Returns { deadlineMs, ok } where ok is false when less than MIN_JUDGE s are left. */
export const SETTLE_MARGIN = 20, MIN_JUDGE = 30;
export function judgeWindow(vb, nowMs = Date.now(), maxMs = 75000) {
  const deadlineMs = Math.min(vb * 1000 - SETTLE_MARGIN * 1000, nowMs + maxMs);
  return { deadlineMs, ok: deadlineMs - nowMs >= Math.min(MIN_JUDGE * 1000, maxMs) };
}

// ---- Base chain reads (public RPC, read only): confirm a settle tx, and find out what happened to an authorization. ----
export const DEFAULT_BASE_RPC = ["https://mainnet.base.org", "https://base-rpc.publicnode.com"];
const T_TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const T_AUTH_USED = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
const SEL_AUTH_STATE = "0xe94a0102";   // authorizationState(address,bytes32)
const pad32 = (addr) => "0x" + addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");
export const rpcList = (env) => { const l = String(env.X402_BASE_RPC || "").split(",").map((x) => x.trim()).filter((x) => /^https:\/\/[a-z0-9.-]+(:\d+)?(\/[\w./-]*)?$/i.test(x)); return l.length ? l.slice(0, 3) : DEFAULT_BASE_RPC; };
/** One JSON-RPC call, first RPC that answers wins. Returns { result } or { error }. */
export async function rpc(rpcs, method, params, fetchImpl = fetch) {
  for (const u of rpcs) {
    try {
      const res = await fetchImpl(u, { method: "POST", headers: { "content-type": "application/json" }, redirect: "error",
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(8000) });
      const j = JSON.parse(await readCappedText(res, 262144));
      if (j && "result" in j && !j.error) return { result: j.result };
    } catch {}
  }
  return { error: "no RPC answered" };
}
/** Confirms on Base that tx moved exactly `amount` USDC from `from` to `payTo` (status 1, a Transfer log of the USDC contract).
 *  Returns true / false (tx exists but does not pay us) / null (not known yet or no RPC). */
export async function confirmTransfer(rpcs, tx, from, payTo, amount, fetchImpl = fetch) {
  if (!isTxHash(tx)) return false;
  const r = await rpc(rpcs, "eth_getTransactionReceipt", [tx], fetchImpl);
  if (r.error || !r.result) return null;
  if (r.result.status !== "0x1") return false;
  const want = BigInt(amount);
  return (r.result.logs || []).some((l) => String(l.address).toLowerCase() === X402_ASSET.toLowerCase() && Array.isArray(l.topics) && l.topics.length === 3
    && String(l.topics[0]).toLowerCase() === T_TRANSFER && String(l.topics[1]).toLowerCase() === pad32(from) && String(l.topics[2]).toLowerCase() === pad32(payTo)
    && (() => { try { return BigInt(l.data) === want; } catch { return false; } })());
}
/** What happened to an EIP-3009 authorization on Base: { state: "unused" | "used" | "unknown", tx? }. "used" with a tx means it was
 *  spent by transferWithAuthorization (AuthorizationUsed log, recent blocks); "used" without a tx can also be a cancellation. */
export async function authorizationOutcome(rpcs, from, nonce, fetchImpl = fetch) {
  const st = await rpc(rpcs, "eth_call", [{ to: X402_ASSET, data: SEL_AUTH_STATE + pad32(from).slice(2) + nonce.toLowerCase().slice(2) }, "latest"], fetchImpl);
  if (st.error || typeof st.result !== "string") return { state: "unknown" };
  let used; try { used = BigInt(st.result) !== 0n; } catch { return { state: "unknown" }; }
  if (!used) return { state: "unused" };
  const bn = await rpc(rpcs, "eth_blockNumber", [], fetchImpl);
  let from_ = "0x0"; try { from_ = "0x" + (BigInt(bn.result) - 600n > 0n ? BigInt(bn.result) - 600n : 0n).toString(16); } catch {}
  const lg = await rpc(rpcs, "eth_getLogs", [{ address: X402_ASSET, fromBlock: from_, toBlock: "latest", topics: [T_AUTH_USED, pad32(from), nonce.toLowerCase()] }], fetchImpl);
  const tx = Array.isArray(lg.result) ? lg.result.find((l) => isTxHash(l.transactionHash))?.transactionHash : null;
  return { state: "used", tx: tx || null };
}
