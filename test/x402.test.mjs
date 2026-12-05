// Paid route POST /x402/check (hosted/worker.mjs + hosted/x402.mjs) against a fake facilitator, a fake Telegraph node and an
// in-memory Durable Object. Payloads are signed for real (EIP-3009 typed data, random throwaway key); nothing leaves this machine.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { challengeMessage } from "../src/escrowmsg.mjs";

// Fake Telegraph node (escrow rail): mode "ok" judges, "fail" times out every Miner (no verdict).
let node = "ok", asks = 0;
const srv = http.createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
  if (req.method === "GET") { res.writeHead(404); return res.end("{}"); }
  const { intent, max_budget_usdc } = JSON.parse(b); const price = Number(max_budget_usdc);
  res.setHeader("content-type", "application/json");
  if (!req.headers["x-payment"]) { res.writeHead(402); return res.end(JSON.stringify({ accepts: [{ scheme: "escrow", network: "eip155:11155111", payTo: "0x72a70e949362670bf8bcead24efc5b8f950aa08b", amount: String(price), extra: { message: challengeMessage(price) } }] })); }
  asks++;
  if (node === "fail") { res.writeHead(504); return res.end('{"error":"miner timed out"}'); }
  res.writeHead(200, { "X-TELEGRAPH-RECEIPT": Buffer.from(JSON.stringify({ receipt_hash: "0x" + "ab".repeat(32), amount_uusdc: 10000, intent, epoch_id: 77, miner: "6204" })).toString("base64") });
  res.end(JSON.stringify({ miner_id: "302", result: { verdict: "satisfies", reason: "correct" } }));
}); });
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const NODE = `http://127.0.0.1:${srv.address().port}`;
test.after(() => srv.close());

const worker = (await import("../hosted/worker.mjs")).default;
const { Budget } = await import("../hosted/worker.mjs");
const X = await import("../hosted/x402.mjs");

// Fake facilitator, reached through the worker's fetchImpl. Records every call.
const FAC = "https://fac.test";
let fac = { verify: "ok", settle: "ok" }, facCalls = [];
const TX = "0x" + "cd".repeat(32);
async function fetchImpl(url, init) {
  if (String(url).startsWith(FAC)) {
    const op = String(url).slice(FAC.length + 1), body = JSON.parse(init.body); facCalls.push({ op, body });
    const r = op === "verify" ? (fac.verify === "ok" ? { isValid: true, payer: body.paymentPayload.payload.authorization.from } : { isValid: false, invalidReason: "insufficient_funds" })
      : fac.settle === "ok" ? { success: true, transaction: TX, network: "eip155:8453", payer: body.paymentPayload.payload.authorization.from } : { success: false, errorReason: "transaction_failed", transaction: "", network: "eip155:8453" };
    return new Response(JSON.stringify(r), { status: 200, headers: { "content-type": "application/json" } });
  }
  return fetch(url, init);
}

const PAYTO = "0x1111111111111111111111111111111111111111";
function makeEnv(vars = {}) {
  const store = new Map();
  const ctx = { storage: { get: async (k) => structuredClone(store.get(k)), put: async (k, v) => { store.set(k, structuredClone(v)); } } };
  const env = { TELEGRAPH_NODE: NODE, DONECHECK_PAYER_KEY: "0x" + "22".repeat(32), DAY_CAP_UUSDC: "200000", IP_MAX: "1", X402_PAY_TO: PAYTO, X402_FACILITATOR: FAC, ...vars };
  const b = new Budget(ctx, env);
  env.BUDGET = { idFromName: () => "global", get: () => ({ fetch: (url, init) => b.fetch(new Request(url, init)) }) };
  return env;
}
const T = "Write a one-line JavaScript expression that is true when the string s has at least 12 characters.";
const BODY = { task: T, result: "s.length >= 12" };
const call = (env, sig, body = BODY, ip = "203.0.113.7") => worker.fetch(new Request("https://donecheck.example/x402/check", { method: "POST",
  headers: { "content-type": "application/json", "cf-connecting-ip": ip, ...(sig ? { "payment-signature": sig } : {}) }, body: JSON.stringify(body) }), env, {}, fetchImpl);
const decode = (h) => JSON.parse(Buffer.from(h, "base64").toString("utf8"));

