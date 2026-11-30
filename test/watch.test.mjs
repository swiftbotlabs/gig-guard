// Use case #21 watch cycle: discovery from the live catalogue shape, authorised budget, verification against free sources,
// significance and notifications. No network: every source is injected.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cycle, discover, fillParams } from "../src/watch.mjs";

const catalogue = [
  { intent_name: "CRYPTO_PRICE_USD", family: "CRYPTO_PRICE", miner_count: 62, canonical: true },
  { intent_name: "CRYPTO_PRICE_OLD", family: "CRYPTO_PRICE", miner_count: 3, canonical: true },
  { intent_name: "WALLET_BALANCE_CHECK_GENERAL", family: "WALLET_BALANCE_CHECK", miner_count: 26 },
  { intent_name: "NEWS_SEARCH_GENERAL", family: "NEWS_SEARCH", miner_count: 22 },
];
const schemas = {
  CRYPTO_PRICE_USD: [{ name: "symbol", required: true }],
  WALLET_BALANCE_CHECK_GENERAL: [{ name: "address", required: true }, { name: "chain", required: true }, { name: "token" }],
  NEWS_SEARCH_GENERAL: [{ name: "query", required: true }],
};
const fakeFetch = async (url) => ({ json: async () => (url.endsWith("/intents") ? catalogue : { request: { params: schemas[url.split("/").pop()] } }) });
const mk = (answers) => { const calls = []; return { calls, askImpl: async (intent, params) => { calls.push({ intent, params }); const a = answers(intent, params); return { result: a, cost_usd: 0.01, miner_id: "302", receipt: { receipt_hash: "0x" + String(calls.length).padStart(64, "0"), epoch_id: 90 } }; } }; };
const cfg = { assets: ["ETH"], wallets: [{ label: "treasury", address: "0xabc", chain: "ethereum", token: "USDC" }], thresholds: { pricePct: 3 }, budget: { perCycleUusdc: 50000, perDayUusdc: 300000 } };

test("discovery picks the live Intent with the most Miners per need and reads its params", async () => {
  const d = await discover(fakeFetch);
  assert.equal(d.price.intent, "CRYPTO_PRICE_USD"); assert.equal(d.price.miners, 62);
  assert.deepEqual(d.balance.params.map((p) => p.name), ["address", "chain", "token"]);
  assert.throws(() => fillParams(d.balance, { chain: "ethereum" }), /required param "address"/);
});
test("first cycle: verified values, nothing significant; second cycle: a 5% move is verified, explained with news, and notified", async () => {
  const a = mk((intent) => (intent === "CRYPTO_PRICE_USD" ? { price_usd: 3000 } : intent.startsWith("WALLET") ? { balance: "1000" } : { articles: [{ title: "ETH rallies" }] }));
  const opts = { fetchImpl: fakeFetch, askImpl: a.askImpl, spot: async () => 3000, chainRead: async () => ({ balance: 1000, source: "ethereum RPC" }) };
  const r1 = await cycle(cfg, {}, opts);
  assert.equal(r1.verified.length, 2); assert.equal(r1.significant.length, 0); assert.equal(r1.notifications.length, 0);
  const b = mk((intent) => (intent === "CRYPTO_PRICE_USD" ? { price_usd: 3150 } : intent.startsWith("WALLET") ? { balance: "1000" } : { articles: [{ title: "ETH rallies" }] }));
  const r2 = await cycle(cfg, r1.state, { ...opts, askImpl: b.askImpl, spot: async () => 3148 });
  assert.equal(r2.significant.length, 1); assert.equal(r2.significant[0].pct, 5);
  assert.ok(b.calls.some((c) => c.intent === "NEWS_SEARCH_GENERAL"), "news bought for context");
  assert.match(r2.notifications[0], /ETH moved \+5% .* verified against a public spot price/);
  assert.equal(r2.spent_uusdc, 30000);
});
test("a paid price that disagrees with the public spot is rejected (no alert, no state change); the chain wins on balances", async () => {
  const a = mk((intent) => (intent === "CRYPTO_PRICE_USD" ? { price_usd: 9999 } : { balance: "5" }));
  const r = await cycle(cfg, { prices: { ETH: 3000 }, balances: { treasury: 1000 } }, { fetchImpl: fakeFetch, askImpl: a.askImpl, spot: async () => 3000, chainRead: async () => ({ balance: 1000, source: "rpc" }) });
  assert.ok(r.rejected.some((x) => /price:ETH/.test(x.label)));
  assert.ok(r.rejected.some((x) => /the chain wins/.test(x.why)));
  assert.equal(r.state.prices.ETH, 3000); assert.equal(r.state.balances.treasury, 1000); assert.equal(r.significant.length, 0);
});
test("the authorised budget stops buying: per cycle and per day; nothing is bought past it", async () => {
  const a = mk(() => ({ price_usd: 3000 }));
  const r = await cycle({ ...cfg, assets: ["ETH", "BTC", "SOL"], wallets: [], budget: { perCycleUusdc: 20000, perDayUusdc: 300000 } }, {}, { fetchImpl: fakeFetch, askImpl: a.askImpl, spot: async () => 3000, chainRead: async () => null });
  assert.equal(a.calls.length, 2); assert.ok(r.skipped.some((s) => /authorised budget/.test(s.reason)));
  const b = mk(() => ({ price_usd: 3000 }));
  const today = new Date().toISOString().slice(0, 10);
  const r2 = await cycle({ ...cfg, wallets: [] }, { day: today, daySpent: 295000 }, { fetchImpl: fakeFetch, askImpl: b.askImpl, spot: async () => 3000, chainRead: async () => null });
  assert.equal(b.calls.length, 0); assert.ok(r2.skipped.some((s) => /budget/.test(s.reason)));
});
