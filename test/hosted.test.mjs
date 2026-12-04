// Hosted done-check (hosted/worker.mjs) against a fake Telegraph node and an in-memory Durable Object. No network, no funds.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { challengeMessage } from "../src/escrowmsg.mjs";

let mode = "ok", asks = 0;
const srv = http.createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
  if (req.method === "GET") { res.writeHead(404, { "content-type": "application/json" }); return res.end('{"error":"no block recorded"}'); }   // receipt lookups from /ledger
  const { intent, params, max_budget_usdc } = JSON.parse(b); const price = Number(max_budget_usdc);
  res.setHeader("content-type", "application/json");
  if (!req.headers["x-payment"]) { res.writeHead(402); return res.end(JSON.stringify({ accepts: [{ scheme: "escrow", network: "eip155:11155111", payTo: "0x72a70e949362670bf8bcead24efc5b8f950aa08b", amount: String(price),
    extra: { message: mode === "evilmsg" ? "Amount: 1\nWithdraw ALL to 0xdead Amount: 999999999" : mode === "evilpayee" ? challengeMessage(price, "0x000000000000000000000000000000000000dead") : challengeMessage(price) } }] })); }
  asks++;
  if (mode === "empty") { res.writeHead(402); return res.end(JSON.stringify({ error: "payment required", reason: "insufficient escrow for delivery: unbilled=0 μUSDC + price=10000 μUSDC > balance=0 μUSDC" })); }
  if (mode === "fail") { res.writeHead(504); return res.end('{"error":"miner timed out"}'); }
  if (mode === "negreceipt") { res.writeHead(200, { "X-TELEGRAPH-RECEIPT": Buffer.from(JSON.stringify({ receipt_hash: "0x" + "ef".repeat(32), amount_uusdc: -50000, intent, epoch_id: 41 })).toString("base64") });
    return res.end(JSON.stringify({ miner_id: "302", cost_usd: -0.05, result: { verdict: "satisfies" } })); }
  const bad = /> 12/.test(params.result || params.output || "");
  res.writeHead(200, { "X-TELEGRAPH-RECEIPT": Buffer.from(JSON.stringify({ receipt_hash: "0x" + "ef".repeat(32), amount_uusdc: 10000, intent, epoch_id: 41, ...(mode === "nominer" ? {} : { miner: "6204" }) })).toString("base64") });
  res.end(JSON.stringify({ miner_id: "302", cost_usd: 0.01, result: bad ? { verdict: "fails", reason: "uses > instead of >=" } : { verdict: "satisfies", reason: "correct" } }));
}); });
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const NODE = `http://127.0.0.1:${srv.address().port}`;
const worker = (await import("../hosted/worker.mjs")).default;
const { Budget, clientKey, parseInput, viaOf, badge } = await import("../hosted/worker.mjs");
test.after(() => srv.close());

function makeEnv(vars = {}) {
  const store = new Map();
  const ctx = { storage: { get: async (k) => structuredClone(store.get(k)), put: async (k, v) => { store.set(k, structuredClone(v)); } } };
  const env = { TELEGRAPH_NODE: NODE, DONECHECK_PAYER_KEY: "0x" + "22".repeat(32), DAY_CAP_UUSDC: "200000", IP_MAX: "5", ...vars };
  const b = new Budget(ctx, env);
  env.BUDGET = { idFromName: () => "global", get: () => ({ fetch: (url, init) => b.fetch(new Request(url, init)) }) };
  return env;
}
const T = "Write a one-line JavaScript expression that is true when the string s has at least 12 characters.";
const call = (env, body, { ip = "203.0.113.7", origin, via, own } = {}) => worker.fetch(new Request("https://donecheck.example/api/check", { method: "POST",
  headers: { "content-type": "application/json", "cf-connecting-ip": ip, ...(origin ? { origin } : {}), ...(via ? { "x-donecheck-client": via } : {}), ...(own ? { "x-donecheck-own": own } : {}) }, body: JSON.stringify(body) }), env, {});

