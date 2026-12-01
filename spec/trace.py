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
t = json.load(open(sys.argv[1]))
for i, st in enumerate(t['states']):
    s = {k.split('::')[-1]: v(val) for k, val in st.items() if not k.startswith('#')}
    rows = ' '.join(f"{r}:{'due '+str(x['due'])+(' short' if x['short'] else '')+(' lib' if x['viaLib'] else ' mig')+(' tried' if x['attempted'] else '') if x['inState'] else 'out'}" for r, x in sorted(s['rows'].items()))
    fails = ' '.join(f"{r}:fail(due {x['dueAt']}, retry {x['retryAt']})" for r, x in sorted(s['failures'].items()) if x['has'])
    bug = ' '.join(r for r, b in sorted(s['buggy'].items()) if b)
    print(f"{i:2} t={s['now']} {' '.join(a for a in s['lastAction'] if a):45} | {s['status'] if s['registered'] else 'unregistered':12} next={s['nextRun']:<3} | {rows} {fails} {'buggy:'+bug if bug else ''} snaps={len(s['snaps'])}")
