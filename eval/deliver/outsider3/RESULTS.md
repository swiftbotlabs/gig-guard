# outsider3: v8 (default) vs the v9 options on 40 cases neither was tuned on (5 Dec 2026)

Set: 20 LLMBar items (10 Natural, 10 Adversarial) = 40 cases, LLMBar ranks 11-20 under the same fixed rule as outsider/ and
outsider2/. Frozen and pushed before any run (sha256 783ff87d…5535f, commit 56d2e2d, public 00:4x UTC). The plan and the rule for
changing the default were written before the runs (PLAN.md). Runs on Telegraph testnet, 00:50-01:18 UTC, in the order v8, v9, v8, v9,
first judgement pinned to Miner 302, nothing changed between runs. Per-run tables: V8-RESULTS.md, V9-RESULTS.md.

| per run, of 20 correct / 20 weaker outputs | v8 (default) | v9 (`GG_SCORE_VOTES=1 GG_UNCLEAR_TO_PANEL=1`) |
|---|---|---|
| weaker outputs SUBMITTED | **1** (1-1) | **2.5** (2-3) |
| correct outputs SUBMITTED (recall) | 9 (9-9) = 45% | 11.5 (10-13) = 58% |
| correct outputs HOLD | 2.5 | 1.5 |
| correct outputs FIX | 8.5 | 7 |
| precision (correct / all SUBMITs) | 90% | 82% |
| pairs fully right, of 20 | 8 | 10.5 |
| cost per decision | $0.0159 | $0.0189 |

**Decision, by the rule written first: v8 stays the default.** v9 submits more correct outputs but also more weaker ones (2.5 vs 1
of 20), and the rule was "no rise in weaker SUBMITs". v9 ships as an opt-in for users who prefer fewer results left for a person.

Where v9's extra SUBMITs came from (from the paid answers in the ledgers):
- An unclear first judge sent to the panel: 6 more correct SUBMITs and 2 more weaker SUBMITs over the 2 runs.
- Score-only panel answers: present in the panel of 4 correct SUBMITs, 0 weaker. Measured on its own it looks safe, but it was not run alone, so
  it is not promoted to the default on this evidence.

On this set, a correct output that is not submitted is mostly sent back (FIX: the first judge disagrees with the human label), not held:
v8 held 2.5 of 20 correct outputs (12.5%).
