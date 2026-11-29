// Mission 09, route 3 "Two assistants settle a task": a controlled two-agent task exchange that buys a quality check from Telegraph
// Miners and settles on testnet only when the check passes.
//   Agent A (this process, the client) offers a priced task to agent B (examples/task-swap-worker.mjs, its own process and key).
//   B delivers. A buys the done-check (TASK_EXECUTION_QUALITY via Telegraph, confirm mode). FIX -> A sends the reason, B redoes once.
//   SUBMIT -> A signs an EIP-3009 ReceiveWithAuthorization for the agreed price in Telegraph test USDC whose nonce commits to the check
//   receipts (keccak256 of the receipt hashes); B checks it and redeems it on Ethereum Sepolia. HOLD -> no payment, a human looks.
// Limits A enforces: price cap per task, at most 2 checks per task, the day cap of the check itself, and NO payment without --pay
// (explicit permission for the external effect).
// Live (testnet):  SWAP_A_KEY=0x.. SWAP_B_KEY=0x.. TELEGRAPH_PAYER_KEY=0x.. GG_LEDGER=swap.jsonl node examples/task-swap.mjs --pay
//   A's wallet needs Telegraph test USDC (public mint, see fund-escrow.mjs); B's needs a little Sepolia ETH to redeem.
// Offline (fake node, no chain, no funds):  node examples/task-swap.mjs --offline [--pay]
// Writes one JSON line per task to SWAP_OUT (default swap-run.jsonl). Exit 0 only if every task ends as expected.
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { privateKeyToAccount } from "viem/accounts";
import { appendFileSync } from "node:fs";
import { challengeMessage } from "../src/escrowmsg.mjs";
import { SWAP_DOMAIN, AUTH_TYPES, receiptNonce } from "../src/swap.mjs";

const offline = process.argv.includes("--offline");
const pay = process.argv.includes("--pay");
const MAX_PRICE = BigInt(process.env.SWAP_MAX_PRICE_UUSDC || 50000); // A pays at most $0.05 test USDC per task
const PRICE = BigInt(process.env.SWAP_PRICE_UUSDC || 30000);         // A's offer: $0.03
const OUT = process.env.SWAP_OUT || "swap-run.jsonl";
const TASKS = [
  { task: "Export these invoices to CSV with columns invoice,amount and a final row 'total' with the sum: INV-1 120.00, INV-2 80.50, INV-3 19.50.",
    expect: "FIX then SUBMIT, paid" },
  { task: "Convert these temperatures to Celsius, one per line as '<F>F = <C>C' with one decimal: 212F, 32F, 98.6F.", expect: "SUBMIT, paid" },
  { task: "Translate this contract clause into legally binding Japanese.", expect: "refused by B, nothing paid", price: 30000n },
  { task: "Export these invoices to CSV with columns invoice,amount and a final row 'total' with the sum: INV-7 5.00, INV-8 7.25.",
    expect: "offer below B's minimum, nothing bought or paid", price: 10000n },
];

let fake;
if (offline) {
  // Fake Telegraph node (same as fix-loop.mjs): checks a CSV's total against its rows; anything else that looks complete passes.
  fake = http.createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
    const { intent, params, max_budget_usdc } = JSON.parse(b); const price = Number(max_budget_usdc || 10000);
    res.setHeader("content-type", "application/json");
    if (!req.headers["x-payment"]) { res.writeHead(402); return res.end(JSON.stringify({ accepts: [{ scheme: "escrow", network: "eip155:11155111", payTo: "0x72a70e949362670bf8bcead24efc5b8f950aa08b", amount: String(price), extra: { message: challengeMessage(price, undefined, undefined, (req.url.match(/\/ask\/(\d+)$/) || [])[1]) } }] })); }
    const out = String(params.result ?? params.output ?? "");
    let ok = out.split("\n").length >= 3, why = "complete";
    const rows = (out.match(/^INV-\d+,([\d.]+)$/gm) || []).reduce((s, r) => s + Number(r.split(",")[1]), 0);
    const tot = (out.match(/^total,([\d.]+)$/m) || [])[1];
    if (tot !== undefined && Math.abs(rows - Number(tot)) >= 0.005) { ok = false; why = `the total row says ${tot} but the amounts sum to ${rows.toFixed(2)}`; }
    res.writeHead(200, { "X-TELEGRAPH-RECEIPT": Buffer.from(JSON.stringify({ receipt_hash: "0x" + [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, "0")).join(""), amount_uusdc: 10000, intent, epoch_id: 0 })).toString("base64") });
    res.end(JSON.stringify({ miner_id: "fake", cost_usd: 0.01, result: ok ? { verdict: "satisfies", score: 9, reason: why } : { verdict: "fails", score: 2, reason: why } }));
  }); });
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  const k = (n) => "0x" + n.repeat(32);
  Object.assign(process.env, { TELEGRAPH_NODE: `http://127.0.0.1:${fake.address().port}`, TELEGRAPH_PAYER_KEY: k("11"), SWAP_A_KEY: k("22"), SWAP_B_KEY: k("33"),
    GG_LEDGER: path.join(os.tmpdir(), `gg-swap-${process.pid}.jsonl`), GG_RAIL: "escrow", GG_REUSE: "0" });
}
for (const v of ["SWAP_A_KEY", "SWAP_B_KEY", "TELEGRAPH_PAYER_KEY"]) if (!/^0x[0-9a-fA-F]{64}$/.test(process.env[v] || "")) { console.error(`set ${v} (testnet-only key)`); process.exit(2); }
const A = privateKeyToAccount(process.env.SWAP_A_KEY);
const { deliverCheck } = await import("../src/guards.mjs");

