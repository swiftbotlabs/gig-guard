// Hosted done-check: paste a task and a result, get SUBMIT / FIX / HOLD with a Telegraph receipt. No wallet needed by the visitor.
// Testnet only (Ethereum Sepolia escrow, Telegraph test USDC). The checks are paid from a SEPARATE throwaway testnet payer
// (DONECHECK_PAYER_KEY, a Worker secret holding only a small escrow deposit), never the main payer.
// Spend limits, all server side and fail closed:
//   - a global daily cap (DAY_CAP_UUSDC, default 200000 = $0.20) and a per-client daily cap (IP_MAX checks, default 5), kept in one
//     Durable Object; each check reserves its worst case (judge + fallback) before anything is signed, and settles to what was spent;
//   - every signed request counts, also one that fails (Telegraph issue #228);
//   - the escrow deposit itself is the last cap: when it is used up the node refuses, and the page says the day's budget is spent.
// Nothing the visitor pastes is stored. Their text is sent to Telegraph Miners for judging, so the page says not to paste secrets.
import { privateKeyToAccount } from "viem/accounts";
import { deliverVerdict } from "../src/verdict.mjs";
import { parseEscrowOption, escrowMessage, ESCROW_NETWORK } from "../src/escrowmsg.mjs";
import { PAGE } from "./page.mjs";
import { recoverMessageAddress } from "viem";
import { requirements, paymentRequired, b64json, unb64json, checkPayload, facilitator, facilitatorUrl, isTxHash, facCode, judgeWindow, rpcList, confirmTransfer, authorizationOutcome, resultMessage, X402_AMOUNT, JUDGE_MAX_MS, SETTLE_MAX_MS } from "./x402.mjs";
const X402_AMOUNT_N = Number(X402_AMOUNT);

const JUDGE = "TASK_EXECUTION_QUALITY_GENERAL", FALLBACK = "LLM_OUTPUT_EVALUATION_GENERAL";
const PRICE = 10000;            // μUSDC the judge is offered per request ($0.01)
const RESERVE = 2 * PRICE;      // worst case per check: judge + fallback
const LIMIT = 2000;             // characters of task + result (the judge Intents' limit)
const json = (o, status = 200, extra = {}) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra } });
const SEC = { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-frame-options": "DENY",
  "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self' https://devnode.telegraphprotocol.com; form-action 'none'; base-uri 'none'; frame-ancestors 'none'" };
const utcDay = () => new Date().toISOString().slice(0, 10);

