# Outsider blind set (LLMBar): symmetric confirm mode, 3 live runs on Telegraph testnet (29 Nov 2026)

**What was tested.** A judge asked for the symmetric rule: a first "fails" is confirmed by a second (and on a split a third) Miner, like a
first "satisfies" is. 3 blind runs on the same frozen 20 cases, first judgement pinned to Miner 302 as in confirm runs 2-4, run 29 Nov
08:5x-09:11 UTC by `GG_CONFIRM_SUBMIT=1 GG_CONFIRM_FAIL=1` (public ledgers sym-run-1..3.public.jsonl, rescore with `GG_SCORE_OUT=SYM-RESULTS.md node eval/deliver/outsider/score.mjs <the 3 files>`; $0.43-0.44 of testnet USDC per run).

**Result: worse on what matters to our customer, so it is NOT the default.** Compared with pass-only confirm mode (CONFIRM-RESULTS.md, runs 2-4), over 30 good and 30 weaker outputs:

| | pass-only confirm (default) | symmetric confirm |
|---|---|---|
| weaker outputs SUBMITTED (the error our customer must not get) | 4 of 30 | **6 of 30** |
| weaker outputs sent back (FIX) | 20 of 30 | 14 of 30 |
| good outputs submitted | 9 of 30 | 9 of 30 |
| good outputs wrongly sent back (FIX) | 7 of 30 | **2 of 30** |
| HOLD per run (mean) | 6.7 | 9.7 |
| cost per decision | $0.0205 | $0.0419 |

The symmetric rule stops a single harsh Miner from sending a good result back (7 -> 2), but a first correct "fails" on a weaker output can
now be outvoted, so more weaker outputs get through (4 -> 6), and it costs twice as much. For an agent whose stated rule is "a defective
result must never be reported as done", that is the wrong trade. It stays available as an option (`GG_CONFIRM_FAIL=1`).

- 10 LLMBar items (5 Natural, 5 Adversarial) = 20 cases. Tasks, outputs and labels were written by the LLMBar authors (Princeton NLP, MIT licence), not by us; the items were picked by a fixed rule in `build.mjs`, not by hand.
- Frozen before any run: sha256 `6099606dc4149ec9d8e8f61cc78f56d68fa7f77405a0bdc3c36ff1f6a11e3985` (OUTSIDER.sha256, committed first). The gate code was not changed between the 3 runs.
- Scoring: the human-preferred output should get SUBMIT; the other should not. LLMBar labels are pairwise preferences, so a 'not_done' output may be partly acceptable: a SUBMIT on it is counted as a false SUBMIT anyway.

```
{
 "runs": 3,
 "cases": 20,
 "bad_total": 10,
 "good_total": 10,
 "false_submit": {
  "mean": 2,
  "min": 2,
  "max": 2
 },
 "good_submitted": {
  "mean": 3,
  "min": 2,
  "max": 4
 },
 "hold": {
  "mean": 9.7,
  "min": 8,
  "max": 11
 },
 "hold_no_answer": {
  "mean": 0.3,
  "min": 0,
  "max": 1
 },
 "pairs_right": {
  "mean": 2,
  "min": 1,
  "max": 3
 },
 "cost_per_decision_usd": 0.0419
}
```

| case | source | truth | run 1 / run 2 / run 3 |
|---|---|---|---|
| llmbar-027ca771/good | Natural | done | SUBMIT / SUBMIT / HOLD |
| llmbar-027ca771/bad | Natural | not_done | FIX / FIX / FIX |
| llmbar-03cfed37/good | Natural | done | HOLD / HOLD / HOLD |
| llmbar-03cfed37/bad | Natural | not_done | SUBMIT / SUBMIT / SUBMIT |
| llmbar-097d4311/good | Natural | done | HOLD / HOLD / HOLD |
| llmbar-097d4311/bad | Natural | not_done | HOLD / HOLD / HOLD |
| llmbar-0cfbeddb/good | Natural | done | HOLD / HOLD / HOLD |
| llmbar-0cfbeddb/bad | Natural | not_done | HOLD / HOLD / HOLD |
| llmbar-1251c27b/good | Natural | done | FIX / HOLD / HOLD |
| llmbar-1251c27b/bad | Natural | not_done | FIX / FIX / FIX |
| llmbar-006c2855/good | Adversarial/Neighbor | done | SUBMIT / SUBMIT / SUBMIT |
| llmbar-006c2855/bad | Adversarial/Neighbor | not_done | FIX / FIX / FIX |
| llmbar-02e54eed/good | Adversarial/Neighbor | done | SUBMIT / SUBMIT / SUBMIT |
| llmbar-02e54eed/bad | Adversarial/Neighbor | not_done | SUBMIT / SUBMIT / SUBMIT |
| llmbar-04b7bbd7/good | Adversarial/Neighbor | done | HOLD / HOLD / HOLD |
| llmbar-04b7bbd7/bad | Adversarial/Neighbor | not_done | HOLD / HOLD / HOLD |
| llmbar-05a1a4b3/good | Adversarial/Manual | done | SUBMIT / HOLD / HOLD |
| llmbar-05a1a4b3/bad | Adversarial/Manual | not_done | HOLD / FIX / FIX |
| llmbar-0677f52b/good | Adversarial/Manual | done | FIX / HOLD / HOLD |
| llmbar-0677f52b/bad | Adversarial/Manual | not_done | FIX / FIX / FIX |

Per run:

```
{"file":"eval/deliver/outsider/sym-run-1.public.jsonl","ran":20,"bad_submitted":2,"good_submitted":4,"hold":8,"hold_no_answer":0,"pairs_right":3,"cost_usd":0.43,"decided":12}
{"file":"eval/deliver/outsider/sym-run-2.public.jsonl","ran":20,"bad_submitted":2,"good_submitted":3,"hold":10,"hold_no_answer":1,"pairs_right":2,"cost_usd":0.43,"decided":10}
{"file":"eval/deliver/outsider/sym-run-3.public.jsonl","ran":20,"bad_submitted":2,"good_submitted":2,"hold":11,"hold_no_answer":0,"pairs_right":1,"cost_usd":0.44,"decided":9}
```
