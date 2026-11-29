# Two-agent task swap on testnet: results (29 Nov 2026)

What ran: `examples/task-swap.mjs --pay` (agent A, the client) and `examples/task-swap-worker.mjs` (agent B, its own process and key).
Network: Telegraph devnode (checks, test USDC escrow), Ethereum Sepolia (payment in Telegraph test USDC `0xcc194e1a…7ae17`). No real money.
Agent A `0x92793723d820Bf8c0943ceeeEAc7c25Ea2C916c3`, agent B `0x5a8b2a84a4B26E9CFc55Ff1a7141341027a75fDC`.

## Run 3 (confirm mode v8): every task took its expected path
| Task | Checks (verdict, cost) | Outcome | Payment on Sepolia |
| --- | --- | --- | --- |
| CSV export; B's first draft has a wrong total | 1: FIX ($0.02, the judge names the wrong total) -> B redoes -> 2: SUBMIT ($0.03, panel "pass, unclear (abstain), pass") | paid | [`0x672d9681…ccda`](https://sepolia.etherscan.io/tx/0x672d9681327355f4d7cfe81d356e909aed61914fa56b4bf3288beaa48314ccda): 0.03 test USDC A -> B |
| Fahrenheit to Celsius | 1: SUBMIT ($0.03, same panel) | paid | [`0xa3bc7949…cf72`](https://sepolia.etherscan.io/tx/0xa3bc7949fcf6398437c21e2c0c9a552f722ff6b21361c4a5b68bf1488776cf72): 0.03 test USDC A -> B |
| A legal translation B can't do | none | B refused, nothing bought or paid | none |
| An offer under B's minimum | none | B declined, nothing bought or paid | none |

Checks bought: $0.08 in test USDC. B's balance after: 0.06 test USDC.

**Each payment points at the checks that passed the work.** The `AuthorizationUsed` event of each redeem carries the nonce
`keccak256(receipt hashes joined by ",")` of that task's passing check:
- CSV: receipts `0x70fd3012…2c1`, `0x248e2981…2eb`, `0x305211df…abc` -> nonce `0x5d930fa7197fe1319d181576663fac83fc7b8469e0a0229f11207ff9c654d0dd` (the event's third topic).
- Temperatures: receipts `0xdbdbd04c…8af`, `0xfc1a2ed6…858`, `0x5d7f8257…1e0` -> nonce `0x11c16f11ae9e08c8768bb04bc77a7e295a139208e31920582dad7e794394f9d8`.
Full hashes: [`run3-swap-run.jsonl`](run3-swap-run.jsonl). Recompute: `node -e 'import("viem").then(({keccak256,stringToBytes})=>console.log(keccak256(stringToBytes("<r1>,<r2>,<r3>"))))'`.

## Runs 1-2 (confirm mode v7): both paying tasks held, nothing paid
Both runs stopped the same way: Miner 302 said "satisfies", Miner 20260828 answered with no verdict (only `score: 10` and a correct
reason), and the other panel Miners were down (503 "try again later", 503 no compatible Miner). v7 counted the no-verdict answer as a
vote against, so "pass, unclear: no majority" -> HOLD and no payment: fail closed, as designed, but too strict. Fix (policy v8, commit
150255a): a no-verdict answer is an abstain and the gate asks the next Miner; "try again later" gets one retry; SUBMIT still needs two
real passes. Files: `run1-*`, `run2-*`. The refusal and under-minimum paths were right in all three runs.

## Limits
B's work is deterministic code (a "controlled" exchange, as the route says), so this shows the exchange, the check and the settlement,
not a model's skill. One run under v8; 2 paid tasks is an example, not a rate.
