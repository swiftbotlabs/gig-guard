# Mission 10 (Model Economy): which Miner is worth buying from

`scorecard.py` takes every answer Gig Guard paid for on a case with an outside label and grades it against that label, not against
another Miner. No new purchases: it reads the run ledgers already kept with each eval. Output: [SCORECARD.md](SCORECARD.md) and
`scorecard.json`. Run: `python3 -I eval/miners/scorecard.py`.

741 paid answers, $7.41 test USDC (20 Nov - 4 Dec 2026): 468 right, 131 wrong, 142 with no usable verdict. $0.016 per right answer.

What the numbers say, and what the app does with them:

- **Security review of Solidity (ship gate):** Miner 9002 flagged all 89 vulnerable SmartBugs contracts it saw, and passed 19 of 29
  audited OpenZeppelin ones (10 false alarms). $0.011 per right answer. A flag from it alone is weak evidence on clean code, so the
  ship gate pairs it with a code review and free local rules, and holds when they disagree.
- **Code review (ship gate):** Miner 7310045 was right on 73 of 74 answers that had a verdict (1 vulnerable contract approved), but
  18 of 92 answers (20%) had no verdict. $0.013 per right answer, cheaper per right answer than it looks because it rarely errs.
- **Done-check (deliver gate), LLMBar human labels:** first judge Miner 302 is right on 73% of its answers with a verdict, $0.015 per
  right answer, and its errors split both ways (35 weaker outputs passed, 31 better ones failed): one judge is not enough, which is
  why confirm mode asks a second Miner before a SUBMIT.
- **Panel Miners:** 7442 is the most accurate (82% of its verdicts) but gives no verdict 42% of the time; 20260828 gives no verdict
  52% of the time, answering with a score only. That is the cost the v9 option `GG_SCORE_VOTES` targets: those paid answers count
  as votes instead of abstentions (see ../deliver/HOLD-RATE.md). 9002 and 6255 fail most good outputs on this task and are not on the
  panel list.

Limits: LLMBar labels are pairwise ("this one is better"), so a "wrong" fail on the preferred output can be a fair call on a flawed
answer. The ship set has 107 vulnerable and 22 audited contracts, so a Miner that flags everything looks better than it is: read the
"passed a bad one / failed a good one" split, not only the percentage. Small rows (under 20 answers) are shown but not trusted.