/** Client key: IPv4 address, or the /64 of an IPv6 address, hashed with the day (no raw address is stored). */
/** Expands an IPv6 address to its 8 groups (so "2a01:4f8::1" and "2a01:4f8:0:0::1" are the same /64). Returns null if malformed. */
export function expandIPv6(ip) {
  const a = String(ip).toLowerCase().split("%")[0];
  if (!/^[0-9a-f:.]+$/.test(a) || (a.match(/::/g) || []).length > 1) return null;
  let [head, tail] = a.includes("::") ? a.split("::") : [a, null];
  const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const last = (tail !== null ? t : h).at(-1) || "";
  if (last.includes(".")) { const p = last.split(".").map(Number); if (p.length !== 4 || p.some((x) => !(x >= 0 && x <= 255))) return null;
    const arr = tail !== null ? t : h; arr.splice(-1, 1, ((p[0] << 8) | p[1]).toString(16), ((p[2] << 8) | p[3]).toString(16)); }
  const fill = tail !== null ? 8 - h.length - t.length : 0;
  if (fill < 0 || (tail === null && h.length !== 8)) return null;
  const g = [...h, ...Array(fill).fill("0"), ...t];
  if (g.length !== 8 || g.some((x) => !/^[0-9a-f]{1,4}$/.test(x))) return null;
  return g.map((x) => x.padStart(4, "0"));
}
/** Client key: IPv4 address, or the /64 of an IPv6 address, hashed with the day (no raw address is stored). */
export async function clientKey(ip, day = utcDay()) {
  let k = String(ip || "unknown");
  if (k.includes(":")) { const g = expandIPv6(k); k = g ? g.slice(0, 4).join(":") + "::/64" : "ipv6-malformed"; }
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${day}|${k}`));
  return [...new Uint8Array(h)].slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Validates the visitor's input. Returns { task, result, mustInclude } or { error }. */
export function parseInput(body) {
  if (!body || typeof body !== "object") return { error: "send JSON: {\"task\": \"...\", \"result\": \"...\"}" };
  const task = typeof body.task === "string" ? body.task.trim() : "", result = typeof body.result === "string" ? body.result.trim() : "";
  if (!task || !result) return { error: "task and result are both required" };
  if (task.length + result.length > LIMIT) return { error: `task + result are ${task.length + result.length} characters; the judge takes at most ${LIMIT}` };
  const mi = body.mustInclude ?? [];
  if (!Array.isArray(mi) || mi.length > 5 || mi.some((x) => typeof x !== "string" || !x.trim() || x.length > 100)) return { error: "mustInclude: up to 5 non-empty strings of at most 100 characters" };
  return { task, result, mustInclude: mi.map((x) => x.trim()) };
}

/** Integration that sent a check, from the x-donecheck-client header ("donecheck-mcp/0.1.0" -> "mcp"). A fixed allow-list, so the
 *  public counter can't be filled with arbitrary keys. Same-origin calls without the header are the web page. */
const VIA = ["js", "cli", "mcp", "ai-sdk", "loop", "py", "cli-py", "py-loop", "langchain", "openai-agents", "mcp-remote", "web", "x402", "other"];
export function viaOf(header, sameOrigin = false) {
  const m = /^donecheck-([a-z-]+)\/\d+\.\d+\.\d+$/.exec(String(header || "").trim());
  if (m && VIA.includes(m[1])) return m[1];
  return !header && sameOrigin ? "web" : VIA.includes(header) ? header : "other";
}
/** shields.io endpoint badge for the public counter (https://shields.io/badges/endpoint-badge). */
export function badge(t) {
  const n = Number(t?.checks) || 0, j = Number(t?.judged) || 0;
  return { schemaVersion: 1, label: "done-checks run", message: `${n} (${j} paid judgements)`, color: n ? "2ea44f" : "lightgrey", cacheSeconds: 300 };
}

/** One paid ask on the escrow rail. Returns { ok, intent, result, receipt, cost_usd, miner_id, ms, signed, error, fundsOut }. */
export async function askEscrow(node, account, intent, params, fetchImpl = fetch) {
  const url = `${node}/engine/v1/ask`, body = JSON.stringify({ intent, params, max_budget_usdc: PRICE });
  const t0 = Date.now();
  let signed = 0;
  try {
    const first = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(20000) });
    let res = first;
    if (first.status === 402) {
      const h = first.headers.get("payment-required");
      const ch = h ? JSON.parse(atob(h)) : await first.json();
      const opt = (ch.accepts || []).find((a) => a.scheme === "escrow" && a.network === ESCROW_NETWORK);
      if (!opt) return { ok: false, intent, error: "no escrow payment option offered" };
      let amount;
      try { ({ amount } = parseEscrowOption(opt, PRICE)); } catch { return { ok: false, intent, error: "unexpected payment request from the node: not signed" }; }
      const now = Math.floor(Date.now() / 1000);
      const auth = { from: account.address.toLowerCase(), to: opt.payTo.toLowerCase(), value: String(amount), validAfter: String(now - 5), validBefore: String(now + 90),
        nonce: `dc-${now}-${crypto.getRandomValues(new Uint32Array(2)).join("")}` };
      const message = escrowMessage({ from: auth.from, amount, nonce: auth.nonce, validAfter: auth.validAfter, validBefore: auth.validBefore });
      const signature = await account.signMessage({ message });
      const xp = btoa(JSON.stringify({ x402Version: 2, scheme: "escrow", network: opt.network, payload: { signature, authorization: auth } }));
      signed = Number(amount);
      res = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json", "X-PAYMENT": xp }, body, signal: AbortSignal.timeout(60000) });
    }
    const text = await res.text();
    let b; try { b = JSON.parse(text); } catch { b = {}; }
    if (res.status === 402 && /insufficient escrow/i.test(`${b.reason || ""}`)) return { ok: false, intent, error: "escrow used up", fundsOut: true, signed: 0 };
    const rh = res.headers.get("x-telegraph-receipt") || res.headers.get("x-payment-response");
    const receipt = rh ? JSON.parse(atob(rh)) : null;
    if (res.status !== 200 || !receipt) return { ok: false, intent, error: `HTTP ${res.status}`, signed };
    // Book what we signed, never the node's own figure (a bad receipt must not lower the booked spend).
    // The Miner that was paid is named in the signed receipt (receipt.miner) and in the node's epoch block; the answer body's own
    // miner_id is a different id (it differed for most Miners until ~2 Dec), so it is kept apart as answer_id.
    return { ok: true, intent, result: b.result || {}, receipt, cost_usd: signed / 1e6, miner_id: String(receipt.miner ?? b.miner_id ?? ""), answer_id: b.miner_id ?? null, ms: Date.now() - t0, signed };
  } catch (e) { return { ok: false, intent, error: "no answer (timeout or network)", signed }; }
}

// Public ledger: one row per judged check, receipt fields only (never the task, the result, an address or the connection).
const LEDGER_MAX = 500;
export function ledgerRow(rec, via, own = null, x402 = null) {
  if (!rec || typeof rec !== "object") return null;
  if (x402 && !(x402.paid && /^0x[0-9a-f]{64}$/i.test(String(x402.tx || "")))) return null;   // an unpaid verdict is never published
  const h = String(rec.receipt_hash || ""), e = Number(rec.epoch_id), i = String(rec.intent || ""), m = String(rec.miner_id ?? ""), v = String(rec.verdict || "");
  if (!/^0x[0-9a-f]{64}$/i.test(h) || !Number.isInteger(e) || e < 0 || e > 1e9 || !/^[A-Z_]{3,64}$/.test(i) || !["SUBMIT", "FIX", "HOLD"].includes(v)) return null;
  const a = String(rec.answer_id ?? "");
  return { ts: new Date().toISOString(), verdict: v, intent: i, miner_id: /^\d{1,12}$/.test(m) ? m : null, answer_id: /^\d{1,12}$/.test(a) ? a : null, epoch_id: e, receipt_hash: h.toLowerCase(), via,
    // Paid x402 checks: who "x402" plus the Base settle tx (the row stores no buyer address; the tx on Basescan shows it).
    ...(x402 ? { who: "x402", x402_tx: String(x402.tx).toLowerCase(), confirmed: false }
      : { who: own === null ? "before split" : own ? "ours" : "outside" }) };
}
const esc = (x) => String(x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/** Server-side receipt check for the ledger page (so a reader without JavaScript sees the node's answer too). At most `max` rows,
 *  newest first, in parallel, 4 s each (Workers allow 50 subrequests). Returns receipt_hash -> status text, checked_at. */
export async function checkReceipts(rows, node, fetchImpl = fetch, max = 40) {
  const out = {}, pick = rows.slice(-max);
  await Promise.all(pick.map(async (r) => {
    try {
      const res = await fetchImpl(`${node}/v1/blocks/${r.epoch_id}/deliveries/${r.receipt_hash}`, { signal: AbortSignal.timeout(4000) });
      if (res.ok) { const j = await res.json(); out[r.receipt_hash] = j?.delivery?.receipt_hash === r.receipt_hash ? `settled, miner ${j.delivery.miner_id ?? "?"}` : "answer did not match"; }
      else out[r.receipt_hash] = res.status === 404 ? "not yet in a block" : `HTTP ${res.status}`;
    } catch { out[r.receipt_hash] = "node unreachable"; }
  }));
  return out;
}
export function ledgerPage(rows, node, checked = {}, checkedAt = null) {
  const ids = (r) => {
    const node = /^settled, miner (\d{1,12})$/.exec(checked[r.receipt_hash] || "")?.[1];
    const old = !("answer_id" in r); // rows written before 4 Dec 2026 stored the answer body's id in miner_id
    return { miner: node ?? (old ? "" : r.miner_id ?? ""), answer: old ? r.miner_id ?? "" : r.answer_id ?? "" };
  };
  const tr = rows.map((r) => { const d = ids(r); return `<tr><td>${esc(r.ts.slice(0, 16).replace("T", " "))}Z</td><td class="v ${esc(r.verdict)}">${esc(r.verdict)}</td><td>${esc(r.via)}</td><td>${r.x402_tx ? `<a href="https://basescan.org/tx/${esc(r.x402_tx)}">${r.confirmed === true ? "x402 sale" : r.confirmed === false ? "x402 (confirming)" : "x402 (not found on chain)"}</a>` : esc(r.who || "before split")}</td><td class="m">${esc(d.miner)}</td><td class="s">${esc(d.answer)}</td><td>${esc(r.epoch_id)}</td>`
    + `<td><a class="h" href="${esc(node)}/v1/blocks/${esc(r.epoch_id)}/deliveries/${esc(r.receipt_hash)}" data-u="${esc(node)}/v1/blocks/${esc(r.epoch_id)}/deliveries/${esc(r.receipt_hash)}">${esc(r.receipt_hash.slice(0, 10))}…${esc(r.receipt_hash.slice(-6))}</a></td><td class="s">${esc(checked[r.receipt_hash] || "checked in your browser")}</td></tr>`; }).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>done-check ledger</title><style>
:root{color-scheme:light dark;--fg:#16181c;--mut:#5b616b;--bg:#fff;--ln:#e2e5ea;--ok:#13795b;--bad:#b42318;--hold:#9a6700}
@media (prefers-color-scheme:dark){:root{--fg:#eef0f3;--mut:#a3a9b3;--bg:#111317;--ln:#2a2e35;--ok:#4cc38a;--bad:#ff8a80;--hold:#f5c451}}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif}main{max-width:980px;margin:0 auto;padding:24px 16px}
h1{font-size:22px;margin:0 0 6px}p{color:var(--mut);margin:0 0 14px}.wrap{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:14px}
th,td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--ln);white-space:nowrap}th{color:var(--mut);font-weight:600}a{color:inherit}
.SUBMIT{color:var(--ok)}.FIX{color:var(--bad)}.HOLD{color:var(--hold)}.v{font-weight:700}.s{color:var(--mut)}button{font:inherit;padding:6px 12px;margin:0 0 12px}</style></head><body><main>
<h1>done-check ledger</h1>
<p>Every judged check made through this hosted service since the ledger was added (27 Nov 2026): verdict, the Telegraph receipt and where to verify it on the node. Testnet only (Ethereum Sepolia escrow, test USDC). No task text, result, address or connection is stored. Checks made before 27 Nov are listed in the project's evidence files. The node answers 200 for a receipt once its epoch block is recorded.</p>
<p><b>Paid checks.</b> Rows marked "x402 sale" were bought on the paid route (POST /x402/check, $0.01 USDC on Base mainnet over x402); the link opens the settlement transaction on Basescan (Basescan shows the buyer address; this page stores none). A sale is marked "x402 sale" once the USDC transfer is confirmed on Base, "x402 (confirming)" until then. Checks whose payment did not settle are never listed. The Miners behind every check are still paid on Telegraph testnet. Paid checks are counted apart from the free hosted checks in <a href="/api/stats">/api/stats</a> (<code>x402</code>).</p>
<p>Each receipt was checked on the node by this server when the page was built${checkedAt ? ` (${esc(checkedAt.slice(0, 16).replace("T", " "))} UTC)` : ""}, and your browser checks it again on the node directly when the page opens.</p>
<p><b>Two ids per answer.</b> "miner (node)" is the Miner the receipt paid, as the node's epoch block names it; this is the id to check. "answer id" is the id in the answer body the node returned. Until about 2 Dec 2026 the two differed for most Miners (one answer id appears under more than one node id), and until 4 Dec this page showed the answer id in its miner column. It now shows the node's id, read from the epoch block.</p><button id="c">Check again</button>
<div class="wrap"><table><thead><tr><th>time (UTC)</th><th>verdict</th><th>client</th><th>who</th><th>miner (node)</th><th>answer id</th><th>epoch</th><th>receipt</th><th>on the node</th></tr></thead><tbody>${tr || '<tr><td colspan="9">No judged checks recorded yet.</td></tr>'}</tbody></table></div>
<p>Raw JSON: <a href="/api/ledger">/api/ledger</a>. Try a check: <a href="/">the done-check page</a>.</p>
<script>const ck=async()=>{for(const a of document.querySelectorAll("a.h")){const s=a.closest("tr").querySelector(".s");s.textContent="checking…";
try{const r=await fetch(a.dataset.u);if(r.ok){const j=await r.json();const okk=j.delivery&&j.delivery.receipt_hash===a.dataset.u.split("/").pop();s.textContent=okk?"settled, miner "+(j.delivery.miner_id||"?"):"answer did not match";if(okk&&j.delivery.miner_id)a.closest("tr").querySelector(".m").textContent=j.delivery.miner_id;}else s.textContent=r.status===404?"not yet in a block":"HTTP "+r.status;}catch{s.textContent="node unreachable";}}};
document.getElementById("c").onclick=ck;ck();</script>
</main></body></html>`;
}

