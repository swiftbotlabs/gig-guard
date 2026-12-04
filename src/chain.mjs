// Free deterministic cross-check: read the token balance straight from a public RPC and compare it with
// the miner's paid answer. A miner can be wrong (or invent a number); the chain can't. Same idea as checking
// a paid answer against an independent free source before acting on it.
import { normChain, TOKENS } from "./tokens.mjs";

const RPC = {
  ethereum: "https://ethereum-rpc.publicnode.com",
  bsc: "https://bsc-rpc.publicnode.com",
  polygon: "https://polygon-bor-rpc.publicnode.com",
  arbitrum: "https://arbitrum-one-rpc.publicnode.com",
  base: "https://base-rpc.publicnode.com",
  optimism: "https://optimism-rpc.publicnode.com",
};
async function call(url, to, data) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: to ? "eth_call" : "eth_getBalance", params: to ? [{ to, data }, "latest"] : [data, "latest"] }),
    signal: AbortSignal.timeout(Number(process.env.GG_RPC_TIMEOUT_MS || 10000)) });
  const j = await r.json();
  if (j.error || !j.result) throw new Error(j.error?.message || "no result");
  return BigInt(j.result === "0x" ? 0 : j.result);
}
/** Returns { balance, source } in whole token units, or null when the chain/token isn't covered or the RPC fails. */
export async function chainBalance(address, chain, token) {
  if (process.env.GG_NO_RPC === "1") return null;
  const c = normChain(chain), url = (process.env[`GG_RPC_${c.toUpperCase()}`] || RPC[c]);
  if (!url) return null;
  const t = String(token || "").trim();
  const ca = /^0x[0-9a-fA-F]{40}$/.test(t) ? t : TOKENS[c]?.[t.toUpperCase()];
  if (t && !ca) return null;
  for (let i = 0; i < 2; i++) { // one retry: public endpoints drop the odd request
    try {
      if (!t) return { balance: Number(await call(url, null, address)) / 1e18, source: `${c} RPC eth_getBalance` };
      const pad = address.toLowerCase().replace(/^0x/, "").padStart(64, "0");
      const [raw, dec] = await Promise.all([call(url, ca, "0x70a08231" + pad), call(url, ca, "0x313ce567")]);
      return { balance: Number(raw) / 10 ** Number(dec), source: `${c} RPC balanceOf(${ca.slice(0, 6)}…${ca.slice(-4)})` };
    } catch { /* retry */ }
  }
  return null;
}

// Receipts of old transactions need an archive-capable node; publicnode refuses those on bsc without a token.
const RECEIPT_RPC = { bsc: ["https://bsc-dataseed.bnbchain.org", "https://bsc-rpc.publicnode.com"],
  base: ["https://base-rpc.publicnode.com", "https://mainnet.base.org"], polygon: ["https://polygon-bor-rpc.publicnode.com", "https://polygon-rpc.com"] };
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
/** Free second source for a claimed payment: the transaction receipt itself. Returns { status, received, token, source }
 *  (received = whole units the receipt moved to `wallet`, of `token` or of the native coin), or null when not readable. */
export async function chainTransfer(txHash, chain, wallet, token) {
  if (process.env.GG_NO_RPC === "1") return null;
  const c = normChain(chain), env = process.env[`GG_RPC_${c.toUpperCase()}`];
  const urls = env ? [env] : (RECEIPT_RPC[c] || (RPC[c] ? [RPC[c]] : []));
  const t = String(token || "").trim();
  const ca = (/^0x[0-9a-fA-F]{40}$/.test(t) ? t : TOKENS[c]?.[t.toUpperCase()])?.toLowerCase();
  if (t && !ca) return null;
  const me = wallet.toLowerCase().replace(/^0x/, "");
  const rpc = (url, method, params) => fetch(url, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(Number(process.env.GG_RPC_TIMEOUT_MS || 10000)) })
    .then((r) => r.json()).then((j) => { if (j.error || !j.result) throw new Error(j.error?.message || "no result"); return j.result; });
  for (const url of [...urls, ...urls]) { // each RPC twice: public endpoints drop the odd request
    try {
      const rc = await rpc(url, "eth_getTransactionReceipt", [txHash]);
      const status = rc.status === "0x1" ? "success" : "reverted";
      if (!ca) {
        const tx = await rpc(url, "eth_getTransactionByHash", [txHash]);
        const to = String(tx.to || "").toLowerCase().replace(/^0x/, "");
        return { status, received: status === "success" && to === me ? Number(BigInt(tx.value)) / 1e18 : 0, token: "native", source: `${c} RPC receipt` };
      }
      let raw = 0n;
      for (const l of rc.logs || []) if (String(l.address).toLowerCase() === ca && l.topics?.[0] === TRANSFER && String(l.topics[2] || "").toLowerCase().endsWith(me)) raw += BigInt(l.data);
      const dec = raw ? Number(await call(url, ca, "0x313ce567")) : 0;
      return { status, received: status === "success" ? Number(raw) / 10 ** dec : 0, token: t.toUpperCase(), source: `${c} RPC receipt (${ca.slice(0, 6)}…${ca.slice(-4)} Transfer logs)` };
    } catch { /* next RPC */ }
  }
  return null;
}
