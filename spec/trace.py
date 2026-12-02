# Prints a Quint ITF trace as one line per step: python3 -I trace.py logs/x.itf.json
import json, sys
def v(x):
    if isinstance(x, dict):
        if '#bigint' in x: return int(x['#bigint'])
        if '#tup' in x: return tuple(v(i) for i in x['#tup'])
        if '#set' in x: return [v(i) for i in x['#set']]
        if '#map' in x: return {v(k): v(val) for k, val in x['#map']}
        return {k: v(val) for k, val in x.items()}
    return x
def row(r, x, cov):
    if not x['inState']: return f"{r}:out"
    c = f" cov@{cov}" if cov >= 0 else " uncovered"
    return f"{r}:due {x['due']} {x['via']}{c}{' tried' if x['attempted'] else ''}"
t = json.load(open(sys.argv[1]))
for i, st in enumerate(t['states']):
    s = {k.split('::')[-1]: v(val) for k, val in st.items() if not k.startswith('#')}
    rows = ' '.join(row(r, x, s['covered'][r]) for r, x in sorted(s['rows'].items()))
    fails = ' '.join(f"{r}:fail(due {x['dueAt']}, retry {x['retryAt']})" for r, x in sorted(s['failures'].items()) if x['has'])
    bug = ' '.join(r for r, b in sorted(s['buggy'].items()) if b)
    act = ' '.join(a for a in s['lastAction'] if a)
    worker = (s['status'] if s['registered'] else 'unregistered')
    print(f"{i:2} t={s['now']} {act:42} | {worker:12} next={s['nextRun']:<3} | {rows} {fails} {'buggy:'+bug if bug else ''} snaps={len(s['snaps'])}")