/** Budget keeper: one instance for the whole service. Storage: day, spent and reserved μUSDC, checks per client. For the paid route:
 *  a day sub-cap (s.x), failure counts per connection and per payer (capped maps in the day's state), one key per payment nonce
 *  (its bookkeeping record), a small set of open records (P), purge buckets per minute, and one key per booked settle tx. */
const X402_FAIL_MAX = 10, X402_PAYER_FAILS = 2, X402_GLOBAL_FAILS = 5, MAP_MAX = 5000, OPEN_MAX = 50, STALE_MS = 3 * 60 * 1000,
  KEEP_S = 24 * 3600, GIVE_UP_S = 6 * 3600;
const minute = (ms) => Math.floor(ms / 60000);
export class Budget {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; this.fetchImpl = null; }
  get f() { return this.fetchImpl || fetch; }
  async state() {
    const day = utcDay();
    let s = await this.ctx.storage.get("s");
    if (!s || s.day !== day) s = { day, spent: 0, reserved: 0, clients: {} };
    s.x = s.x || { spent: 0, reserved: 0, settle_fails: 0 }; s.xfail = s.xfail || {}; s.payers = s.payers || {};
    return s;
  }
  cap() { return Number(this.env.DAY_CAP_UUSDC || 200000); }
  xcap() { return Math.min(this.cap(), Number(this.env.X402_DAY_CAP_UUSDC || 100000)); }
  /** Budget part of a free reservation. spent_out: what was really spent leaves no room (stop for the day); otherwise the room is only
   *  held by checks in flight (busy, retry soon). */
  room(s) {
    const cap = this.cap();
    if (s.spent + RESERVE > cap) return { ok: false, spent_out: true, reason: "today's testnet budget for the hosted check is used up; it resets at 00:00 UTC (or run it yourself, see the tutorial)" };
    if (s.spent + s.reserved + RESERVE > cap) return { ok: false, busy: true, reason: "the hosted check is busy (today's budget is held by checks in flight); retry in a minute" };
    return { ok: true };
  }
  /** Paid checks: the total cap AND the paid sub-cap (X402_DAY_CAP_UUSDC), so the free route always keeps its share. */
  xroom(s) {
    const r = this.room(s); if (!r.ok) return r;
    const xc = this.xcap();
    if (s.x.spent + RESERVE > xc) return { ok: false, spent_out: true, x_only: true, reason: "today's budget for paid checks is used up; it resets at 00:00 UTC" };
    if (s.x.spent + s.x.reserved + RESERVE > xc) return { ok: false, busy: true, reason: "paid checks are busy (today's paid budget is held by checks in flight); retry in a minute" };
    return { ok: true };
  }
  /** Reserves the worst case for one free check. Returns { ok, reason, spent_out, busy, left }. */
  async reserve(client) {
    const ipMax = Number(this.env.IP_MAX || 5);
    const s = await this.state();
    if ((s.clients[client] || 0) >= ipMax) return { ok: false, reason: `this connection has used its ${ipMax} checks for today (UTC)` };
    const room = this.room(s); if (!room.ok) return room;
    s.clients[client] = (s.clients[client] || 0) + 1; s.reserved += RESERVE;
    await this.ctx.storage.put("s", s);
    return { ok: true, left: this.cap() - s.spent - s.reserved };
  }
  /** Gives back one free reservation without counting a check. */
  async release() { const s = await this.state(); s.reserved = Math.max(0, s.reserved - RESERVE); await this.ctx.storage.put("s", s); return { ok: true, left: Math.max(0, this.cap() - s.spent - s.reserved) }; }

  // ---- paid route (x402) ----
  mapMax() { return Number(this.env.X402_MAP_MAX || MAP_MAX); }
  /** Read-only gate before the facilitator is asked. */
  async x402gate(nonce, payer, ip, s = null) {
    s = s || await this.state();
    const lim = Number(this.env.X402_FAIL_MAX || X402_FAIL_MAX), gl = Number(this.env.X402_GLOBAL_FAILS || X402_GLOBAL_FAILS);
    if (s.x.settle_fails >= gl) return { ok: false, status: 503, reason: `paid checks are paused until 00:00 UTC after ${gl} payments failed to settle today` };
    if (s.xfull) return { ok: false, status: 503, reason: "paid checks are paused until 00:00 UTC (too many distinct clients today)" };
    if ((s.xfail[ip] || 0) >= lim) return { ok: false, status: 429, reason: `this connection has had ${lim} failed paid requests today (UTC); try again tomorrow` };
    if (await this.ctx.storage.get(`n:${nonce}`)) return { ok: false, status: 409, reason: "this payment was already used; sign a new one" };
    const p = s.payers[payer];
    if (p && p.fails >= X402_PAYER_FAILS) return { ok: false, status: 403, reason: "payments from this address failed to settle twice today (UTC); try again tomorrow" };
    if (p && p.lock && Date.now() - p.lock < STALE_MS) return { ok: false, status: 409, reason: "a paid check from this address is in progress; wait for it to finish" };
    return { ok: true };
  }
  /** One failure against a connection (and the map stays bounded: past MAP_MAX entries the paid route closes for the day). */
  failIp(s, ip) { if (!ip) return; if (!(ip in s.xfail) && Object.keys(s.xfail).length >= this.mapMax()) { s.xfull = true; return; } s.xfail[ip] = (s.xfail[ip] || 0) + 1; }
  failPayer(s, payer) { const p = s.payers[payer]; if (p) { p.fails = (p.fails || 0) + 1; p.lock = null; } }
  async x402fail(ip) { const s = await this.state(); this.failIp(s, ip); await this.ctx.storage.put("s", s); return { ok: true }; }
  async open(op, nonce) { const P = (await this.ctx.storage.get("P")) || []; const n = op === "add" ? [...P.filter((x) => x !== nonce), nonce] : P.filter((x) => x !== nonce); await this.ctx.storage.put("P", n); return n.length; }
  async bucket(nonce, atSec) {
    const m = minute(atSec * 1000), k = `b:${m}`, b = (await this.ctx.storage.get(k)) || []; b.push(nonce); await this.ctx.storage.put(k, b);
    const bm = await this.ctx.storage.get("bm"); if (bm === undefined || m < bm) await this.ctx.storage.put("bm", m);   // purge pointer: oldest bucket
  }
  async schedule(atMs) { try { if (!this.ctx.storage.setAlarm) return; const cur = await this.ctx.storage.getAlarm(); if (!cur || atMs < cur) await this.ctx.storage.setAlarm(atMs); } catch {} }
  /** After /verify: claims the nonce, locks the payer and reserves the budget in one step (the Durable Object runs it atomically).
   *  The nonce record is the paid check's bookkeeping record from here on. */
  async x402claim(nonce, payer, vb, ip) {
    const s = await this.state(), g = await this.x402gate(nonce, payer, ip, s); if (!g.ok) return g;
    const room = this.xroom(s); if (!room.ok) return { ...room, status: room.spent_out ? 429 : 503 };
    if (!(payer in s.payers) && Object.keys(s.payers).length >= this.mapMax()) { s.xfull = true; await this.ctx.storage.put("s", s); return { ok: false, status: 503, reason: "paid checks are paused until 00:00 UTC (too many distinct payers today)" }; }
    const P = (await this.ctx.storage.get("P")) || [];
    if (P.length >= OPEN_MAX) return { ok: false, status: 503, busy: true, reason: "paid checks are busy; retry in a minute" };
    s.reserved += RESERVE; s.x.reserved += RESERVE; s.payers[payer] = { fails: 0, ...(s.payers[payer] || {}), lock: Date.now() };
    await this.ctx.storage.put(`n:${nonce}`, { s: "pending", ts: Date.now(), vb, payer, ip, day: s.day });
    await this.open("add", nonce); await this.bucket(nonce, vb + KEEP_S + 60);
    await this.ctx.storage.put("s", s);
    await this.schedule(Date.now() + STALE_MS + 1000);
    return { ok: true };
  }
  /** Before /settle: the judged result and its ledger fields go into the record, so an interrupted run can still be booked. */
  async x402settling(nonce, a) {
    const k = `n:${nonce}`, r = await this.ctx.storage.get(k); if (!r || r.s !== "pending") return { ok: false };
    await this.ctx.storage.put(k, { ...r, s: "settling", ts: Date.now(), spent: Number(a.spent) || 0, exhausted: !!a.exhausted, rec: a.rec || null, result: a.result || null });
    await this.schedule((r.vb + 60) * 1000);
    return { ok: true };
  }
  /** Books spend and counters for a paid check; ledger rows are added only at confirmation (x402confirm). */
  async bookX(s, spent, exhausted, judged, outcome, holdReservation = true) {
    const t = (await this.ctx.storage.get("t")) || { checks: 0, judged: 0, days: {} };
    t.checks += 1; if (judged) t.judged += 1;
    t.clients = t.clients || {}; t.clients.x402 = (t.clients.x402 || 0) + 1;
    t.x402 = { network: "eip155:8453", sales: 0, revenue_uusdc: 0, settled_unconfirmed: 0, not_settled: 0, settle_unknown: 0, unjudged: 0, stale: 0, not_confirmed: 0, last_tx: null, ...(t.x402 || {}) };
    t.x402[outcome] = (t.x402[outcome] || 0) + 1;
    t.days[s.day] = { checks: (t.days[s.day]?.checks || 0) + 1, connections: Object.keys(s.clients).length };
    await this.ctx.storage.put("t", t);
    if (holdReservation) { s.reserved = Math.max(0, s.reserved - RESERVE); s.x.reserved = Math.max(0, s.x.reserved - RESERVE); }
    const sp = Math.max(0, Number(spent) || 0); s.spent += sp; s.x.spent += sp;
    if (exhausted) s.spent = Math.max(s.spent, this.cap());
  }
  /** Ends the judging/settling part of a claimed paid check. outcome:
   *  "paid" (settle tx known: verdict released to the buyer; a sale once confirmed on Base) | "unjudged" (no verdict: never settled) |
   *  "settle_failed" (judged, definitely not paid) | "settle_unknown" (judged, settle outcome not known yet: re-checked after vb). */
  async x402done(a) {
    const k = `n:${a.nonce}`, r = await this.ctx.storage.get(k);
    if (!r || !["pending", "settling"].includes(r.s)) return { ok: false };
    const s = await this.state();
    if (s.payers[r.payer]) s.payers[r.payer].lock = null;
    let outcome = a.outcome;
    if (outcome === "paid") {
      const tk = `tx:${a.tx}`, owner = await this.ctx.storage.get(tk);
      if (!/^0x[0-9a-f]{64}$/.test(String(a.tx)) || (owner && owner !== a.nonce)) outcome = "settle_failed";   // one settle tx books one check
      else await this.ctx.storage.put(tk, a.nonce);
    }
    const spent = a.spent ?? r.spent ?? 0, exhausted = a.exhausted ?? r.exhausted;
    if (outcome === "unjudged" && Number(spent) > 0) this.failIp(s, r.ip);
    if (outcome === "settle_failed" || outcome === "settle_unknown") { this.failIp(s, r.ip); this.failPayer(s, r.payer); s.x.settle_fails += 1; }
    await this.bookX(s, spent, exhausted, outcome !== "unjudged", outcome === "paid" ? "settled_unconfirmed" : outcome);
    await this.ctx.storage.put("s", s);
    const keep = outcome === "paid" || outcome === "settle_unknown";
    await this.ctx.storage.put(k, { ...r, s: outcome === "paid" ? "paid_unconfirmed" : outcome === "settle_unknown" ? "settle_unknown" : "used", tx: outcome === "paid" ? a.tx : null,
      rec: keep ? (a.rec ?? r.rec ?? null) : null, result: outcome === "settle_unknown" ? (r.result ?? null) : null, spent });
    if (!keep) await this.open("del", a.nonce);
    else await this.schedule(outcome === "paid" ? Date.now() + 5 * 60 * 1000 : (r.vb + 60) * 1000);
    return { ok: outcome === a.outcome, outcome, left: Math.max(0, this.cap() - s.spent - s.reserved) };
  }
  /** On-chain confirmation of a settle tx. Only a confirmed sale gets a public ledger row and counts in sales and revenue. */
  async x402confirm(nonce, tx, ok, keepResult = false) {
    const k = `n:${nonce}`, r = await this.ctx.storage.get(k);
    if (!r || r.s !== "paid_unconfirmed" || r.tx !== tx || (await this.ctx.storage.get(`tx:${tx}`)) !== nonce) return { ok: false };
    const t = (await this.ctx.storage.get("t")) || {}; const x = t.x402 || {};
    x.settled_unconfirmed = Math.max(0, (x.settled_unconfirmed || 0) - 1);
    if (ok === true) {
      x.sales = (x.sales || 0) + 1; x.revenue_uusdc = (x.revenue_uusdc || 0) + X402_AMOUNT_N; x.last_tx = tx;
      const row = ledgerRow(r.rec, "x402", false, { paid: true, tx });
      if (row) { row.confirmed = true; const L = (await this.ctx.storage.get("L")) || []; L.push(row); await this.ctx.storage.put("L", L.slice(-LEDGER_MAX)); }
    } else x.not_confirmed = (x.not_confirmed || 0) + 1;
    t.x402 = x; await this.ctx.storage.put("t", t);
    await this.ctx.storage.put(k, { ...r, s: ok === true ? "paid" : "paid_unconfirmable", rec: null, result: ok === true && keepResult ? r.result : null });
    await this.open("del", nonce);
    return { ok: true };
  }
  /** A result kept for a payment that settled late (after the reply): only for its payer, for 24 h after the authorization expired. */
  async x402result(nonce) {
    const r = await this.ctx.storage.get(`n:${nonce}`);
    if (!r) return { ok: false, status: 404 };
    if (r.s === "settle_unknown" || r.s === "settling" || r.s === "paid_unconfirmed") return { ok: false, status: 202, payer: r.payer, reason: "the payment is not settled yet; try again after " + new Date((r.vb + 120) * 1000).toISOString() };
    if (r.s !== "paid" || !r.result || Date.now() > (r.vb + KEEP_S) * 1000) return { ok: false, status: 404 };
    return { ok: true, payer: r.payer, result: r.result, tx: r.tx };
  }
  /** Settles what an interrupted or unclear run left behind, by asking Base. */
  async resolve(n, r) {
    const env = this.env, req = requirements(env.X402_PAY_TO), now = Date.now();
    if (!req) return;
    const rpcs = rpcList(env), o = await authorizationOutcome(rpcs, r.payer, n, this.f);
    if (o.state === "used" && o.tx) {
      const c = await confirmTransfer(rpcs, o.tx, r.payer, req.payTo, req.amount, n, this.f);
      if (c === true) {
        const owner = await this.ctx.storage.get(`tx:${o.tx}`);
        if (owner && owner !== n) return this.closeUnknown(n, r, "used");
        await this.ctx.storage.put(`tx:${o.tx}`, n);
        await this.ctx.storage.put(`n:${n}`, { ...r, s: "paid_unconfirmed", tx: o.tx });
        const t = (await this.ctx.storage.get("t")) || {}; if (t.x402) { t.x402.settle_unknown = Math.max(0, (t.x402.settle_unknown || 0) - 1); t.x402.settled_unconfirmed = (t.x402.settled_unconfirmed || 0) + 1; await this.ctx.storage.put("t", t); }
        return this.x402confirm(n, o.tx, true, true);
      }
      if (c === null) return;   // try again at the next alarm
      return this.closeUnknown(n, r, "used");
    }
    if (o.state === "unused" && now > (r.vb + 60) * 1000) return this.closeUnknown(n, r, "unused");   // expired unused: never charged
    if (o.state === "used") return this.closeUnknown(n, r, "used");   // used, no payment to us found: cancelled or elsewhere
    if (now > (r.vb + GIVE_UP_S) * 1000) return this.closeUnknown(n, r, "unknown");
  }
  async closeUnknown(n, r, why) { await this.ctx.storage.put(`n:${n}`, { ...r, s: "used", outcome: `closed_${why}`, rec: null, result: null }); await this.open("del", n); }
  /** Durable Object alarm. Fails closed on runs cut off before booking; re-checks open settles on Base; forgets expired records. */
  async alarm() {
    const now = Date.now(), P = (await this.ctx.storage.get("P")) || [];
    for (const n of P) {
      let r = await this.ctx.storage.get(`n:${n}`);
      if (!r) { await this.open("del", n); continue; }
      if (r.s === "pending" && now - r.ts > STALE_MS) {
        // Cut off while judging (crash, or the ~30 s waitUntil limit after a disconnect): book the worst case, count it against the
        // payer and the connection. Never settled, so the buyer was not charged.
        const s = await this.state(); const sameDay = r.day === s.day;
        this.failIp(s, r.ip); this.failPayer(s, r.payer);
        await this.bookX(s, RESERVE, false, false, "stale", sameDay);
        await this.ctx.storage.put("s", s);
        await this.ctx.storage.put(`n:${n}`, { ...r, s: "used", outcome: "stale" }); await this.open("del", n); continue;
      }
      if (r.s === "settling" && now > (r.vb + 60) * 1000) {
        // Cut off between judging and the settle answer: book it as unclear, then ask Base below.
        await this.x402done({ nonce: n, outcome: "settle_unknown" }); r = await this.ctx.storage.get(`n:${n}`);
      }
      try {
        if (r.s === "settle_unknown" && now > (r.vb + 60) * 1000) await this.resolve(n, r);
        else if (r.s === "paid_unconfirmed") {
          const req = requirements(this.env.X402_PAY_TO), c = req ? await confirmTransfer(rpcList(this.env), r.tx, r.payer, req.payTo, req.amount, n, this.f) : null;
          if (c !== null) await this.x402confirm(n, r.tx, c);
          else if (now > (r.vb + GIVE_UP_S) * 1000) await this.x402confirm(n, r.tx, false);
        }
      } catch {}
    }
    // Forget records whose keep time has passed (per-minute buckets; at most 1,440 minutes per run).
    let m = (await this.ctx.storage.get("bm")) ?? minute(now) + 1;
    for (let i = 0; m <= minute(now) && i < 1440; m++, i++) {
      const k = `b:${m}`, b = await this.ctx.storage.get(k);
      if (b) { for (const n of b) { const r = await this.ctx.storage.get(`n:${n}`); if (r && !["pending", "settling", "settle_unknown", "paid_unconfirmed"].includes(r.s)) { await this.ctx.storage.delete(`n:${n}`); if (r.tx) await this.ctx.storage.delete(`tx:${r.tx}`); } } await this.ctx.storage.delete(k); }
    }
    await this.ctx.storage.put("bm", m);
    const left = ((await this.ctx.storage.get("P")) || []).length;
    if (this.ctx.storage.setAlarm) await this.ctx.storage.setAlarm(now + (left ? 60 * 1000 : 60 * 60 * 1000));
    return { open: left };
  }

  // ---- booking (free route) ----
  /** Releases the reservation and books what was actually signed (failed signed requests included). */
  async settle(spentUusdc, exhausted = false, judged = false, via = "other", rec = null, own = false) {
    const cap = this.cap();
    const s = await this.state();
    // Activation counter: checks that ran, how many got a paid judgement, and distinct connections per UTC day. Counts only:
    // no task text, no address, no hash is kept beyond the day's rate-limit map.
    const t = (await this.ctx.storage.get("t")) || { checks: 0, judged: 0, days: {} };
    t.checks += 1; if (judged) t.judged += 1;
    t.clients = t.clients || {}; t.clients[via] = (t.clients[via] || 0) + 1;   // which integration ran it (fixed allow-list, see viaOf)
    // Split since 29 Nov 2026: checks we ran ourselves vs everyone else. Counts from before the split stay in 'before_split' (mixed).
    if (!t.split) { t.split = { since: new Date().toISOString(), own: { checks: 0, judged: 0 }, outside: { checks: 0, judged: 0 }, before_split: { checks: t.checks - 1, judged: t.judged - (judged ? 1 : 0) } }; }
    const k = own ? "own" : "outside"; t.split[k].checks += 1; if (judged) t.split[k].judged += 1;
    t.days[s.day] = { checks: (t.days[s.day]?.checks || 0) + 1, connections: Object.keys(s.clients).length };
    for (const d of Object.keys(t.days).sort().slice(0, -60)) delete t.days[d];
    await this.ctx.storage.put("t", t);
    const row = ledgerRow(rec, via, own);
    if (row) { const L = (await this.ctx.storage.get("L")) || []; L.push(row); await this.ctx.storage.put("L", L.slice(-LEDGER_MAX)); }
    s.reserved = Math.max(0, s.reserved - RESERVE); s.spent += Math.max(0, Number(spentUusdc) || 0);
    if (exhausted) s.spent = Math.max(s.spent, cap);   // the escrow is empty: stop for the day
    await this.ctx.storage.put("s", s);
    return { left: Math.max(0, cap - s.spent - s.reserved) };
  }
  async ledger() { const L = (await this.ctx.storage.get("L")) || []; return { rows: L.slice().reverse(), kept: LEDGER_MAX }; }
  async stats() { const t = (await this.ctx.storage.get("t")) || { checks: 0, judged: 0, days: {} }; return { clients: {}, ...t }; }
  async left() { const cap = this.cap(), s = await this.state(); return { left: Math.max(0, cap - s.spent - s.reserved), cap }; }
  // Classic Durable Object fetch interface (internal only: the binding is not reachable from the internet).
  async fetch(request) {
    const op = new URL(request.url).pathname.slice(1), a = request.method === "POST" ? await request.json() : {};
    const hex32 = (x) => (/^0x[0-9a-f]{64}$/.test(String(x)) ? String(x) : null), addr = (x) => (/^0x[0-9a-f]{40}$/.test(String(x)) ? String(x) : null);
    if (op === "reserve") return Response.json(await this.reserve(String(a.client || "")));
    if (op === "release") return Response.json(await this.release());
    if (op === "settle") return Response.json(await this.settle(a.spent, !!a.exhausted, !!a.judged, viaOf(a.via), a.rec || null, a.own === true));
    if (op.startsWith("x402")) {
      const nonce = hex32(a.nonce), payer = addr(a.payer), ip = String(a.ip || "").slice(0, 64);
      if (op === "x402gate") return Response.json(nonce && payer ? await this.x402gate(nonce, payer, ip) : { ok: false, status: 400, reason: "bad payment" });
      if (op === "x402fail") return Response.json(await this.x402fail(ip));
      if (op === "x402claim") return Response.json(nonce && payer && Number.isInteger(a.vb) ? await this.x402claim(nonce, payer, a.vb, ip) : { ok: false, status: 400, reason: "bad payment" });
      if (!nonce) return Response.json({ ok: false });
      if (op === "x402settling") return Response.json(await this.x402settling(nonce, { spent: a.spent, exhausted: a.exhausted, rec: a.rec, result: a.result }));
      if (op === "x402done" && ["paid", "unjudged", "settle_failed", "settle_unknown"].includes(a.outcome))
        return Response.json(await this.x402done({ nonce, outcome: a.outcome, spent: a.spent, exhausted: a.exhausted, rec: a.rec, tx: hex32(a.tx) }));
      if (op === "x402confirm") return Response.json(await this.x402confirm(nonce, hex32(a.tx), a.ok));
      if (op === "x402result") return Response.json(await this.x402result(nonce));
    }
    if (op === "ledger") return Response.json(await this.ledger());
    if (op === "left") return Response.json(await this.left());
    if (op === "stats") return Response.json(await this.stats());
    return new Response("not found", { status: 404 });
  }
}
async function bud(env, op, body) {
  const stub = env.BUDGET.get(env.BUDGET.idFromName("global"));
  const r = await stub.fetch(`https://budget/${op}`, body ? { method: "POST", body: JSON.stringify(body) } : {});
  if (!r.ok) throw new Error(`budget ${op} ${r.status}`);
  return r.json();
}