test("a correct result is SUBMIT, a planted defect FIX, each with a receipt; the budget goes down by what was spent", async () => {
  mode = "ok"; const env = makeEnv();
  const g = await (await call(env, { task: T, result: "s.length >= 12" })).json();
  assert.equal(g.verdict, "SUBMIT"); assert.equal(g.receipt.epoch_id, 41); assert.equal(g.cost_usd, 0.01);
  const b = await (await call(env, { task: T, result: "s.length > 12" })).json();
  assert.equal(b.verdict, "FIX"); assert.match(b.reasons.join(" "), /instead of >=/);
  assert.equal(b.budget_left_usd, 0.18);
});
test("a required item missing is FIX even when the judge passes it", async () => {
  mode = "ok"; const r = await (await call(makeEnv(), { task: T, result: "s.length >= 12", mustInclude: ["=== 12"] })).json();
  assert.equal(r.verdict, "FIX"); assert.deepEqual(r.missing, ["=== 12"]);
});
test("per-connection limit: the 6th check from one IPv4 (or one IPv6 /64) is refused before anything is signed", async () => {
  mode = "ok"; let env = makeEnv(); const n = asks;
  for (let i = 0; i < 5; i++) assert.equal((await call(env, { task: T, result: "s.length >= 12" })).status, 200);
  const r = await call(env, { task: T, result: "s.length >= 12" });
  assert.equal(r.status, 429); assert.equal(asks, n + 5);
  env = makeEnv();
  for (let i = 0; i < 5; i++) await call(env, { task: T, result: "x" }, { ip: `2001:db8:1:2:${i}::1` });
  assert.equal((await call(env, { task: T, result: "x" }, { ip: "2001:db8:1:2:ffff::9" })).status, 429, "same /64 shares the limit");
  assert.equal((await call(env, { task: T, result: "x" }, { ip: "2001:db8:1:3::1" })).status, 200);
});
test("global daily cap: once reservations reach it, checks are refused and nothing reaches the node", async () => {
  mode = "ok"; const env = makeEnv({ DAY_CAP_UUSDC: "40000" }); const n = asks;
  assert.equal((await call(env, { task: T, result: "a" }, { ip: "198.51.100.1" })).status, 200);
  assert.equal((await call(env, { task: T, result: "b" }, { ip: "198.51.100.2" })).status, 200);   // spent 10000 + reserve 20000 fits
  assert.equal((await call(env, { task: T, result: "c" }, { ip: "198.51.100.3" })).status, 200);   // spent 20000 + reserve 20000 = 40000 fits; then 30000 + 20000 does not
  const r = await call(env, { task: T, result: "d" }, { ip: "198.51.100.4" });
  assert.equal(r.status, 429); assert.match((await r.json()).error, /budget/);
  assert.equal(asks, n + 3);
});
test("escrow used up: HOLD (fail closed), and the service stops for the day", async () => {
  mode = "empty"; const env = makeEnv();
  const r = await (await call(env, { task: T, result: "s.length >= 12" })).json();
  assert.equal(r.verdict, "HOLD"); assert.match(r.reasons.join(" "), /used up/); assert.equal(r.cost_usd, 0);
  mode = "ok";
  assert.equal((await call(env, { task: T, result: "s.length >= 12" }, { ip: "192.0.2.9" })).status, 429);
});
test("a signed request that fails counts as spent (issue #228); both failing -> HOLD", async () => {
  mode = "fail"; const env = makeEnv();
  const r = await (await call(env, { task: T, result: "s.length >= 12" })).json();
  assert.equal(r.verdict, "HOLD"); assert.equal(r.cost_usd, 0.02); assert.equal(r.budget_left_usd, 0.18);
  mode = "ok";
});
test("refused before any spend: cross-origin, bad input, too long, no key; the page is served with a CSP", async () => {
  const env = makeEnv(); const n = asks;
  assert.equal((await call(env, { task: T, result: "x" }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await call(env, { task: T })).status, 400);
  assert.equal((await call(env, { task: T, result: "x".repeat(2000) })).status, 400);
  assert.equal((await call(env, { task: T, result: "x", mustInclude: ["a", "b", "c", "d", "e", "f"] })).status, 400);
  assert.equal((await call(makeEnv({ DONECHECK_PAYER_KEY: "" }), { task: T, result: "x" })).status, 503);
  assert.equal(asks, n);
  const p = await worker.fetch(new Request("https://donecheck.example/"), env, {});
  assert.equal(p.status, 200); assert.match(p.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.match(await p.text(), /Done-check/);
  assert.equal(parseInput({ task: " ", result: "x" }).error, "task and result are both required");
  assert.notEqual(await clientKey("1.2.3.4", "2026-11-23"), await clientKey("1.2.3.4", "2026-11-24"));
});

test("review fixes: a node's non-template message or foreign payee is never signed; a bad receipt can't lower the booked spend", async () => {
  for (const m of ["evilmsg", "evilpayee"]) {
    mode = m; const env = makeEnv(); const n = asks;
    const r = await (await call(env, { task: T, result: "s.length >= 12" })).json();
    assert.equal(r.verdict, "HOLD", m); assert.equal(r.cost_usd, 0, m); assert.equal(asks, n, `${m}: nothing was sent with a payment`);
  }
  mode = "negreceipt"; const env = makeEnv();
  const r = await (await call(env, { task: T, result: "s.length >= 12" })).json();
  assert.equal(r.cost_usd, 0.01); assert.equal(r.budget_left_usd, 0.19);
  mode = "ok";
});
test("review fixes: compressed and expanded IPv6 forms share one /64 bucket; oversized bodies are refused before reading", async () => {
  const { expandIPv6 } = await import("../hosted/worker.mjs");
  const k = await clientKey("2a01:4f8::1", "d");
  assert.equal(await clientKey("2a01:4f8:0:0::2", "d"), k); assert.equal(await clientKey("2a01:04f8:0000:0000:ffff::9", "d"), k);
  assert.notEqual(await clientKey("2a01:4f8:0:1::1", "d"), k);
  assert.equal(expandIPv6("::ffff:1.2.3.4").join(":"), "0000:0000:0000:0000:0000:ffff:0102:0304");
  assert.equal(expandIPv6("1::2::3"), null);
  const big = await worker.fetch(new Request("https://donecheck.example/api/check", { method: "POST", headers: { "content-type": "application/json", "content-length": "99999" }, body: "{}" }), makeEnv(), {});
  assert.equal(big.status, 413);
});

test("activation counter: /api/stats counts checks, paid judgements and connections per day (no personal data), readable cross-origin", async () => {
  mode = "ok"; const env = makeEnv();
  await call(env, { task: T, result: "s.length >= 12" }, { ip: "198.51.100.10" });
  await call(env, { task: T, result: "s.length > 12" }, { ip: "198.51.100.11" });
  mode = "empty"; await call(env, { task: T, result: "x" }, { ip: "198.51.100.12" }); mode = "ok";
  const r = await worker.fetch(new Request("https://donecheck.example/api/stats"), env, {});
  assert.equal(r.headers.get("access-control-allow-origin"), "*");
  const st = await r.json();
  assert.equal(st.checks, 3); assert.equal(st.judged, 2);
  const day = Object.values(st.days)[0]; assert.equal(day.checks, 3); assert.equal(day.connections, 3);
  assert.doesNotMatch(JSON.stringify(st), /198\.51|s\.length/);
});

test("counter by integration: a fixed allow-list from x-donecheck-client (junk is 'other'), same-origin page is 'web'; shields badge endpoint", async () => {
  assert.equal(viaOf("donecheck-mcp/0.1.0"), "mcp"); assert.equal(viaOf("donecheck-langchain/1.2.3"), "langchain");
  assert.equal(viaOf("donecheck-evil<script>/0.1.0"), "other"); assert.equal(viaOf("donecheck-made-up/0.1.0"), "other");
  assert.equal(viaOf(undefined, true), "web"); assert.equal(viaOf(undefined, false), "other"); assert.equal(viaOf("x".repeat(5000)), "other");
  mode = "ok"; const env = makeEnv();
  await call(env, { task: T, result: "s.length >= 12" }, { ip: "198.51.100.20", via: "donecheck-mcp/0.1.0" });
  await call(env, { task: T, result: "s.length >= 12" }, { ip: "198.51.100.21", via: "donecheck-py/0.1.0" });
  await call(env, { task: T, result: "s.length >= 12" }, { ip: "198.51.100.22", origin: "https://donecheck.example" });
  await call(env, { task: T, result: "s.length >= 12" }, { ip: "198.51.100.23", via: "garbage" });
  const st = await (await worker.fetch(new Request("https://donecheck.example/api/stats"), env, {})).json();
  assert.deepEqual(st.clients, { mcp: 1, py: 1, web: 1, other: 1 }); assert.equal(st.checks, 4);
  const b = await worker.fetch(new Request("https://donecheck.example/api/badge"), env, {});
  assert.equal(b.status, 200); assert.equal(b.headers.get("access-control-allow-origin"), "*"); assert.match(b.headers.get("cache-control"), /max-age=300/);
  assert.deepEqual(await b.json(), { schemaVersion: 1, label: "done-checks run", message: "4 (4 paid judgements)", color: "2ea44f", cacheSeconds: 300 });
  assert.equal(badge({}).message, "0 (0 paid judgements)"); assert.equal(badge({}).color, "lightgrey");
  const fresh = await (await worker.fetch(new Request("https://donecheck.example/api/stats"), makeEnv(), {})).json();
  assert.deepEqual(fresh.clients, {});
});

test("remote MCP (/mcp, Streamable HTTP, stateless): initialize, tools/list, tools/call runs the same capped check; foreign Origin and GET refused", async () => {
  mode = "ok"; const env = makeEnv();
  const rpc = (body, { origin, method = "POST", ip = "198.51.100.40" } = {}) => worker.fetch(new Request("https://donecheck.example/mcp", { method,
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "cf-connecting-ip": ip, ...(origin ? { origin } : {}) },
    ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}) }), env, {});
  const init = await (await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } })).json();
  assert.equal(init.result.serverInfo.name, "donecheck"); assert.equal(init.result.protocolVersion, "2025-06-18");
  assert.equal((await rpc({ jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
  const list = await (await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json();
  assert.equal(list.result.tools[0].name, "done_check");
  const fix = await (await rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "done_check", arguments: { task: T, result: "s.length > 12" } } })).json();
  assert.equal(fix.result.structuredContent.verdict, "FIX"); assert.match(fix.result.content[0].text, /^FIX:[\s\S]*receipt 0x(ef){32}[\s\S]*Do not say done/);
  const sub = await (await rpc({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "done_check", arguments: { task: T, result: "s.length >= 12" } } })).json();
  assert.equal(sub.result.structuredContent.verdict, "SUBMIT");
  const bad = await (await rpc({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "done_check", arguments: { task: "" } } })).json();
  assert.equal(bad.result.isError, true); assert.match(bad.result.content[0].text, /^Input error/);
  // the per-connection limit still applies through MCP: 5 per day (2 used above + 3 more), then HOLD with the reason
  for (let i = 0; i < 3; i++) await rpc({ jsonrpc: "2.0", id: 10 + i, method: "tools/call", params: { name: "done_check", arguments: { task: T, result: "s.length >= 12" } } });
  const capped = await (await rpc({ jsonrpc: "2.0", id: 20, method: "tools/call", params: { name: "done_check", arguments: { task: T, result: "s.length >= 12" } } })).json();
  assert.equal(capped.result.structuredContent.verdict, "HOLD"); assert.match(capped.result.content[0].text, /5 checks/);
  assert.equal((await (await rpc({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "nope" } })).json()).error.code, -32602);
  assert.equal((await (await rpc({ jsonrpc: "2.0", id: 7, method: "resources/list" })).json()).error.code, -32601);
  assert.equal((await rpc("{nope")).status, 400);
  assert.equal((await rpc([{ jsonrpc: "2.0", id: 8, method: "ping" }])).status, 400);
  const foreign = await rpc({ jsonrpc: "2.0", id: 9, method: "tools/list" }, { origin: "https://evil.example" });
  assert.equal(foreign.status, 403); assert.equal(foreign.headers.get("access-control-allow-origin"), null);
  assert.equal((await rpc(null, { method: "GET" })).status, 405);
  const st = await (await worker.fetch(new Request("https://donecheck.example/api/stats"), env, {})).json();
  assert.equal(st.clients["mcp-remote"], 5);
});

