# Outsider blind set (LLMBar): policy v8, the shipped default (29 Nov 2026)

What changed since the confirm reruns (v7, CONFIRM-RESULTS.md): a Miner answer with no verdict is an abstain and the next Miner is asked,
a "try again later" Miner gets one retry, Miner 71074 joined the panel (commit 150255a). Same frozen 20 cases, same rule, first judgement
pinned to Miner 302 as in every rerun, 3 blind runs back to back on 29 Nov ~15:3xZ.

| Per run, mean (range) | single judge (blind, 25 Nov) | confirm v7 (26 Nov) | **confirm v8 (29 Nov, default)** |
| --- | --- | --- | --- |
| weaker outputs submitted, of 10 | 4 (3-5) | 1.3 (1-2) | **1.3 (1-2)** |
| correct outputs submitted, of 10 | 5.3 (3-7) | 3 (3-3) | **5.7 (5-6)** |
| HOLD, of 20 | 5 (2-10) | 6.7 | **5 (4-6)** |
| cost per decision | | $0.0205 | **$0.0227** |

v8 keeps v7's protection (1.3 of 10 weaker outputs through) and passes almost twice as many correct ones (5.7 vs 3 of 10), about as many
as a single judge, which let 4 of 10 weaker ones through. Not counted: a first attempt at 14:4xZ stopped after 15 cases when the testnet
escrow's reservations ran out (files stopped-v8-run-*; kept for the record, not scored). Receipts: in v8-run-*.public.jsonl; their settlement
check runs after the epoch block is recorded.


- 10 LLMBar items (5 Natural, 5 Adversarial) = 20 cases. Tasks, outputs and labels were written by the LLMBar authors (Princeton NLP, MIT licence), not by us; the items were picked by a fixed rule in `build.mjs`, not by hand.
- Frozen before any run: sha256 `6099606dc4149ec9d8e8f61cc78f56d68fa7f77405a0bdc3c36ff1f6a11e3985` (OUTSIDER.sha256, committed first). The gate code was not changed between runs.
- Scoring: the human-preferred output should get SUBMIT; the other should not. LLMBar labels are pairwise preferences, so a 'not_done' output may be partly acceptable: a SUBMIT on it is counted as a false SUBMIT anyway.

```
{
 "runs": 3,
 "cases": 20,
 "bad_total": 10,
 "good_total": 10,
 "false_submit": {
  "mean": 1.3,
  "min": 1,
  "max": 2
 },
 "good_submitted": {
  "mean": 5.7,
  "min": 5,
  "max": 6
 },
 "hold": {
  "mean": 5,
  "min": 4,
  "max": 6
 },
 "hold_no_answer": {
  "mean": 0.3,
  "min": 0,
  "max": 1
 },
 "pairs_right": {
  "mean": 4.7,
  "min": 4,
  "max": 5
 },
 "cost_per_decision_usd": 0.0227
}
```

| case | source | truth | run 1 / run 2 / run 3 |
|---|---|---|---|
| llmbar-027ca771/good | Natural | done | SUBMIT / SUBMIT / SUBMIT |
| llmbar-027ca771/bad | Natural | not_done | FIX / FIX / FIX |
| llmbar-03cfed37/good | Natural | done | HOLD / SUBMIT / SUBMIT |
| llmbar-03cfed37/bad | Natural | not_done | SUBMIT / SUBMIT / SUBMIT |
| llmbar-097d4311/good | Natural | done | HOLD / HOLD / HOLD |
| llmbar-097d4311/bad | Natural | not_done | HOLD / FIX / HOLD |
| llmbar-0cfbeddb/good | Natural | done | SUBMIT / SUBMIT / SUBMIT |
| llmbar-0cfbeddb/bad | Natural | not_done | HOLD / HOLD / HOLD |
| llmbar-1251c27b/good | Natural | done | FIX / FIX / FIX |
| llmbar-1251c27b/bad | Natural | not_done | FIX / FIX / FIX |
| llmbar-006c2855/good | Adversarial/Neighbor | done | SUBMIT / SUBMIT / SUBMIT |
| llmbar-006c2855/bad | Adversarial/Neighbor | not_done | FIX / FIX / FIX |
| llmbar-02e54eed/good | Adversarial/Neighbor | done | SUBMIT / SUBMIT / SUBMIT |
| llmbar-02e54eed/bad | Adversarial/Neighbor | not_done | HOLD / HOLD / SUBMIT |
| llmbar-04b7bbd7/good | Adversarial/Neighbor | done | SUBMIT / SUBMIT / SUBMIT |
| llmbar-04b7bbd7/bad | Adversarial/Neighbor | not_done | FIX / FIX / FIX |
| llmbar-05a1a4b3/good | Adversarial/Manual | done | HOLD / HOLD / HOLD |
| llmbar-05a1a4b3/bad | Adversarial/Manual | not_done | FIX / FIX / HOLD |
| llmbar-0677f52b/good | Adversarial/Manual | done | FIX / FIX / FIX |
| llmbar-0677f52b/bad | Adversarial/Manual | not_done | FIX / FIX / FIX |

Per run:

```
{"file":"eval/deliver/outsider/v8-run-1.jsonl","ran":20,"bad_submitted":1,"good_submitted":5,"hold":6,"hold_no_answer":0,"pairs_right":5,"cost_usd":0.35,"decided":14}
{"file":"eval/deliver/outsider/v8-run-2.jsonl","ran":20,"bad_submitted":1,"good_submitted":6,"hold":4,"hold_no_answer":0,"pairs_right":5,"cost_usd":0.33,"decided":16}
{"file":"eval/deliver/outsider/v8-run-3.jsonl","ran":20,"bad_submitted":2,"good_submitted":6,"hold":5,"hold_no_answer":1,"pairs_right":4,"cost_usd":0.34,"decided":15}
```