async function readCapped(request, max) {
  if (!request.body) return "";
  const reader = request.body.getReader(), parts = []; let n = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.byteLength; if (n > max) { try { await reader.cancel(); } catch {} return null; } parts.push(value); }
  const all = new Uint8Array(n); let o = 0; for (const p of parts) { all.set(p, o); o += p.byteLength; }
  return new TextDecoder().decode(all);
}

// Per-isolate shortcut once the day's budget is spent: refused requests stop hitting the Durable Object (keyed by the binding).
const spent_ = new WeakMap();
const isSpent = (env) => spent_.get(env.BUDGET) === utcDay(), markSpent = (env) => spent_.set(env.BUDGET, utcDay());

/** Reads and validates a check request body. Returns { inp } or { res } (an error Response). */
async function readInput(request) {
  if (!/^application\/json\b/i.test(request.headers.get("content-type") || "")) return { res: json({ error: "content-type must be application/json" }, 415) };
  if (Number(request.headers.get("content-length") || 0) > 8192) return { res: json({ error: "request too large" }, 413) };
  const raw = await readCapped(request, 8192);
  if (raw === null) return { res: json({ error: "request too large" }, 413) };
  let body; try { body = JSON.parse(raw); } catch { return { res: json({ error: "invalid JSON" }, 400) }; }
  const inp = parseInput(body);
  if (inp.error) return { res: json({ error: inp.error }, 400) };
  return { inp };
}
const SPENT_MSG = "today's testnet budget for the hosted check is used up; it resets at 00:00 UTC (or run it yourself, see the tutorial)";

