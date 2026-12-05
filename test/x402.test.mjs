// Paid route POST /x402/check (hosted/worker.mjs + hosted/x402.mjs) against a fake facilitator, a fake Base chain behind fake RPCs,
// a fake Telegraph node and an in-memory Durable Object. Payloads are signed for real (EIP-3009 typed data, random throwaway keys);
// nothing leaves this machine. Includes the attacks from both security reviews (5 Dec), which must fail.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { challengeMessage } from "../src/escrowmsg.mjs";

// Fake Telegraph node (escrow rail): "ok" judges, "fail" times out every Miner (no verdict), "slow" answers after 2 s.
let node = "ok", asks = 0;
const srv = http.createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", async () => {
  if (req.method === "GET") { res.writeHead(404); return res.end("{}"); }
  const { intent, max_budget_usdc } = JSON.parse(b); const price = Number(max_budget_usdc);
  res.setHeader("content-type", "application/json");
  if (!req.headers["x-payment"]) { res.writeHead(402); return res.end(JSON.stringify({ accepts: [{ scheme: "escrow", network: "eip155:11155111", payTo: "0x72a70e949362670bf8bcead24efc5b8f950aa08b", amount: String(price), extra: { message: challengeMessage(price) } }] })); }
  asks++;
  if (node === "slow") await new Promise((r) => setTimeout(r, 2000));
  if (node === "fail") { res.writeHead(504); return res.end('{"error":"miner timed out"}'); }
  if (res.destroyed) return;
  res.writeHead(200, { "X-TELEGRAPH-RECEIPT": Buffer.from(JSON.stringify({ receipt_hash: "0x" + "ab".repeat(32), amount_uusdc: 10000, intent, epoch_id: 77, miner: "6204" })).toString("base64") });
  res.end(JSON.stringify({ miner_id: "302", result: { verdict: "satisfies", reason: "correct" } }));
}); });
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const NODE = `http://127.0.0.1:${srv.address().port}`;
test.after(() => { srv.closeAllConnections?.(); srv.close(); });

const worker = (await import("../hosted/worker.mjs")).default;
const { Budget } = await import("../hosted/worker.mjs");
const X = await import("../hosted/x402.mjs");

const PAYTO = "0x1111111111111111111111111111111111111111", OTHER = "0x" + "99".repeat(20);
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const T_TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", T_AUTH_USED = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
const pad = (a) => "0x" + a.toLowerCase().slice(2).padStart(64, "0");
const rnd = () => "0x" + Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
const buyer = privateKeyToAccount(generatePrivateKey());

// ---- fake Base chain: txs (receipts), used nonces; RPC endpoints with modes ----
let chain, rpcModes, fac, facCalls, verifyDelay = 0;
const reset = () => {
  chain = { txs: new Map(), used: new Map() };
  rpcModes = {}; facCalls = []; node = "ok";
  fac = { verify: "ok", settle: "ok", net: "eip155:8453", payer: null, code: null, onChain: true, to: PAYTO, gap: false, txOverride: null };
};
reset();
/** Puts a transferWithAuthorization on the fake chain: AuthorizationUsed(from, nonce) at logIndex 4, Transfer at 5 (or 6 with gap). */
function mine(from, nonce, { to = PAYTO, gap = false, tx = rnd() } = {}) {
  chain.txs.set(tx, { logs: [{ address: USDC.toLowerCase(), topics: [T_AUTH_USED, pad(from), nonce.toLowerCase()], data: "0x", logIndex: "0x4" },
    { address: USDC.toLowerCase(), topics: [T_TRANSFER, pad(from), pad(to)], data: "0x" + (10000).toString(16).padStart(64, "0"), logIndex: gap ? "0x6" : "0x5" }] });
  chain.used.set(nonce.toLowerCase(), tx); return tx;
}
const FAC = "https://fac.test", RPC = "https://rpc.test";
async function fetchImpl(url, init) {
  const u = String(url);
  if (u.startsWith(FAC)) {
    if (u.endsWith("/verify") && verifyDelay) await new Promise((r) => setTimeout(r, verifyDelay));
    const op = u.slice(FAC.length + 1), body = JSON.parse(init.body); facCalls.push({ op, body });
    const a = body.paymentPayload.payload.authorization;
    if (op === "verify") return Response.json(fac.verify === "ok" ? { isValid: true, payer: a.from } : { isValid: false, invalidReason: fac.code || "insufficient_funds" });
    if (fac.settle === "ok") { const tx = fac.txOverride || (fac.onChain ? mine(a.from, a.nonce, { to: fac.to, gap: fac.gap }) : rnd());
      return Response.json({ success: true, transaction: tx, network: fac.net, payer: fac.payer || a.from }); }
    if (fac.settle === "timeout") { if (fac.onChain) mine(a.from, a.nonce); throw new Error("timeout"); }   // submitted, then the answer was lost
    if (fac.settle === "timeout_unsent") throw new Error("timeout");
    return Response.json({ success: false, errorReason: fac.code || "transaction_failed", transaction: "", network: "eip155:8453" });
  }
  if (u.startsWith("https://rpc")) {
    const { method, params } = JSON.parse(init.body), mode = rpcModes[u] || "ok";
    if (mode === "down") throw new Error("rpc down");
    const ans = (result) => Response.json({ jsonrpc: "2.0", id: 1, result });
    if (method === "eth_chainId") return ans(mode === "wrongchain" ? "0x1" : "0x2105");
    if (method === "eth_blockNumber") return ans("0x1000");
    if (method === "eth_getTransactionReceipt") { const t = chain.txs.get(params[0]); return ans(t ? { status: "0x1", logs: t.logs } : null); }
    if (method === "eth_call") { const nonce = "0x" + params[0].data.slice(74); return ans(mode !== "lagging" && chain.used.has(nonce) ? "0x" + "0".repeat(63) + "1" : "0x" + "0".repeat(64)); }
    if (method === "eth_getLogs") { if (mode === "logsdown") return Response.json({ jsonrpc: "2.0", id: 1, error: { message: "range" } }); const tx = chain.used.get(params[0].topics[2]); return ans(tx ? [{ transactionHash: tx }] : []); }
    return ans(null);
  }
  return fetch(url, init);
}

