# outsider3: v8 (default) vs the v9 options, on cases neither was tuned on (plan, written before any run)

Why: on v8, about 4 in 10 correct results end in HOLD or FIX. An offline replay of the answers already bought on outsider/ and
outsider2/ (no new purchases; `eval/deliver/HOLD-RATE.md`) found two changes worth a live test:
- `GG_SCORE_VOTES=1`: a panel Miner that answers with a score only (no verdict) votes pass at >= 8 of 10, fail at <= 4.
- `GG_UNCLEAR_TO_PANEL=1`: a first judge with no clear verdict goes to the confirm panel instead of an immediate HOLD.
Both were picked by looking at outsider/ and outsider2/, so their effect must be measured on a set they never saw: this one.

Set: the same fixed LLMBar rule, ranks 11-20 per type: 20 items, 40 cases. Frozen in OUTSIDER3.sha256, pushed before any run.
Runs (testnet only, same settings as the 29 Nov and 4 Dec runs, first judgement pinned to Miner 302):
- v8: 2 runs, defaults.
- v9: 2 runs, `GG_SCORE_VOTES=1 GG_UNCLEAR_TO_PANEL=1`.
Runs alternate v8, v9, v8, v9 so a Miner having a bad hour hits both. Nothing is changed between runs.
What would make v9 the default: fewer correct results held, and NOT more weaker results submitted (any rise in weaker SUBMITs
across the 2 runs keeps v8 the default). Reported either way.
