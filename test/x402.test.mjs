// Paid route POST /x402/check (hosted/worker.mjs + hosted/x402.mjs) against a fake facilitator, a fake Base RPC, a fake Telegraph
// node and an in-memory Durable Object. Payloads are signed for real (EIP-3009 typed data, random throwaway key); nothing leaves
// this machine. Includes the three attacks from the 5 Dec security review (verdict leak on a failed settle, a too-short
// validBefore, junk payments poisoning the free route), which must fail.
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

const PAYTO = "0x1111111111111111111111111111111111111111";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const TX = "0x" + "cd".repeat(32), TX2 = "0x" + "ce".repeat(32);
const pad = (a) => "0x" + a.toLowerCase().slice(2).padStart(64, "0");
const buyer = privateKeyToAccount(generatePrivateKey());

// Fake facilitator and fake Base RPC, reached through the worker's fetchImpl. Every call is recorded.
const FAC = "https://fac.test", RPC = "https://rpc.test";
let fac, rpcMode, facCalls, rpcCalls, verifyDelay = 0;
const reset = () => { fac = { verify: "ok", settle: "ok", net: "eip155:8453", payer: null, code: null }; rpcMode = { receipt: "pays", auth: "unused", tx: TX }; facCalls = []; rpcCalls = []; node = "ok"; };
reset();
const receipt = (to) => ({ status: "0x1", logs: [{ address: USDC.toLowerCase(), topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", pad(buyer.address), pad(to)], data: "0x" + (10000).toString(16).padStart(64, "0") }] });
async function fetchImpl(url, init) {
  const u = String(url);
  if (u.startsWith(FAC)) {
    if (u.endsWith("/verify") && verifyDelay) await new Promise((r) => setTimeout(r, verifyDelay));
    const op = u.slice(FAC.length + 1), body = JSON.parse(init.body); facCalls.push({ op, body });
    if (op === "settle" && fac.settle === "timeout") throw new Error("timeout");
    const from = body.paymentPayload.payload.authorization.from;
    const r = op === "verify" ? (fac.verify === "ok" ? { isValid: true, payer: from } : { isValid: false, invalidReason: fac.code || "insufficient_funds" })
      : fac.settle === "ok" ? { success: true, transaction: TX, network: fac.net, payer: fac.payer || from } : { success: false, errorReason: fac.code || "transaction_failed", transaction: "", network: "eip155:8453" };
    return new Response(JSON.stringify(r), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (u.startsWith(RPC)) {
    const { method } = JSON.parse(init.body); rpcCalls.push(method);
    if (rpcMode.receipt === "down") throw new Error("rpc down");
    const ans = (result) => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { headers: { "content-type": "application/json" } });
    if (method === "eth_getTransactionReceipt") return ans(rpcMode.receipt === "pays" ? receipt(PAYTO) : rpcMode.receipt === "elsewhere" ? receipt("0x" + "99".repeat(20)) : null);
    if (method === "eth_call") return ans(rpcMode.auth === "unused" ? "0x" + "0".repeat(64) : "0x" + "0".repeat(63) + "1");
    if (method === "eth_blockNumber") return ans("0x1000");
    if (method === "eth_getLogs") return ans(rpcMode.auth === "used" ? [{ transactionHash: rpcMode.tx }] : []);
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
  const b = new Budget(ctx, env);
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
const get = async (env, path) => (await worker.fetch(new Request(`https://donecheck.example${path}`), env, {}, fetchImpl)).json();
const free = (env, ip = "198.51.100.77") => worker.fetch(new Request("https://donecheck.example/api/check", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify(BODY) }), env, {});
const decode = (h) => JSON.parse(Buffer.from(h, "base64").toString("utf8"));

// The buyer: signs exactly what the 402 offered (as @x402/evm createEIP3009Payload does), with optional tampering.
async function pay(accepted, { tamper = (p) => p, nonce, signer = buyer, vb } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const authorization = { from: signer.address, to: accepted.payTo, value: accepted.amount, validAfter: "0", validBefore: String(vb ?? now + accepted.maxTimeoutSeconds),
    nonce: nonce || ("0x" + Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex")) };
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

test("tampered accepted (amount, payTo, network, asset) and a mismatched or short-lived authorization are refused before /verify (review POC B)", async () => {
  reset(); const env = makeEnv(), acc = await offer(env); const n = asks, now = Math.floor(Date.now() / 1000);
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
  // review POC B, unit level: validBefore = now + 11 no longer passes; the official client's now + maxTimeoutSeconds does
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
  assert.equal((await get(env, "/api/budget")).left_usd, 0.2, "nothing reserved");
  assert.equal([...env._store.keys()].filter((k) => k.startsWith("n:")).length, 0, "no nonce key written before a valid payment");
  fac.code = "<script>alert(1)</script> call +1-555"; const e = await (await call(env, await pay(acc))).json();
  assert.match(e.error, /payment not valid: rejected$/, "facilitator text that is not a code is not echoed");
  fac.verify = "ok"; fac.code = null;
  assert.equal((await call(env, sig)).status, 200, "same signature can be used once it verifies (it was never used)");
  await settled();
});

test("check fails (no Miner answers) -> no settle, no verdict anywhere, 503 'not charged'; spent cap -> 429", async () => {
  reset(); node = "fail"; const env = makeEnv(), acc = await offer(env);
  const r = await call(env, await pay(acc));
  assert.equal(r.status, 503); const b = await r.json(); assert.match(b.error, /not submitted for settlement, so you were not charged/); assert.equal(b.verdict, undefined);
  assert.equal(r.headers.get("payment-response"), null);
  assert.deepEqual(facCalls.map((c) => c.op), ["verify"]);
  assert.equal((await get(env, "/api/ledger")).rows.length, 0); assert.equal((await get(env, "/api/stats")).x402.unjudged, 1);
  node = "ok";
  const capped = makeEnv({ DAY_CAP_UUSDC: "10000" }), acc2 = await offer(capped); facCalls = [];
  const c = await call(capped, await pay(acc2));
  assert.equal(c.status, 429); assert.match((await c.json()).error, /nothing was charged/);
  assert.deepEqual(facCalls.map((x) => x.op), ["verify"], "never settled");
});

test("review POC C: junk payments can't reserve budget or mark the day spent; a cap held only by checks in flight answers 503 busy, not 429", async () => {
  reset(); fac.verify = "bad"; verifyDelay = 100;
  const env = makeEnv({ IP_MAX: "5" }), acc = await offer(env);
  const junk = (i) => { const now = Math.floor(Date.now() / 1000); return X.b64json({ x402Version: 2, accepted: acc, payload: { authorization: { from: "0x" + "33".repeat(20), to: acc.payTo, value: "10000", validAfter: "0", validBefore: String(now + 120), nonce: "0x" + i.toString(16).padStart(64, "0") }, signature: "0x" + "ab".repeat(65) } }); };
  const rs = await Promise.all(Array.from({ length: 11 }, (_, i) => call(env, junk(i + 1), BODY, "203.0.113." + (i + 10))));
  verifyDelay = 0;
  assert.ok(rs.every((r) => r.status === 402));
  const f = await free(env); assert.equal(f.status, 200, "the free check still works after a junk burst");
  // reservations only (checks in flight) fill the cap: busy, retry - and the isolate is not marked spent
  const busy = makeEnv({ DAY_CAP_UUSDC: "40000", IP_MAX: "5" });
  await busy._b.reserve("a"); await busy._b.reserve("b");
  const fb = await free(busy, "198.51.100.5"); assert.equal(fb.status, 503); assert.equal(fb.headers.get("retry-after"), "60");
  fac.verify = "ok"; const pb = await call(busy, await pay(await offer(busy))); assert.equal(pb.status, 503); assert.match((await pb.json()).error, /busy/);
  await busy._b.release(); await busy._b.release();
  assert.equal((await free(busy, "198.51.100.6")).status, 200, "once the checks in flight finish, the route works again");
});

test("settle ok -> 200 with PAYMENT-RESPONSE (our network and payer, not the facilitator's), result + payment; sale counts only once confirmed on Base", async () => {
  reset(); fac.net = "eip155:1"; fac.payer = "0x" + "77".repeat(20);
  const env = makeEnv(), acc = await offer(env);
  const r = await call(env, await pay(acc));
  assert.equal(r.status, 200);
  const pr = decode(r.headers.get("payment-response"));
  assert.deepEqual(pr, { success: true, transaction: TX, network: "eip155:8453", payer: buyer.address.toLowerCase() });
  const b = await r.json();
  assert.equal(b.verdict, "SUBMIT"); assert.equal(b.receipt.epoch_id, 77);
  assert.deepEqual({ network: b.payment.network, tx: b.payment.tx, amount: b.payment.amount }, { network: "eip155:8453", tx: TX, amount: "10000" });
  assert.deepEqual(facCalls.map((c) => c.op), ["verify", "settle"]);
  await settled();
  let st = await get(env, "/api/stats");
  assert.equal(st.x402.sales, 1); assert.equal(st.x402.revenue_uusdc, 10000); assert.equal(st.x402.settled_unconfirmed, 0); assert.equal(st.split.outside.checks, 0, "not counted as free checks");
  const L = await get(env, "/api/ledger");
  assert.equal(L.rows[0].who, "x402"); assert.equal(L.rows[0].x402_tx, TX); assert.equal(L.rows[0].confirmed, true);
  const page = await (await worker.fetch(new Request("https://donecheck.example/ledger"), env, {}, fetchImpl)).text();
  assert.match(page, new RegExp(`basescan.org/tx/${TX}">x402 sale`));
  assert.doesNotMatch(JSON.stringify(L) + JSON.stringify(st) + page, new RegExp(buyer.address.slice(2), "i"), "no buyer address in our public pages");
  // M4: a settle tx that does not pay payTo on chain is never counted as a sale (also: paid calls skip IP_MAX = 1)
  rpcMode.receipt = "elsewhere";
  assert.equal((await call(env, await pay(acc))).status, 200); await settled();
  st = await get(env, "/api/stats");
  assert.equal(st.x402.sales, 1); assert.equal(st.x402.revenue_uusdc, 10000); assert.equal(st.x402.not_confirmed, 1);
});

test("replay and payer lock: a used nonce is refused (409); a second payment from a payer with one in flight is refused; nothing runs twice", async () => {
  reset(); const env = makeEnv(), acc = await offer(env);
  const sig = await pay(acc);
  assert.equal((await call(env, sig)).status, 200); await settled();
  facCalls = []; const n = asks;
  const r = await call(env, sig);
  assert.equal(r.status, 409); assert.match((await r.json()).error, /already used/);
  assert.equal(facCalls.length, 0); assert.equal(asks, n);
  const nonce = JSON.parse(Buffer.from(sig, "base64").toString()).payload.authorization.nonce;
  assert.equal((await call(env, await pay(acc, { nonce }))).status, 409, "a fresh signature reusing the nonce is refused too");
  // two payments from one wallet at once (review H1 b): only one is judged and settled
  node = "slow"; facCalls = [];
  const [a, b] = await Promise.all([call(env, await pay(acc)), new Promise((res) => setTimeout(res, 300)).then(async () => call(env, await pay(acc)))]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  assert.match((await (a.status === 409 ? a : b).json()).error, /in progress/);
  assert.equal(facCalls.filter((c) => c.op === "settle").length, 1);
  await settled();
});

test("review POC A: settle fails -> no ledger row, no verdict; the reply says what Base shows; a payer with 2 failed settles is refused for the day", async () => {
  reset(); fac.settle = "bad"; const env = makeEnv(), acc = await offer(env);
  let r = await call(env, await pay(acc));
  assert.equal(r.status, 402); let b = await r.json(); assert.equal(b.verdict, undefined); assert.equal(b.reasons, undefined);
  assert.match(b.error, /settlement failed \(transaction_failed\)\. Base shows this authorization as unused, so you have not been charged/);
  assert.equal((await get(env, "/api/ledger")).rows.length, 0, "the unpaid verdict is not published");
  assert.equal((await get(env, "/api/stats")).x402.not_settled, 1);
  // indefinite failure (facilitator timeout) and no RPC: the reply does not claim the buyer wasn't charged
  fac.settle = "timeout"; rpcMode.receipt = "down";
  r = await call(env, await pay(acc)); b = await r.json();
  assert.equal(r.status, 402); assert.match(b.error, /settlement status unknown \(facilitator_unavailable\)\. This authorization can be used only until 20\d\d-/); assert.doesNotMatch(b.error, /not been charged/);
  // third payment from that payer: refused before verify
  facCalls = []; fac.settle = "ok"; rpcMode.receipt = "pays";
  r = await call(env, await pay(acc)); assert.equal(r.status, 403); assert.equal(facCalls.length, 0);
  // another payer is not affected
  assert.equal((await call(env, await pay(acc, { signer: privateKeyToAccount(generatePrivateKey()) }))).status, 200);
  await settled();
});

test("settle timed out but Base shows the authorization used by a transfer to payTo: the result is released as paid", async () => {
  reset(); fac.settle = "timeout"; rpcMode.auth = "used"; rpcMode.tx = TX2;
  const env = makeEnv(), acc = await offer(env);
  const r = await call(env, await pay(acc));
  assert.equal(r.status, 200); assert.equal((await r.json()).payment.tx, TX2);
  await settled();
  assert.equal((await get(env, "/api/stats")).x402.sales, 1);
  // used, but no transfer to payTo found (a cancellation): withheld
  rpcMode.receipt = "elsewhere"; const r2 = await call(env, await pay(acc, { signer: privateKeyToAccount(generatePrivateKey()) }));
  assert.equal(r2.status, 402); assert.match((await r2.json()).error, /used or cancelled, but no payment of it to this route was found/);
});

test("judging has a hard deadline before the authorization expires: a slow node gets no settle; too little time left is refused before judging", async () => {
  reset(); node = "slow"; const env = makeEnv({ X402_JUDGE_MAX_MS: "300" }), acc = await offer(env);
  const t0 = Date.now(); const r = await call(env, await pay(acc));
  assert.equal(r.status, 503); assert.ok(Date.now() - t0 < 1900, `stopped at the deadline (${Date.now() - t0} ms)`);
  assert.deepEqual(facCalls.map((c) => c.op), ["verify"], "not settled");
  const now = Date.now(), vb = Math.floor(now / 1000) + 120;
  assert.equal(X.judgeWindow(vb, now).ok, true); assert.ok(X.judgeWindow(vb, now).deadlineMs <= vb * 1000 - 20000);
  assert.equal(X.judgeWindow(Math.floor(now / 1000) + 45, now).ok, false, "less than 30 s before the settle margin: refuse");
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

test("nonce bookkeeping: used nonces are forgotten by the alarm after they expire; a check left pending by a crash is closed", async () => {
  reset(); const env = makeEnv(), b = env._b;
  const vbPast = Math.floor(Date.now() / 1000) - 120, n1 = "0x" + "a1".repeat(32), n2 = "0x" + "a2".repeat(32);
  assert.equal((await b.x402claim(n1, "0x" + "44".repeat(20), vbPast)).ok, true);
  await b.x402done({ nonce: n1, outcome: "unjudged", spent: 0 });
  assert.equal((await b.x402claim(n2, "0x" + "45".repeat(20), vbPast + 600)).ok, true);
  const rec = env._store.get(`n:${n2}`); env._store.set(`n:${n2}`, { ...rec, ts: Date.now() - 11 * 60 * 1000 });   // crashed 11 min ago
  assert.equal((await b.left()).left, 200000 - 20000);
  await b.alarm();
  assert.equal(env._store.has(`n:${n1}`), false, "expired used nonce purged");
  assert.equal(env._store.get(`n:${n2}`).s, "used", "stale pending closed as used (kept until it expires)");
  assert.equal((await b.left()).left, 200000, "its reservation released");
  assert.ok(await b.ctx.storage.getAlarm(), "alarm rescheduled while nonces remain");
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
