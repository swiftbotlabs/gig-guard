# Mission 15 (claim a payout that is owed) on real chain data: results (4 Dec 2026)

Inputs: `inputs.json`, 7 scenarios built on real, public third-party USDC transfers on Base and Polygon, picked by `pick.py` from
blocks 66027758-66027763 (Base) and 98460032 (Polygon). The transfers and wallets are real; who "agreed" to pay what is the scenario.
None of the wallets is ours. Expected verdicts were written first, in `truth.json`. Command: `eval/claim/run.sh` (paid checks on the
Telegraph testnet node; the chain reads are free public RPC reads).

| Case | Scenario | Expected | Gig Guard | Checks |
|---|---|---|---|---|
| pub-1 | paid in full (Base USDC transfer) | PAID | PAID | 1 ($0.01) |
| pub-2 | paid in full (Polygon USDC transfer) | PAID | PAID | 1 ($0.01) |
| pub-3 | partial: the cited tx paid 79.53 of the 160 agreed | CLAIM | CLAIM, awaiting the user's approval | 1 ($0.01) |
| pub-4 | the payer cites a tx that paid a different wallet | CLAIM | CLAIM, awaiting the user's approval | 1 ($0.01) |
| pub-5 | only a balance to go on, and the wallet is shared | PENDING (ask for the tx hash) | PENDING | 1 ($0.01) |
| pub-6 | not due yet | PENDING | PENDING | 1 ($0.01) |
| pub-7 | overdue, dedicated wallet short of the amount | CLAIM (letter drafted, never sent) | CLAIM, awaiting the user's approval | 2 ($0.02) |

7 of 7 verdicts match the expected ones. Nothing was sent to any payer: a CLAIM only drafts the letter and waits for the user.
8 checks, $0.08 of test USDC; after the epochs closed, `verify` reads 8/8 receipts SETTLED, 0 mismatch (`m15-verify.json`).
Public ledger: `m15-real.public.jsonl`; verdict table: `verdicts.txt`.

Limits: 7 cases is a correctness check of the claim rules on real transactions, not a measured rate. pub-6 and pub-7 use a large agreed
amount (100,000 USDC) on purpose, so that no real balance could cover it; the reasons text therefore reads "payment of $100000 not received".