function makeEnv(vars = {}) {
  const store = new Map(); let alarm = null;
  const ctx = { storage: { get: async (k) => structuredClone(store.get(k)), put: async (k, v) => { store.set(k, structuredClone(v)); }, delete: async (k) => store.delete(k),
    getAlarm: async () => alarm, setAlarm: async (t) => { alarm = t; } } };
  const env = { TELEGRAPH_NODE: NODE, DONECHECK_PAYER_KEY: "0x" + "22".repeat(32), DAY_CAP_UUSDC: "200000", IP_MAX: "1", X402_PAY_TO: PAYTO, X402_FACILITATOR: FAC,
    X402_BASE_RPC: RPC, X402_CONFIRM_GAP_MS: "0", X402_CONFIRM_TRIES: "2", ...vars };
  const b = new Budget(ctx, env); b.fetchImpl = fetchImpl;
  env.BUDGET = { idFromName: () => "global", get: () => ({ fetch: (url, init) => b.fetch(new Request(url, init)) }) };
  env._b = b; env._store = store;
  return env;
}
const T = "Write a one-line JavaScript expression that is true when the string s has at least 12 characters.";
const BODY = { task: T, result: "s.length >= 12" };
const bg = [];   // ctx.waitUntil promises
const call = (env, sig, body = BODY, ip = "203.0.113.7") => worker.fetch(new Request("https://donecheck.example/x402/check", { method: "POST",
  headers: { "content-type": "application/json", "cf-connecting-ip": ip, ...(sig ? { "payment-signature": sig } : {}) }, body: JSON.stringify(body) }), env, { waitUntil: (p) => bg.push(p) }, fetchImpl);
const settled = async () => { while (bg.length) await bg.shift(); };
const get = async (env, path, headers = {}) => worker.fetch(new Request(`https://donecheck.example${path}`, { headers }), env, {}, fetchImpl);
const getj = async (env, path) => (await get(env, path)).json();
const free = (env, ip = "198.51.100.77") => worker.fetch(new Request("https://donecheck.example/api/check", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify(BODY) }), env, {});
const decode = (h) => JSON.parse(Buffer.from(h, "base64").toString("utf8"));
const later = async (ms, fn) => { const real = Date.now; Date.now = () => real() + ms; try { return await fn(); } finally { Date.now = real; } };
const nonceOf = (sig) => JSON.parse(Buffer.from(sig, "base64").toString()).payload.authorization.nonce;

// The buyer: signs exactly what the 402 offered (as @x402/evm createEIP3009Payload does), with optional tampering.
async function pay(accepted, { tamper = (p) => p, nonce, signer = buyer, vb } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const authorization = { from: signer.address, to: accepted.payTo, value: accepted.amount, validAfter: "0", validBefore: String(vb ?? now + accepted.maxTimeoutSeconds), nonce: nonce || rnd() };
  const signature = await signer.signTypedData({ domain: { name: accepted.extra.name, version: accepted.extra.version, chainId: 8453, verifyingContract: accepted.asset },
    types: { TransferWithAuthorization: [{ name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" }, { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" }] },
    primaryType: "TransferWithAuthorization", message: { ...authorization, value: BigInt(authorization.value), validAfter: 0n, validBefore: BigInt(authorization.validBefore) } });
  const p = tamper({ x402Version: 2, resource: { url: "https://donecheck.example/x402/check" }, accepted: structuredClone(accepted), payload: { authorization, signature } });
  return X.b64json(p);
}
async function offer(env) { const r = await call(env); return decode(r.headers.get("payment-required")).accepts[0]; }

