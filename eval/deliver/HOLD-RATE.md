# Where the correct results go, and what we are changing (5 Dec 2026)

A reviewer read our numbers as "about 4 in 10 good results are held". On the two outside LLMBar sets, of 10 correct (human-preferred)
outputs per run, the shipped confirm mode v8 sends:

| of 10 correct outputs, per run (6 runs) | v8 |
|---|---|
| SUBMIT | 5.5 |
| HOLD (left for a person) | 1.7 |
| FIX (sent back) | 2.8 |

So the larger share is not HOLD: in 2.8 of 10 the first judge says the human-preferred output **fails**. LLMBar labels are pairwise
("this one is better"), and several preferred outputs are still flawed, so part of that FIX share is the judge being strict, not wrong.

## Precision and recall, every policy we have run

Precision = correct SUBMITs / all SUBMITs. Recall = correct SUBMITs / 10. Same 10 + 10 cases per run, first judge Miner 302.

| policy | set, runs | weaker SUBMIT /10 | correct SUBMIT /10 (recall) | precision |
|---|---|---|---|---|
| single judge (25 Nov) | outsider, 3 | 4.0 | 5.3 | 57% |
| confirm v7 (26 Nov) | outsider, 3 | 1.3 | 3.0 | 70% |
| confirm v7 + confirm fails (29 Nov) | outsider, 3 | 2.0 | 3.0 | 60% |
| **confirm v8, default (29 Nov)** | outsider, 3 | 1.3 | 5.7 | 81% |
| **confirm v8, default (4 Dec)** | outsider2 (held out), 3 | 1.7 | 5.3 | 76% |
| v8 + score-only votes (replay, not live) | both, 6 | 1.5 | 6.0 | 80% |
| **confirm v8, default (5 Dec)** | outsider3 (held out, 40 cases), 2 | 0.5 | 4.5 | 90% |
| v9 options on (5 Dec) | outsider3 (held out, 40 cases), 2 | 1.25 | 5.75 | 82% |

outsider3 rows are per 10 (the set has 20 + 20). Sources: outsider3/RESULTS.md, outsider/RESULTS.md, CONFIRM-RESULTS.md, SYM-RESULTS.md, V8-RESULTS.md, outsider2/RESULTS.md.

## Offline replay (no new purchases)

`holdrate_replay.py` re-decides every case from the answers each run already bought. It reproduces the recorded v8 verdict on 120 of
120 cases, then applies two changes:

| change | correct SUBMIT /10 | correct HOLD /10 | weaker SUBMIT /10 |
|---|---|---|---|
| v8 as recorded | 5.5 | 1.7 | 1.5 |
| a score-only panel answer votes (>= 8 pass, <= 4 fail) | 6.0 | 1.2 | 1.5 |
| an unclear first judge goes to the panel | 5.5 + up to 0.5 | 1.2 | 1.5 + unknown |

- Score-only votes: one panel Miner answers with a score and no verdict; v8 counts that as an abstention. Counting it moves a correct
  output from HOLD to SUBMIT in 1 of 10 per run on outsider/, changes nothing on outsider2/, and adds no weaker SUBMIT. The threshold
  does not matter on this data (its scores are 10 or 5).
- Unclear first judge to the panel: the replay cannot finish it, because v8 never bought a panel for those cases (3.2 weaker and 0.5
  correct per run are "unknown"). It could cut HOLDs or let weaker outputs through; only a live run can tell.

Both options ship opt-in (`GG_SCORE_VOTES=1`, `GG_UNCLEAR_TO_PANEL=1`, tests in test/second-judge.test.mjs) and are measured live on
a third outside set they were not picked on (outsider3/, plan in outsider3/PLAN.md). The default changes only if correct results held
go down and weaker results submitted do not go up.

**Live result (5 Dec, outsider3/RESULTS.md):** v9 raised recall from 45% to 58% and cut correct HOLDs from 2.5 to 1.5 of 20, but
weaker SUBMITs rose from 1 to 2.5 of 20, so by the rule above v8 stays the default and v9 stays opt-in. The two rows are two points on
the precision/recall curve: 90% / 45% (v8) and 82% / 58% (v9); the single judge sits at 57% / 53%.
