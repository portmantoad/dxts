# Fixation durations and counts on the UEyes web pages, from the Gazepoint logs (valid fixations, FPOGV = 1).
# Usage: python3 -I src/calibrate/ueyes-fixations.py calibration/ueyes
import csv, sys, os, glob, statistics as st
d=sys.argv[1]
web=set()
for r in csv.reader(open(os.path.join(d,'image_types.csv')),delimiter=';'):
    if len(r)>1 and r[1]=='web': web.add(r[0])
durs=[]; counts={1:[],3:[],7:[]}
for f in glob.glob(os.path.join(d,'eyetracker_logs','*_fixations.csv')):
    rows=list(csv.DictReader(open(f,encoding='utf-8',errors='replace')))
    by={}
    for r in rows:
        if r.get('MEDIA_NAME') not in web or r.get('FPOGV')!='1': continue
        by.setdefault(r['MEDIA_NAME'],{})[r['FPOGID']]=(float(r['FPOGS']),float(r['FPOGD']))
    for m,fx in by.items():
        if not fx: continue
        t0=min(s for s,_ in fx.values())
        for s,du in fx.values():
            if s-t0<7: durs.append(du)
        for T in counts: counts[T].append(sum(1 for s,_ in fx.values() if s-t0<T))
print('web fixations', len(durs), 'mean dur', round(st.mean(durs),3), 'median', round(st.median(durs),3))
for T,c in counts.items(): print(f'{T}s: mean fixations {st.mean(c):.2f}, per second {st.mean(c)/T:.2f}, n={len(c)}')