test("402 shape: PAYMENT-REQUIRED header is base64 x402 v2 with one exact Base-mainnet USDC option for $0.01; JSON body too", async () => {
  reset(); const n = asks;
  const r = await call(makeEnv());
  assert.equal(r.status, 402);
  const pr = decode(r.headers.get("payment-required"));
  assert.equal(pr.x402Version, 2); assert.equal(pr.resource.url, "https://donecheck.example/x402/check");
  assert.deepEqual(pr.accepts, [{ scheme: "exact", network: "eip155:8453", asset: USDC, amount: "10000", payTo: PAYTO, maxTimeoutSeconds: 120, extra: { name: "USD Coin", version: "2" } }]);
  const b = await r.json(); assert.deepEqual(b.accepts, pr.accepts); assert.equal(b.x402Version, 2);
  assert.match(r.headers.get("access-control-expose-headers"), /PAYMENT-REQUIRED/);
  assert.equal(facCalls.length, 0); assert.equal(asks, n);
  assert.equal((await call(makeEnv(), null, { task: T })).status, 400, "bad input is refused before any price is quoted");
});

test("tampered accepted (amount, payTo, network, asset) and a mismatched or short-lived authorization are refused before /verify (review 1 POC B)", async () => {
  reset(); const env = makeEnv({ X402_FAIL_MAX: "50" }), acc = await offer(env); const n = asks, now = Math.floor(Date.now() / 1000);
  for (const [name, f] of [["amount", (p) => { p.accepted.amount = "1"; return p; }], ["payTo", (p) => { p.accepted.payTo = "0x2222222222222222222222222222222222222222"; return p; }],
    ["network", (p) => { p.accepted.network = "eip155:84532"; return p; }], ["asset", (p) => { p.accepted.asset = "0x036CbD53842c5426634e7929541eC2318f3dCF7e"; return p; }],
    ["extra key", (p) => { p.accepted.extra.foo = 1; return p; }], ["auth.to", (p) => { p.payload.authorization.to = "0x2222222222222222222222222222222222222222"; return p; }],
    ["auth.value", (p) => { p.payload.authorization.value = "1"; return p; }], ["long validity", (p) => { p.payload.authorization.validBefore = String(now + 86400); return p; }],
    ["validBefore now+11", (p) => { p.payload.authorization.validBefore = String(now + 11); return p; }], ["version", (p) => { p.x402Version = 1; return p; }]]) {
    const r = await call(env, await pay(acc, { tamper: f }));
    assert.equal(r.status, 402, name); assert.ok(r.headers.get("payment-required"), name);
  }
  assert.equal((await call(env, "not base64!!")).status, 402);
  assert.equal(facCalls.length, 0, "nothing reached the facilitator"); assert.equal(asks, n, "no check ran");
  const p = (vb) => ({ x402Version: 2, accepted: acc, payload: { authorization: { from: buyer.address, to: acc.payTo, value: "10000", validAfter: "0", validBefore: String(vb), nonce: "0x" + "11".repeat(32) }, signature: "0x" + "ab".repeat(65) } });
  assert.equal(X.checkPayload(p(now + 11), acc, now).ok, false);
  assert.equal(X.checkPayload(p(now + 104), acc, now).ok, false);
  assert.equal(X.checkPayload(p(now + 120), acc, now).ok, true);
});

test("verify fails -> 402 with an allow-listed code, no check, nothing claimed or reserved; the same signature works once it verifies", async () => {
  reset(); const env = makeEnv(), acc = await offer(env); fac.verify = "bad"; const n = asks;
  const sig = await pay(acc);
  const r = await call(env, sig);
  assert.equal(r.status, 402); assert.match((await r.json()).error, /insufficient_funds/);
  assert.deepEqual(facCalls.map((c) => c.op), ["verify"]); assert.equal(asks, n);
  assert.deepEqual(Object.keys(facCalls[0].body).sort(), ["paymentPayload", "paymentRequirements", "x402Version"]);
  assert.equal(facCalls[0].body.x402Version, 2); assert.deepEqual(facCalls[0].body.paymentRequirements, acc);
  assert.equal((await getj(env, "/api/budget")).left_usd, 0.2, "nothing reserved");
  assert.equal([...env._store.keys()].filter((k) => k.startsWith("n:")).length, 0, "no nonce key written before a valid payment");
  fac.code = "<script>alert(1)</script> call +1-555"; const e = await (await call(env, await pay(acc))).json();
  assert.match(e.error, /payment not valid: rejected$/, "facilitator text that is not a code is not echoed");
  fac.verify = "ok"; fac.code = null;
  assert.equal((await call(env, sig)).status, 200, "same signature can be used once it verifies (it was never used)");
  await settled();
});

