# Use case #21: continuous autonomous intelligence, the overnight run

Read from the raw files in this folder on 01 Dec 2026 07:39 UTC. Testnet payments only (Telegraph test USDC).

| | |
|---|---|
| Cycles | 21 from 30 Nov 11:43Z to 01 Dec 07:38Z (16 of them a Hermes Agent turn, from 30 Nov 17:13Z; before that the same watch ran from our scheduler) |
| Gaps over 75 min | 30 Nov 11:54Z to 15:20Z (the loop died after 11:54Z on 30 Nov and our VM rebooted at 14:58Z) |
| Paid answers | 97, from 13 Miners, 0.97 test USDC, each with a receipt |
| Receipts checked on the Telegraph node | 92 SETTLED in their epoch block, 5 pending (epoch not closed yet), 0 mismatch, 0 other |
| Paid answers checked against a free source | 95 of 95 (the 2 news answers have no free source to check against) |
| Disagreed with the free source, dropped | **15**: 14 wallet balances (the chain itself wins), 1 price (public spot) |
| Budget | 0.06 a cycle, 0.50 a UTC day; spent 2026-11-30: 0.50, 2026-12-01: 0.47; 9 buys skipped with "authorised budget reached" instead of overspending |
| Alerts to the owner | 2 (files in notify/) |

## What the free-source check caught

- balance:Binance 14 USDC (ethereum), 7x (wrong token: the Miner answered the USDC question with the wallet's ETH balance): e.g. paid 0.808372 vs chain 52363.119552: the chain wins (receipt `0x394ba679069c9bf4597a34b2cd9591122b60841aefd18c127dbe3c6fb745fb80`)
- balance:Binance 14 ETH (ethereum), 7x (rounded: 0.81 against the chain's 0.80837; balances must match the chain exactly, our strictness choice): e.g. paid 0.81 vs chain 0.8083723704434919: the chain wins (receipt `0xfc2fde152f0ee43dded8ebaccd637671c5cc3456add650d573df76d94f0ea537`)
- price:BTC, 1x (wrong asset: an ETH-sized price for BTC): e.g. paid 1622.38 vs public spot 58008.205 differ > 1.5% (receipt `0xb620759ab9bffee26d6e68f808706788e845041119baca4607d15df27d63e076`)

## Alerts

- 2026-12-01T00:10Z: SOL moved +2.74% since the last check (70.335 -> 72.258839 USD), verified against a public spot price. Receipt 0xaa9ec6c3778074da0d63184be7f7f5e2a83397c51ea57b6290e2b1a4690a752c.
- 2026-12-01T03:14Z: ETH moved +1.6% since the last check (1667.58 -> 1694.31 USD), verified against a public spot price. Receipt 0x2806b8b4b6aecb2584fce4d2113168cf0a17736fbbdd2a5e0984ae33321673f9.

Files: `log.jsonl` (one JSON line per cycle: discovered Intents, buys with receipts, verified, rejected, skipped, notifications), `runline.log` (the agent's one-line reply each turn), `notify/` (the alerts it wrote), `config.json` (watchlist, thresholds, budget).
Re-check any receipt: `GET https://devnode.telegraphprotocol.com/v1/blocks/<epoch_id>/deliveries/<receipt_hash>`.