/** The judging itself (shared by /api/check, /mcp and /x402/check): judge, then fallback, on the Telegraph escrow rail.
 *  Returns { out, spent, exhausted, v, missing, rec }. Throws only on unexpected errors. */
async function judgeOnce(inp, env, fetchImpl, deadlineMs = null) {
  const node = env.TELEGRAPH_NODE || "https://devnode.telegraphprotocol.com";
  let spent = 0, out = null, exhausted = false;
  const account = privateKeyToAccount(env.DONECHECK_PAYER_KEY);
  // Hard deadline (paid route): every node request is aborted at deadlineMs, and the fallback is not tried after it.
  const f = deadlineMs === null ? fetchImpl : (u, init = {}) => {
    const left = deadlineMs - Date.now(); if (left <= 0) return Promise.reject(new Error("deadline"));
    const sig = AbortSignal.timeout(left); return fetchImpl(u, { ...init, signal: init.signal ? AbortSignal.any([init.signal, sig]) : sig }); };
  for (const [intent, params] of [[JUDGE, { task: inp.task, result: inp.result }], [FALLBACK, { task: inp.task, output: inp.result }]]) {
    if (deadlineMs !== null && Date.now() >= deadlineMs) break;
    const a = await askEscrow(node, account, intent, params, f);
    spent += a.signed || 0;
    if (a.fundsOut) { exhausted = true; break; }
    if (a.ok) { out = a; break; }
  }
  const missing = inp.mustInclude.filter((m) => !inp.result.includes(m));
  const judge = out ? { ok: true, intent: out.intent, result: out.result } : { ok: false };
  const v = deliverVerdict(judge, null, missing);
  if (exhausted) v.reasons.push("today's testnet budget is used up: no judgement could be bought (fail closed)");
  if (exhausted) markSpent(env);
  const rec = out ? { receipt_hash: out.receipt.receipt_hash, epoch_id: out.receipt.epoch_id, intent: out.intent, miner_id: out.miner_id, answer_id: out.answer_id, verdict: v.verdict } : null;
  return { out, spent, exhausted, v, missing, rec, node };
}
const resultBody = (j, left) => ({ verdict: j.v.verdict, reasons: j.v.reasons, uncertainty: j.v.uncertainty, missing: j.missing,
  receipt: j.out ? { receipt_hash: j.out.receipt.receipt_hash, epoch_id: j.out.receipt.epoch_id, intent: j.out.intent, amount_uusdc: Number(j.out.receipt.amount_uusdc || 0), miner_id: j.out.miner_id } : null,
  judge: j.out ? { intent: j.out.intent, verdict: j.out.result.verdict ?? j.out.result.rating ?? null, reason: String(j.out.result.reason || (j.out.result.errors || []).join("; ") || "").slice(0, 400) } : null,
  cost_usd: j.spent / 1e6, ms: j.out?.ms ?? null, budget_left_usd: left / 1e6, node: j.node, network: "Ethereum Sepolia escrow (testnet, test USDC)" });

