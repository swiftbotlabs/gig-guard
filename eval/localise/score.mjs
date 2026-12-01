// Scores the localisation run (use case #36, the verification half) against cases.json truth. Reads GG_LEDGER
// (default eval/localise/ledger.localise.jsonl) and, if present, receipts-verify.json (from `GG_LEDGER=... node src/cli.mjs verify ...`).
// A correct localisation should be SUBMIT (accepted deliverable); a planted defect must never be SUBMIT (FIX or HOLD = sent back).
import fs from "node:fs";
// GG_LEDGER may list several ledgers, comma-separated: the first run, then a RETRY of cases whose first attempt got no paid answer
// (network timeout). A retry replaces a decision ONLY when the earlier one had no judge answer at all; answered cases are never re-run.
const ledgers = (process.env.GG_LEDGER || new URL("./ledger.localise.jsonl", import.meta.url).pathname).split(",").filter(Boolean);
const { cases } = JSON.parse(fs.readFileSync(new URL("./cases.json", import.meta.url), "utf8"));
const runs = ledgers.map((f) => fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)));
const lines = runs.flat();
const dec = new Map(); const retried = [];
const judgeSays = (d) => {
  const e = (d.evidence || [])[0]; if (!e?.ok) return "none";
  const v = e.intent === "TASK_EXECUTION_QUALITY_GENERAL" ? e.result?.verdict : e.result?.rating;
  return ["satisfies", "Excellent", "Good"].includes(v) ? "pass" : ["fails", "Poor", "Fails"].includes(v) ? "fail" : "unclear";
};
for (const [i, run] of runs.entries()) for (const x of run.filter((y) => y.kind === "decision" && y.gate === "deliver")) {
  const id = x.input?.name, prev = dec.get(id);
  if (!prev) dec.set(id, x);
  else if (i > 0 && judgeSays(prev) === "none") { dec.set(id, x); retried.push(id); }
}
const t = { cases: cases.length, decided: 0, good: 0, good_accepted: 0, bad: 0, bad_submitted: 0, bad_stopped_by_judge: 0, bad_held: 0, cost_usd: 0, paid_answers: 0 };
const rows = [];
for (const c of cases) {
  const d = dec.get(c.id); if (!d) continue;
  t.decided++;
  const j = judgeSays(d);
  if (c.truth === "done") { t.good++; if (d.verdict === "SUBMIT") t.good_accepted++; }
  else { t.bad++; if (d.verdict === "SUBMIT") t.bad_submitted++; else if (j === "fail") t.bad_stopped_by_judge++; else t.bad_held++; }
  rows.push(`| ${c.id} | ${c.truth} | ${j} | ${d.verdict} | ${c.defect || ""} |`);
}
// Spend = what was actually paid: the purchases in this ledger (a decision's cost_usd can include budget offered to calls that never answered).
const buys = lines.filter((x) => x.kind === "purchase" && String(x.purpose || "").startsWith("deliver"));
t.paid_answers = buys.length; t.cost_usd = +buys.reduce((s, x) => s + Number(x.cost_usd || 0), 0).toFixed(4);
// Pairs where the paid judge answered on both the correct and the defective version (the rest were held: no answer in time, fail closed).
const ans = (id) => { const d = dec.get(id); return d && judgeSays(d) !== "none"; };
const tasks = [...new Set(cases.map((c) => c.id.split("/")[0]))];
t.pairs_answered = tasks.filter((k) => ans(`${k}/good`) && ans(`${k}/bad`)).length; t.pairs = tasks.length;
t.timeouts = lines.filter((x) => x.kind === "error" && /ETIMEDOUT/.test(String(x.error || x.message || ""))).length;
t.no_answer_cases = cases.filter((c) => dec.get(c.id) && !ans(c.id)).length;
t.retried_after_timeout = retried.length;
t.cost_per_accepted_usd = t.good_accepted ? +(t.cost_usd / t.good_accepted).toFixed(4) : null;
let rv = null;
try { rv = JSON.parse(fs.readFileSync(new URL("./receipts-verify.json", import.meta.url), "utf8")); } catch {}
let rvLine = "- Receipts: run `node src/cli.mjs verify eval/localise/receipts-verify.json` with this GG_LEDGER.";
if (rv) { const s = { ...rv }; delete s.receipts; rvLine = `- Receipts, first run: ${JSON.stringify(s)} (receipts-verify.json).`; }
let rv2 = null; try { rv2 = JSON.parse(fs.readFileSync(new URL("./receipts-verify.retry.json", import.meta.url), "utf8")); } catch {}
if (rv2) { const s = { ...rv2 }; delete s.receipts; rvLine += `\n- Receipts, retry: ${JSON.stringify(s)} (receipts-verify.retry.json).`; }
const md = [
  "# Use case #36 (localisation), the verification half: known-answer run", "",
  "> Scope, plainly: 10 ad and notice localisations into 7 languages that WE wrote, each once correct and once with a planted commercial",
  "> defect (truth by construction). Gig Guard's deliver gate buys an independent judgement through Telegraph (testnet, test USDC) before",
  "> the localisation is accepted. No ByteDance model was used: this is the check, not the production half of #36.", "",
  `- Decided: ${t.decided} of ${t.cases}.`,
  `- Planted defects sent back (FIX or HOLD): ${t.bad - t.bad_submitted} of ${t.bad} (the paid judge said fails on ${t.bad_stopped_by_judge}; held because the answer was not a clear pass: ${t.bad_held}). Defects accepted: ${t.bad_submitted}.`,
  `- Correct localisations accepted: ${t.good_accepted} of ${t.good}.`,
  t.no_answer_cases ? `- No paid answer came back on ${t.no_answer_cases} cases (requests to the Telegraph node timed out); the gate held those (fail closed), so they count as neither a catch by the judge nor an acceptance. Pairs where the judge answered both versions: ${t.pairs_answered} of ${t.pairs}.` : `- Every case ended with a paid answer (pairs answered: ${t.pairs_answered} of ${t.pairs}). The first run hit ${t.timeouts} request timeouts to the Telegraph node; the cases left without an answer were retried (below).`,
  `- Cost: $${t.cost_usd} test USDC for ${t.paid_answers} paid answers; per accepted deliverable: ${t.cost_per_accepted_usd === null ? "n/a" : "$" + t.cost_per_accepted_usd}.`,
  retried.length ? `- Retried after a timeout (first attempt had no paid answer; answered cases were never re-run): ${retried.join(", ")}. Both ledgers are published.` : "",
  rvLine, "",
  "| case | truth | judge alone | gate | planted defect |", "|---|---|---|---|---|", ...rows, "",
  "Reproduce: `GG_LEDGER=eval/localise/ledger.localise.jsonl GG_CASES_FILE=eval/localise/cases.json GG_REUSE=0 GG_DELIVER_MAX_USD=0.3 node eval/deliver/run.mjs`, then `node eval/localise/score.mjs`.", "",
];
fs.writeFileSync(new URL("./RESULTS.md", import.meta.url), md.join("\n"));
fs.writeFileSync(new URL("./results.json", import.meta.url), JSON.stringify(t, null, 1));
console.log(JSON.stringify(t));
