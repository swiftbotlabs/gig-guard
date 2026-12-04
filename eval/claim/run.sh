#!/usr/bin/env bash
# Mission 15 on real chain data: 7 claim scenarios built on public third-party USDC transfers (Base, Polygon), picked from
# blocks 66027758-66027763 (Base) and 98460032 (Polygon) by eval/claim/pick.py. The transfers and wallets are real and public;
# the amount each payer "agreed" is the scenario. Expected verdicts: eval/claim/truth.json. Paid checks run on the testnet node.
# usage: eval/claim/run.sh [inputs.json]   (needs the usual Telegraph testnet env)
set -euo pipefail
cd "$(dirname "$0")/../.."; IN="${1:-eval/claim/inputs.json}"
cp "$IN" eval/claim/.queue.json
GG_LEDGER=eval/claim/m15-real.jsonl GG_REUSE=0 node src/cli.mjs heartbeat eval/claim/.queue.json eval/claim/.out.json > /dev/null
GG_LEDGER=eval/claim/m15-real.jsonl node src/cli.mjs export eval/claim/m15-real.public.jsonl
GG_LEDGER=eval/claim/m15-real.jsonl node src/cli.mjs verify eval/claim/m15-verify.json
# verdict table without wallets or hashes
node -e 'const o=require("./eval/claim/.out.json"),q=require("./eval/claim/.queue.json");for(const r of o){const l=q.find(x=>x.id===r.id)?.label||r.id;console.log([r.id,l,r.verdict||("ERROR "+r.error),r.action||"",(r.receipts||[]).length+" receipts","$"+Number(r.cost_usd||0).toFixed(3)].join(" | "))}' | tee eval/claim/verdicts.txt