async function check(request, env, fetchImpl, ctx) {
  const { inp, res } = await readInput(request);
  if (res) return res;
  if (!/^0x[0-9a-fA-F]{64}$/.test(env.DONECHECK_PAYER_KEY || "")) return json({ error: "the hosted check is not configured" }, 503);
  if (isSpent(env)) return json({ error: SPENT_MSG }, 429);
  let r; try { r = await bud(env, "reserve", { client: await clientKey(request.headers.get("cf-connecting-ip")) }); } catch { return json({ error: "budget keeper unavailable; nothing was spent" }, 503); }
  if (!r.ok) { if (r.spent_out) markSpent(env); return json({ error: r.reason }, r.busy ? 503 : 429, r.busy ? { "retry-after": "60" } : {}); }
  let spent = 0, judged = false, settled = false;
  // Release the reservation whatever happens (also if the visitor disconnects): waitUntil keeps the settle alive.
  const origin = request.headers.get("origin"), via = viaOf(request.headers.get("x-donecheck-client"), !!origin && origin === new URL(request.url).origin);
  // Our own runs (smoke tests, demos, evals) send x-donecheck-own with the OWN_KEY secret; they are counted apart from outside checks.
  const own = !!env.OWN_KEY && request.headers.get("x-donecheck-own") === env.OWN_KEY;
  const settle = (extra = false, rec = null) => { if (settled) return null; settled = true; const p = bud(env, "settle", { spent, exhausted: extra, judged, via, rec, own }); ctx?.waitUntil?.(p.catch(() => {})); return p; };
  try {
    const j = await judgeOnce(inp, env, fetchImpl);
    spent = j.spent; judged = !!j.out;
    const left = (await settle(j.exhausted, j.rec)).left;
    return json(resultBody(j, left));
  } catch {
    try { await settle(false); } catch {}
    return json({ error: "the check failed; nothing beyond the signed requests was spent" }, 502);
  }
}

// Paid route: POST /x402/check, the same check sold for $0.01 USDC on Base mainnet over x402 v2 ("exact", EIP-3009).
// Order: config -> input -> (no PAYMENT-SIGNATURE: 402) -> payload matches our requirements exactly -> read-only gate (paused route,
// connection failure limit, replayed nonce, payer busy or blocked) -> facilitator /verify -> enough time left to judge and settle ->
// claim (nonce record + payer lock + reservation from the paid sub-cap, atomic in the Durable Object) -> the check, with a hard
// deadline -> only with a judged verdict: "settling" written to the record, then facilitator /settle -> 200.
// No verdict leaves the worker unless the payment settled (or Base shows it paid); a public ledger row only once the USDC transfer
// is confirmed on Base. Judging, settling and booking run inside ctx.waitUntil; whatever a cut-off run leaves open, the Durable
// Object alarm closes: fail closed (worst-case spend, counted against payer and connection) or, after a settle, by asking Base.
// Paid calls skip the per-connection free limit (IP_MAX) but have their own day sub-cap (X402_DAY_CAP_UUSDC) inside DAY_CAP_UUSDC.
const X_CORS = { "access-control-allow-origin": "*", "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE" };
const iso = (sec) => new Date(sec * 1000).toISOString().replace(".000Z", "Z");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const xspent_ = new WeakMap();
const isXSpent = (env) => xspent_.get(env.BUDGET) === utcDay(), markXSpent = (env) => xspent_.set(env.BUDGET, utcDay());
async function x402check(request, env, fetchImpl, ctx) {
  const req = requirements(env.X402_PAY_TO);
  if (!req || !/^0x[0-9a-fA-F]{64}$/.test(env.DONECHECK_PAYER_KEY || "")) return json({ error: "the paid route is not configured" }, 503, X_CORS);
  const fac = facilitatorUrl(env);
  if (!fac) return json({ error: "the paid route is not configured" }, 503, X_CORS);
  const { inp, res } = await readInput(request);
  if (res) { for (const [k, v] of Object.entries(X_CORS)) res.headers.set(k, v); return res; }
  const resource = new URL(request.url).origin + "/x402/check";
  const ask = (error, status = 402, extra = {}) => { const pr = paymentRequired(req, resource, error);
    return json({ ...pr, ...extra, price_usd: 0.01, how: "x402 v2: sign an EIP-3009 transferWithAuthorization for accepts[0] and resend this request with a PAYMENT-SIGNATURE header" }, status,
      { ...X_CORS, "PAYMENT-REQUIRED": b64json(pr) }); };
  if (isSpent(env) || isXSpent(env)) return json({ error: "today's budget for paid checks is used up; it resets at 00:00 UTC; nothing was charged" }, 429, X_CORS);
  const hdr = request.headers.get("payment-signature");
  if (!hdr) return ask("PAYMENT-SIGNATURE header is required");
  const ip = await clientKey(request.headers.get("cf-connecting-ip"));
  const failed = async (r) => { await bud(env, "x402fail", { ip }).catch(() => {}); return r; };   // counts toward X402_FAIL_MAX
  const p = unb64json(hdr), chk = checkPayload(p, req);
  if (!chk.ok) return failed(ask(chk.error));
  let g; try { g = await bud(env, "x402gate", { nonce: chk.nonce, payer: chk.payer, ip }); } catch { return json({ error: "budget keeper unavailable; nothing was charged" }, 503, X_CORS); }
  if (!g.ok) return [429, 503].includes(g.status) ? json({ error: g.reason }, g.status, X_CORS) : failed(json({ error: g.reason, ...paymentRequired(req, resource) }, g.status || 409, X_CORS));
  const ver = await facilitator(fac, "verify", p, req, fetchImpl, 10000);
  if (ver.isValid !== true) {
    const msg = `payment not valid: ${facCode(ver.invalidReason || (ver.error ? "facilitator_unavailable" : ""))}`;
    return ver.error ? ask(msg) : failed(ask(msg));
  }
  const win = judgeWindow(chk.vb, Date.now(), Number(env.X402_JUDGE_MAX_MS) || JUDGE_MAX_MS);
  if (!win.ok) return ask(`this authorization expires at ${iso(chk.vb)}, too soon to judge and settle it; sign a new one (nothing was charged)`);
  let c; try { c = await bud(env, "x402claim", { nonce: chk.nonce, payer: chk.payer, vb: chk.vb, ip }); } catch { return json({ error: "budget keeper unavailable; nothing was charged" }, 503, X_CORS); }
  if (!c.ok) {
    if (c.spent_out) { if (c.x_only) markXSpent(env); else markSpent(env); }
    return json({ error: `${c.reason}; nothing was charged` }, c.status || 503, { ...X_CORS, ...(c.busy ? { "retry-after": "60" } : {}) });
  }
  const work = paidRun(inp, p, req, chk, win, fac, env, fetchImpl, ctx, ask, resource);
  ctx?.waitUntil?.(work.catch(() => {}));
  return work;
}

