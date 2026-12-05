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
import { requirements, paymentRequired, b64json, unb64json, checkPayload, facilitator, facilitatorUrl, isTxHash, facCode, judgeWindow, rpcList, confirmTransfer, authorizationOutcome, X402_AMOUNT } from "./x402.mjs";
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

/** Budget keeper: one instance for the whole service. Storage: day, spent and reserved μUSDC, checks per client; for the paid route
 *  also per-connection failure counts, per-payer locks and failed settles (in the day's state), and one key per payment nonce. */
const X402_FAIL_MAX = 10, X402_PAYER_FAILS = 2, NONCE_INDEX_MAX = 20000, STALE_MS = 10 * 60 * 1000;
export class Budget {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }
  async state() {
    const day = utcDay();
    let s = await this.ctx.storage.get("s");
    if (!s || s.day !== day) s = { day, spent: 0, reserved: 0, clients: {} };
    s.xfail = s.xfail || {}; s.payers = s.payers || {};
    return s;
  }
  /** Budget part of a reservation. spent_out: what was really spent leaves no room (stop for the day); otherwise the room is only
   *  held by checks in flight (busy, retry soon). */
  room(s) {
    const cap = Number(this.env.DAY_CAP_UUSDC || 200000);
    if (s.spent + RESERVE > cap) return { ok: false, spent_out: true, reason: "today's testnet budget for the hosted check is used up; it resets at 00:00 UTC (or run it yourself, see the tutorial)" };
    if (s.spent + s.reserved + RESERVE > cap) return { ok: false, busy: true, reason: "the hosted check is busy (today's budget is held by checks in flight); retry in a minute" };
    return { ok: true };
  }
  /** Reserves the worst case for one free check. Returns { ok, reason, spent_out, busy, left }. */
  async reserve(client) {
    const cap = Number(this.env.DAY_CAP_UUSDC || 200000), ipMax = Number(this.env.IP_MAX || 5);
    const s = await this.state();
    if ((s.clients[client] || 0) >= ipMax) return { ok: false, reason: `this connection has used its ${ipMax} checks for today (UTC)` };
    const room = this.room(s); if (!room.ok) return room;
    s.clients[client] = (s.clients[client] || 0) + 1; s.reserved += RESERVE;
    await this.ctx.storage.put("s", s);
    return { ok: true, left: cap - s.spent - s.reserved };
  }
  // ---- paid route (x402) ----
  /** Read-only gate before the facilitator is asked: connection failure limit, replayed nonce, payer locked or blocked. */
  async x402gate(nonce, payer, ip) {
    const s = await this.state(), lim = Number(this.env.X402_FAIL_MAX || X402_FAIL_MAX);
    if ((s.xfail[ip] || 0) >= lim) return { ok: false, status: 429, reason: `this connection has had ${lim} failed paid requests today (UTC); try again tomorrow` };
    const n = await this.ctx.storage.get(`n:${nonce}`);
    if (n) return { ok: false, status: 409, reason: "this payment was already used; sign a new one" };
    const p = s.payers[payer];
    if (p && p.fails >= X402_PAYER_FAILS) return { ok: false, status: 403, reason: "payments from this address failed to settle twice today (UTC); try again tomorrow" };
    if (p && p.lock && Date.now() - p.lock < STALE_MS) return { ok: false, status: 409, reason: "a paid check from this address is in progress; wait for it to finish" };
    return { ok: true };
  }
  async x402fail(ip) { const s = await this.state(); s.xfail[ip] = (s.xfail[ip] || 0) + 1; await this.ctx.storage.put("s", s); return { ok: true }; }
  /** After /verify: claims the nonce, locks the payer and reserves the budget in one step (the Durable Object runs it atomically).
   *  The nonce record is the bookkeeping record of the paid check until x402done. */
  async x402claim(nonce, payer, vb) {
    const g = await this.x402gate(nonce, payer, "-"); if (!g.ok) return g;
    const s = await this.state(), room = this.room(s);
    if (!room.ok) return { ...room, status: room.spent_out ? 429 : 503 };
    const idx = (await this.ctx.storage.get("NX")) || [];
    if (idx.length >= NONCE_INDEX_MAX) return { ok: false, status: 503, reason: "busy; retry in a few minutes" };
    s.reserved += RESERVE; s.payers[payer] = { ...(s.payers[payer] || { fails: 0 }), lock: Date.now() };
    await this.ctx.storage.put(`n:${nonce}`, { s: "pending", ts: Date.now(), vb, payer, day: s.day });
    idx.push(nonce); await this.ctx.storage.put("NX", idx);
    await this.ctx.storage.put("s", s);
    await this.schedule();
    return { ok: true };
  }
  /** Ends a claimed paid check. outcome: "paid" (settled: ledger row + booked) | "unjudged" (no verdict: not settled) |
   *  "settle_failed" (judged, not paid: counts against the payer) | "release" (nothing ran: the nonce is forgotten). */
  async x402done(a) {
    const k = `n:${a.nonce}`, cur = await this.ctx.storage.get(k);
    if (!cur || cur.s !== "pending") return { ok: false };
    const s0 = await this.state(), p = s0.payers[cur.payer];
    if (p) { p.lock = null; if (a.outcome === "settle_failed") p.fails = (p.fails || 0) + 1; }
    await this.ctx.storage.put("s", s0);
    if (a.outcome === "release") {
      await this.ctx.storage.delete(k);
      const idx = ((await this.ctx.storage.get("NX")) || []).filter((x) => x !== a.nonce); await this.ctx.storage.put("NX", idx);
      return this.release();
    }
    await this.ctx.storage.put(k, { ...cur, s: "used", outcome: a.outcome });
    const paid = a.outcome === "paid";
    return this.settle(a.spent, !!a.exhausted, !!a.judged, "x402", paid ? a.rec : null, false,
      { paid, tx: paid ? a.tx : null, amount: X402_AMOUNT_N, outcome: a.outcome });
  }
  /** On-chain confirmation of a settle tx (USDC Transfer to payTo): only confirmed sales count as sales and revenue. */
  async x402confirm(tx, ok) {
    if (!/^0x[0-9a-f]{64}$/.test(tx)) return { ok: false };
    const t = (await this.ctx.storage.get("t")) || {}, x = t.x402; if (!x) return { ok: false };
    const L = (await this.ctx.storage.get("L")) || [], row = L.find((r) => r.x402_tx === tx && r.confirmed === false);
    if (!row) return { ok: false };
    x.settled_unconfirmed = Math.max(0, (x.settled_unconfirmed || 0) - 1);
    if (ok === true) { row.confirmed = true; x.sales += 1; x.revenue_uusdc += X402_AMOUNT_N; x.last_tx = tx; }
    else { row.confirmed = "not found on chain"; x.not_confirmed = (x.not_confirmed || 0) + 1; }
    await this.ctx.storage.put("L", L); await this.ctx.storage.put("t", t);
    return { ok: true };
  }
  async schedule() { try { if (this.ctx.storage.setAlarm && !(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + 5 * 60 * 1000); } catch {} }
  /** Durable Object alarm: forgets used nonces once their authorization has expired (they can no longer be settled), and closes
   *  paid checks left pending by a crash (reservation and payer lock released, nonce kept as used until it expires). */
  async alarm() {
    const now = Date.now(), idx = (await this.ctx.storage.get("NX")) || [], keep = [];
    for (const n of idx) {
      const r = await this.ctx.storage.get(`n:${n}`);
      if (!r) continue;
      if (r.s === "pending" && now - r.ts > STALE_MS) {
        const s = await this.state(); if (r.day === s.day) s.reserved = Math.max(0, s.reserved - RESERVE);
        if (s.payers[r.payer]) s.payers[r.payer].lock = null; await this.ctx.storage.put("s", s);
        await this.ctx.storage.put(`n:${n}`, { ...r, s: "used", outcome: "stale" }); keep.push(n); continue;
      }
      if (r.s === "used" && now > (Number(r.vb) + 60) * 1000) { await this.ctx.storage.delete(`n:${n}`); continue; }
      keep.push(n);
    }
    await this.ctx.storage.put("NX", keep);
    if (keep.length && this.ctx.storage.setAlarm) await this.ctx.storage.setAlarm(now + 5 * 60 * 1000);
    return { kept: keep.length };
  }
  // ---- booking ----
  /** Gives back one reservation without counting a check. */
  async release() { const s = await this.state(); s.reserved = Math.max(0, s.reserved - RESERVE); await this.ctx.storage.put("s", s); return { ok: true, left: Math.max(0, Number(this.env.DAY_CAP_UUSDC || 200000) - s.spent - s.reserved) }; }
  /** Releases the reservation and books what was actually signed (failed signed requests included). */
  async settle(spentUusdc, exhausted = false, judged = false, via = "other", rec = null, own = false, x402 = null) {
    const cap = Number(this.env.DAY_CAP_UUSDC || 200000);
    const s = await this.state();
    // Activation counter: checks that ran, how many got a paid judgement, and distinct connections per UTC day. Counts only:
    // no task text, no address, no hash is kept beyond the day's rate-limit map.
    const t = (await this.ctx.storage.get("t")) || { checks: 0, judged: 0, days: {} };
    t.checks += 1; if (judged) t.judged += 1;
    t.clients = t.clients || {}; t.clients[via] = (t.clients[via] || 0) + 1;   // which integration ran it (fixed allow-list, see viaOf)
    // Split since 29 Nov 2026: checks we ran ourselves vs everyone else. Counts from before the split stay in 'before_split' (mixed).
    if (!t.split) { t.split = { since: new Date().toISOString(), own: { checks: 0, judged: 0 }, outside: { checks: 0, judged: 0 }, before_split: { checks: t.checks - 1, judged: t.judged - (judged ? 1 : 0) } }; }
    if (x402) {
      // Paid x402 checks are counted apart from the free hosted checks. sales and revenue count only sales confirmed on Base.
      t.x402 = t.x402 || { network: "eip155:8453", sales: 0, revenue_uusdc: 0, settled_unconfirmed: 0, not_settled: 0, unjudged: 0, last_tx: null };
      if (x402.paid && /^0x[0-9a-f]{64}$/i.test(String(x402.tx || ""))) t.x402.settled_unconfirmed = (t.x402.settled_unconfirmed || 0) + 1;
      else if (x402.outcome === "unjudged") t.x402.unjudged = (t.x402.unjudged || 0) + 1;
      else t.x402.not_settled += 1;
    } else { const k = own ? "own" : "outside"; t.split[k].checks += 1; if (judged) t.split[k].judged += 1; }
    t.days[s.day] = { checks: (t.days[s.day]?.checks || 0) + 1, connections: Object.keys(s.clients).length };
    for (const d of Object.keys(t.days).sort().slice(0, -60)) delete t.days[d];
    await this.ctx.storage.put("t", t);
    // A paid check gets a ledger row only once it is settled (an unpaid verdict is never published).
    const row = x402 && !x402.paid ? null : ledgerRow(rec, via, own, x402);
    if (row) { const L = (await this.ctx.storage.get("L")) || []; L.push(row); await this.ctx.storage.put("L", L.slice(-LEDGER_MAX)); }
    s.reserved = Math.max(0, s.reserved - RESERVE); s.spent += Math.max(0, Number(spentUusdc) || 0);
    if (exhausted) s.spent = Math.max(s.spent, cap);   // the escrow is empty: stop for the day
    await this.ctx.storage.put("s", s);
    return { left: Math.max(0, cap - s.spent - s.reserved) };
  }
  async ledger() { const L = (await this.ctx.storage.get("L")) || []; return { rows: L.slice().reverse(), kept: LEDGER_MAX }; }
  async stats() { const t = (await this.ctx.storage.get("t")) || { checks: 0, judged: 0, days: {} }; return { clients: {}, ...t }; }
  async left() { const cap = Number(this.env.DAY_CAP_UUSDC || 200000), s = await this.state(); return { left: Math.max(0, cap - s.spent - s.reserved), cap }; }
  // Classic Durable Object fetch interface (internal only: the binding is not reachable from the internet).
  async fetch(request) {
    const op = new URL(request.url).pathname.slice(1), a = request.method === "POST" ? await request.json() : {};
    const hex32 = (x) => (/^0x[0-9a-f]{64}$/.test(String(x)) ? String(x) : null), addr = (x) => (/^0x[0-9a-f]{40}$/.test(String(x)) ? String(x) : null);
    if (op === "reserve") return Response.json(await this.reserve(String(a.client || "")));
    if (op === "release") return Response.json(await this.release());
    if (op === "settle") return Response.json(await this.settle(a.spent, !!a.exhausted, !!a.judged, viaOf(a.via), a.rec || null, a.own === true));
    if (op.startsWith("x402")) {
      const nonce = hex32(a.nonce), payer = addr(a.payer);
      if (op === "x402gate") return Response.json(nonce && payer ? await this.x402gate(nonce, payer, String(a.ip || "")) : { ok: false, status: 400, reason: "bad payment" });
      if (op === "x402fail") return Response.json(await this.x402fail(String(a.ip || "")));
      if (op === "x402claim") return Response.json(nonce && payer && Number.isInteger(a.vb) ? await this.x402claim(nonce, payer, a.vb) : { ok: false, status: 400, reason: "bad payment" });
      if (op === "x402done" && nonce && ["paid", "unjudged", "settle_failed", "release"].includes(a.outcome))
        return Response.json(await this.x402done({ nonce, outcome: a.outcome, spent: a.spent, exhausted: a.exhausted, judged: a.judged, rec: a.rec || null, tx: hex32(a.tx) }));
      if (op === "x402confirm") return Response.json(await this.x402confirm(String(a.tx || ""), a.ok));
      if (op === "x402alarm") return Response.json(await this.alarm());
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
// Order: config -> input -> (no PAYMENT-SIGNATURE: 402) -> payload matches our requirements exactly -> read-only gate (connection
// failure limit, replayed nonce, payer busy or blocked) -> facilitator /verify -> enough time left to judge and settle -> claim (nonce +
// payer lock + budget reservation, atomic in the Durable Object) -> the check, with a hard deadline 20 s before the authorization
// expires -> only with a judged verdict: facilitator /settle -> 200. No verdict leaves the worker, and none is published, unless the
// payment settled. Judging, settling and booking run inside ctx.waitUntil, so a buyer who disconnects can't cut them short.
// Paid calls skip the per-connection free limit (IP_MAX) but share the global testnet DAY_CAP_UUSDC with free checks.
const X_CORS = { "access-control-allow-origin": "*", "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE" };
const iso = (sec) => new Date(sec * 1000).toISOString().replace(".000Z", "Z");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function x402check(request, env, fetchImpl, ctx) {
  const req = requirements(env.X402_PAY_TO);
  if (!req || !/^0x[0-9a-fA-F]{64}$/.test(env.DONECHECK_PAYER_KEY || "")) return json({ error: "the paid route is not configured" }, 503, X_CORS);
  const fac = facilitatorUrl(env);
  if (!fac) return json({ error: "the paid route is not configured" }, 503, X_CORS);
  const { inp, res } = await readInput(request);
  if (res) { for (const [k, v] of Object.entries(X_CORS)) res.headers.set(k, v); return res; }
  const resource = new URL(request.url).origin + "/x402/check";
  const ask = (error, status = 402) => { const pr = paymentRequired(req, resource, error);
    return json({ ...pr, price_usd: 0.01, how: "x402 v2: sign an EIP-3009 transferWithAuthorization for accepts[0] and resend this request with a PAYMENT-SIGNATURE header" }, status,
      { ...X_CORS, "PAYMENT-REQUIRED": b64json(pr) }); };
  if (isSpent(env)) return json({ error: SPENT_MSG + "; nothing was charged" }, 429, X_CORS);
  const hdr = request.headers.get("payment-signature");
  if (!hdr) return ask("PAYMENT-SIGNATURE header is required");
  const ip = await clientKey(request.headers.get("cf-connecting-ip"));
  const failed = async (r) => { await bud(env, "x402fail", { ip }).catch(() => {}); return r; };   // counts toward X402_FAIL_MAX
  const p = unb64json(hdr), chk = checkPayload(p, req);
  if (!chk.ok) return failed(ask(chk.error));
  let g; try { g = await bud(env, "x402gate", { nonce: chk.nonce, payer: chk.payer, ip }); } catch { return json({ error: "budget keeper unavailable; nothing was charged" }, 503, X_CORS); }
  if (!g.ok) return g.status === 429 ? json({ error: g.reason }, 429, X_CORS) : failed(json({ error: g.reason, ...paymentRequired(req, resource) }, g.status || 409, X_CORS));
  const ver = await facilitator(fac, "verify", p, req, fetchImpl, 15000);
  if (ver.isValid !== true) {
    const msg = `payment not valid: ${facCode(ver.invalidReason || (ver.error ? "facilitator_unavailable" : ""))}`;
    return ver.error ? ask(msg) : failed(ask(msg));
  }
  const win = judgeWindow(chk.vb, Date.now(), Number(env.X402_JUDGE_MAX_MS) || 75000);
  if (!win.ok) return ask(`this authorization expires at ${iso(chk.vb)}, too soon to judge and settle it; sign a new one (nothing was charged)`);
  let c; try { c = await bud(env, "x402claim", { nonce: chk.nonce, payer: chk.payer, vb: chk.vb }); } catch { return json({ error: "budget keeper unavailable; nothing was charged" }, 503, X_CORS); }
  if (!c.ok) {
    if (c.spent_out) markSpent(env);
    return json({ error: `${c.reason}; nothing was charged` }, c.status || 503, { ...X_CORS, ...(c.busy ? { "retry-after": "60" } : {}) });
  }
  const work = paidRun(inp, p, req, chk, win, fac, env, fetchImpl, ctx, ask);
  ctx?.waitUntil?.(work.catch(() => {}));
  return work;
}

/** Everything after the claim: judge, settle, book. Always ends the claim with exactly one x402done. */
async function paidRun(inp, p, req, chk, win, fac, env, fetchImpl, ctx, ask) {
  let ended = false;
  const done = async (o) => { if (ended) return null; ended = true; try { return await bud(env, "x402done", { nonce: chk.nonce, ...o }); } catch { return null; } };
  try {
    let timer, j = null;
    try {
      j = await Promise.race([judgeOnce(inp, env, fetchImpl, win.deadlineMs),
        new Promise((r) => { timer = setTimeout(() => r(null), Math.max(0, win.deadlineMs - Date.now()) + 2000); })]);
    } catch { j = null; } finally { clearTimeout(timer); }
    if (!j || !j.out) {
      await done({ outcome: "unjudged", spent: j ? j.spent : RESERVE, exhausted: !!j?.exhausted, judged: false });
      const why = !j ? "the check did not finish in time" : j.exhausted ? SPENT_MSG : "no Telegraph Miner answered";
      return json({ error: `${why}. Your payment was not submitted for settlement, so you were not charged; this server will not use it (it expires at ${iso(chk.vb)}).` },
        j?.exhausted ? 429 : 503, X_CORS);
    }
    const settleMs = Math.max(1000, Math.min(30000, chk.vb * 1000 - Date.now() - 2000));
    const st = await facilitator(fac, "settle", p, req, fetchImpl, settleMs);
    let tx = st.success === true && isTxHash(st.transaction) ? st.transaction.toLowerCase() : null;
    if (!tx) {
      // The facilitator did not confirm. Ask Base what happened to the authorization before saying anything about a charge.
      const rpcs = rpcList(env), code = facCode(st.errorReason || (st.error ? "facilitator_unavailable" : ""));
      const o = await authorizationOutcome(rpcs, chk.payer, chk.nonce, fetchImpl);
      if (o.state === "used" && o.tx && (await confirmTransfer(rpcs, o.tx, chk.payer, req.payTo, req.amount, fetchImpl)) === true) tx = o.tx.toLowerCase();
      else {
        await done({ outcome: "settle_failed", spent: j.spent, exhausted: j.exhausted, judged: true });
        const msg = o.state === "unused" ? `settlement failed (${code}). Base shows this authorization as unused, so you have not been charged; it can be used only until ${iso(chk.vb)}`
          : o.state === "used" ? `settlement failed (${code}). Base shows this authorization as used or cancelled, but no payment of it to this route was found`
          : `settlement status unknown (${code}). This authorization can be used only until ${iso(chk.vb)}; if your USDC balance on Base is unchanged after that, you were not charged`;
        return ask(`${msg}. The result is withheld.`);
      }
    }
    const b = await done({ outcome: "paid", spent: j.spent, exhausted: j.exhausted, judged: true, rec: j.rec, tx });
    // Only a sale confirmed on Base (a USDC Transfer of the price from the payer to payTo in this tx) counts in /api/stats.
    const tries = Math.min(20, Number(env.X402_CONFIRM_TRIES) || 10), gap = Number(env.X402_CONFIRM_GAP_MS ?? 3000);
    const conf = (async () => { for (let i = 0; i < tries; i++) {
      const ok = await confirmTransfer(rpcList(env), tx, chk.payer, req.payTo, req.amount, fetchImpl);
      if (ok !== null) return bud(env, "x402confirm", { tx, ok });
      await sleep(gap); } })();
    ctx?.waitUntil?.(conf.catch(() => {}));
    const pres = { success: true, transaction: tx, network: req.network, payer: chk.payer };
    return json({ ...resultBody(j, b?.left ?? 0), payment: { network: req.network, tx, amount: req.amount, asset: req.asset, explorer: `https://basescan.org/tx/${tx}` } },
      200, { ...X_CORS, "PAYMENT-RESPONSE": b64json(pres) });
  } catch {
    await done({ outcome: "settle_failed", spent: RESERVE, judged: false });
    return json({ error: `the paid check failed; the result is withheld. This authorization can be used only until ${iso(chk.vb)}` }, 502, X_CORS);
  }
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
    if (u.pathname === "/api/check" && request.method === "POST") {
      // Same-origin only: a browser on another site can't spend our budget through a visitor.
      const origin = request.headers.get("origin");
      if (origin && origin !== u.origin) return json({ error: "cross-origin requests are not accepted" }, 403);
      return check(request, env, fetchImpl, ctx);
    }
    return json({ error: "not found" }, 404);
  },
};