test("check fails (no Miner answers) -> no settle, no verdict anywhere, 503 'not charged'; the paid sub-cap stops paid checks only", async () => {
  reset(); node = "fail"; const env = makeEnv(), acc = await offer(env);
  const r = await call(env, await pay(acc));
  assert.equal(r.status, 503); const b = await r.json(); assert.match(b.error, /not submitted for settlement, so you were not charged/); assert.equal(b.verdict, undefined);
  assert.equal(r.headers.get("payment-response"), null);
  assert.deepEqual(facCalls.map((c) => c.op), ["verify"]);
  assert.equal((await getj(env, "/api/ledger")).rows.length, 0); assert.equal((await getj(env, "/api/stats")).x402.unjudged, 1);
  assert.deepEqual(Object.values(env._store.get("s").xfail), [1], "an unjudged run that spent counts against the connection");
  node = "ok";
  // review 2 A(2): X402_DAY_CAP_UUSDC is the paid share; once it is spent, paid checks stop and the free route keeps working
  const capped = makeEnv({ X402_DAY_CAP_UUSDC: "20000", IP_MAX: "5" }), acc2 = await offer(capped);
  assert.equal((await call(capped, await pay(acc2))).status, 200); await settled();
  facCalls = [];
  const c = await call(capped, await pay(acc2, { signer: privateKeyToAccount(generatePrivateKey()) }));
  assert.equal(c.status, 429); assert.match((await c.json()).error, /paid checks is used up; .*nothing was charged/);
  assert.deepEqual(facCalls.map((x) => x.op), ["verify"], "never settled");
  assert.equal((await free(capped)).status, 200, "the free route keeps its share");
  assert.equal(capped._store.get("s").x.spent, 10000);
});

test("review 1 POC C: junk payments can't reserve budget or mark the day spent; a cap held only by checks in flight answers 503 busy, not 429", async () => {
  reset(); fac.verify = "bad"; verifyDelay = 100;
  const env = makeEnv({ IP_MAX: "5" }), acc = await offer(env);
  const junk = (i) => { const now = Math.floor(Date.now() / 1000); return X.b64json({ x402Version: 2, accepted: acc, payload: { authorization: { from: "0x" + "33".repeat(20), to: acc.payTo, value: "10000", validAfter: "0", validBefore: String(now + 120), nonce: "0x" + i.toString(16).padStart(64, "0") }, signature: "0x" + "ab".repeat(65) } }); };
  const rs = await Promise.all(Array.from({ length: 11 }, (_, i) => call(env, junk(i + 1), BODY, "203.0.113." + (i + 10))));
  verifyDelay = 0;
  assert.ok(rs.every((r) => r.status === 402));
  assert.equal((await free(env)).status, 200, "the free check still works after a junk burst");
  const busy = makeEnv({ DAY_CAP_UUSDC: "40000", IP_MAX: "5" });
  await busy._b.reserve("a"); await busy._b.reserve("b");
  const fb = await free(busy, "198.51.100.5"); assert.equal(fb.status, 503); assert.equal(fb.headers.get("retry-after"), "60");
  fac.verify = "ok"; const pb = await call(busy, await pay(await offer(busy))); assert.equal(pb.status, 503); assert.match((await pb.json()).error, /busy/);
  await busy._b.release(); await busy._b.release();
  assert.equal((await free(busy, "198.51.100.6")).status, 200, "once the checks in flight finish, the route works again");
});

