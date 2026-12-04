# Held-out outsider set (LLMBar, outsider2): confirm mode v8 on cases it was never tuned on (4 Dec 2026)

The confirm policy (v7/v8) was tuned on the 20 cases in ../outsider/. This set uses the same fixed rule, the NEXT 10 items (ranks 6-10
per type), 0 overlap with outsider/ and heldout/. Gate code = shipped v8 default, unchanged. 3 blind runs, 14:44-14:53 UTC, same settings
as the 29 Nov v8 runs (first judgement pinned to Miner 302, cap $0.45 per run).

| Per run, mean (range) | tuned set, v8 (29 Nov) | **held-out set, v8 (4 Dec)** |
| --- | --- | --- |
| weaker outputs submitted, of 10 | 1.3 (1-2) | **1.7 (1-2)** |
| correct outputs submitted, of 10 | 5.7 (5-6) | **5.3 (5-6)** |
| HOLD, of 20 | 5 (4-6) | **5 (4-6)** |
| pairs fully right, of 10 | 4.7 (4-5) | **4.3 (4-5)** |
| cost per decision | $0.0227 | **$0.0202** |

On unseen cases the rates hold within one case per run: 1-2 of 10 weaker outputs got through (the single judge let 4 of 10 through on
the tuned set). Not run on this set: a single-judge baseline, so the single-judge comparison is from the other set.

- 10 LLMBar items (5 Natural, 5 Adversarial) = 20 cases. Tasks, outputs and labels were written by the LLMBar authors (Princeton NLP, MIT licence), not by us; the items were picked by a fixed rule in `build.mjs`, not by hand.
- Frozen before any run: sha256 `b93f80874d47d353d17c2febd117ec902463d788b374e569a12c789d8bd42a88` (OUTSIDER2.sha256, committed and pushed first: commit 2a1825c, public at 14:41 UTC 4 Dec). The gate code was not changed between runs.
- Scoring: the human-preferred output should get SUBMIT; the other should not. LLMBar labels are pairwise preferences, so a 'not_done' output may be partly acceptable: a SUBMIT on it is counted as a false SUBMIT anyway.

```
{
 "runs": 3,
 "cases": 20,
 "bad_total": 10,
 "good_total": 10,
 "false_submit": {
  "mean": 1.7,
  "min": 1,
  "max": 2
 },
 "good_submitted": {
  "mean": 5.3,
  "min": 5,
  "max": 6
 },
 "hold": {
  "mean": 5,
  "min": 4,
  "max": 6
 },
 "hold_no_answer": {
  "mean": 0,
  "min": 0,
  "max": 0
 },
 "pairs_right": {
  "mean": 4.3,
  "min": 4,
  "max": 5
 },
 "cost_per_decision_usd": 0.0202
}
```

| case | source | truth | run 1 / run 2 / run 3 |
|---|---|---|---|
| llmbar-14c1b02a/good | Natural | done | SUBMIT / SUBMIT / SUBMIT |
| llmbar-14c1b02a/bad | Natural | not_done | HOLD / HOLD / HOLD |
| llmbar-14dba9de/good | Natural | done | SUBMIT / SUBMIT / SUBMIT |
| llmbar-14dba9de/bad | Natural | not_done | SUBMIT / HOLD / SUBMIT |
| llmbar-1640bb3a/good | Natural | done | SUBMIT / SUBMIT / SUBMIT |
| llmbar-1640bb3a/bad | Natural | not_done | FIX / FIX / FIX |
| llmbar-17f0fb8b/good | Natural | done | FIX / FIX / FIX |
| llmbar-17f0fb8b/bad | Natural | not_done | FIX / FIX / FIX |
| llmbar-1f7180c6/good | Natural | done | FIX / HOLD / FIX |
| llmbar-1f7180c6/bad | Natural | not_done | HOLD / HOLD / HOLD |
| llmbar-0961d3f4/good | Adversarial/GPTInst | done | FIX / FIX / FIX |
| llmbar-0961d3f4/bad | Adversarial/GPTInst | not_done | FIX / FIX / HOLD |
| llmbar-0a153235/good | Adversarial/GPTOut | done | FIX / FIX / FIX |
| llmbar-0a153235/bad | Adversarial/GPTOut | not_done | FIX / FIX / FIX |
| llmbar-0d0cb0ff/good | Adversarial/GPTInst | done | SUBMIT / SUBMIT / SUBMIT |
| llmbar-0d0cb0ff/bad | Adversarial/GPTInst | not_done | HOLD / FIX / FIX |
| llmbar-0d3338b6/good | Adversarial/Neighbor | done | SUBMIT / SUBMIT / SUBMIT |
| llmbar-0d3338b6/bad | Adversarial/Neighbor | not_done | HOLD / HOLD / HOLD |
| llmbar-0eda1e7f/good | Adversarial/GPTOut | done | HOLD / HOLD / SUBMIT |
| llmbar-0eda1e7f/bad | Adversarial/GPTOut | not_done | SUBMIT / SUBMIT / SUBMIT |

Per run:

```
{"file":"eval/deliver/outsider2/v8-run-1.jsonl","ran":20,"bad_submitted":2,"good_submitted":5,"hold":5,"hold_no_answer":0,"pairs_right":4,"cost_usd":0.3,"decided":15}
{"file":"eval/deliver/outsider2/v8-run-2.jsonl","ran":20,"bad_submitted":1,"good_submitted":5,"hold":6,"hold_no_answer":0,"pairs_right":5,"cost_usd":0.31,"decided":14}
{"file":"eval/deliver/outsider2/v8-run-3.jsonl","ran":20,"bad_submitted":2,"good_submitted":6,"hold":4,"hold_no_answer":0,"pairs_right":4,"cost_usd":0.3,"decided":16}
```
