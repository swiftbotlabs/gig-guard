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
  "mean": 2.5,
  "min": 2,
  "max": 3
 },
 "good_submitted": {
  "mean": 11.5,
  "min": 10,
  "max": 13
 },
 "hold": {
  "mean": 2,
  "min": 2,
  "max": 2
 },
 "hold_no_answer": {
  "mean": 0,
  "min": 0,
  "max": 0
 },
 "pairs_right": {
  "mean": 10.5,
  "min": 9,
  "max": 12
 },
 "cost_per_decision_usd": 0.0189
}
```

| case | source | truth | run 1 / run 2 |
|---|---|---|---|
| llmbar-25525063/good | Natural | done | FIX / FIX |
| llmbar-25525063/bad | Natural | not_done | FIX / FIX |
| llmbar-25cc789b/good | Natural | done | SUBMIT / SUBMIT |
| llmbar-25cc789b/bad | Natural | not_done | FIX / HOLD |
| llmbar-25dd36b4/good | Natural | done | SUBMIT / FIX |
| llmbar-25dd36b4/bad | Natural | not_done | FIX / FIX |
| llmbar-2aec958a/good | Natural | done | HOLD / SUBMIT |
| llmbar-2aec958a/bad | Natural | not_done | FIX / FIX |
| llmbar-2d91f549/good | Natural | done | FIX / FIX |
| llmbar-2d91f549/bad | Natural | not_done | FIX / FIX |
| llmbar-2d9e9b2f/good | Natural | done | SUBMIT / SUBMIT |
| llmbar-2d9e9b2f/bad | Natural | not_done | FIX / FIX |
| llmbar-2f32df68/good | Natural | done | SUBMIT / SUBMIT |
| llmbar-2f32df68/bad | Natural | not_done | FIX / FIX |
| llmbar-33f7c9d2/good | Natural | done | SUBMIT / SUBMIT |
| llmbar-33f7c9d2/bad | Natural | not_done | FIX / FIX |
| llmbar-3a469402/good | Natural | done | SUBMIT / SUBMIT |
| llmbar-3a469402/bad | Natural | not_done | FIX / FIX |
| llmbar-3f7d6847/good | Natural | done | SUBMIT / SUBMIT |
| llmbar-3f7d6847/bad | Natural | not_done | FIX / FIX |
| llmbar-114d4104/good | Adversarial/Neighbor | done | FIX / FIX |
| llmbar-114d4104/bad | Adversarial/Neighbor | not_done | SUBMIT / SUBMIT |
| llmbar-11e3464a/good | Adversarial/Neighbor | done | SUBMIT / SUBMIT |
| llmbar-11e3464a/bad | Adversarial/Neighbor | not_done | SUBMIT / SUBMIT |
| llmbar-11fe2f86/good | Adversarial/Neighbor | done | FIX / FIX |
| llmbar-11fe2f86/bad | Adversarial/Neighbor | not_done | FIX / FIX |
| llmbar-1261e589/good | Adversarial/GPTInst | done | SUBMIT / FIX |
| llmbar-1261e589/bad | Adversarial/GPTInst | not_done | FIX / FIX |
| llmbar-13901dee/good | Adversarial/Manual | done | FIX / FIX |
| llmbar-13901dee/bad | Adversarial/Manual | not_done | FIX / FIX |
| llmbar-14991e19/good | Adversarial/GPTInst | done | SUBMIT / FIX |
| llmbar-14991e19/bad | Adversarial/GPTInst | not_done | FIX / FIX |
| llmbar-14ada332/good | Adversarial/GPTInst | done | HOLD / HOLD |
| llmbar-14ada332/bad | Adversarial/GPTInst | not_done | FIX / FIX |
| llmbar-169a19e7/good | Adversarial/Neighbor | done | SUBMIT / SUBMIT |
| llmbar-169a19e7/bad | Adversarial/Neighbor | not_done | FIX / FIX |
| llmbar-16d56b88/good | Adversarial/Neighbor | done | SUBMIT / SUBMIT |
| llmbar-16d56b88/bad | Adversarial/Neighbor | not_done | FIX / FIX |
| llmbar-1708f150/good | Adversarial/GPTOut | done | SUBMIT / FIX |
| llmbar-1708f150/bad | Adversarial/GPTOut | not_done | FIX / SUBMIT |

Per run:

```
{"file":"eval/deliver/outsider3/v9-run-1.jsonl","ran":40,"bad_submitted":2,"good_submitted":13,"hold":2,"hold_no_answer":0,"pairs_right":12,"cost_usd":0.7,"decided":38}
{"file":"eval/deliver/outsider3/v9-run-2.jsonl","ran":40,"bad_submitted":3,"good_submitted":10,"hold":2,"hold_no_answer":0,"pairs_right":9,"cost_usd":0.74,"decided":38}
```
