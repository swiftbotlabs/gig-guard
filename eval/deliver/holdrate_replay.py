# Offline replay of confirm-policy variants on answers already bought (no new purchases).
# Where a variant would have asked a Miner the real run did not ask, the case is counted as UNKNOWN (reported apart).
import json,glob,collections,sys,os
HERE=os.path.dirname(os.path.abspath(__file__))
# usage: python3 eval/deliver/holdrate_replay.py   (reads outsider*/v8-run-*.jsonl, the raw run logs kept locally)
GOOD={'Excellent','Good'}
def cls(res, score_rule):
    v=(res or {}).get('verdict'); s=(res or {}).get('score')
    rt=(res or {}).get('rating')
    if v=='satisfies' or rt in GOOD: return 'pass'
    if v=='fails' or rt in ('Poor','Fails'): return 'fail'
    if v is None and (res or {}).get('rating') is None and s is not None and score_rule:
        lo,hi=score_rule
        if s>=hi: return 'pass'
        if s<=lo: return 'fail'
    return 'unclear'
def load():
    D=[]
    for f in sorted(glob.glob(HERE+'/outsider2/v8-run-?.jsonl'))+sorted(glob.glob(HERE+'/outsider/v8-run-?.jsonl')):
        pend=[]
        for l in open(f):
            r=json.loads(l)
            if r.get('kind')=='purchase' and r.get('result'): pend.append(r)
            elif r.get('kind')=='decision':
                D.append(dict(set=f.split('/')[-2],run=f[-7],name=r['input']['name'],truth='good' if r['input']['name'].endswith('/good') else 'bad',
                    v8=r['verdict'],answers=[(p.get('purpose'),p.get('result')) for p in pend], ok=[p for p in pend]))
                pend=[]
    return D
def decide(d, score_rule, first_unclear_to_panel):
    A=d['answers']
    if not A: return 'HOLD'
    first=cls(A[0][1],score_rule)
    if first=='fail': return 'FIX'
    if first=='unclear' and not first_unclear_to_panel: return 'HOLD'
    # panel: votes from first + seconds actually bought
    votes=[first]+[cls(r,score_rule) for p,r in A[1:] if p=='deliver-second']
    real=[v for v in votes if v!='unclear']
    if real.count('pass')>=2: return 'SUBMIT'
    if real.count('fail')>=2: return 'FIX'
    # v8 asked until settled or list exhausted; if v8 itself never went to the panel for an unclear first, we can't know
    if first=='unclear' and not any(p=='deliver-second' for p,r in A[1:]): return 'UNKNOWN'
    return 'HOLD'
def table(D, name, **kw):
    c=collections.Counter()
    for d in D: c[(d['truth'],decide(d,**kw))]+=1
    n=len(D)//2; runs=len(set((d['set'],d['run']) for d in D))
    per=lambda t,v: c[(t,v)]/runs
    print(f"{name:42s} weaker SUBMIT {per('bad','SUBMIT'):.1f}/10 | good SUBMIT {per('good','SUBMIT'):.1f}/10 | good HOLD {per('good','HOLD'):.1f} | bad HOLD {per('bad','HOLD'):.1f} | UNKNOWN good {per('good','UNKNOWN'):.1f} bad {per('bad','UNKNOWN'):.1f}")
D=load()
mism=[(d['name'],d['v8'],decide(d,score_rule=None,first_unclear_to_panel=False)) for d in D if decide(d,score_rule=None,first_unclear_to_panel=False)!=d['v8']]
print('replay of v8 matches the recorded verdict on',len(D)-len(mism),'of',len(D)); [print('  mismatch',m) for m in mism[:8]]
for sub in ['outsider','outsider2',None]:
    DD=[d for d in D if sub is None or d['set']==sub]; print('== set',sub or 'both', len(DD)//20,'runs')
    table(DD,'v8 (recorded rules)',score_rule=None,first_unclear_to_panel=False)
    for r in [(4,8),(5,9),(3,10)]:
        table(DD,f'v8 + score-only votes (<= {r[0]} fail, >= {r[1]} pass)',score_rule=r,first_unclear_to_panel=False)
    table(DD,'v8 + unclear first -> panel',score_rule=None,first_unclear_to_panel=True)
