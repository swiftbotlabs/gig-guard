#!/usr/bin/env bash
# Mission 15 on real inputs: our own real payouts (paid and not yet due), run through the claim gate on the live testnet node.
# The inputs file holds real wallets and tx hashes, so it stays private; only the redacted ledger and the results are published.
# usage: eval/claim/run.sh /path/to/real-inputs.json   (from the repo root; needs the usual Telegraph testnet env)
set -euo pipefail
IN="${1:?inputs file}"; cd "$(dirname "$0")/../.."
cp "$IN" eval/claim/.queue.json
GG_LEDGER=eval/claim/m15-real.jsonl GG_REUSE=0 node src/cli.mjs heartbeat eval/claim/.queue.json eval/claim/.out.json > /dev/null
GG_LEDGER=eval/claim/m15-real.jsonl node src/cli.mjs export eval/claim/m15-real.public.jsonl
GG_LEDGER=eval/claim/m15-real.jsonl node src/cli.mjs verify eval/claim/m15-verify.json
# verdict table without wallets or hashes
node -e 'const o=require("./eval/claim/.out.json"),q=require("./eval/claim/.queue.json");for(const r of o){const l=q.find(x=>x.id===r.id)?.label||r.id;console.log([r.id,l,r.verdict||("ERROR "+r.error),r.action||"",(r.receipts||[]).length+" receipts","$"+Number(r.cost_usd||0).toFixed(3)].join(" | "))}' | tee eval/claim/verdicts.txt
