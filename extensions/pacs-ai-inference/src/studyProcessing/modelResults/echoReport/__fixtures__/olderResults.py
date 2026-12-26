"""Makes olderResults.json.br: results as EchoAlign 0.1.10 to 0.1.12 stored them, with an invented measurement added, and what
the page of today's engine says of each. No patient data.

    olderResults.py N OUT.json

Run and compressed as engineResults.py (see its header). engineResults.test.ts reads the file."""
import json,os,random,sys,copy,re
sys.path[:0]=['/be/inference-models/EchoAlign','/be/inference-models/EchoAlign/tests']
import test_report_validation as t
from utils import echo_report as er
rng=random.Random(int(os.environ.get('SEED','134'))); n=int(sys.argv[1]); out=[]
def add(name,result):
    said=t.page({'result':result})
    out.append({'name':name,'result':json.loads(json.dumps(result)),'normal':said!='refused' and bool(t.reassuring(said)),'refused':said=='refused',
      'impossible':'impossible value left out' in said,'uncertain':'negative or zero value not verified' in said,'notRead':'measured values of the study were not read' in said})
for v in t.BEFORE[:2]:
    for i,h in enumerate(t.HOLES): add(f'{v} hole {i}',t.stored_by(v,*h))
    add(f'{v} mm',t.stored_by(v,'Left Ventricle','Other',12.,'mm'))
    f=t.stored_by(v,'Left Ventricle','Other',12.,'mm'); f['predictions']['keyHeads']['CAD']=t.classification('lvh',True); add(f'{v} foreign',f)
base=[copy.deepcopy(c['result'] if 'result' in c else c['payload']['result']) for c in json.loads((t.FIXTURES/'stored_reports_0.1.10.json').read_text())]
for k,b in enumerate(base):
    add(f'0.1.10 {k}',b); f=copy.deepcopy(b); f['predictions'].setdefault('allHeads',{})['CAD']=t.classification('lvh',True); add(f'0.1.10 {k} foreign',f)
    if (b.get('structuredReport') or {}).get('sections'):
        for i,(site,name,value,unit,label) in enumerate(t.HOLES):
            b2=copy.deepcopy(b); r=b2['structuredReport']; r['hasMeasured']=True
            r['sections'][0]['measured'].insert(0,{'label':label,'site':site,'measurement':name,'value':value,'unit':er._unit_display(unit),'display':'x'}); add(f'0.1.10 {k} hole {i}',b2)
i=0
while len(out)<n:
    i+=1; v=t.BEFORE[i%2]; name,unit,site,neg,zero=rng.choice(t.SHOWN); value=rng.choice([-3.,0.,0.,.0001,1e6,3.])
    more={k:rng.choice(x) for k,x in t.QUALIFIERS.items() if rng.random()<.4}
    add(f'{v} random {i}: {name} {value} {unit} {sorted(more.values())}',t.stored_by(v,site,name,value,unit,er._measurement_label({'site':site,'measurement':name,**more})))
json.dump(out,open(sys.argv[2],'w'),ensure_ascii=False,separators=(',',':'))
print(len(out),{k:sum(c[k] for c in out) for k in('normal','refused','impossible','uncertain','notRead')})