test("settle ok -> 200 with our PAYMENT-RESPONSE; the public ledger row and the sale appear only once Base confirms this authorization's transfer (review 2 F)", async () => {
  reset(); fac.net = "eip155:1"; fac.payer = "0x" + "77".repeat(20);
  const env = makeEnv(), acc = await offer(env);
  rpcModes[RPC] = "down";   // no RPC at reply time: the buyer gets the verdict (the facilitator settled), the ledger waits
  const r = await call(env, await pay(acc));
  assert.equal(r.status, 200);
  const pr = decode(r.headers.get("payment-response"));
  assert.equal(pr.network, "eip155:8453"); assert.equal(pr.payer, buyer.address.toLowerCase()); assert.match(pr.transaction, /^0x[0-9a-f]{64}$/);
  const b = await r.json(); assert.equal(b.verdict, "SUBMIT"); assert.equal(b.payment.tx, pr.transaction); assert.equal(b.payment.amount, "10000");
  await settled();
  assert.equal((await getj(env, "/api/ledger")).rows.length, 0, "no public row before confirmation");
  let st = await getj(env, "/api/stats"); assert.equal(st.x402.sales, 0); assert.equal(st.x402.settled_unconfirmed, 1);
  delete rpcModes[RPC]; await env._b.alarm();   // the alarm confirms it once Base answers
  st = await getj(env, "/api/stats"); assert.equal(st.x402.sales, 1); assert.equal(st.x402.revenue_uusdc, 10000); assert.equal(st.x402.settled_unconfirmed, 0);
  assert.equal(st.split?.outside?.checks ?? 0, 0, "not counted as free checks");
  const L = await getj(env, "/api/ledger"); assert.equal(L.rows[0].who, "x402"); assert.equal(L.rows[0].x402_tx, pr.transaction); assert.equal(L.rows[0].confirmed, true);
  const page = await (await get(env, "/ledger")).text();
  assert.match(page, new RegExp(`basescan.org/tx/${pr.transaction}">x402 sale`));
  assert.doesNotMatch(JSON.stringify(L) + JSON.stringify(st) + page, new RegExp(buyer.address.slice(2), "i"), "no buyer address in our public pages");
  // a settle tx that pays someone else, or whose Transfer is not right after this AuthorizationUsed, is never a sale
  for (const f of [{ to: OTHER }, { gap: true }]) {
    Object.assign(fac, { to: PAYTO, gap: false }, f);
    assert.equal((await call(env, await pay(acc, { signer: privateKeyToAccount(generatePrivateKey()) }))).status, 200); await settled();
  }
  st = await getj(env, "/api/stats"); assert.equal(st.x402.sales, 1); assert.equal(st.x402.not_confirmed, 2); assert.equal((await getj(env, "/api/ledger")).rows.length, 1);
});