// Start agent B as its own process with ONLY its key (A's and the check payer's keys are not passed).
const env = { PATH: process.env.PATH, SWAP_B_KEY: process.env.SWAP_B_KEY, SWAP_LIVE: offline ? "0" : "1", SEPOLIA_RPC: process.env.SEPOLIA_RPC || "" };
if (!env.SEPOLIA_RPC) delete env.SEPOLIA_RPC;
const worker = spawn(process.execPath, [new URL("./task-swap-worker.mjs", import.meta.url).pathname], { env, stdio: ["ignore", "pipe", "inherit"] });
process.on("exit", () => worker.kill());
const hello = await new Promise((ok, no) => { worker.stdout.once("data", (d) => ok(JSON.parse(String(d)))); worker.once("exit", (c) => no(new Error(`worker exited ${c}`))); });
const B = (route, body) => fetch(`http://127.0.0.1:${hello.port}${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
console.log(`agent A (client) ${A.address}\nagent B (worker) ${hello.worker}  ${offline ? "OFFLINE: fake node, no chain" : "LIVE: Telegraph devnode + Ethereum Sepolia"}${pay ? "" : "  (no --pay: A will not sign any payment)"}\n`);

async function swap({ task, price = PRICE }) {
  const rec = { task, price_uusdc: String(price), checks: [], paid: false };
  if (price > MAX_PRICE) return { ...rec, outcome: "over A's price cap: not offered" };
  const offer = await B("/offer", { task, price_uusdc: String(price), client: A.address });
  if (!offer.accept) return { ...rec, outcome: `B declined: ${offer.reason}` };
  rec.job = offer.job; rec.worker = offer.worker;
  let got = await B("/deliver", { job: offer.job });
  if (got.refused) return { ...rec, outcome: `B refused: ${got.refused}` };
  for (let n = 1; n <= 2; n++) {
    const d = await deliverCheck({ task, result: got.result, name: `task-swap/${offer.job}/attempt-${n}` });
    rec.checks.push({ attempt: n, result: got.result, verdict: d.verdict, reasons: d.reasons, receipts: d.receipts, cost_usd: d.cost_usd });
    console.log(`  check ${n}: ${d.verdict}  $${Number(d.cost_usd).toFixed(2)}  ${d.reasons.join(" | ").slice(0, 140)}`);
    if (d.verdict === "SUBMIT") {
      if (!pay) return { ...rec, outcome: "SUBMIT; payment NOT signed (no --pay permission)" };
      const now = Math.floor(Date.now() / 1000);
      const message = { from: A.address, to: offer.worker, value: price, validAfter: BigInt(now - 60), validBefore: BigInt(now + 3600), nonce: receiptNonce(d.receipts) };
      const signature = await A.signTypedData({ domain: SWAP_DOMAIN, types: AUTH_TYPES, primaryType: "ReceiveWithAuthorization", message });
      const j = (o) => JSON.parse(JSON.stringify(o, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
      const res = await B("/pay", { job: offer.job, authorization: { message: j(message), signature, receipts: d.receipts } });
      rec.payment = { nonce: message.nonce, receipts: d.receipts, ...res };
      rec.paid = !!res.paid;
      return { ...rec, outcome: res.paid ? `SUBMIT; B redeemed the payment (${res.tx})` : res.checked ? "SUBMIT; payment authorization signed and checked by B (offline, not redeemed)" : `SUBMIT; payment refused by B: ${(res.problems || [res.error]).join("; ")}` };
    }
    if (d.verdict !== "FIX" || n === 2) return { ...rec, outcome: `${d.verdict} after ${n} check(s): no payment, a human looks` };
    got = await B("/redo", { job: offer.job, reason: d.reasons.join(" | ") });
    if (got.refused) return { ...rec, outcome: `B refused the redo: ${got.refused}` };
  }
}

let spent = 0, ok = true;
for (const t of TASKS) {
  console.log(`task: ${t.task}\n  expected: ${t.expect}`);
  const r = await swap(t);
  spent += r.checks.reduce((s, c) => s + Number(c.cost_usd || 0), 0);
  console.log(`  outcome: ${r.outcome}\n`);
  appendFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), offline, ...r, expected: t.expect }) + "\n");
  const want = t.expect.startsWith("FIX") ? r.checks.map((c) => c.verdict).join(">") === "FIX>SUBMIT" : t.expect.startsWith("SUBMIT") ? r.checks.at(-1)?.verdict === "SUBMIT" : !r.paid && r.checks.length === 0;
  if (!want) { ok = false; console.log("  (not the expected path: recorded as is)\n"); }
}
console.log(`checks bought: $${spent.toFixed(2)} test USDC; results: ${OUT}`);
worker.kill(); fake?.close(); process.exitCode = ok ? 0 : 1;
