#!/usr/bin/env node
// Buy one done-check on the paid route (POST /x402/check): x402 v2, scheme "exact", USDC on Base mainnet.
// Dry by default: prints the 402 payment requirements and stops. With --pay it signs ONE EIP-3009 authorization for exactly the
// advertised requirements, and only if they match what you pass on the command line (payTo, amount, asset, network); then it
// retries with PAYMENT-SIGNATURE and prints the verdict and the Base settle tx. The key comes from env BUYER_KEY and is never printed.
// Gasless for the buyer: the facilitator submits the transfer. If the check cannot be judged, the payment is not settled.
//
//   node examples/x402-buy.mjs --pay-to 0x... [--url https://donecheck.swiftbotlab.workers.dev/x402/check] \
//        [--task "..."] [--result "..."] [--amount 10000] [--pay]
//   BUYER_KEY=0x... node examples/x402-buy.mjs --fetch-result <nonce>   # a result kept after a late settlement (signs the nonce)
import { privateKeyToAccount } from "viem/accounts";
import { getAddress } from "viem";

const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const args = process.argv.slice(2), flag = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && i + 1 < args.length ? args[i + 1] : d; };
const opt = {
  url: flag("url", "https://donecheck.swiftbotlab.workers.dev/x402/check"),
  payTo: flag("pay-to", ""), amount: flag("amount", "10000"), asset: flag("asset", USDC_BASE), network: flag("network", "eip155:8453"),
  task: flag("task", "Write a one-line JavaScript expression that is true when the string s has at least 12 characters."),
  result: flag("result", "s.length >= 12"), pay: args.includes("--pay"),
};
// Server text is untrusted: strip control and bidi characters before it reaches the terminal.
const clean = (x) => String(x ?? "").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, "").slice(0, 2000);
const die = (m) => { console.error(`x402-buy: ${clean(m)}`); process.exit(1); };
const b64 = (o) => Buffer.from(JSON.stringify(o), "utf8").toString("base64");
const unb64 = (s) => JSON.parse(Buffer.from(s, "base64").toString("utf8"));
if (!/^https:\/\//.test(opt.url) && !/^http:\/\/127\.0\.0\.1:\d+\//.test(opt.url)) die("--url must be https (or http://127.0.0.1 for a local test)");
if (!/^\d{1,9}$/.test(opt.amount) || Number(opt.amount) > 1000000) die("--amount: base units, at most 1000000 ($1)");
const body = JSON.stringify({ task: opt.task, result: opt.result });
const post = (headers = {}) => fetch(opt.url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body, signal: AbortSignal.timeout(90000) });

// A result the server kept because the settlement was confirmed only after it answered: prove you are the payer by signing the nonce.
const fr = flag("fetch-result", "");
if (fr) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(fr)) die("--fetch-result <nonce> (0x + 64 hex)");
  const key = process.env.BUYER_KEY || "";
  if (!/^0x[0-9a-fA-F]{64}$/.test(key)) die("set BUYER_KEY (the paying key) in the environment; it is never printed");
  const n = fr.toLowerCase(), sig = await privateKeyToAccount(key).signMessage({ message: `donecheck x402 result ${n}` });
  const r = await fetch(new URL(`/x402/result/${n}`, opt.url), { headers: { "X-RESULT-SIGNATURE": sig }, signal: AbortSignal.timeout(30000) });
  const j = await r.json().catch(() => ({}));
  if (r.status !== 200) die(`HTTP ${r.status}: ${j.error || ""}`);
  console.log(`verdict: ${clean(j.verdict)}  ${clean((j.reasons || []).join(" | "))}`);
  if (/^0x[0-9a-fA-F]{64}$/.test(String(j.payment?.tx))) console.log(`settled on Base: https://basescan.org/tx/${j.payment.tx}`);
  process.exit(0);
}
const first = await post();
if (first.status !== 402) die(`expected 402, got HTTP ${first.status}: ${(await first.text()).slice(0, 300)}`);
const h = first.headers.get("payment-required");
if (!h) die("402 without a PAYMENT-REQUIRED header");
const pr = unb64(h);
if (pr.x402Version !== 2 || !Array.isArray(pr.accepts)) die("not an x402 v2 payment request");
console.log("402 payment requirements:");
console.log(clean(JSON.stringify(pr.accepts, null, 2)));