// The buyer: signs exactly what the 402 offered (as @x402/evm createEIP3009Payload does), with optional tampering.
const buyer = privateKeyToAccount(generatePrivateKey());
async function pay(accepted, { tamper = (p) => p, nonce } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const authorization = { from: buyer.address, to: accepted.payTo, value: accepted.amount, validAfter: "0", validBefore: String(now + accepted.maxTimeoutSeconds),
    nonce: nonce || ("0x" + Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex")) };
  const signature = await buyer.signTypedData({ domain: { name: accepted.extra.name, version: accepted.extra.version, chainId: 8453, verifyingContract: accepted.asset },
    types: { TransferWithAuthorization: [{ name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" }, { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" }] },
    primaryType: "TransferWithAuthorization", message: { ...authorization, value: BigInt(authorization.value), validAfter: 0n, validBefore: BigInt(authorization.validBefore) } });
  const p = tamper({ x402Version: 2, resource: { url: "https://donecheck.example/x402/check" }, accepted: structuredClone(accepted), payload: { authorization, signature } });
  return X.b64json(p);
}
async function offer(env) { const r = await call(env); return decode(r.headers.get("payment-required")).accepts[0]; }

test("402 shape: PAYMENT-REQUIRED header is base64 x402 v2 with one exact Base-mainnet USDC option for $0.01; JSON body too", async () => {
  facCalls = []; const n = asks;
  const r = await call(makeEnv());
  assert.equal(r.status, 402);
  const pr = decode(r.headers.get("payment-required"));
  assert.equal(pr.x402Version, 2); assert.equal(pr.resource.url, "https://donecheck.example/x402/check");
  assert.deepEqual(pr.accepts, [{ scheme: "exact", network: "eip155:8453", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", amount: "10000", payTo: PAYTO, maxTimeoutSeconds: 120, extra: { name: "USD Coin", version: "2" } }]);
  const b = await r.json(); assert.deepEqual(b.accepts, pr.accepts); assert.equal(b.x402Version, 2);
  assert.match(r.headers.get("access-control-expose-headers"), /PAYMENT-REQUIRED/);
  assert.equal(facCalls.length, 0); assert.equal(asks, n);
  assert.equal((await call(makeEnv(), null, { task: T })).status, 400, "bad input is refused before any price is quoted");
});

test("tampered accepted (amount, payTo, network) and a mismatched authorization are refused before /verify", async () => {
  const env = makeEnv(), acc = await offer(env); facCalls = []; const n = asks;
  for (const [name, f] of [["amount", (p) => { p.accepted.amount = "1"; return p; }], ["payTo", (p) => { p.accepted.payTo = "0x2222222222222222222222222222222222222222"; return p; }],
    ["network", (p) => { p.accepted.network = "eip155:84532"; return p; }], ["asset", (p) => { p.accepted.asset = "0x036CbD53842c5426634e7929541eC2318f3dCF7e"; return p; }],
    ["extra key", (p) => { p.accepted.extra.foo = 1; return p; }], ["auth.to", (p) => { p.payload.authorization.to = "0x2222222222222222222222222222222222222222"; return p; }],
    ["auth.value", (p) => { p.payload.authorization.value = "1"; return p; }], ["long validity", (p) => { p.payload.authorization.validBefore = String(Math.floor(Date.now() / 1000) + 86400); return p; }],
    ["version", (p) => { p.x402Version = 1; return p; }]]) {
    const r = await call(env, await pay(acc, { tamper: f }));
    assert.equal(r.status, 402, name); assert.ok(r.headers.get("payment-required"), name);
  }
  assert.equal((await call(env, "not base64!!")).status, 402);
  assert.equal(facCalls.length, 0, "nothing reached the facilitator"); assert.equal(asks, n, "no check ran");
});

test("verify fails -> 402, no check run, no settle; the nonce and the budget reservation are released", async () => {
  const env = makeEnv(), acc = await offer(env); fac = { verify: "bad", settle: "ok" }; facCalls = []; const n = asks;
  const sig = await pay(acc);
  const r = await call(env, sig);
  assert.equal(r.status, 402); assert.match((await r.json()).error, /insufficient_funds/);
  assert.deepEqual(facCalls.map((c) => c.op), ["verify"]); assert.equal(asks, n);
  assert.deepEqual(Object.keys(facCalls[0].body).sort(), ["paymentPayload", "paymentRequirements", "x402Version"]);
  assert.equal(facCalls[0].body.x402Version, 2); assert.deepEqual(facCalls[0].body.paymentRequirements, acc);
  const b = await (await worker.fetch(new Request("https://donecheck.example/api/budget"), env, {})).json();
  assert.equal(b.left_usd, 0.2, "reservation given back");
  fac = { verify: "ok", settle: "ok" };
  assert.equal((await call(env, sig)).status, 200, "same signature can be retried once it verifies (it was never used)");
});

test("check fails (no Miner answers) -> no settle, buyer not charged, 503; cap hit -> 429 before verify", async () => {
  fac = { verify: "ok", settle: "ok" }; node = "fail"; const env = makeEnv(), acc = await offer(env); facCalls = [];
  const r = await call(env, await pay(acc));
  assert.equal(r.status, 503); const b = await r.json(); assert.match(b.error, /NOT settled/); assert.equal(r.headers.get("payment-response"), null);
  assert.deepEqual(facCalls.map((c) => c.op), ["verify"]);
  node = "ok";
  const capped = makeEnv({ DAY_CAP_UUSDC: "10000" }), acc2 = await offer(capped); facCalls = [];
  const c = await call(capped, await pay(acc2));
  assert.equal(c.status, 429); assert.match((await c.json()).error, /nothing was charged/); assert.equal(facCalls.length, 0);
});

test("settle ok -> 200 with PAYMENT-RESPONSE (tx), result + payment field; ledger and stats show an x402 sale apart from free checks; no buyer address", async () => {
  fac = { verify: "ok", settle: "ok" }; node = "ok"; const env = makeEnv(), acc = await offer(env); facCalls = [];
  const r = await call(env, await pay(acc));
  assert.equal(r.status, 200);
  const pr = decode(r.headers.get("payment-response"));
  assert.equal(pr.success, true); assert.equal(pr.transaction, TX); assert.equal(pr.network, "eip155:8453");
  const b = await r.json();
  assert.equal(b.verdict, "SUBMIT"); assert.equal(b.receipt.epoch_id, 77);
  assert.deepEqual({ network: b.payment.network, tx: b.payment.tx, amount: b.payment.amount }, { network: "eip155:8453", tx: TX, amount: "10000" });
  assert.deepEqual(facCalls.map((c) => c.op), ["verify", "settle"]);
  // paid calls skip IP_MAX (1 here): a second paid call from the same connection is fine
  assert.equal((await call(env, await pay(acc))).status, 200);
  const L = await (await worker.fetch(new Request("https://donecheck.example/api/ledger"), env, {})).json();
  assert.equal(L.rows[0].who, "x402"); assert.equal(L.rows[0].x402_tx, TX); assert.equal(L.rows[0].via, "x402");
  const st = await (await worker.fetch(new Request("https://donecheck.example/api/stats"), env, {})).json();
  assert.equal(st.x402.sales, 2); assert.equal(st.x402.revenue_uusdc, 20000); assert.equal(st.split.outside.checks, 0, "not counted as free checks");
  const page = await (await worker.fetch(new Request("https://donecheck.example/ledger", { method: "HEAD" }), env, {}, fetchImpl).then(() => worker.fetch(new Request("https://donecheck.example/ledger"), env, {}, fetchImpl))).text();
  assert.match(page, new RegExp(`basescan.org/tx/${TX}`));
  assert.doesNotMatch(JSON.stringify(L) + JSON.stringify(st) + page, new RegExp(buyer.address.slice(2), "i"), "no buyer address anywhere public");
});

test("replay: a settled payment nonce is refused (409) and nothing is verified or run again", async () => {
  fac = { verify: "ok", settle: "ok" }; node = "ok"; const env = makeEnv(), acc = await offer(env);
  const sig = await pay(acc);
  assert.equal((await call(env, sig)).status, 200);
  facCalls = []; const n = asks;
  const r = await call(env, sig);
  assert.equal(r.status, 409); assert.match((await r.json()).error, /already used/);
  assert.equal(facCalls.length, 0); assert.equal(asks, n);
  // a fresh signature that reuses the nonce is refused too
  const nonce = JSON.parse(Buffer.from(sig, "base64").toString()).payload.authorization.nonce;
  assert.equal((await call(env, await pay(acc, { nonce }))).status, 409);
});

test("settle fails -> 402, result withheld; X402_PAY_TO unset or invalid -> 503 and nothing else changes", async () => {
  fac = { verify: "ok", settle: "bad" }; const env = makeEnv(), acc = await offer(env);
  const r = await call(env, await pay(acc));
  assert.equal(r.status, 402); const b = await r.json(); assert.equal(b.verdict, undefined); assert.match(b.error, /settlement failed/);
  fac = { verify: "ok", settle: "ok" };
  for (const v of [undefined, "", "0xnot", "0x0000000000000000000000000000000000000000"]) {
    const e = makeEnv({ X402_PAY_TO: v }); facCalls = []; const n = asks;
    const x = await call(e, await pay(acc));
    assert.equal(x.status, 503, String(v)); assert.equal(facCalls.length, 0); assert.equal(asks, n);
    // the free route is unchanged
    const f = await worker.fetch(new Request("https://donecheck.example/api/check", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.9" }, body: JSON.stringify(BODY) }), e, {});
    assert.equal(f.status, 200);
  }
  assert.equal((await worker.fetch(new Request("https://donecheck.example/x402/check"), makeEnv(), {}, fetchImpl)).status, 405);
});
