# Standing two-agent swap, no `--pay` flag (4 Dec 2026, testnet)

What ran: `examples/task-swap.mjs --standing` (agent A, the client) against `examples/task-swap-worker.mjs` (agent B, its own process and key),
on a systemd timer: 8 runs, one every 45 minutes, 14:39Z to 19:43Z on 4 Dec, then the timer switched itself off. Nobody started a payment
by hand. Agent A decides whether to pay from a policy file (`standing/swap-policy.json`): autopay on, at most 0.05 test USDC per task,
at most 0.30 test USDC signed per UTC day, at most $0.60 of checks per day, all re-counted from its own results file before each task.
Network: Telegraph devnode (checks, test USDC escrow) and Ethereum Sepolia (payment in Telegraph test USDC). No real money.

Each run gives B four fresh tasks (new numbers every run):
1. invoices to CSV with a total (B's first answer has a wrong total, on purpose; its second is right): expected FIX, then SUBMIT and pay;
2. Fahrenheit to Celsius (B answers right): expected SUBMIT and pay;
3. a legal translation B refuses: nothing to check, nothing paid;
4. an offer below B's minimum price: B declines, nothing paid.

## Results (all 8 runs; every answer re-checked against the task's own numbers)

| | count |
|---|---|
| Tasks offered | 32 (8 runs x 4) |
| Checked results | 16 tasks, 23 checks |
| Wrong results checked (the invoice first answers) | 8; paid: **0** (6 FIX -> B retried, 2 HOLD -> a human looks) |
| Right results checked | 15 checks; SUBMIT on 11, FIX on 3 (one invoice second answer, both checks of one temperature task), HOLD on 1 |
| Payments signed by A without anyone acting | **10** (0.03 test USDC each = 0.30), every one redeemed by B on Sepolia |
| Payment refused by the policy | 1: run 8, a correct temperature answer, "A's day cap (300000 uUSDC) would be passed" |
| Refused / below-minimum offers | 8 / 8, nothing paid |
| Checks bought | 37, $0.37 of test USDC; 37/37 receipts SETTLED on the node, 0 mismatches (`standing/receipts-verify.json`) |

What it shows:
- No wrong answer was paid for: all 8 wrong invoice totals were stopped (FIX or HOLD).
- The policy, not a flag, released the money: 10 payments in 5 h, and the 11th was refused by the daily cap exactly when 0.30 had been
  signed (`swap-run.jsonl`, 19:43:43Z).
- The cost of caution: 3 correct answers were not paid automatically (one invoice answer and one temperature answer judged FIX, one
  temperature answer HOLD). They went to "a human looks", not to payment. The check panel is stricter than it needs to be on short CSV
  answers ("contains no CSV output" for a correct CSV): a known limit, not hidden.

## Payments (Sepolia, agent B redeemed each)

| Run time (UTC) | Task | Tx |
|---|---|---|
| 14:40:41 | temperatures | [0x829a908d…](https://sepolia.etherscan.io/tx/0x829a908d3251cd2bdda9161ce36e4929fdfda41436e58be9981651924debe879) |
| 15:25:39 | temperatures | [0x63309ba6…](https://sepolia.etherscan.io/tx/0x63309ba6a048e796b52e9ebd113ef079d920179d03f4ce86113fbac67d601406) |
| 16:10:43 | invoices (after FIX) | [0x9822a017…](https://sepolia.etherscan.io/tx/0x9822a0171abf9e4282e5d6946afc22451a19d9480fa682acb455adc9aeb1ba44) |
| 16:11:18 | temperatures | [0xed6263e5…](https://sepolia.etherscan.io/tx/0xed6263e54f727a21bc715cc691e12993770178ebf036624370212bba8cfb8b9b) |
| 16:55:39 | invoices (after FIX) | [0x3259015d…](https://sepolia.etherscan.io/tx/0x3259015d44b0f92718a444cc3c7f10e4b6b0812d23f246603a1021808059935c) |
| 16:56:04 | temperatures | [0xe6cdea93…](https://sepolia.etherscan.io/tx/0xe6cdea93b9f4b2001a24b18411fdfb04a8693ad22a4ad1233b9a9f6768362d52) |
| 17:40:54 | invoices (after FIX) | [0x6d3e5700…](https://sepolia.etherscan.io/tx/0x6d3e5700a12bbb83fc967af4ce9a39bb24e483761a9c45c3c1f87281b9dc2a1c) |
| 18:25:28 | invoices (after FIX) | [0xed4f3203…](https://sepolia.etherscan.io/tx/0xed4f32034d1d0e99fc0868baa3389a720a873b851e6a3ed99237dd4e267ff957) |
| 18:26:06 | temperatures | [0x6c960106…](https://sepolia.etherscan.io/tx/0x6c960106482f2d48f70bb53e69b3cf8c37ea06df67967f76afc67c93e9f487d1) |
| 19:43:27 | invoices (after FIX) | [0x8f267be6…](https://sepolia.etherscan.io/tx/0x8f267be6962244489394c357e3c365de4917a9be35ec3fea720bdad54fb965d2) |

## Files (`eval/swap/standing/`)
- `swap-run.jsonl`: one line per task: the task, every check (result, verdict, reasons, receipts, cost), the payment decision and tx.
- `swap-ledger.public.jsonl`: the check ledger, exported with `src/cli.mjs export` (no keys; the 64-hex values are receipt hashes).
- `receipts-verify.json`: `verify` on that ledger after the epochs closed: 37 SETTLED, 0 pending, 0 mismatch.
- `console.txt`, `runner.log`: the runs' own output (rc=1 on runs 1, 2, 5 and 7 = a task did not take its expected path, which the runner
  reports; it is not a crash). `swap-policy.json`: the policy A ran under.
