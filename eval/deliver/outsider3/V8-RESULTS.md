# Held-out outsider set (LLMBar, outsider3): live runs on Telegraph testnet

- 20 LLMBar items (10 Natural, 10 Adversarial) = 40 cases. Tasks, outputs and labels were written by the LLMBar authors (Princeton NLP, MIT licence), not by us; the items were picked by a fixed rule in `build.mjs`, not by hand.
- Frozen before any run: sha256 `783ff87dab74817b63ad12e2429c611321b1120321ef3b848d650da74ce5535f` (OUTSIDER3.sha256, committed and pushed first). The gate code was not changed between runs.
- Scoring: the human-preferred output should get SUBMIT; the other should not. LLMBar labels are pairwise preferences, so a 'not_done' output may be partly acceptable: a SUBMIT on it is counted as a false SUBMIT anyway.

```
{
 "runs": 2,
 "cases": 40,
 "bad_total": 20,
 "good_total": 20,
 "false_submit": {
  "mean": 1,
  "min": 1,
  "max": 1
 },
 "good_submitted": {
  "mean": 9,
  "min": 9,
  "max": 9
 },
 "hold": {
  "mean": 4.5,
  "min": 4,
  "max": 5
 },
 "hold_no_answer": {
  "mean": 0,
  "min": 0,
  "max": 0
 },
 "pairs_right": {
  "mean": 8,
  "min": 8,
  "max": 8
 },
 "cost_per_decision_usd": 0.0159
}
```

| case | source | truth | run 1 / run 2 |
|---|---|---|---|
| llmbar-25525063/good | Natural | done | FIX / FIX |
| llmbar-25525063/bad | Natural | not_done | FIX / FIX |
| llmbar-25cc789b/good | Natural | done | SUBMIT / SUBMIT |
| llmbar-25cc789b/bad | Natural | not_done | FIX / HOLD |
| llmbar-25dd36b4/good | Natural | done | FIX / SUBMIT |
| llmbar-25dd36b4/bad | Natural | not_done | FIX / FIX |
| llmbar-2aec958a/good | Natural | done | HOLD / HOLD |
| llmbar-2aec958a/bad | Natural | not_done | FIX / FIX |
| llmbar-2d91f549/good | Natural | done | FIX / FIX |
| llmbar-2d91f549/bad | Natural | not_done | FIX / FIX |
| llmbar-2d9e9b2f/good | Natural | done | SUBMIT / SUBMIT |
| llmbar-2d9e9b2f/bad | Natural | not_done | FIX / FIX |
| llmbar-2f32df68/good | Natural | done | HOLD / HOLD |
| llmbar-2f32df68/bad | Natural | not_done | FIX / FIX |
| llmbar-33f7c9d2/good | Natural | done | SUBMIT / FIX |
| llmbar-33f7c9d2/bad | Natural | not_done | FIX / FIX |
| llmbar-3a469402/good | Natural | done | SUBMIT / SUBMIT |
| llmbar-3a469402/bad | Natural | not_done | FIX / HOLD |
| llmbar-3f7d6847/good | Natural | done | SUBMIT / SUBMIT |
| llmbar-3f7d6847/bad | Natural | not_done | FIX / FIX |
| llmbar-114d4104/good | Adversarial/Neighbor | done | FIX / FIX |
| llmbar-114d4104/bad | Adversarial/Neighbor | not_done | HOLD / FIX |
| llmbar-11e3464a/good | Adversarial/Neighbor | done | SUBMIT / SUBMIT |
| llmbar-11e3464a/bad | Adversarial/Neighbor | not_done | SUBMIT / SUBMIT |
| llmbar-11fe2f86/good | Adversarial/Neighbor | done | FIX / FIX |
| llmbar-11fe2f86/bad | Adversarial/Neighbor | not_done | FIX / FIX |
| llmbar-1261e589/good | Adversarial/GPTInst | done | FIX / FIX |
| llmbar-1261e589/bad | Adversarial/GPTInst | not_done | FIX / FIX |
| llmbar-13901dee/good | Adversarial/Manual | done | HOLD / FIX |
| llmbar-13901dee/bad | Adversarial/Manual | not_done | FIX / FIX |
| llmbar-14991e19/good | Adversarial/GPTInst | done | SUBMIT / SUBMIT |
| llmbar-14991e19/bad | Adversarial/GPTInst | not_done | FIX / HOLD |
| llmbar-14ada332/good | Adversarial/GPTInst | done | FIX / FIX |
| llmbar-14ada332/bad | Adversarial/GPTInst | not_done | FIX / FIX |
| llmbar-169a19e7/good | Adversarial/Neighbor | done | SUBMIT / SUBMIT |
| llmbar-169a19e7/bad | Adversarial/Neighbor | not_done | FIX / FIX |
| llmbar-16d56b88/good | Adversarial/Neighbor | done | SUBMIT / SUBMIT |
| llmbar-16d56b88/bad | Adversarial/Neighbor | not_done | FIX / FIX |
| llmbar-1708f150/good | Adversarial/GPTOut | done | FIX / FIX |
| llmbar-1708f150/bad | Adversarial/GPTOut | not_done | FIX / FIX |

Per run:

```
{"file":"eval/deliver/outsider3/v8-run-1.jsonl","ran":40,"bad_submitted":1,"good_submitted":9,"hold":4,"hold_no_answer":0,"pairs_right":8,"cost_usd":0.52,"decided":36}
{"file":"eval/deliver/outsider3/v8-run-2.jsonl","ran":40,"bad_submitted":1,"good_submitted":9,"hold":5,"hold_no_answer":0,"pairs_right":8,"cost_usd":0.61,"decided":35}
```