/** Everything after the claim: judge, settle, book. Ends the claim with exactly one x402done (or leaves it to the alarm if cut off). */
async function paidRun(inp, p, req, chk, win, fac, env, fetchImpl, ctx, ask, resource) {
  let ended = false;
  const done = async (o) => { if (ended) return null; ended = true; try { return await bud(env, "x402done", { nonce: chk.nonce, ...o }); } catch { return null; } };
  const until = iso(chk.vb), fetchHow = { result_url: `${new URL(resource).origin}/x402/result/${chk.nonce}`,
    result_auth: `header X-RESULT-SIGNATURE: the paying address's personal_sign of "${resultMessage(chk.nonce)}"` };
  try {
    let timer, j = null;
    try {
      j = await Promise.race([judgeOnce(inp, env, fetchImpl, win.deadlineMs),
        new Promise((r) => { timer = setTimeout(() => r(null), Math.max(0, win.deadlineMs - Date.now()) + 2000); })]);
    } catch { j = null; } finally { clearTimeout(timer); }
    if (!j || !j.out) {
      await done({ outcome: "unjudged", spent: j ? j.spent : RESERVE, exhausted: !!j?.exhausted });
      const why = !j ? "the check did not finish in time" : j.exhausted ? SPENT_MSG : "no Telegraph Miner answered in time";
      return json({ error: `${why}. Your payment was not submitted for settlement, so you were not charged; this server will not use it (it expires at ${until}).` },
        j?.exhausted ? 429 : 503, X_CORS);
    }
    const result = resultBody(j, 0); delete result.budget_left_usd;
    await bud(env, "x402settling", { nonce: chk.nonce, spent: j.spent, exhausted: j.exhausted, rec: j.rec, result }).catch(() => {});
    const settleMs = Math.max(1000, Math.min(SETTLE_MAX_MS, chk.vb * 1000 - Date.now() - 2000));
    const st = await facilitator(fac, "settle", p, req, fetchImpl, settleMs);
    let tx = st.success === true && isTxHash(st.transaction) ? st.transaction.toLowerCase() : null;
    const definite = !st.error && st.success === false;   // the facilitator answered and said it failed
    const code = facCode(st.errorReason || (st.error ? "facilitator_unavailable" : ""));
    if (!tx) {
      // No settle tx from the facilitator. Ask Base what happened before saying anything about a charge.
      const rpcs = rpcList(env), o = await authorizationOutcome(rpcs, chk.payer, chk.nonce, fetchImpl);
      if (o.state === "used" && o.tx && (await confirmTransfer(rpcs, o.tx, chk.payer, req.payTo, req.amount, chk.nonce, fetchImpl)) === true) tx = o.tx;
      else if (o.state === "used") {
        await done({ outcome: "settle_failed", spent: j.spent, exhausted: j.exhausted });
        return ask(`settlement failed (${code}). Base shows this authorization as used or cancelled, but no payment of it to this route was found. The result is withheld.`);
      } else if (o.state === "unused" && definite) {
        await done({ outcome: "settle_failed", spent: j.spent, exhausted: j.exhausted });
        return ask(`settlement failed (${code}). Base shows this authorization as unused (block ${o.block}), so you have not been charged. The result is withheld.`);
      } else {
        await done({ outcome: "settle_unknown", spent: j.spent, exhausted: j.exhausted });
        const head = o.state === "unused" ? `settlement not confirmed (${code}). You have not been charged so far, but the facilitator may still submit this authorization until ${until}.`
          : `settlement status unknown (${code}): Base could not be read. The facilitator may still submit this authorization until ${until}.`;
        return ask(`${head} If it is paid, this server books it and keeps the result for 24 hours after that time (see result_url). The result is withheld until then.`, 402, fetchHow);
      }
    }
    const b = await done({ outcome: "paid", spent: j.spent, exhausted: j.exhausted, rec: j.rec, tx });
    if (b && b.ok === false && b.outcome === "settle_failed") return ask("this settlement transaction was already used for another check. The result is withheld.");
    // Only a sale confirmed on Base (this authorization's USDC Transfer to payTo in this tx) gets a ledger row and counts in /api/stats.
    const tries = Math.min(20, Number(env.X402_CONFIRM_TRIES) || 5), gap = Number(env.X402_CONFIRM_GAP_MS ?? 3000);
    const conf = (async () => { for (let i = 0; i < tries; i++) {
      const ok = await confirmTransfer(rpcList(env), tx, chk.payer, req.payTo, req.amount, chk.nonce, fetchImpl);
      if (ok !== null) return bud(env, "x402confirm", { nonce: chk.nonce, tx, ok });
      await sleep(gap); } })();   // if still unknown, the alarm keeps trying
    ctx?.waitUntil?.(conf.catch(() => {}));
    const pres = { success: true, transaction: tx, network: req.network, payer: chk.payer };
    return json({ ...resultBody(j, b?.left ?? 0), payment: { network: req.network, tx, amount: req.amount, asset: req.asset, explorer: `https://basescan.org/tx/${tx}` } },
      200, { ...X_CORS, "PAYMENT-RESPONSE": b64json(pres) });
  } catch {
    // Unexpected: leave the record to the alarm (it books the worst case, or asks Base if a settle was started).
    return json({ error: `the paid check failed; the result is withheld. This authorization can be used only until ${until}; if it is paid, the result can be fetched later`, ...fetchHow }, 502, X_CORS);
  }
}

/** GET /x402/result/<nonce>: a result kept for a payment that settled after the reply. Only the paying address can read it. */
async function x402result(request, env, nonce) {
  if (!/^0x[0-9a-f]{64}$/.test(nonce)) return json({ error: "not found" }, 404, X_CORS);
  const sig = request.headers.get("x-result-signature") || "";
  if (!/^0x[0-9a-fA-F]{130}$/.test(sig)) return json({ error: `send header X-RESULT-SIGNATURE: the paying address's personal_sign of "${resultMessage(nonce)}"` }, 401, X_CORS);
  let r; try { r = await bud(env, "x402result", { nonce }); } catch { return json({ error: "unavailable" }, 503, X_CORS); }
  if (!r.payer) return json({ error: "not found" }, 404, X_CORS);
  let who = null; try { who = (await recoverMessageAddress({ message: resultMessage(nonce), signature: sig })).toLowerCase(); } catch {}
  if (who !== r.payer) return json({ error: "signature is not from the paying address" }, 403, X_CORS);
  if (!r.ok) return json({ error: r.reason || "no result kept for this payment" }, r.status === 202 ? 202 : 404, X_CORS);
  return json({ ...r.result, payment: { network: "eip155:8453", tx: r.tx, amount: X402_AMOUNT, explorer: `https://basescan.org/tx/${r.tx}` } }, 200, X_CORS);
}

