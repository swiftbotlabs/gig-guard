# Gig Guard

**Walkthrough (80 s, narrated): https://youtu.be/yZALG5PPjBc.** One real testnet run from 18 Nov 2026: a paid purchase, its result, and the failure cases (no proof, so no claim; a bad wallet refused before any money is spent), then all 12 receipts re-checked on the node on 3 Dec.

**Reproduce in one command** (Node 20+, no wallet, no keys):

```bash
git clone https://github.com/swiftbotlabs/gig-guard && cd gig-guard && npm install && npm test && GG_LEDGER=ledger.public.jsonl node src/cli.mjs verify
```

You should see `# pass 84`, `# fail 0` and `{"total":12,"settled":12,"pending":0,"mismatch":0,"other":0}`. Step by step: [docs/TRY-IT.md](docs/TRY-IT.md).

**A paid safety gate for an autonomous freelance agent.** An agent that earns crypto from paid jobs loses money in three places: it takes on work from clients who never pay, it submits code with holes in it, and it lets overdue payments go unchased. Gig Guard puts a paid, verifiable check in front of each of those moves. The agent buys ranked intelligence from the Telegraph network, pays for it itself, checks it against a free independent source where one exists, and a written policy decides. Every decision keeps its receipts, and anyone can check those receipts against Telegraph's settled epoch blocks.

**Testnet only.** Ethereum Sepolia escrow, Telegraph test USDC. No real money moves, and nothing here is production usage.

Full demo video (3:19, narrated, testnet): https://youtu.be/9Gi3UuIXaZk. Live public ledger of the hosted done-check (every judged check since 27 Nov, with a button that checks each receipt on the node): https://donecheck.swiftbotlab.workers.dev/ledger. The 18 Nov ledger of the 40-case regression run stays in [`ledger.html`](ledger.html).

