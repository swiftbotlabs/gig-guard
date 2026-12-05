# Mainnet readiness: where Gig Guard stands (node last checked 2026-11-29 08:50 UTC; paid route added 2026-12-05)

**Short version.** The done-check is **sold on Base mainnet**: `POST /x402/check` on the hosted worker takes $0.01 USDC over x402 v2 (`exact`, `eip155:8453`), settled through a public facilitator. The Telegraph Miners behind each check are **still paid on testnet**, because Telegraph's node offers testnet payment routes only. Buying from Telegraph on mainnet is still blocked; selling our check on mainnet is not.

## Checklist (dated)
| Item | Status | Checked | Evidence |
|---|---|---|---|
| Telegraph offers a mainnet payment route on the node we use | **No**: the 402 offers Base Sepolia (`eip155:84532`), Solana devnet and Sepolia escrow only | 2026-11-20, 2026-11-23, 2026-11-29 08:50 UTC | [`node-402-2026-11-29.json`](node-402-2026-11-29.json) (unpaid probe, signs nothing) |
| Client works with a different node/network by configuration only | Yes (`TELEGRAPH_NODE`, `TELEGRAPH_NETWORK`, `config.assets`) | 2026-11-23 | steps below |
| Payee pinned per network (no blind signing) | Yes, `src/escrowmsg.mjs` pins the Diamond + network; mainnet values to be taken from the node's own challenge | 2026-11-23 | step 3 below |
| Spend caps that also hold on mainnet | Yes: $0.03 per call, $1.00 per day, failed-but-charged requests counted (issue #228), stop on an exhausted escrow | 2026-11-24 | tests in `test/` |
| Dedicated low-balance mainnet key | Not created (nothing to pay yet) | 2026-11-29 | step 4 below |
| Our check sold on mainnet | **Built**: `POST /x402/check`, $0.01 USDC on Base (`eip155:8453`), x402 v2 `exact`, verified and settled by facilitator.payai.network; settles only after a judged verdict (hard judging deadline before the authorization expires); no verdict published unless settled; sales counted only after a USDC Transfer to the payout address is confirmed on Base; nonce replay, payer lock and per-payer/per-connection failure limits; off (503) until the operator sets `X402_PAY_TO` | 2026-12-05 | `hosted/x402.mjs`, `test/x402.test.mjs`; sales on `/ledger` ("x402 sale", Basescan link) and `/api/stats` (`x402`) |
| A Telegraph Miner paid on mainnet | Not possible until the node offers a mainnet route | 2026-11-29 | the 402 above |


Tracking issue: [#1 Mainnet: blocked on a Telegraph mainnet payment route](https://github.com/swiftbotlabs/gig-guard/issues/1).

Gig Guard buys from Telegraph on **testnet only**: no Miner has been paid on mainnet. The hosted check is sold on Base mainnet (section below); a sale moves the buyer's USDC to the seller, while the Miner behind it is paid in test USDC. This page lists what blocks mainnet, what we control and what we don't, and the exact change once the blocker is gone.

## The blocker: no mainnet payment route on the node we use
- An unpaid request to `https://devnode.telegraphprotocol.com/engine/v1/ask` on 2026-11-23 22:26 UTC returned 402 with three payment options, all on testnets ([`node-402-2026-11-23.json`](node-402-2026-11-23.json)):
  - x402 `exact` on Base Sepolia (`eip155:84532`);
  - x402 `exact` on Solana devnet;
  - escrow on Ethereum Sepolia (`eip155:11155111`).
- The same three options were offered on 2026-11-20 ([`node-402-2026-11-20.json`](node-402-2026-11-20.json)).
- Until Telegraph offers a mainnet route, a mainnet purchase is not possible from this client.
- We will re-check this file's request when Telegraph announces mainnet routes.

## What changes once a route exists (configuration, not a rewrite)
1. `TELEGRAPH_NODE`: the mainnet node URL.
2. `TELEGRAPH_NETWORK` and `config.assets`: the mainnet USDC address. `config.explorers`: its explorer.
3. The escrow rail's pinned values in [`src/escrowmsg.mjs`](../src/escrowmsg.mjs) (the Diamond address and the network). They are pinned on purpose, so the client signs only the known payment message for the known payee. On mainnet they become the mainnet Diamond and chain, set from config and reviewed once.
4. Fund a **dedicated low-balance key**, never a treasury key. The hard caps stay:
   - `GG_MAX_PER_CALL` $0.03;
   - `GG_MAX_PER_DAY` $1.00;
   - signed failures are counted (issue #228);
   - a run stops on an exhausted escrow.

   For the hosted check, the throwaway payer's deposit is the absolute cap.

The gates, policy, ledger and receipt check do not change. The deliver gate's measured cost is about $0.01 per decision; at that price, 100 checks a day cost about $1.

## Exact steps, once a mainnet route exists
1. **Confirm the route.** Repeat the unpaid probe; it signs nothing and spends nothing:
   ```bash
   curl -s -D - -X POST -H 'content-type: application/json' \
     -d '{"intent":"TASK_EXECUTION_QUALITY_GENERAL","params":{"task":"x","result":"y"},"max_budget_usdc":10000}' \
     https://<mainnet-node>/engine/v1/ask | grep -i payment-required
   ```
   The decoded `accepts` list must contain a mainnet network (for example `eip155:8453` or `eip155:1`). Save it as `docs/node-402-<date>.json`.
2. **Configure.** In `.env`, set `TELEGRAPH_NODE=<mainnet-node>` and `TELEGRAPH_NETWORK=<CAIP-2 id>`. In `src/config.mjs`, add the mainnet USDC address to `config.assets` and the explorer to `config.explorers`.
3. **Pin the payee.** In `src/escrowmsg.mjs`, set `DIAMOND` and `ESCROW_NETWORK` to the mainnet Diamond and chain. Take both from the node's own challenge and Telegraph's docs, and check that the contract exists on chain. Have a second person review this change: it decides what the client will sign.
4. **Key.** Generate a new key used only for this:
   ```bash
   node -e 'const {generatePrivateKey,privateKeyToAccount}=require("viem/accounts");const k=generatePrivateKey();console.log(k, privateKeyToAccount(k).address)'
   ```
   Keep it in a secret store, never in the repo. Deposit at most a few dollars of USDC: the deposit is the absolute cap.
5. **Caps.** Set `GG_MAX_PER_CALL=10000` ($0.01, the judge's price) and `GG_MAX_PER_DAY=1000000` ($1). Signed failures count toward the cap (issue #228).
6. **Smoke test.** Run one done-check on a known-answer case:
   ```bash
   node src/cli.mjs deliver '{"task":"Write a one-line JavaScript expression that is true when the string s has at least 12 characters.","result":"s.length > 12"}'
   ```
   Expect FIX. Then check its receipt with `node src/cli.mjs verify`. Only after that, run the 40-case set (`eval/deliver/run.mjs`) and compare with the testnet numbers.
7. **Hosted check.** Use a separate payer and its own deposit, set its own `DAY_CAP_UUSDC`, then redeploy `hosted/`.

## Sold on mainnet: the paid route (x402 on Base)
- `POST https://donecheck.swiftbotlab.workers.dev/x402/check`: same body and result as `/api/check`. Unpaid: `402` with a `PAYMENT-REQUIRED` header (x402 v2: `exact`, `eip155:8453`, USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, amount `10000`, `maxTimeoutSeconds` 120).
- Paid (`PAYMENT-SIGNATURE`): the echoed `accepted` must equal the requirements exactly, then facilitator `/verify`, then the check, then `/settle` **only if a Miner judged it** (judging stops 20 s before the authorization expires). On a failed or timed-out settle the worker reads the authorization state on Base before telling the buyer anything about a charge; no verdict leaves the worker unless the payment settled. No verdict or the daily cap spent: nothing settled, the buyer is not charged. `200` carries `PAYMENT-RESPONSE` (the Base tx) and `payment: {network, tx, amount}`.
- The seller key never touches the worker: the buyer signs an EIP-3009 authorization and the facilitator submits it. The worker only knows the payout address (`X402_PAY_TO`).
- Buy one: [`examples/x402-buy.mjs`](../examples/x402-buy.mjs) (dry by default; `--pay` signs only an authorization that matches the `--pay-to`, amount, asset and network you give it).
- Checked against the live facilitator on 2026-12-05 without spending: a correctly signed payment from an empty throwaway key got `invalid_exact_evm_insufficient_balance`, and a forged signature got `invalid_exact_evm_signature`, so the payload shape and signature are what the facilitator expects. Since the second security review, a sale is counted (and listed on the ledger) only once Base shows this authorization's AuthorizationUsed log with the 0.01 USDC Transfer to the payout address right after it; this was checked read-only on a real transferWithAuthorization on Base (right nonce: confirmed; another nonce: refused). The on-chain reads were checked read-only on public Base RPC the same day: a real USDC transfer confirmed with the right payee and amount, and was refused with a wrong payee or amount; a random nonce read as unused.

## Already on mainnet data
The claim gate's free cross-check reads real balances from public mainnet RPCs on six chains.

## Still missing for production (honest list)
- **Outside users.** None yet. A public call to try the hosted check is planned.
- **A second judge** for the cases where one judge contradicts itself. Today those are held for a human.
- **Variance.** Each known-answer case ran once; repeat runs would show how stable the judge is.