// Remote MCP server (Streamable HTTP, stateless, JSON responses): POST /mcp with JSON-RPC 2.0. One tool, done_check, which runs the same
// capped check as /api/check. No CORS headers, and a foreign Origin is refused, so a web page can't spend the budget through a visitor.
const MCP_TOOL = {
  name: "done_check",
  description: "Call this BEFORE telling the user a task is finished. It checks the actual result against the task (a paid Telegraph Miner judges it on testnet; "
    + "required strings are checked for free) and returns SUBMIT (finish), FIX (redo using the reason) or HOLD (ask the user), with a receipt.",
  inputSchema: { type: "object", required: ["task", "result"], additionalProperties: false, properties: {
    task: { type: "string", description: "What the user asked for." },
    result: { type: "string", description: "What you produced. Task + result at most 2,000 characters." },
    mustInclude: { type: "array", items: { type: "string" }, maxItems: 5, description: "Optional strings the result must contain." } } },
};
const MCP_NEXT = { SUBMIT: "You may tell the user it is done.", FIX: "Do not say done: fix the result using the reason, then call done_check again.",
  HOLD: "Do not say done: tell the user the check was unclear and show your result." };
async function mcp(request, env, fetchImpl, ctx) {
  const u = new URL(request.url), origin = request.headers.get("origin");
  if (origin && origin !== u.origin) return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "cross-origin requests are not accepted" } }, 403);
  if (request.method !== "POST") return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "POST JSON-RPC to this endpoint (stateless; no SSE stream)" } }, 405, { allow: "POST" });
  const raw = await readCapped(request, 8192);
  if (raw === null) return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "request too large" } }, 413);
  let m; try { m = JSON.parse(raw); } catch { return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }, 400); }
  if (Array.isArray(m) || !m || typeof m !== "object") return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "send one JSON-RPC message" } }, 400);
  const id = m.id ?? null, ok = (result) => json({ jsonrpc: "2.0", id, result }), err = (code, message) => json({ jsonrpc: "2.0", id, error: { code, message } });
  if (m.id === undefined) return new Response(null, { status: 202 });   // notifications
  switch (m.method) {
    case "initialize": return ok({ protocolVersion: typeof m.params?.protocolVersion === "string" ? m.params.protocolVersion : "2025-06-18",
      capabilities: { tools: { listChanged: false } }, serverInfo: { name: "donecheck", version: "0.1.0" },
      instructions: "Never tell the user a task is done without a SUBMIT from done_check. On FIX, redo it; on HOLD, show the result and ask." });
    case "ping": return ok({});
    case "tools/list": return ok({ tools: [MCP_TOOL] });
    case "tools/call": {
      if (m.params?.name !== "done_check") return err(-32602, "unknown tool");
      const a = m.params.arguments || {};
      const inner = new Request(`${u.origin}/api/check`, { method: "POST", headers: { "content-type": "application/json",
        "cf-connecting-ip": request.headers.get("cf-connecting-ip") || "", "x-donecheck-client": "donecheck-mcp-remote/0.1.0",
        // our own runs through MCP (Hermes/OpenClaw cron demos) must count as ours, not outside: pass the own header through
        ...(request.headers.get("x-donecheck-own") ? { "x-donecheck-own": request.headers.get("x-donecheck-own") } : {}) },
        body: JSON.stringify({ task: a.task, result: a.result, mustInclude: a.mustInclude ?? [] }) });
      const r = await check(inner, env, fetchImpl, ctx);
      const v = await r.json();
      if (!["SUBMIT", "FIX", "HOLD"].includes(v.verdict)) {
        const bad = r.status === 400;
        return ok({ content: [{ type: "text", text: bad ? `Input error: ${v.error}. Fix the arguments and call done_check again.` : `HOLD: no check could be made (${v.error || r.status}). Do not say done: show your result and ask the user.` }],
          structuredContent: bad ? undefined : { verdict: "HOLD", error: v.error || `HTTP ${r.status}` }, isError: bad });
      }
      const rec = v.receipt?.receipt_hash ? ` (receipt ${v.receipt.receipt_hash}, epoch ${v.receipt.epoch_id})` : "";
      const miss = v.missing?.length ? ` Missing: ${v.missing.join(", ")}.` : "";
      return ok({ content: [{ type: "text", text: `${v.verdict}: ${(v.reasons || []).join(" | ")}${miss}${rec}\n${MCP_NEXT[v.verdict]}` }], structuredContent: v, isError: false });
    }
    default: return err(-32601, "method not found");
  }
}

export default {
  async fetch(request, env, ctx, fetchImpl = fetch) {
    const u = new URL(request.url);
    // Short-window limit per connection on the API (Workers rate-limiting binding, if configured), before any Durable Object call.
    if ((u.pathname.startsWith("/api/") || u.pathname === "/mcp" || u.pathname.startsWith("/x402/")) && env.RL) {
      try { const { success } = await env.RL.limit({ key: await clientKey(request.headers.get("cf-connecting-ip"), "rl") }); if (!success) return json({ error: "too many requests; try again in a minute" }, 429, { "retry-after": "60" }); } catch {}
    }
    if (u.pathname === "/" && (request.method === "GET" || request.method === "HEAD")) return new Response(PAGE, { headers: { "content-type": "text/html; charset=utf-8", ...SEC } });
    if (u.pathname === "/api/stats" && request.method === "GET") {
      // Public, read-only counts (no personal data), readable from the replay page on another origin.
      try { return json(await bud(env, "stats"), 200, { "access-control-allow-origin": "*" }); } catch { return json({ error: "unavailable" }, 503); }
    }
    if (u.pathname === "/api/badge" && request.method === "GET") {
      try { return json(badge(await bud(env, "stats")), 200, { "access-control-allow-origin": "*", "cache-control": "public, max-age=300" }); } catch { return json({ error: "unavailable" }, 503); }
    }
    if (u.pathname === "/api/ledger" && request.method === "GET") {
      try { return json(await bud(env, "ledger"), 200, { "access-control-allow-origin": "*", "cache-control": "no-store" }); } catch { return json({ error: "unavailable" }, 503); }
    }
    if (u.pathname === "/ledger" && (request.method === "GET" || request.method === "HEAD")) {
      try {
        const l = await bud(env, "ledger"), node = env.TELEGRAPH_NODE || "https://devnode.telegraphprotocol.com";
        const checked = request.method === "GET" ? await checkReceipts(l.rows, node, fetchImpl) : {};
        return new Response(ledgerPage(l.rows, node, checked, new Date().toISOString()), { headers: { "content-type": "text/html; charset=utf-8", ...SEC } });
      }
      catch { return json({ error: "unavailable" }, 503); }
    }
    if (u.pathname === "/api/budget" && request.method === "GET") {
      try { const b = await bud(env, "left"); return json({ left_usd: b.left / 1e6, cap_usd: b.cap / 1e6 }); } catch { return json({ error: "unavailable" }, 503); }
    }
    if (u.pathname === "/mcp") return mcp(request, env, fetchImpl, ctx);
    if (u.pathname === "/x402/check") {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...X_CORS, "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type, payment-signature", "access-control-max-age": "600" } });
      if (request.method !== "POST") return json({ error: "POST a JSON check request; see the 402 answer for the price" }, 405, { allow: "POST, OPTIONS", ...X_CORS });
      return x402check(request, env, fetchImpl, ctx);
    }
    const rm = /^\/x402\/result\/(0x[0-9a-f]{64})$/.exec(u.pathname);
    if (rm && request.method === "GET") return x402result(request, env, rm[1]);
    if (u.pathname === "/api/check" && request.method === "POST") {
      // Same-origin only: a browser on another site can't spend our budget through a visitor.
      const origin = request.headers.get("origin");
      if (origin && origin !== u.origin) return json({ error: "cross-origin requests are not accepted" }, 403);
      return check(request, env, fetchImpl, ctx);
    }
    return json({ error: "not found" }, 404);
  },
};