test("replay and payer lock: a used nonce is refused (409); a second payment from a payer with one in flight is refused; nothing runs twice", async () => {
  reset(); const env = makeEnv(), acc = await offer(env);
  const sig = await pay(acc);
  assert.equal((await call(env, sig)).status, 200); await settled();
  facCalls = []; const n = asks;
  const r = await call(env, sig);
  assert.equal(r.status, 409); assert.match((await r.json()).error, /already used/);
  assert.equal(facCalls.length, 0); assert.equal(asks, n);
  assert.equal((await call(env, await pay(acc, { nonce: nonceOf(sig) }))).status, 409, "a fresh signature reusing the nonce is refused too");
  node = "slow"; facCalls = [];
  const [a, b] = await Promise.all([call(env, await pay(acc)), new Promise((res) => setTimeout(res, 300)).then(async () => call(env, await pay(acc)))]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  assert.match((await (a.status === 409 ? a : b).json()).error, /in progress/);
  assert.equal(facCalls.filter((c) => c.op === "settle").length, 1);
  await settled();
});

test("review 1 POC A: settle fails -> no ledger row, no verdict; the reply says what Base shows; a payer with 2 failed settles is refused for the day", async () => {
  reset(); fac.settle = "fail"; const env = makeEnv(), acc = await offer(env);
  let r = await call(env, await pay(acc));
  assert.equal(r.status, 402); let b = await r.json(); assert.equal(b.verdict, undefined); assert.equal(b.reasons, undefined);
  assert.match(b.error, /settlement failed \(transaction_failed\)\. Base shows this authorization as unused \(block 0x1000\), so you have not been charged/);
  assert.equal((await getj(env, "/api/ledger")).rows.length, 0, "the unpaid verdict is not published");
  assert.equal((await getj(env, "/api/stats")).x402.settle_failed, 1);
  // indefinite failure (facilitator timeout) and no RPC: "unknown", never "not charged"
  fac.settle = "timeout_unsent"; rpcModes[RPC] = "down";
  r = await call(env, await pay(acc)); b = await r.json();
  assert.equal(r.status, 402); assert.match(b.error, /settlement status unknown \(facilitator_unavailable\): Base could not be read\. The facilitator may still submit this authorization until 20\d\d-/);
  assert.doesNotMatch(b.error, /not been charged|not charged/); assert.match(b.result_url, /\/x402\/result\/0x[0-9a-f]{64}$/);
  delete rpcModes[RPC]; facCalls = []; fac.settle = "ok";
  r = await call(env, await pay(acc)); assert.equal(r.status, 403); assert.equal(facCalls.length, 0);
  assert.equal((await call(env, await pay(acc, { signer: privateKeyToAccount(generatePrivateKey()) }), BODY, "203.0.113.40")).status, 200, "another payer is not affected");
  await settled();
});

test("review 2 A: drained wallets on one connection: counted per connection, at most 5 failed settles a day, paid sub-cap; the free route stays open", async () => {
  reset(); const env = makeEnv({ X402_FAIL_MAX: "3" }); const acc = await offer(env);
  fac.settle = "fail";   // each fresh wallet passes /verify, moves its $0.01 away during judging, the settle fails
  const codes = [];
  for (let i = 0; i < 25; i++) { const r = await call(env, await pay(acc, { signer: privateKeyToAccount(generatePrivateKey()) })); await settled(); codes.push(r.status); }
  assert.deepEqual(codes.slice(0, 3), [402, 402, 402]); assert.ok(codes.slice(3).every((c) => c === 429), `connection refused after 3 failures: ${codes}`);
  const judged = asks;
  const more = [];
  for (let i = 0; i < 4; i++) { const r = await call(env, await pay(acc, { signer: privateKeyToAccount(generatePrivateKey()) }), BODY, `203.0.113.${60 + i}`); await settled(); more.push(r.status); }
  assert.deepEqual(more, [402, 402, 503, 503], `paused after 5 failed settles: ${more}`);
  const s = env._store.get("s"); assert.equal(s.x.settle_fails, 5); assert.ok(s.x.spent <= 100000);
  assert.equal(asks, judged + 2);
  assert.equal((await free(env)).status, 200, "the free route still works");
});

test("review 2 B: one on-chain payment can't pay for a second nonce, and one settle tx books one sale", async () => {
  reset(); const env = makeEnv(), acc = await offer(env);
  const r1 = await call(env, await pay(acc)); await settled(); assert.equal(r1.status, 200);
  const tx1 = (await r1.json()).payment.tx;
  // nonce 2 is marked used inside tx1 (attacker-built multicall: AuthorizationUsed for nonce 2 without its own Transfer next to it)
  fac.settle = "fail"; const sig2 = await pay(acc), n2 = nonceOf(sig2);
  chain.used.set(n2.toLowerCase(), tx1); chain.txs.get(tx1).logs.push({ address: USDC.toLowerCase(), topics: [T_AUTH_USED, pad(buyer.address), n2.toLowerCase()], data: "0x", logIndex: "0x9" });
  const r2 = await call(env, sig2, BODY, "203.0.113.41"); await settled(); const b2 = await r2.json();
  assert.equal(r2.status, 402); assert.equal(b2.verdict, undefined); assert.match(b2.error, /no payment of it to this route was found/);
  // the facilitator returns an already booked tx for another nonce: refused
  fac.settle = "ok"; fac.txOverride = tx1;
  const r3 = await call(env, await pay(acc, { signer: privateKeyToAccount(generatePrivateKey()) }), BODY, "203.0.113.42"); await settled();
  assert.equal(r3.status, 402); assert.match((await r3.json()).error, /already used for another check/);
  const st = await getj(env, "/api/stats"); assert.equal(st.x402.sales, 1); assert.equal(st.x402.revenue_uusdc, 10000);
  // unit: the Transfer must be the log right after this nonce's AuthorizationUsed
  const n = rnd(), tx = mine(buyer.address, n, { gap: true });
  assert.equal(await X.confirmTransfer([RPC], tx, buyer.address, PAYTO, "10000", n, fetchImpl), false);
  const ok = mine(buyer.address, n);
  assert.equal(await X.confirmTransfer([RPC], ok, buyer.address, PAYTO, "10000", n, fetchImpl), true);
  assert.equal(await X.confirmTransfer([RPC], ok, buyer.address, PAYTO, "10000", rnd(), fetchImpl), false, "another nonce");
});

test("Base reads: only an RPC on chain 0x2105 is used; 'used' wins if either RPC says so; a failed log read is 'unknown', never 'not found'", async () => {
  reset(); const n = rnd(); const tx = mine(buyer.address, n);
  rpcModes["https://rpc-wrong.test"] = "wrongchain";
  assert.equal((await X.authorizationOutcome(["https://rpc-wrong.test"], buyer.address, n, fetchImpl)).state, "unknown");
  assert.equal(await X.confirmTransfer(["https://rpc-wrong.test"], tx, buyer.address, PAYTO, "10000", n, fetchImpl), null);
  rpcModes["https://rpc-lag.test"] = "lagging";
  assert.deepEqual(await X.authorizationOutcome(["https://rpc-lag.test", "https://rpc-b.test"], buyer.address, n, fetchImpl), { state: "used", tx, block: "0x1000" });
  rpcModes["https://rpc-down2.test"] = "down";
  assert.equal((await X.authorizationOutcome(["https://rpc-c.test", "https://rpc-down2.test"], buyer.address, rnd(), fetchImpl)).state, "unknown", "unused needs every RPC");
  rpcModes["https://rpc-logs.test"] = "logsdown";
  assert.equal((await X.authorizationOutcome(["https://rpc-logs.test"], buyer.address, n, fetchImpl)).state, "unknown");
});

test("review 2 C: a run cut off after the claim fails closed (worst-case spend, payer and connection fail); one cut off while settling is booked from Base", async () => {
  reset(); const env = makeEnv(), b = env._b, payer = buyer.address.toLowerCase(), nonce = "0x" + "11".repeat(32);
  const vb = Math.floor(Date.now() / 1000) + 120;
  assert.equal((await b.x402claim(nonce, payer, vb, "ipkey1")).ok, true);
  await later(4 * 60 * 1000, () => b.alarm());
  let s = env._store.get("s");
  assert.equal(s.spent, 20000); assert.equal(s.x.spent, 20000); assert.equal(s.reserved, 0); assert.equal(s.payers[payer].fails, 1); assert.equal(s.payers[payer].lock, null); assert.equal(s.xfail.ipkey1, 1);
  assert.equal((await getj(env, "/api/stats")).x402.stale, 1);
  const p2 = privateKeyToAccount(generatePrivateKey()).address.toLowerCase(), n2 = rnd().toLowerCase();
  assert.equal((await b.x402claim(n2, p2, vb, "ipkey2")).ok, true);
  await b.x402settling(n2, { spent: 10000, rec: { receipt_hash: "0x" + "ab".repeat(32), epoch_id: 77, intent: "TASK_EXECUTION_QUALITY_GENERAL", miner_id: "6204", verdict: "SUBMIT" }, result: { verdict: "SUBMIT" } });
  mine(p2, n2);
  await b.alarm(); assert.equal(env._store.get(`n:${n2}`).s, "settling", "not before the authorization expires");
  await later(200 * 1000, () => b.alarm());
  assert.equal((await getj(env, "/api/stats")).x402.sales, 1); assert.equal((await getj(env, "/api/ledger")).rows.length, 1);
  s = env._store.get("s"); assert.equal(s.reserved, 0); assert.equal(s.x.spent, 30000);
  assert.ok(X.JUDGE_MAX_MS + X.SETTLE_MAX_MS <= 25000, "judge + settle fit in ~25 s by default");
});

test("review 2 D: a settle with no definite answer says 'not charged so far'; if it is paid later the alarm books it and only the payer can fetch the result", async () => {
  reset(); fac.settle = "timeout_unsent"; const env = makeEnv(), acc = await offer(env);
  const sig = await pay(acc), nonce = nonceOf(sig).toLowerCase();
  const r = await call(env, sig); const b = await r.json(); await settled();
  assert.equal(r.status, 402); assert.equal(b.verdict, undefined);
  assert.match(b.error, /You have not been charged so far, but the facilitator may still submit this authorization until 20\d\d-.*keeps the result for 24 hours/);
  assert.equal(b.result_url, `https://donecheck.example/x402/result/${nonce}`);
  const msg = X.resultMessage(nonce), good = await buyer.signMessage({ message: msg }), bad = await privateKeyToAccount(generatePrivateKey()).signMessage({ message: msg });
  assert.equal((await get(env, `/x402/result/${nonce}`, { "x-result-signature": good })).status, 202, "not settled yet");
  mine(buyer.address, nonce);   // the facilitator submits it after all, before it expires
  await later(200 * 1000, () => env._b.alarm());
  assert.equal((await getj(env, "/api/stats")).x402.sales, 1);
  assert.equal((await get(env, `/x402/result/${nonce}`)).status, 401);
  assert.equal((await get(env, `/x402/result/${nonce}`, { "x-result-signature": bad })).status, 403);
  const ok = await get(env, `/x402/result/${nonce}`, { "x-result-signature": good });
  assert.equal(ok.status, 200); const res = await ok.json(); assert.equal(res.verdict, "SUBMIT"); assert.match(res.payment.tx, /^0x[0-9a-f]{64}$/);
  assert.equal((await later(25 * 3600 * 1000, () => get(env, `/x402/result/${nonce}`, { "x-result-signature": good }))).status, 404, "kept for 24 h only");
  const sig2 = await pay(acc, { signer: privateKeyToAccount(generatePrivateKey()) }), n2 = nonceOf(sig2).toLowerCase();
  await call(env, sig2, BODY, "203.0.113.50"); await settled();
  await later(200 * 1000, () => env._b.alarm());
  assert.equal(env._store.get(`n:${n2}`).s, "used", "never paid: closed after expiry"); assert.equal(env._store.get(`n:${n2}`).result, null);
});

test("judging has a hard deadline: a slow node gets no settle; too little time left is refused before judging", async () => {
  reset(); node = "slow"; const env = makeEnv({ X402_JUDGE_MAX_MS: "300" }), acc = await offer(env);
  const t0 = Date.now(); const r = await call(env, await pay(acc));
  assert.equal(r.status, 503); assert.ok(Date.now() - t0 < 1900, `stopped at the deadline (${Date.now() - t0} ms)`);
  assert.deepEqual(facCalls.map((c) => c.op), ["verify"], "not settled");
  const now = Date.now(), vb = Math.floor(now / 1000) + 120;
  assert.equal(X.judgeWindow(vb, now).ok, true); assert.ok(X.judgeWindow(vb, now).deadlineMs <= now + 15000);
  assert.equal(X.judgeWindow(Math.floor(now / 1000) + 25, now).ok, false, "less than 10 s before the settle margin: refuse");
  await settled();
});

test("per-connection limit on failed paid requests: after 10 failures the connection is refused before the facilitator is asked", async () => {
  reset(); fac.verify = "bad"; const env = makeEnv(), acc = await offer(env);
  for (let i = 0; i < 10; i++) assert.equal((await call(env, await pay(acc))).status, 402);
  facCalls = []; fac.verify = "ok";
  const r = await call(env, await pay(acc)); assert.equal(r.status, 429); assert.equal(facCalls.length, 0);
  assert.equal((await call(env, await pay(acc), BODY, "203.0.113.99")).status, 200, "other connections are not affected");
  await settled();
});

test("review 2 E: bounded storage: failure and payer maps are capped (then paid checks pause, free does not); records are forgotten after their keep time", async () => {
  reset(); fac.verify = "bad"; const env = makeEnv({ X402_MAP_MAX: "3" }), acc = await offer(env);
  for (let i = 0; i < 4; i++) await call(env, await pay(acc), BODY, `203.0.113.${70 + i}`);
  fac.verify = "ok";
  const r = await call(env, await pay(acc), BODY, "203.0.113.80"); assert.equal(r.status, 503); assert.match((await r.json()).error, /paused/);
  assert.equal(Object.keys(env._store.get("s").xfail).length, 3);
  assert.equal((await free(env)).status, 200);
  const e2 = makeEnv(), acc2 = await offer(e2), sig = await pay(acc2), n = nonceOf(sig).toLowerCase();
  assert.equal((await call(e2, sig)).status, 200); await settled();
  assert.equal(e2._store.has("NX"), false, "no shared index array");
  assert.ok(e2._store.has(`n:${n}`));
  await later(25 * 3600 * 1000, () => e2._b.alarm());
  assert.equal(e2._store.has(`n:${n}`), false, "forgotten after vb + 24 h"); assert.equal([...e2._store.keys()].filter((k) => k.startsWith("b:")).length, 0);
});

test("X402_PAY_TO unset or invalid -> 503 and nothing else changes; GET -> 405", async () => {
  reset(); const acc = await offer(makeEnv());
  for (const v of [undefined, "", "0xnot", "0x0000000000000000000000000000000000000000"]) {
    const e = makeEnv({ X402_PAY_TO: v }); facCalls = []; const n = asks;
    const x = await call(e, await pay(acc));
    assert.equal(x.status, 503, String(v)); assert.equal(facCalls.length, 0); assert.equal(asks, n);
    assert.equal((await free(e, "198.51.100.9")).status, 200, "the free route is unchanged");
  }
  assert.equal((await worker.fetch(new Request("https://donecheck.example/x402/check"), makeEnv(), {}, fetchImpl)).status, 405);
});

test("outbound calls use redirect 'manual' (Workers reject 'error' without a compat flag) and refuse any 3xx", async () => {
  const x = await import("../hosted/x402.mjs");
  // Workers-like fetch: throws on redirect "error", like the live runtime did on 5 Dec (every buy -> facilitator_unavailable).
  const seen = [];
  const workersFetch = (body, status = 200) => async (url, init) => {
    seen.push(init.redirect);
    if (init.redirect === "error") throw new TypeError('Invalid redirect value. Use "follow" or "manual".');
    return new Response(body, { status, headers: status >= 300 && status < 400 ? { location: "https://elsewhere.example/" } : { "content-type": "application/json" } });
  };
  const ok = await x.facilitator("https://fac.example", "verify", {}, {}, workersFetch('{"isValid":true,"payer":"0xabc"}'));
  assert.equal(ok.isValid, true); assert.equal(ok.http, 200);
  const red = await x.facilitator("https://fac.example", "verify", {}, {}, workersFetch('{"isValid":true}', 302));
  assert.ok(red.error && red.isValid === undefined, "a redirect must never be read as an answer");
  const r = await x.rpcAt("https://rpc.example", "eth_blockNumber", [], workersFetch('{"jsonrpc":"2.0","id":1,"result":"0x2105"}'));
  assert.equal(r.result, "0x2105");
  assert.ok(seen.length >= 3 && seen.every((v) => v === "manual"));
});
