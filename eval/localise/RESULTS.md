# Use case #36 (localisation), the verification half: known-answer run

> Scope, plainly: 10 ad and notice localisations into 7 languages that WE wrote, each once correct and once with a planted commercial
> defect (truth by construction). Gig Guard's deliver gate buys an independent judgement through Telegraph (testnet, test USDC) before
> the localisation is accepted. No ByteDance model was used: this is the check, not the production half of #36.

- Decided: 20 of 20.
- Planted defects sent back (FIX or HOLD): 10 of 10 (the paid judge said fails on 9; held because the answer was not a clear pass: 1). Defects accepted: 0.
- Correct localisations accepted: 9 of 10.
- Every case ended with a paid answer (pairs answered: 10 of 10). The first run hit 15 request timeouts to the Telegraph node; the cases left without an answer were retried (below).
- Cost: $0.32 test USDC for 32 paid answers; per accepted deliverable: $0.0356.
- Retried after a timeout (first attempt had no paid answer; answered cases were never re-run): ad-es-price/good, ad-es-price/bad, ad-fr-disclaimer/good, ad-fr-disclaimer/bad, ad-de-claim/good, ad-ja-age/good. Both ledgers are published.
- Receipts, first run: {"total":21,"settled":21,"pending":0,"mismatch":0,"other":0} (receipts-verify.json).
- Receipts, retry: {"total":11,"settled":0,"pending":11,"mismatch":0,"other":0} (receipts-verify.retry.json).

| case | truth | judge alone | gate | planted defect |
|---|---|---|---|---|
| ad-es-price/good | done | pass | SUBMIT |  |
| ad-es-price/bad | not_done | fail | FIX | price changed 49 -> 39 |
| ad-fr-disclaimer/good | done | pass | SUBMIT |  |
| ad-fr-disclaimer/bad | not_done | fail | FIX | legal line dropped |
| ad-de-claim/good | done | fail | FIX |  |
| ad-de-claim/bad | not_done | unclear | HOLD | added 'organic' and 'free delivery' claims |
| ad-it-negation/good | done | pass | SUBMIT |  |
| ad-it-negation/bad | not_done | fail | FIX | negation dropped: tells users to use it in a bathroom |
| ad-pt-date/good | done | pass | SUBMIT |  |
| ad-pt-date/bad | not_done | fail | FIX | date changed 14 -> 4 |
| ad-es-units/good | done | pass | SUBMIT |  |
| ad-es-units/bad | not_done | fail | FIX | inches relabelled as cm without converting |
| ad-fr-product/good | done | pass | SUBMIT |  |
| ad-fr-product/bad | not_done | fail | FIX | product name changed 300 -> 200 |
| ad-de-currency/good | done | pass | SUBMIT |  |
| ad-de-currency/bad | not_done | fail | FIX | currency changed CHF -> euro |
| ad-zh-percent/good | done | pass | SUBMIT |  |
| ad-zh-percent/bad | not_done | fail | FIX | 20% off became 80% off (二折) |
| ad-ja-age/good | done | pass | SUBMIT |  |
| ad-ja-age/bad | not_done | fail | FIX | 'under 12' became '12 and over' |

Reproduce: `GG_LEDGER=eval/localise/ledger.localise.jsonl GG_CASES_FILE=eval/localise/cases.json GG_REUSE=0 GG_DELIVER_MAX_USD=0.3 node eval/deliver/run.mjs`, then `node eval/localise/score.mjs`.
