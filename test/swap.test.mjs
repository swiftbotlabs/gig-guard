// Two-agent task swap: the worker (agent B) redeems a payment only if it is exactly what was agreed and commits to the check receipts.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { privateKeyToAccount } from "viem/accounts";
import { SWAP_DOMAIN, AUTH_TYPES, receiptNonce } from "../src/swap.mjs";

const A = privateKeyToAccount("0x" + "22".repeat(32)), OTHER = privateKeyToAccount("0x" + "44".repeat(32));
let w, port;
const B = (route, body) => fetch(`http://127.0.0.1:${port}${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
before(async () => {
  w = spawn(process.execPath, [new URL("../examples/task-swap-worker.mjs", import.meta.url).pathname], { env: { PATH: process.env.PATH, SWAP_B_KEY: "0x" + "33".repeat(32), SWAP_LIVE: "0" }, stdio: ["ignore", "pipe", "inherit"] });
  port = (await new Promise((ok) => w.stdout.once("data", (d) => ok(JSON.parse(String(d)))))).port;
});
after(() => w.kill());

const RECEIPTS = ["0x" + "ab".repeat(32), "0x" + "cd".repeat(32)];
async function job() { const o = await B("/offer", { task: "Convert 212F to Celsius as '<F>F = <C>C'.", price_uusdc: "30000", client: A.address }); assert.equal(o.accept, true); return o; }
async function auth(o, { signer = A, value = 30000n, nonce = receiptNonce(RECEIPTS), receipts = RECEIPTS, to = o.worker, validBefore } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const message = { from: A.address, to, value, validAfter: BigInt(now - 60), validBefore: BigInt(validBefore ?? now + 600), nonce };
  const signature = await signer.signTypedData({ domain: SWAP_DOMAIN, types: AUTH_TYPES, primaryType: "ReceiveWithAuthorization", message });
  return { message: JSON.parse(JSON.stringify(message, (_, v) => (typeof v === "bigint" ? v.toString() : v))), signature, receipts };
}

test("a correct authorization is accepted (offline: checked, not redeemed)", async () => {
  const o = await job(); const r = await B("/pay", { job: o.job, authorization: await auth(o) });
  assert.equal(r.checked, true); assert.equal(r.problems, undefined);
});
test("wrong amount, wrong payee, wrong signer, stale or receipt-less authorizations are refused", async () => {
  const o = await job();
  const cases = [[{ value: 29999n }, /value/], [{ to: OTHER.address }, /payee/], [{ signer: OTHER }, /bad signature/], [{ validBefore: 1 }, /not valid now/],
    [{ receipts: [RECEIPTS[0]] }, /nonce does not commit/], [{ receipts: [] }, /nonce does not commit/]];
  for (const [opts, re] of cases) { const r = await B("/pay", { job: o.job, authorization: await auth(o, opts) }); assert.match((r.problems || []).join(";"), re, JSON.stringify(opts, (_, v) => (typeof v === "bigint" ? String(v) : v))); }
});
test("offers below the worker's minimum are declined; one redo per job", async () => {
  assert.equal((await B("/offer", { task: "x", price_uusdc: "10000", client: A.address })).accept, false);
  const o = await job(); await B("/deliver", { job: o.job }); await B("/redo", { job: o.job, reason: "r" });
  assert.match((await B("/redo", { job: o.job, reason: "r" })).refused, /one redo/);
});