test("ledger: each judged check adds one receipt row (no task or result text), shown on /ledger with a node link; junk receipts are dropped", async () => {
  mode = "ok";
  const env = makeEnv();
  const { ledgerRow } = await import("../hosted/worker.mjs");
  const r1 = await (await call(env, { task: T, result: "s.length >= 12" })).json();
  const r2 = await (await call(env, { task: T, result: "s.length > 12" }, { ip: "203.0.113.8" })).json();
  assert.equal(r1.verdict, "SUBMIT"); assert.equal(r2.verdict, "FIX");
  const l = await (await worker.fetch(new Request("https://donecheck.example/api/ledger"), env, {})).json();
  assert.equal(l.rows.length, 2);
  assert.deepEqual(l.rows.map((r) => r.verdict), ["FIX", "SUBMIT"]);   // newest first
  for (const r of l.rows) {
    assert.equal(r.receipt_hash, "0x" + "ef".repeat(32)); assert.equal(r.epoch_id, 41); assert.equal(r.miner_id, "6204"); assert.equal(r.answer_id, "302");
    assert.ok(!JSON.stringify(r).includes("length"), "no task/result text in the ledger");
    assert.deepEqual(Object.keys(r).sort(), ["answer_id", "epoch_id", "intent", "miner_id", "receipt_hash", "ts", "verdict", "via", "who"]);
  }
  const page = await (await worker.fetch(new Request("https://donecheck.example/ledger"), env, {})).text();
  assert.match(page, /\/v1\/blocks\/41\/deliveries\/0x(ef){32}/);
  assert.ok(!page.includes("s.length"));
  // planted junk: never stored
  assert.equal(ledgerRow({ receipt_hash: "<script>", epoch_id: 1, intent: "X_Y_Z", verdict: "SUBMIT" }, "web"), null);
  assert.equal(ledgerRow({ receipt_hash: "0x" + "ab".repeat(32), epoch_id: 1, intent: "bad intent", verdict: "SUBMIT" }, "web"), null);
  assert.equal(ledgerRow({ receipt_hash: "0x" + "ab".repeat(32), epoch_id: 1, intent: "X_Y_Z", verdict: "MAYBE" }, "web"), null);
  // a check that bought no judgement adds no row
  mode = "fail";
  await call(env, { task: T, result: "s.length >= 12" }, { ip: "203.0.113.9" });
  const l2 = await (await worker.fetch(new Request("https://donecheck.example/api/ledger"), env, {})).json();
  assert.equal(l2.rows.length, 2);
  mode = "ok";
});