const want = { scheme: "exact", network: opt.network, asset: opt.asset.toLowerCase(), amount: opt.amount, payTo: opt.payTo.toLowerCase() };
const req = pr.accepts.find((a) => a && a.scheme === "exact" && a.network === want.network);
if (!opt.pay) { console.log("\nDry run: nothing signed. Add --pay-to <the seller's address> and --pay to buy one check."); process.exit(0); }
if (!/^0x[0-9a-fA-F]{40}$/.test(opt.payTo)) die("--pay-to <address> is required with --pay (the seller's address you expect to pay)");
if (!req) die(`no "exact" option on ${want.network}`);
for (const k of ["asset", "amount", "payTo"]) if (String(req[k]).toLowerCase() !== String(want[k])) die(`refusing to sign: ${k} is ${req[k]}, expected ${want[k]}`);
if (!(req.maxTimeoutSeconds > 0 && req.maxTimeoutSeconds <= 600)) die("refusing to sign: maxTimeoutSeconds out of range");
if (!req.extra?.name || !req.extra?.version) die("refusing to sign: no EIP-712 domain (extra.name / extra.version)");
const chainId = Number(/^eip155:(\d+)$/.exec(req.network)?.[1]);
if (!chainId) die("not an EVM network");

const key = process.env.BUYER_KEY || "";
if (!/^0x[0-9a-fA-F]{64}$/.test(key)) die("set BUYER_KEY (0x + 64 hex) in the environment; it is never printed");
const account = privateKeyToAccount(key);
const now = Math.floor(Date.now() / 1000);
const authorization = { from: account.address, to: getAddress(req.payTo), value: req.amount, validAfter: "0", validBefore: String(now + req.maxTimeoutSeconds),
  nonce: "0x" + Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex") };
const signature = await account.signTypedData({
  domain: { name: req.extra.name, version: req.extra.version, chainId, verifyingContract: getAddress(req.asset) },
  types: { TransferWithAuthorization: [{ name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" }] },
  primaryType: "TransferWithAuthorization",
  message: { ...authorization, value: BigInt(authorization.value), validAfter: 0n, validBefore: BigInt(authorization.validBefore) } });
const payload = { x402Version: 2, resource: pr.resource, accepted: req, payload: { authorization, signature } };
console.log(`\nSigned one authorization: ${Number(req.amount) / 1e6} USDC to ${req.payTo} on ${req.network}, valid ${req.maxTimeoutSeconds} s. Sending...`);

const paid = await post({ "PAYMENT-SIGNATURE": b64(payload) });
const out = await paid.json().catch(() => ({}));
const settle = paid.headers.get("payment-response");
const until = new Date(Number(authorization.validBefore) * 1000).toISOString();
if (paid.status !== 200) die(`HTTP ${paid.status}: ${out.error || JSON.stringify(out).slice(0, 300)}\nThe authorization you signed can be used until ${until}. If your USDC balance on Base is unchanged after that, you were not charged.`
  + (out.result_url ? `\nIf it does settle, fetch the result later with: node examples/x402-buy.mjs --url ${opt.url} --fetch-result ${authorization.nonce}` : ""));
console.log(`verdict: ${clean(out.verdict)}  ${clean((out.reasons || []).join(" | "))}`);
if (out.receipt) console.log(`Telegraph receipt: ${clean(out.receipt.receipt_hash)} (epoch ${clean(out.receipt.epoch_id)})`);
let tx = null; try { tx = settle ? unb64(settle).transaction : out.payment?.tx; } catch {}
if (!/^0x[0-9a-fA-F]{64}$/.test(String(tx))) die(`HTTP 200 but no valid settlement tx in the answer. The authorization can be used until ${until}; check your USDC balance on Base.`);
console.log(`settled on ${req.network}: tx ${tx}  https://basescan.org/tx/${tx}`);
