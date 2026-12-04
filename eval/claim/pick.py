import json, urllib.request, sys

TR = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"


def rpc(u, m, p):
    r = urllib.request.urlopen(urllib.request.Request(u, json.dumps({"jsonrpc": "2.0", "id": 1, "method": m, "params": p}).encode(), {"content-type": "application/json"}), timeout=30)
    j = json.load(r)
    if "error" in j:
        raise Exception(j["error"])
    return j["result"]


def simple_transfers(u, token, dec, want=3, lo=5, hi=500):
    b = int(rpc(u, "eth_blockNumber", []), 16) - 300
    out = []
    for blk in range(b, b - 30, -1):
        for t in rpc(u, "eth_getBlockReceipts", [hex(blk)]):
            if (t.get("to") or "").lower() != token.lower() or t["status"] != "0x1":
                continue
            logs = [l for l in t["logs"] if l["topics"] and l["topics"][0] == TR]
            if len(logs) != 1:
                continue
            amt = int(logs[0]["data"], 16) / 10 ** dec
            if lo <= amt <= hi:
                out.append({"block": blk, "tx": t["transactionHash"], "to": "0x" + logs[0]["topics"][2][-40:], "amount": amt})
                if len(out) >= want:
                    return out
    return out


def reverted(u, token, n=200):
    b = int(rpc(u, "eth_blockNumber", []), 16) - 300
    for blk in range(b, b - n, -1):
        for t in rpc(u, "eth_getBlockReceipts", [hex(blk)]):
            if (t.get("to") or "").lower() == token.lower() and t["status"] == "0x0":
                tx = rpc(u, "eth_getTransactionByHash", [t["transactionHash"]])
                if tx["input"].startswith("0xa9059cbb"):
                    return {"block": blk, "tx": t["transactionHash"], "to": "0x" + tx["input"][34:74], "amount": int(tx["input"][74:138], 16)}
    return None


base = ("https://base-rpc.publicnode.com", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913")
poly = ("https://polygon-bor-rpc.publicnode.com", "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359")
res = {"base": simple_transfers(*base, 6, want=2), "polygon": simple_transfers(*poly, 6, want=1), "base_reverted": reverted(*base)}
print(json.dumps(res, indent=1))
json.dump(res, open(sys.argv[1], "w"), indent=1)
