# Mission 10 (Model Economy): every answer we paid for on a LABELLED case, graded against the human label (not against another Miner),
# priced per Intent x Miner as cost per verified correct answer. No new purchases; reads the run ledgers kept with each eval.
#   python3 -I eval/miners/scorecard.py   -> eval/miners/SCORECARD.md + scorecard.json
import json, glob, os, collections
E_ = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
P = lambda *a: os.path.join(E_, *a)
GOOD = {'Excellent', 'Good'}
FLAG = {'Insecure', 'Needs changes', 'Request changes'}; OK = {'Secure', 'Approve'}

def deliver_class(intent, r):
    r = r or {}
    if intent == 'TASK_EXECUTION_QUALITY_GENERAL':
        v = r.get('verdict')
        return 'pass' if v == 'satisfies' else 'fail' if v == 'fails' else 'none'
    v = r.get('rating')
    return 'pass' if v in GOOD else 'fail' if v in ('Poor', 'Fails') else 'none'

def ship_class(r):
    v = (r or {}).get('verdict')
    return 'pass' if v in OK else 'fail' if v in FLAG else 'none'

def walk(f):
    """yield (purchases_before_decision, decision) per decision; purchases (and paid errors) attach to the next decision."""
    pend = []
    for l in open(f):
        if not l.strip(): continue
        x = json.loads(l)
        if x.get('kind') == 'purchase': pend.append(x)
        elif x.get('kind') == 'decision': yield pend, x; pend = []

rows = []  # (domain, set, intent, miner, cost, class, truth_ok_class)
# 1) deliver: LLMBar outside sets, human pairwise labels (preferred output -> should pass; the other -> should fail)
for d in ['outsider', 'outsider2']:
    truth = {c['id']: c['truth'] for c in json.load(open(P('deliver', d, 'cases.json')))['cases']}
    for f in sorted(glob.glob(P('deliver', d, '*.jsonl'))):
        if f.endswith('.public.jsonl') or 'baseline' in f: continue
        for pend, dec in walk(f):
            name = (dec.get('input') or {}).get('name'); t = truth.get(name)
            if t is None: continue
            for p in pend:
                rows.append(('deliver (LLMBar, human labels)', d, p['intent'], str(p.get('miner_id')), float(p.get('cost_usd') or 0),
                             deliver_class(p['intent'], p.get('result')), 'pass' if t == 'done' else 'fail', os.path.basename(f)))
# 2) ship: SmartBugs Curated (vulnerable) + OpenZeppelin (audited) + our planted-bug set
lab = {i['name']: i['label'] for i in json.load(open(P('scale', 'manifest.json')))['items']}
for f in ['scale/ledger.scale.jsonl', 'scale/ledger.audited-v7.jsonl']:
    for pend, dec in walk(P(f)):
        t = lab.get((dec.get('input') or {}).get('name'))
        if t is None: continue
        for p in pend:
            rows.append(('ship (SmartBugs / OpenZeppelin labels)', 'scale', p['intent'], str(p.get('miner_id')), float(p.get('cost_usd') or 0),
                         ship_class(p.get('result')), 'fail' if t == 'vulnerable' else 'pass', os.path.basename(f)))
tr = json.load(open(P('truth.json')))
for pend, dec in walk(P('ledger.eval.jsonl')):
    t = tr.get((dec.get('input') or {}).get('name'))
    if not isinstance(t, dict): continue
    for p in pend:
        rows.append(('ship (planted bugs)', 'samples', p['intent'], str(p.get('miner_id')), float(p.get('cost_usd') or 0),
                     ship_class(p.get('result')), 'fail' if t.get('bug') else 'pass', 'ledger.eval.jsonl'))

# Before 2 Dec most Miners answered under one id and were paid under another (docs/H2-EVIDENCE.md); count each Miner once.
ALIAS = {'6204': '302', '6119': '302', '4425': '7442', '4877': '71074', '6121': '9002', '4880': '76441', '5311': '20260828'}
rows = [(a, b, c, ALIAS.get(m, m), *rest) for a, b, c, m, *rest in rows]
agg = collections.OrderedDict()
for dom, s, intent, miner, cost, cl, want, _ in rows:
    k = (dom, intent, miner); a = agg.setdefault(k, dict(n=0, spend=0.0, right=0, wrong=0, none=0, fa=0, miss=0))
    a['n'] += 1; a['spend'] += cost
    if cl == 'none': a['none'] += 1
    elif cl == want: a['right'] += 1
    else:
        a['wrong'] += 1
        if cl == 'pass': a['miss'] += 1   # passed something the label says should not pass
        else: a['fa'] += 1                 # failed something the label says is fine
tot = dict(n=len(rows), spend=round(sum(r[4] for r in rows), 2), right=sum(1 for r in rows if r[5] == r[6]), none=sum(1 for r in rows if r[5] == 'none'))
tot['wrong'] = tot['n'] - tot['right'] - tot['none']
out = ['# Which Miner to buy from: cost per verified correct answer, per Intent and Miner', '',
       f'Every answer we paid for on a case with an outside label: {tot["n"]} answers, ${tot["spend"]:.2f} test USDC, Telegraph testnet, 20 Nov - 4 Dec 2026.',
       'Each answer is graded against the label (LLMBar human preference, SmartBugs/OpenZeppelin dataset labels, our planted-bug set), never against another Miner.',
       'Miner ids: the id that answered; Miners that were paid under a second id before 2 Dec are counted once (6204 and 6119 = 302, 4425 = 7442, 4877 = 71074, 6121 = 9002, 4880 = 76441, 5311 = 20260828).',
       '"No verdict" = the answer had no usable verdict field (paid, not counted as right). Cost per right answer = spend / right answers.',
       f'Overall: {tot["right"]} right, {tot["wrong"]} wrong, {tot["none"]} no verdict; ${tot["spend"] / max(1, tot["right"]):.3f} per right answer.', '']
cur = None
for (dom, intent, miner), a in sorted(agg.items(), key=lambda kv: (kv[0][0], kv[0][1], -kv[1]['n'])):
    if dom != cur:
        cur = dom
        out += ['', f'## {dom}', '', '| Intent | Miner | Paid answers | Spend | Right | Wrong (passed a bad one / failed a good one) | No verdict | Right, of answers with a verdict | $ per right answer |', '|---|---|---|---|---|---|---|---|---|']
    dv = a['right'] + a['wrong']
    pct = f"{100 * a['right'] / dv:.0f}%" if dv else 'n/a'
    cpr = f"${a['spend'] / a['right']:.3f}" if a['right'] else 'n/a'
    out.append(f"| {intent} | {miner} | {a['n']} | ${a['spend']:.2f} | {a['right']} | {a['wrong']} ({a['miss']} / {a['fa']}) | {a['none']} | {pct} | {cpr} |")
json.dump({'total': tot, 'by': [dict(domain=k[0], intent=k[1], miner=k[2], **v) for k, v in agg.items()]}, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'scorecard.json'), 'w'), indent=1)
open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'SCORECARD.md'), 'w').write('\n'.join(out) + '\n')
print('\n'.join(out))
