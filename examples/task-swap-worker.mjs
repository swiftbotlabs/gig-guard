// Agent B in the two-agent task swap (examples/task-swap.mjs starts it as its own process, with ONLY its own key).
// B sells small data tasks for test USDC. It accepts an offer at or above its minimum price, delivers, redoes once when the client
// sends a reason, and takes payment only as an EIP-3009 authorization whose nonce commits to the Telegraph check receipts.
// B checks the authorization itself before redeeming it: signer = the client that made the offer, to = B, value = the agreed price,
// nonce = keccak256(receipts joined by ","), still valid. Live: B redeems it on Ethereum Sepolia with receiveWithAuthorization (only the
// payee can redeem). Offline: B checks the signature and stops (no chain).
// The work itself is deliberately simple and deterministic ("controlled" exchange): the first CSV draft has a planted wrong total.
import http from "node:http";
import { createPublicClient, createWalletClient, http as viemHttp, parseAbi, verifyTypedData } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { SWAP_USDC as USDC, SWAP_DOMAIN as DOMAIN, AUTH_TYPES, receiptNonce } from "../src/swap.mjs";

const MIN_PRICE = BigInt(process.env.SWAP_B_MIN_UUSDC || 20000); // B's floor: $0.02 test USDC
const live = process.env.SWAP_LIVE === "1";
const key = process.env.SWAP_B_KEY;
if (!/^0x[0-9a-fA-F]{64}$/.test(key || "")) { console.error("worker: SWAP_B_KEY (testnet-only key) is required"); process.exit(2); }
const me = privateKeyToAccount(key);
const RPC = process.env.SEPOLIA_RPC || "https://ethereum-sepolia-rpc.publicnode.com";
const jobs = new Map();

// The work. CSV export: draft 1 drops the last invoice from the total (planted defect); a redo recomputes it from the task.
function work(task, attempt) {
  const inv = [...task.matchAll(/(INV-\d+) (\d+(?:\.\d+)?)/g)];
  if (inv.length) {
    const sum = inv.slice(0, attempt === 1 ? -1 : undefined).reduce((s, m) => s + Number(m[2]), 0);
    return ["invoice,amount", ...inv.map((m) => `${m[1]},${Number(m[2]).toFixed(2)}`), `total,${sum.toFixed(2)}`].join("\n");
  }
  const temps = [...task.matchAll(/(-?\d+(?:\.\d+)?)F/g)];
  if (temps.length) return temps.map((m) => `${m[1]}F = ${((Number(m[1]) - 32) * 5 / 9).toFixed(1)}C`).join("\n");
  return null;
}

async function redeem(job, auth) {
  const a = auth.message, value = BigInt(a.value), now = BigInt(Math.floor(Date.now() / 1000));
  const problems = [];
  if (a.from.toLowerCase() !== job.client.toLowerCase()) problems.push("signer is not the client that made the offer");
  if (a.to.toLowerCase() !== me.address.toLowerCase()) problems.push("payee is not this worker");
  if (value !== job.price) problems.push(`value ${value} is not the agreed ${job.price}`);
  if (!(BigInt(a.validAfter) <= now && now < BigInt(a.validBefore))) problems.push("authorization not valid now");
  let want; try { want = receiptNonce(auth.receipts); } catch { want = null; }
  if (a.nonce !== want) problems.push("nonce does not commit to the receipts shown");
  const msg = { from: a.from, to: a.to, value, validAfter: BigInt(a.validAfter), validBefore: BigInt(a.validBefore), nonce: a.nonce };
  const sigOk = await verifyTypedData({ address: a.from, domain: DOMAIN, types: AUTH_TYPES, primaryType: "ReceiveWithAuthorization", message: msg, signature: auth.signature }).catch(() => false);
  if (!sigOk) problems.push("bad signature");
  if (problems.length) return { paid: false, problems };
  if (!live) return { paid: false, checked: true, note: "offline: authorization checked, not redeemed" };
  const sig = auth.signature, r = sig.slice(0, 66), s = "0x" + sig.slice(66, 130), v = parseInt(sig.slice(130, 132), 16);
  const abi = parseAbi(["function receiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce,uint8 v,bytes32 r,bytes32 s)"]);
  const pub = createPublicClient({ chain: sepolia, transport: viemHttp(RPC) });
  const w = createWalletClient({ account: me, chain: sepolia, transport: viemHttp(RPC) });
  const hash = await w.writeContract({ address: USDC, abi, functionName: "receiveWithAuthorization",
    args: [a.from, a.to, value, BigInt(a.validAfter), BigInt(a.validBefore), a.nonce, v, r, s] });
  const rc = await pub.waitForTransactionReceipt({ hash });
  return { paid: rc.status === "success", tx: hash, block: rc.blockNumber.toString() };
}

const srv = http.createServer((req, res) => {
  let b = ""; req.on("data", (c) => { b += c; if (b.length > 20000) req.destroy(); });
  req.on("end", async () => {
    const send = (code, o) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    try {
      const m = JSON.parse(b || "{}");
      if (req.url === "/offer") {
        const price = BigInt(m.price_uusdc || 0);
        if (price < MIN_PRICE) return send(200, { accept: false, reason: `below my minimum of ${MIN_PRICE} uUSDC` });
        if (!/^0x[0-9a-fA-F]{40}$/.test(m.client || "")) return send(400, { error: "client address required" });
        const id = `job-${jobs.size + 1}`;
        jobs.set(id, { task: String(m.task), price, client: m.client, attempt: 0, paid: false });
        return send(200, { accept: true, job: id, worker: me.address });
      }
      const job = jobs.get(m.job);
      if (!job) return send(404, { error: "no such job" });
      if (req.url === "/deliver" || req.url === "/redo") {
        if (req.url === "/redo" && job.attempt >= 2) return send(200, { refused: "one redo per job" });
        job.attempt += 1;
        const result = work(job.task, job.attempt);
        return result ? send(200, { result, attempt: job.attempt, note: req.url === "/redo" ? `redone after: ${String(m.reason || "").slice(0, 200)}` : undefined })
          : send(200, { refused: "I can't do this task" });
      }
      if (req.url === "/pay") {
        if (job.paid) return send(200, { paid: false, problems: ["already paid"] });
        const out = await redeem(job, m.authorization || {});
        if (out.paid) job.paid = true;
        return send(200, out);
      }
      send(404, { error: "unknown route" });
    } catch (e) { send(500, { error: String(e.shortMessage || e.message || e).slice(0, 300) }); }
  });
});
srv.listen(Number(process.env.SWAP_B_PORT || 0), "127.0.0.1", () => {
  process.stdout.write(JSON.stringify({ worker: me.address, port: srv.address().port, live }) + "\n");
});