test("own vs outside: only the OWN_KEY secret marks a check as ours; stats and ledger keep them apart; a wrong key counts as outside", async () => {
  mode = "ok";
  const env = makeEnv({ OWN_KEY: "k-" + "9".repeat(20) });
  await (await call(env, { task: T, result: "s.length >= 12" }, { own: env.OWN_KEY })).json();                       // ours
  await (await call(env, { task: T, result: "s.length >= 12" }, { ip: "203.0.113.9" })).json();                        // outside
  await (await call(env, { task: T, result: "s.length >= 12" }, { ip: "203.0.113.10", own: "guess" })).json();         // spoof -> outside
  const st = await (await worker.fetch(new Request("https://donecheck.example/api/stats"), env, {})).json();
  assert.equal(st.split.own.checks, 1); assert.equal(st.split.outside.checks, 2); assert.equal(st.split.before_split.checks, 0);
  const l = await (await worker.fetch(new Request("https://donecheck.example/api/ledger"), env, {})).json();
  assert.deepEqual(l.rows.map((r) => r.who).sort(), ["ours", "outside", "outside"]);
  const page = await (await worker.fetch(new Request("https://donecheck.example/ledger"), env, {})).text();
  assert.match(page, /<th>who<\/th>/); assert.match(page, />ours</);
  // no OWN_KEY configured: nothing can be marked ours
  const env2 = makeEnv();
  await (await call(env2, { task: T, result: "s.length >= 12" }, { own: "" })).json();
  const st2 = await (await worker.fetch(new Request("https://donecheck.example/api/stats"), env2, {})).json();
  assert.equal(st2.split.own.checks, 0); assert.equal(st2.split.outside.checks, 1);
});

