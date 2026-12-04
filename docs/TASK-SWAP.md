# Two agents settle a task (Mission 09, route 3)

A controlled two-agent task exchange that buys a quality check from Telegraph Miners and settles on testnet only when the check passes.

- **Agent A** (`examples/task-swap.mjs`) is the client. It offers a priced task to agent B.
- **Agent B** (`examples/task-swap-worker.mjs`) is the worker: its own process and its own key. A's key and the check payer's key are not passed to it.
  B has a minimum price, delivers, redoes once when A sends a reason, and refuses work it can't do.
- **The check:** A buys the done-check (`TASK_EXECUTION_QUALITY_GENERAL` through Telegraph, confirm mode) on B's result.
  FIX: A sends the judge's reason back and B redoes once. HOLD: no payment, a human looks.
- **The settlement:** on SUBMIT, A signs an EIP-3009 `ReceiveWithAuthorization` for exactly the agreed price in Telegraph test USDC
  (Ethereum Sepolia, `0xcc194e1a…7ae17`). Its nonce commits to the check: `nonce = keccak256(receipt hashes joined by ",")`.
  B checks the signer (the client that made the offer), the payee (itself), the amount, the validity window and that the nonce matches the
  receipts it was shown, then redeems it with `receiveWithAuthorization` (only the payee can redeem, once). So every payment on chain points
  at the Telegraph receipts that passed the work, and anyone can recompute the nonce from them.
- **Limits A enforces:** a price cap per task, at most 2 checks per task, the check's own per-call and per-day caps, and no payment at all
  without `--pay` (explicit permission for an external effect).

The work is deliberately simple and deterministic (a CSV export whose first draft has a planted wrong total, and a unit conversion), so the
run shows the exchange, not a model's skill.

```bash
node examples/task-swap.mjs --offline --pay     # fake node, no chain: 4 tasks (FIX->redo->SUBMIT, SUBMIT, refused, under-priced)
node --test test/swap.test.mjs                   # B refuses wrong amount, payee, signer, stale or receipt-less authorizations
# Live, testnet: A's wallet holds Telegraph test USDC (public mint), B's a little Sepolia ETH to redeem.
SWAP_A_KEY=0x.. SWAP_B_KEY=0x.. TELEGRAPH_PAYER_KEY=0x.. GG_LEDGER=swap.jsonl SWAP_OUT=swap-run.jsonl node examples/task-swap.mjs --pay
```

Each task writes one line to `SWAP_OUT`: the offer, every check with its verdict, reasons and receipts, and the payment (nonce, receipts,
redeem tx). Results of the live run: [`eval/swap/RESULTS.md`](../eval/swap/RESULTS.md) (after it runs).

## Standing mode (no `--pay`; added 4 Dec 2026)
`node examples/task-swap.mjs --standing`, started by a timer, runs unattended with fresh tasks each time (new invoices and temperatures).
Agent A decides payment itself from a policy file (`SWAP_POLICY`, e.g. `{"autopay":true,"max_price_uusdc":50000,"max_paid_per_day_uusdc":300000,"max_checks_usd_per_day":0.6}`):
before each task it re-counts today's check spend, and before each payment today's signed authorizations, from its own results file, so a
restart cannot reset a cap. A missing or invalid policy, or `"autopay": false`, means nothing is signed (fail closed). Each results line
records the mode and the policy's sha256. Offline check: `SWAP_POLICY=p.json node examples/task-swap.mjs --offline --standing` twice
with a 60000 day cap: run 1 signs 2 payments, run 2 signs none ("A's day cap ... would be passed").