| Gate | Mission | What it buys from Telegraph | Free cross-check | Decisions |
|---|---|---|---|---|
| `scout`: a new job lead shows up in the agent's heartbeat | 09 Personal Agent | `URL_SCAN_VERDICT` (fallback `URL_SAFE_GENERAL`), `WEB_SEARCH_GENERAL` (fallback `NEWS_SEARCH_GENERAL`) on the client's payment record | sources must name the client | GO / CAUTION / SKIP |
| `ship`: a contract or code deliverable is about to be submitted | 14 Web3 Native & DeFi (whitehat) | `SECURITY_REVIEW_GENERAL`, `CODE_REVIEW_GENERAL` | local Solidity rules (SWC-104/106/107/112/115/120) | SHIP / FIX / HOLD |
| `deliver`: the agent is about to tell its client "done" | 09 Personal Agent | `TASK_EXECUTION_QUALITY_GENERAL` (fallback `LLM_OUTPUT_EVALUATION_GENERAL`) on the task and the actual result; `CODE_PATCH_VERIFY_GENERAL` on the commit's CI when code was pushed | the client's required items must appear in the result | SUBMIT / FIX / HOLD |
| `claim`: an agreed payment is overdue | 15 Consumer Automation | `WALLET_BALANCE_CHECK_GENERAL` (or `ONCHAIN_TX_LOOKUP_GENERAL` for a tx), `CONTRACT_OBLIGATION_AUDIT_GENERAL` on the terms | public RPC `balanceOf` | PAID / CLAIM (letter drafted, waits for the user's yes) / PENDING |

## Results, honestly

- **The shipped default (confirm mode, policy v8), on an outside set we did not write** (20 LLMBar cases, frozen; 3 blind runs, 29 Nov): 1.3 of 10 weaker outputs submitted (range 1-2), 5.7 of 10 correct outputs submitted (range 5-6), 5 of 20 held for a human, $0.0227 per decision ([V8-RESULTS.md](eval/deliver/outsider/V8-RESULTS.md)). The earlier settings, measured the same way, follow.
- **An outside set we did not write** (20 LLMBar cases, Princeton NLP, frozen before the run): the default judge is too lenient. Over 3 blind runs (25 Nov) it let through 4 of 10 weaker outputs on average (range 3-5) and passed 5.3 of 10 correct ones; most of the gap is cases where no Miner answered ([eval/deliver/outsider/RESULTS.md](eval/deliver/outsider/RESULTS.md)).
- **Confirm mode** (the DEFAULT since 26 Nov; `GG_CONFIRM_SUBMIT=0` turns it off; a symmetric variant that also confirms a first "fails" is opt-in, `GG_CONFIRM_FAIL=1`: on the frozen outside set it sent fewer good results back but submitted more weaker ones, so it is not the default, see eval/deliver/outsider/SYM-RESULTS.md): a SUBMIT needs a second Miner to agree; a split goes to a third, no answer is HOLD. On the same frozen outside set, 3 reruns on 26 Nov (first judgement pinned to Miner 302, the Miner of the blind runs): weaker outputs let through mean 1.3 of 10 (range 1-2), correct ones passed 3 of 10 every run, HOLD mean 6.7 of 20, $0.0205 per decision ([CONFIRM-RESULTS.md](eval/deliver/outsider/CONFIRM-RESULTS.md); receipts of all 4 reruns, 103/103, settled: [CONFIRM-RECEIPTS.txt](eval/deliver/outsider/CONFIRM-RECEIPTS.txt)). A first rerun is excluded and the reason is written down: its first judge, Miner 9002, also failed every correct output ([CONFIRM-NOTES.md](eval/deliver/outsider/CONFIRM-NOTES.md)). Blind single-judge runs for comparison: weaker ~4 of 10, correct ~5.3 of 10. Stricter and more careful, and it holds many good results for a human: that is the trade. **Since 29 Nov (policy v8, the shipped default)** a Miner that answers with no verdict ("unclear") is an abstain: the gate asks the next Miner instead of counting it against the pass, and a Miner that says "try again later" gets one retry. Measured on the same frozen set, 3 blind runs (29 Nov): weaker outputs submitted 1.3 of 10 (range 1-2, same as v7), correct outputs submitted 5.7 of 10 (range 5-6, up from 3), HOLD 5 of 20, $0.0227 per decision ([V8-RESULTS.md](eval/deliver/outsider/V8-RESULTS.md)). The v7 numbers above are kept for the record. Where the 10 correct outputs went, per run (mean of the 3 reruns): 3 SUBMIT, 4.7 HOLD for a human, 2.3 FIX; so recall is 3 of 10, and most of the rest waits for a person rather than being rejected ([CONFIRM-RESULTS.md](eval/deliver/outsider/CONFIRM-RESULTS.md)).
- **Our own 40-case set** (we wrote it, so it is the easy test): the planted defects were held back in each of 3 runs; 18 of 20 correct results went through ([eval/deliver/RESULTS.md](eval/deliver/RESULTS.md)). Useful as a regression check, not as proof.

## What a run looks like

Live, 2026-11-18 10:21 UTC, one heartbeat over a queue of 7 items, the run shown in the demo video (output trimmed; full log in [`docs/demo-run.txt`](docs/demo-run.txt)). Every paid answer in it is in the public ledger ([`ledger.public.jsonl`](ledger.public.jsonl), page [`ledger.html`](ledger.html)) with its receipt:

```
bounty-1: CAUTION  ($0.02, 2 receipts, 66.3 s)
  - no independent record of Sponsor T paying winners (5 sources, none mention it)
deliverable-1: FIX  ($0.02, 2 receipts, 66.7 s)
  - security: null (2) CWE-863, CWE-841
  - confirmed by local rules: tx.origin used for auth (SWC-115); state written after external call (SWC-107 reentrancy)
deliverable-2: SHIP  ($0.02, 2 receipts, 93.1 s)
prize-a: CLAIM  ($0.01, 1 receipt, 8.7 s)  next: awaiting user approval
  - chain read agrees (0); wallet holds 0 USDT on ethereum: prize of $400 not received
prize-a-declined: CLAIM  ($0.00, reused answer, 0.3 s)  next: declined by user: not sent
prize-x: PENDING  ($0.01, 0 usable receipts, 20.6 s)
  - no miner returned a USDT balance on tron (1 paid answer came back empty): not claiming without proof
bad-input: refused before paying: wallet must be a 0x address
```

The whole public ledger (this run plus the first live run at 07:19 UTC) holds 10 decisions and 12 paid answers, $0.12. Receipt check re-run on 2026-11-20 (`gig-guard verify`, saved as [`receipts-verify.json`](receipts-verify.json)): 12 receipts, 12 SETTLED (4 in epoch 8, 8 in epoch 9), 0 pending, 0 mismatched.

## Why you can trust a verdict

- **Receipts anyone can check.** Each escrow receipt is looked up at `GET /v1/blocks/{epoch_id}/deliveries/{receipt_hash}` on the Telegraph node. SETTLED means the epoch block lists the delivery with the same intent and amount. `gig-guard verify` does this from the CLI, and the public ledger page has a **Check receipts live** button that does it from the viewer's browser, with no wallet.
- **A miner's answer is not the last word.** Balances are re-read from a public RPC; if the miner disagrees with the chain, the chain wins and the disagreement is shown. Security findings are marked "confirmed by local rules" or "miner-only". If the miners pass a contract but a local rule fires, it goes back as FIX.
- **Uncertainty is visible.** Every decision carries an `uncertainty` list: single source, disagreement, stale reading, earlier policy version.
- **Consent before acting.** A claim letter is a draft. Without `"approved": true` it waits; with `"approved": false` it's dropped. Gig Guard never sends anything itself.
- **Fail closed.** No proof means PENDING or HOLD, never a claim or a ship. Bad input is refused before any payment. A paid answer that comes back empty or stale is not evidence; it's logged (and counted in the cost) and the next supplier is tried.

## Cost per useful outcome

- About $0.01 per answer, $0.02 per gate.
- Fresh facts are reused instead of bought twice: balances for 10 minutes, link scans for 24 h, searches for 6 h, reviews of identical code for 7 days. A reused answer costs $0 and points to the original receipt.
- The ledger page reports spend, reuse, median latency and **cost per useful decision** (spend divided by decisions the agent could act on: GO, CAUTION, SKIP, SHIP, FIX, CLAIM, PAID; PENDING and HOLD don't count), all computed from the ledger. On the public ledger: $0.12 over 8 useful decisions = $0.015, median answer time 14.4 s.
- Hard caps, checked before signing: `GG_MAX_PER_CALL` (default $0.03) and `GG_MAX_PER_DAY` (default $1.00).

## Cost per verified correct answer (Mission 10)

`gig-guard report report.md report.json` grades every paid answer in the ledger with a check that does not trust the miner, then prices each Intent and miner by what a *correct* answer actually cost.

| Grade | Meaning |
|---|---|
| correct | An independent check agrees: the free public-RPC balance read for balances, the deterministic local rules for Solidity reviews (a flag the rules back, or a pass where no rule fires). |
| incorrect | An independent check contradicts it: a balance the chain disagrees with, or a review that passes code where a local rule fires. |
| empty | Paid, but the needed fields came back empty or stale (partial or unanswerable). |
| unconfirmed | The miner flagged something no local rule backs: not proven right or wrong. |
| unknown | No independent check exists for this Intent yet (link scans, web search). Never counted as correct. |

Cost per verified correct answer = paid spend ÷ correct answers, per Intent and miner and in total. "Over checkable spend" counts only the answers a check could grade (correct, incorrect, empty): on the public ledger 6 answers, $0.06, 5 correct = $0.012. The public ledger keeps the part of each answer the grading needs (a balance and its date, the free chain read, a review's verdict and findings), so `GG_LEDGER=ledger.public.jsonl node src/cli.mjs report` reproduces [`docs/cost-per-correct.md`](docs/cost-per-correct.md) exactly ([`docs/TRY-IT.md`](docs/TRY-IT.md)). Wasted answers from skipped suppliers are included; reused answers and free chain reads are not. The output names miners and Intents only, no wallets.

Disclosure: miner 731001, the best-graded `SECURITY_REVIEW_GENERAL` miner in our report, is the provider run by another H2 entrant (PR Guard). Telegraph's ranking assigned it to our requests; we have no arrangement with it and grade it like every other miner.

Limits: the local rules are a short list, so "passed, and no rule fires" is agreement with a weak check, not proof of safety. Link scans and web searches stay "unknown" until there is a truth source for them.

## Run it

Prerequisites: Node.js 20+, and a **testnet-only** key with a Telegraph escrow balance on Ethereum Sepolia (see [`docs/TUTORIAL.md`](docs/TUTORIAL.md), step 2: mint test USDC, approve, `depositUSDC`).

```bash
npm install
npm test                                   # 78 tests against a fake node: no network, no funds
cp .env.example .env && $EDITOR .env       # TELEGRAPH_PAYER_KEY=0x... (testnet only)
set -a; . ./.env; set +a

node src/cli.mjs scout https://example.org/job "Example Client" 500
node src/cli.mjs ship samples/Vault.sol                 # FIX
node src/cli.mjs ship samples/SafeVault.sol             # SHIP
node src/cli.mjs deliver '{"task":"Export the invoices to CSV with a totals row","resultFile":"out/invoices.csv","mustInclude":["total"]}'
node src/cli.mjs claim '{"wallet":"0x...","chain":"ethereum","token":"USDT","sponsor":"Example Client","label":"Payment A","prizeUsd":400,"dueDate":"2026-11-15"}'
node src/cli.mjs heartbeat examples/queue.example.json results.json   # what the agent runs every cycle
node src/cli.mjs verify verify.json                     # check every receipt against settled epoch blocks
node src/cli.mjs ledger ledger.html verify.json         # public page (redacted)
node src/cli.mjs export ledger.public.jsonl             # public copy of the ledger (redacted)
node src/cli.mjs report report.md report.json           # Mission 10: cost per verified correct answer
```

Exit codes: 0 = go (GO/PAID/SHIP/SUBMIT), 10 = stop and look, 1 = error. That makes each gate a one-line guard in any shell loop: `node src/cli.mjs ship out/C.sol && submit || echo held`.

## Hosted done-check (no wallet needed)

https://donecheck.swiftbotlab.workers.dev: paste a task and an agent's result, get SUBMIT / FIX / HOLD and a Telegraph receipt, with a button that checks the receipt against the settled epoch block. Testnet only. The checks are paid from a separate throwaway testnet payer, never our main key. All limits are server side and fail closed:
- a shared daily cap ($0.20 of test USDC);
- 5 checks per connection per day (IPv4, or IPv6 /64);
- each check reserves its worst case before anything is signed;
- signed requests that fail count as spent (issue #228);
- when the escrow deposit is used up, the check answers HOLD and stops for the day.

Code: [`hosted/`](hosted/), a Cloudflare Worker with one Durable Object for the budget. It uses the same `deliverVerdict` as the CLI. Neither the Worker nor the CLI ever signs the node's payment text as given: the escrow message must match the known template exactly (one amount, the Telegraph Diamond as payee, Ethereum Sepolia) and is rebuilt locally (`src/escrowmsg.mjs`). Spend is booked from what was signed, never from the node's receipt. Tests: `test/hosted.test.mjs` (against a fake node), reviewed by an independent security pass.

## Paid route (Base mainnet, x402)

The same done-check is sold for **$0.01 USDC on Base mainnet** at `POST https://donecheck.swiftbotlab.workers.dev/x402/check`, over standard x402 v2 (scheme `exact`, network `eip155:8453`, USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, amount `10000`). Same request body and same JSON result as `/api/check`, plus a `payment` field `{network, tx, amount}` and a `PAYMENT-RESPONSE` header with the settlement tx.

- An unpaid request gets `402` with a `PAYMENT-REQUIRED` header (base64 JSON) and the same requirements in the body.
- The buyer signs one EIP-3009 authorization and resends with `PAYMENT-SIGNATURE`. It is gasless for the buyer: the payment is verified and settled through a public facilitator ([facilitator.payai.network](https://facilitator.payai.network), keyless).
- The worker checks that the echoed `accepted` equals its requirements exactly (and that the authorization expires `maxTimeoutSeconds` from now) before it asks the facilitator. Then it verifies, claims the payment nonce and locks the payer, runs the check with a hard deadline (15 s by default), and **settles only when the check produced a judged verdict**. If no Miner answers in time or the budget is spent, nothing is submitted for settlement and the buyer is not charged.
- **No verdict leaves the worker unless the payment settled.** If the facilitator answers with no definite result (a timeout), the reply never says "not charged": it says "not charged so far; the facilitator may still submit this authorization until <time>". The worker reads Base (USDC `authorizationState` at one block on two public RPCs, "used" if either says so, plus the `AuthorizationUsed` log; any failed read counts as unknown) and re-checks after the authorization expires. If it was paid after all, the sale is booked and the result is kept for 24 hours for the payer only: `GET /x402/result/<nonce>` with header `X-RESULT-SIGNATURE`, the paying address's `personal_sign` of `donecheck x402 result <nonce>` (`node examples/x402-buy.mjs --fetch-result <nonce>` does this).
- Abuse limits: one check per payment nonce (replays get 409); one paid check in flight per payer; a payer whose payments fail to settle twice is refused for the rest of the UTC day; a connection is refused for the day after 10 failed paid requests (failed settles and checks that spent without a verdict count); after 5 failed settles in a UTC day across all payers the paid route answers 503 until 00:00 UTC. Paid checks have their own day budget (`X402_DAY_CAP_UUSDC`, default $0.10 of the $0.20 testnet cap), so the free route always keeps its share; they skip the 5-per-connection free limit.
- A sale counts in `/api/stats` (`x402.sales`, `x402.revenue_uusdc`) and gets a public row on [/ledger](https://donecheck.swiftbotlab.workers.dev/ledger) ("x402 sale", Basescan link) only after the worker confirmed on Base (chain id 8453 checked) that the settle tx holds this authorization's `AuthorizationUsed` log with the USDC `Transfer` of 0.01 from the payer to the payout address right after it; one settle tx books one check. Our ledger and stats store no buyer address, **but the Basescan transaction itself shows the buyer's address**, like any on-chain payment.
- **Trade-off, on purpose:** Cloudflare keeps a request's background work only about 30 s after a disconnect, so a paid run is kept inside ~25 s (15 s judging + 10 s settling). Slow Miners therefore mean more checks held or refused (never charged). A run that is cut off anyway is closed by a Durable Object alarm: before the settle it is booked at its worst-case spend and counted against the payer and the connection; after the settle started it is resolved from Base. Never an unbooked run.
- **What you send goes to third parties.** The task and result text is sent to Telegraph Miners (independent operators) through a public testnet node, as with the free check. Do not send secrets or personal data.
- **The Miners behind it are still paid on Telegraph testnet**: Telegraph's node offers testnet payment routes only (see [`docs/MAINNET.md`](docs/MAINNET.md)). What is on mainnet is the sale of the check, not the Miner payment.

Buy one with [`examples/x402-buy.mjs`](examples/x402-buy.mjs) (viem; the key is read from `BUYER_KEY` and never printed):

```bash
node examples/x402-buy.mjs                                   # dry: prints the 402 requirements, signs nothing
BUYER_KEY=0x... node examples/x402-buy.mjs --pay-to <seller address from the 402> \
  --task "..." --result "..." --pay                          # signs only if payTo, amount, asset and network match
```

Code: [`hosted/x402.mjs`](hosted/x402.mjs) (hand-written x402 v2 headers and the two facilitator calls) and `x402check` in [`hosted/worker.mjs`](hosted/worker.mjs). Tests: `test/x402.test.mjs` (17, against a fake facilitator, a fake Base chain behind fake RPCs and a fake node; real EIP-712 signatures; includes the six attacks from two independent security reviews, which now fail). Operators: the route stays off (503) until `X402_PAY_TO` is set; `X402_FACILITATOR` overrides the facilitator.

## Drop-in integrations (no wallet, hosted check)

**No install:** add `https://donecheck.swiftbotlab.workers.dev/mcp` as a remote MCP server (Streamable HTTP; `claude mcp add --transport http done-check https://donecheck.swiftbotlab.workers.dev/mcp`).

**One-line install:** [swiftbotlabs/donecheck](https://github.com/swiftbotlabs/donecheck) packages the same check with no dependencies: `claude mcp add done-check -- npx -y github:swiftbotlabs/donecheck mcp` (MCP), a CLI gate, a Python client, and adapters for the Vercel AI SDK, LangChain and the OpenAI Agents SDK. Usage by integration: `/api/stats`; badge: `/api/badge`.

- [`integrations/donecheck-client.mjs`](integrations/donecheck-client.mjs): `await doneCheck({ task, result, mustInclude })` returns SUBMIT / FIX / HOLD with a receipt. A refusal or an unreachable check comes back as HOLD, never SUBMIT. CLI: `node integrations/donecheck-client.mjs "<task>" "<result>"` (exit 0 only on SUBMIT).
- [`integrations/mcp-donecheck.mjs`](integrations/mcp-donecheck.mjs): an MCP server (stdio, no dependencies) with one tool, `done_check`. To use it from Claude Desktop, Claude Code or Cursor: `{"mcpServers":{"done-check":{"command":"node","args":["/path/to/gig-guard/integrations/mcp-donecheck.mjs"]}}}`.
- [`integrations/tool-call-loop.mjs`](integrations/tool-call-loop.mjs): a `done_check` tool definition plus its handler for any tool-calling loop (Anthropic Messages tools as-is; OpenAI-style function tools with one rename). The handler tells the model to finish only on SUBMIT.
- The hosted check is shared and capped (5 checks per connection per day). For volume, run the gate yourself on your own testnet escrow (`docs/TUTORIAL-done-check.md`). Tests: `test/integrations.test.mjs`.
- Public activation counter: `GET https://donecheck.swiftbotlab.workers.dev/api/stats` returns checks run, paid judgements, and connections per UTC day. It holds counts only, no task text and no addresses.

## Two agents settle a task (Mission 09, route 3)
Agent A offers a priced task to agent B (its own process and key), buys the done-check on B's result, sends a FIX reason back for one redo,
and on SUBMIT pays B with an EIP-3009 authorization in Telegraph test USDC whose nonce commits to the check receipts; B verifies it and
redeems it on Sepolia. No payment without `--pay`. `node examples/task-swap.mjs --offline --pay`; details: [docs/TASK-SWAP.md](docs/TASK-SWAP.md).

## Named failure cases (run each one)

Every case below is a test against a fake Telegraph node that speaks the real 402, signed-retry and receipt headers (no network, no funds), and most also have a live row on testnet. None of them is a replayed synthetic answer: the tests drive the real gates, policy, ledger and escrow client.

| Case | Command | Expected | Live evidence (testnet) |
|---|---|---|---|
| Over the spend cap | `node examples/m09-demos.mjs` (demo 5); `node --test --test-name-pattern="cap stops" test/escrow228.test.mjs` | `BudgetError`, 0 requests reach the node | caps in every run (`GG_MAX_PER_CALL`, `GG_MAX_PER_DAY`) |
| Failed but charged (issue #228) | `node --test test/escrow228.test.mjs` | error logged `signed: true`, `charged_uusdc`; counted by the cap and the decision cost | - |
| Escrow exhausted | `node --test test/escrow.test.mjs` | `EscrowFundsError`, run stops (exit 3), no false HOLD | `eval/deliver/run-1.log`, `run-2.log` (22 Nov) |
| Empty paid answer | `node --test --test-name-pattern="empty answer" test/policy.test.mjs` | next supplier tried; wasted answer counted in the cost | BNB symbol request, ledger 07:19 (18 Nov) |
| Unsourced claim | `node --test --test-name-pattern="never mentions the sponsor" test/policy.test.mjs` | CAUTION, not GO | - |
| `verdict: null` with real findings | `node --test --test-name-pattern="null verdict" test/policy.test.mjs` | FIX | Vault.sol review, ledger 10:23 (18 Nov) |
| Miners disagree with the chain | `node --test --test-name-pattern="free chain read overrules" test/policy.test.mjs`; `node examples/m09-demos.mjs` (demo 2) | chain value used, conflict listed as uncertainty | claim, ledger 10:25 (18 Nov): "chain read agrees" |
| Stale balance | `node --test --test-name-pattern="stale balance" test/policy.test.mjs`; demo 1 | stale answer not used | - |
| Free check beats the paid judge | `node --test --test-name-pattern="required item missing" test/policy.test.mjs` | FIX with "the judge passed it, but a required item is missing" | `eval/deliver`: csv-totals/bad, readme-install/bad |
| Judge contradicts itself | `node eval/deliver/score.mjs` | HOLD, never SUBMIT | `eval/deliver`: bug-fix/good, css-center/bad |

## Docs

- [`docs/TUTORIAL.md`](docs/TUTORIAL.md): pay for verified intelligence from an agent loop in 10 minutes.
- [`docs/TUTORIAL-with-vs-without.md`](docs/TUTORIAL-with-vs-without.md): add paid answers to a decision step, then measure with `compare` whether they changed anything.
- [`docs/TUTORIAL-done-check.md`](docs/TUTORIAL-done-check.md): a paid done-check before your agent says "done", and how to measure it on your own cases.
- `examples/fix-loop.mjs`: a FIX makes the agent redo the work, then the redone work is checked again (planted wrong total -> FIX -> recomputed -> SUBMIT, a receipt for each check). `--offline` runs it against a fake node; the live testnet run is in [`docs/FIX-LOOP.md`](docs/FIX-LOOP.md).
- [`docs/M09-DEMOS.md`](docs/M09-DEMOS.md): Mission 09's five failure tests (stale local answer, no budget, failed payment, conflicting provider answer, permission for external effects), run offline with `node examples/m09-demos.mjs`.
- [`eval/deliver/RESULTS.md`](eval/deliver/RESULTS.md): the deliver gate on 40 known-answer cases (testnet), with cost and latency per decision. To replay every case locally (task, output, free check, paid judgement, receipts with a live check): `node eval/deliver/replay.mjs`, then open the HTML file it writes.
- [`docs/compare.md`](docs/compare.md): our own run, 10 real decisions with and without paid answers.

## Privacy

`ledger.jsonl` is private: it holds client names, payout wallets and claim letters because the agent needs them. It is git-ignored and never published. The public page and `export` replace client names with neutral labels (a queue item's `label`, else "Client A", "Client B"), shorten wallets and tx hashes, replace every link with `[link]`, and drop raw answers and claim letters. Receipt hashes stay, so every decision remains checkable.

## Planted-bug run (2026-11-20)

[`eval/`](eval/): 12 Solidity contracts with a known answer (8 with one planted bug, 4 clean) through the ship gate on testnet. Gate: 5 bugs caught, 1 missed, 2 false alarms on clean code, 3 held because no review could be bought. 13 of 24 requests failed with no charge (security review route: 10 of 12, mostly HTTP 500 deadline errors). The code-review miner's own text named 3 of the bugs we counted as missed, so our parser is the next fix. $0.11, answer latency p50 29.4 s, p95 38.3 s. Details and every receipt: [`eval/README.md`](eval/README.md), [`eval/RESULTS.md`](eval/RESULTS.md).

## Try it in 5 minutes

[`docs/TRY-IT.md`](docs/TRY-IT.md): no wallet or funds. `npm test`, then check all 12 receipts against the Telegraph testnet node and recompute the cost report from the public ledger. Tell us what happened with the **Tried it** issue template.

## Mainnet: what would change

The done-check itself is sold on Base mainnet (see "Paid route" above). The Miners behind it are still paid on Telegraph testnet, because the node offers testnet payment routes only. The dated blocker and the change list are in [`docs/MAINNET.md`](docs/MAINNET.md) (node re-checked 2026-11-23: still testnet routes only). In short:

- **A mainnet payment route.** The node we use (`devnode.telegraphprotocol.com`) offers only testnet routes: its 402 challenge on 2026-11-20 listed x402 `exact` on Base Sepolia and Solana devnet, and escrow on Ethereum Sepolia ([`docs/node-402-2026-11-20.json`](docs/node-402-2026-11-20.json)). Mainnet waits on a mainnet route from Telegraph.
- **Code, once it exists:** set `TELEGRAPH_NODE` and `TELEGRAPH_NETWORK`, add the mainnet USDC address to `config.assets` and its explorer to `config.explorers`, and let the escrow rail read its network from config instead of the fixed `eip155:11155111` in `src/telegraph.mjs`. Gates, policy, ledger and the receipt check stay as they are.
- **Already on mainnet data:** the claim gate's free cross-check reads real balances from public mainnet RPCs on six chains (the 10:25 UTC claim read USDT on Ethereum mainnet).
- **Money and keys:** the same hard caps apply (`GG_MAX_PER_CALL` $0.03, `GG_MAX_PER_DAY` $1.00). At today's prices the 12 answers on the ledger would cost $0.12 in real USDC. Use a dedicated low-balance key, never a treasury key.
- **Still missing for production:** a truth source for link and web answers (they stay "unknown" in the report) and outside users (none yet).

## Payment rails

- `GG_RAIL=escrow` (default): prepaid test-USDC balance on the Telegraph Diamond (Ethereum Sepolia). One EIP-191 signature per request; receipts settle per 3-hour epoch.
- `GG_RAIL=x402`: x402 `exact` on Base Sepolia with Circle test USDC, gasless for the payer. On 2026-11-18 the public facilitator listed no EVM testnet signer and every settlement timed out (nothing was charged), so live runs use escrow.
- Optional, scout gate only: `ANJOMAN_API_KEY` (an Anjoman account key, testnet) delegates a whole **client investigation** to the Anjoman agent (`POST /agent/chat`). The account's escrow balance pays the miner calls it makes. Each task is capped by `GG_DELEGATE_MAX_USD` (default $0.05, sent as `maxSpendUsd`) and by the daily cap. Its answer is just more evidence: it counts only when its sources name the client, and a failed or partial task is logged as unavailable, never as a clean record. The ledger keeps the job id and cost. Off when the key is unset.

## Gaps found while building

Written up as found, with the workaround in the code:

1. The public x402 facilitator has no EVM testnet signer, so `exact` settlements time out. Workaround: escrow rail.
2. `max_budget_usdc` is rejected on the Base Sepolia x402 rail. Workaround: dropped on that rail.
3. `SMART_CONTRACT_AUDIT_GENERAL` and `CRYPTO_TRANSFER_VERIFY_GENERAL` have no published response schema; answers come back as untyped free text with no receipt. Workaround: `CODE_REVIEW_GENERAL` as the second review.
4. `WEB_SEARCH_GENERAL` returns sources with a null answer for question-style queries. Workaround: keyword queries.
5. One `SECURITY_REVIEW_GENERAL` miner returns `verdict: null` with real CWE findings. Workaround: counted issues mean FIX.
6. `WALLET_BALANCE_CHECK_GENERAL` on BNB Smart Chain: asked with the token symbol, our request got no answer (ledger 07:19, nothing charged, verdict PENDING); asked with the USDT contract address it returned a balance (ledger 07:29, receipt `0x191054b8…`, verdict CLAIM). In unledgered development runs the symbol form came back with all-null fields. Workaround: USDT/USDC contract map for six chains, contract asked first.
7. The deliveries Merkle proof uses sorted-pair keccak256 (verified against epoch 7), but the leaf encoding isn't documented, so the proof can't be folded from the delivery fields alone. Workaround: membership and field match against the settled block; the proof length and roots are recorded.
8. On the escrow rail the node reserves each request's whole `max_budget_usdc` until the next epoch block, so a high cap exhausts a
   funded balance early (402 `insufficient escrow ... unbilled=U + price=P > balance=B`). Workaround: the judge is offered its $0.01 price,
   and the 402 stops the run with the shortfall instead of being logged as HOLD.
9. A signed request that fails (an error status or no response) can still be billed (Telegraph issue #228). Workaround: it is logged as `signed` with `charged_uusdc` (the signed amount, worst case), the daily cap counts it and so does the decision's cost; a 402 `insufficient escrow` is refused before delivery and counts nothing.

## Tests

`npm test` runs 103 tests (among them policy, second judge, escrow rail, two-agent swap, integrations, report, review parser, contract-fitting, reward, watch, 16 hosted done-check and 17 paid x402 route) against a fake Telegraph node that speaks the real 402 challenge, signed retry and receipt headers, plus a fake RPC and fake epoch blocks. Covered: each verdict of each gate, supplier fallback, empty and stale answers, a miner contradicted by the chain, consent given/declined/absent, reuse without a second charge, local-rule corroboration, receipt SETTLED/PENDING/MISMATCH, an exhausted escrow balance that stops a run without logging false HOLDs, a signed request that fails but may still be billed (issue #228: logged, counted by the cap and in the decision's cost), bad input refused before payment, and that public output never leaks sponsor names, wallets, links or claim text.

## Known limitations

- **Miners paid on testnet only.** The done-check is sold on Base mainnet (x402, $0.01), but the node offers testnet payment routes only, so the Miners are paid in test USDC. The dated blocker and the exact switch steps are in [`docs/MAINNET.md`](docs/MAINNET.md) and [issue #1](https://github.com/swiftbotlabs/gig-guard/issues/1).
- **No outside users yet.** Every run so far is our own agent's.
- **A planted bug shipped in the first run, now fixed.**
  - What happened: in the 20 Nov planted-bug run, `B07_MissingAccessControl.sol` shipped on the code review alone after the security review failed (HTTP 500). That review pointed this out.
  - The fix: since policy v7 (commit [9d5499c](https://github.com/swiftbotlabs/gig-guard/commit/9d5499c81d9d1ead45e34f8749036f26d561b54f)), a contract never ships without a security answer; the best outcome without one is HOLD. Test: "ship: no security answer is never SHIP".
  - The same rule would have held one audited contract in the 129-contract run, `OZ_token_ERC20_extensions_ERC20Burnable.sol`: passed-audited 8 -> 7, held 22 -> 23. That table is left as recorded, with the note in [`eval/scale/RESULTS.md`](eval/scale/RESULTS.md).
- **One judge per done-check.** When the judge contradicts itself (verdict null, or "fails" with a reason that says the work is correct), the gate holds or sends the work back. It never submits on such a verdict, but it costs a human look (bug-fix/good, csv-dedupe/good in [`eval/deliver/RESULTS.md`](eval/deliver/RESULTS.md)). A second judge is not built yet.
- **Our own known-answer sets.** The 40 done-check cases (20 tasks, each with a correct and a defective result) and the 12 planted-bug contracts were written by us. On 20 outside cases (LLMBar) the done-check was too lenient: about 4 of 10 weaker outputs got SUBMIT per run (range 3-5 over 3 runs) ([eval/deliver/outsider/RESULTS.md](eval/deliver/outsider/RESULTS.md)).
- **Review input limit.** The review Intents take at most 2,000 characters. Longer code is sent without comments; if it is still too long, it is held at $0, never cut.
- **What the other gates can and can't show.** The client check reads web sources through Miners: it flags risk, it doesn't prove fraud. A balance can't tell one payment from other deposits, so pass the client's announced tx hash when there is one. Verdicts are only as good as the ranked Miners behind each Intent; the ledger keeps the Miner id so a bad answer can be traced.

## License

MIT