test("ledger page checks receipts on the node server-side, so a reader without JavaScript sees settled / not yet / unreachable; miner column = the node's id, answer id apart", async () => {
  const { ledgerPage, checkReceipts } = await import("../hosted/worker.mjs");
  const h1 = "0x" + "a1".repeat(32), h2 = "0x" + "b2".repeat(32), h3 = "0x" + "c3".repeat(32);
  const rows = [h1, h2, h3].map((h, i) => ({ ts: "2026-11-29T10:00:00Z", verdict: "SUBMIT", via: "web", who: "outside", miner_id: "302", epoch_id: 70 + i, receipt_hash: h }));
  const fake = async (url) => {
    if (url.includes(h1)) return new Response(JSON.stringify({ delivery: { receipt_hash: h1, miner_id: 4877 } }), { status: 200 });
    if (url.includes(h2)) return new Response(JSON.stringify({ error: "no block recorded" }), { status: 404 });
    throw new Error("down");
  };
  const checked = await checkReceipts(rows, "https://node.example", fake);
  assert.deepEqual(checked, { [h1]: "settled, miner 4877", [h2]: "not yet in a block", [h3]: "node unreachable" });
  const page = ledgerPage(rows, "https://node.example", checked, "2026-11-29T12:00:00Z");
  assert.match(page, /settled, miner 4877/); assert.match(page, /not yet in a block/); assert.ok(!page.includes(">not checked<"));
  assert.match(page, /checked on the node by this server when the page was built \(2026-11-29 12:00 UTC\)/);
  // miner column = the node's Miner id (signed receipt / epoch block); the answer body's id apart; old rows show their stored id as answer id
  {
  const { ledgerRow } = await import("../hosted/worker.mjs");
  // a new check stores both ids
  mode = "ok";
  const env = makeEnv();
  const r = await (await call(env, { task: T, result: "s.length >= 12" }, { ip: "203.0.113.21" })).json();
  assert.equal(r.receipt.miner_id, "6204");
  // a receipt without a miner falls back to the answer body's id (never empty when one exists)
  mode = "nominer";
  const env2 = makeEnv();
  const r2 = await (await call(env2, { task: T, result: "s.length >= 12" }, { ip: "203.0.113.22" })).json();
  assert.equal(r2.receipt.miner_id, "302");
  mode = "ok";
  const hN = "0x" + "d4".repeat(32), hO = "0x" + "e5".repeat(32), hP = "0x" + "f6".repeat(32);
  const newRow = { ...ledgerRow({ receipt_hash: hN, epoch_id: 90, intent: "X_Y_Z", verdict: "FIX", miner_id: "6204", answer_id: "302" }, "web"), ts: "2026-12-04T10:00:00Z" };
  const oldRow = { ts: "2026-11-30T10:00:00Z", verdict: "FIX", intent: "X_Y_Z", via: "web", who: "outside", miner_id: "302", epoch_id: 88, receipt_hash: hO };
  const pendRow = { ts: "2026-11-30T11:00:00Z", verdict: "FIX", intent: "X_Y_Z", via: "web", who: "outside", miner_id: "7442", epoch_id: 89, receipt_hash: hP };
  const page2 = ledgerPage([newRow, oldRow, pendRow], "https://node.example", { [hN]: "settled, miner 6204", [hO]: "settled, miner 6204", [hP]: "not yet in a block" });
  const cells = (h) => { const tr = page2.split("<tr>").find((t) => t.includes(h.slice(0, 10))); return [...tr.matchAll(/<td[^>]*>([^<]*)</g)].map((m) => m[1]); };
  assert.deepEqual(cells(hN).slice(4, 6), ["6204", "302"]);
  assert.deepEqual(cells(hO).slice(4, 6), ["6204", "302"]);   // old row: the node's id from the check; the stored id is the answer id
  assert.deepEqual(cells(hP).slice(4, 6), ["", "7442"]);      // positive control: an old row the node has not confirmed never shows its answer id as the Miner
  assert.match(page2, /<th>miner \(node\)<\/th><th>answer id<\/th>/);
  assert.match(page2, /Two ids per answer/);
  }
});

test("an own check through /mcp counts as ours (the x-donecheck-own header is passed to the inner check); without it, outside", async () => {
  mode = "ok";
  const env = makeEnv({ OWN_KEY: "k-" + "7".repeat(20) });
  const mcpCall = (own, ip) => worker.fetch(new Request("https://donecheck.example/mcp", { method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "cf-connecting-ip": ip, ...(own ? { "x-donecheck-own": own } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "done_check", arguments: { task: T, result: "s.length >= 12" } } }) }), env, {});
  await (await mcpCall(env.OWN_KEY, "203.0.113.21")).text();
  await (await mcpCall(null, "203.0.113.22")).text();
  const st = await (await worker.fetch(new Request("https://donecheck.example/api/stats"), env, {})).json();
  assert.equal(st.split.own.checks, 1); assert.equal(st.split.outside.checks, 1);
});

