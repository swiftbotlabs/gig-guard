// Scores the localisation run (use case #36, the verification half) against cases.json truth. Reads GG_LEDGER
// (default eval/localise/ledger.localise.jsonl) and, if present, receipts-verify.json (from `GG_LEDGER=... node src/cli.mjs verify ...`).
// A correct localisation should be SUBMIT (accepted deliverable); a planted defect must never be SUBMIT (FIX or HOLD = sent back).
import fs from "node:fs";
const ledger = process.env.GG_LEDGER || new URL("./ledger.localise.jsonl", import.meta.url).pathname;
const { cases } = JSON.parse(fs.readFileSync(new URL("./cases.json", import.meta.url), "utf8"));
const lines = fs.readFileSync(ledger, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const dec = new Map(lines.filter((x) => x.kind === "decision" && x.gate === "deliver").map((x) => [x.input?.name, x]));
const judgeSays = (d) => {
  const e = (d.evidence || [])[0]; if (!e?.ok) return "none";
  const v = e.intent === "TASK_EXECUTION_QUALITY_GENERAL" ? e.result?.verdict : e.result?.rating;
  return ["satisfies", "Excellent", "Good"].includes(v) ? "pass" : ["fails", "Poor", "Fails"].includes(v) ? "fail" : "unclear";
};
const t = { cases: cases.length, decided: 0, good: 0, good_accepted: 0, bad: 0, bad_submitted: 0, bad_stopped_by_judge: 0, bad_held: 0, cost_usd: 0, paid_answers: 0 };
const rows = [];
for (const c of cases) {
  const d = dec.get(c.id); if (!d) continue;
  t.decided++; t.cost_usd += Number(d.cost_usd || 0); t.paid_answers += (d.receipts || []).length;
  const j = judgeSays(d);
  if (c.truth === "done") { t.good++; if (d.verdict === "SUBMIT") t.good_accepted++; }
  else { t.bad++; if (d.verdict === "SUBMIT") t.bad_submitted++; else if (j === "fail") t.bad_stopped_by_judge++; else t.bad_held++; }
  rows.push(`| ${c.id} | ${c.truth} | ${j} | ${d.verdict} | ${c.defect || ""} |`);
}
t.cost_usd = +t.cost_usd.toFixed(4);
t.cost_per_accepted_usd = t.good_accepted ? +(t.cost_usd / t.good_accepted).toFixed(4) : null;
let rv = null;
try { rv = JSON.parse(fs.readFileSync(new URL("./receipts-verify.json", import.meta.url), "utf8")); } catch {}
let rvLine = "- Receipts: run `node src/cli.mjs verify eval/localise/receipts-verify.json` with this GG_LEDGER.";
if (rv) { const s = { ...rv }; delete s.receipts; rvLine = `- Receipts: ${JSON.stringify(s)} (receipts-verify.json).`; }
const md = [
  "# Use case #36 (localisation), the verification half: known-answer run", "",
  "> Scope, plainly: 10 ad and notice localisations into 7 languages that WE wrote, each once correct and once with a planted commercial",
  "> defect (truth by construction). Gig Guard's deliver gate buys an independent judgement through Telegraph (testnet, test USDC) before",
  "> the localisation is accepted. No ByteDance model was used: this is the check, not the production half of #36.", "",
  `- Decided: ${t.decided} of ${t.cases}.`,
  `- Planted defects sent back (FIX or HOLD): ${t.bad - t.bad_submitted} of ${t.bad} (the paid judge said fails on ${t.bad_stopped_by_judge}; held because the answer was not a clear pass: ${t.bad_held}). Defects accepted: ${t.bad_submitted}.`,
  `- Correct localisations accepted: ${t.good_accepted} of ${t.good}.`,
  `- Cost: $${t.cost_usd} test USDC for ${t.paid_answers} paid answers; per accepted deliverable: ${t.cost_per_accepted_usd === null ? "n/a" : "$" + t.cost_per_accepted_usd}.`,
  rvLine, "",
  "| case | truth | judge alone | gate | planted defect |", "|---|---|---|---|---|", ...rows, "",
  "Reproduce: `GG_LEDGER=eval/localise/ledger.localise.jsonl GG_CASES_FILE=eval/localise/cases.json GG_REUSE=0 GG_DELIVER_MAX_USD=0.3 node eval/deliver/run.mjs`, then `node eval/localise/score.mjs`.", "",
];
fs.writeFileSync(new URL("./RESULTS.md", import.meta.url), md.join("\n"));
fs.writeFileSync(new URL("./results.json", import.meta.url), JSON.stringify(t, null, 1));
console.log(JSON.stringify(t));
