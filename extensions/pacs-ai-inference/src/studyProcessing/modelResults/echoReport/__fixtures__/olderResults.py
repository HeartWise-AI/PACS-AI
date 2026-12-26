"""Makes olderResults.json.br: results as EchoAlign 0.1.10 to 0.1.12 stored them, with an invented measurement added, and what
the page of today's engine says of each. No patient data.

    olderResults.py N OUT.json M

N: how many before the rows of the hidden list; M: how many random hidden rows.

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
# 5124e792: rows that the page of 0.1.10 does not have, seconds, values without a unit, and a summary of another model.
VERSIONS=['2026-12-22.1',t.BEFORE[2],t.CFG['version'],None]
for row in t.HIDDEN_ROWS:
    for v in VERSIONS: add(f'hidden {v} {row}',t.with_hidden_row(row,v))
RIGHT=[None,*({'site':a,'measurement':b,'value':c,'unit':d} for a,b,c,d in ((t.LV,'Left Ventricular Ejection Fraction',61.,'%'),('Inferior Vena Cava','Diameter',0.,'cm'),
    (t.LV,'Global Longitudinal Strain',-20.,'%'),(t.LV,'Isovolumic Relaxation Time',.04,'s'))),
    *({'label':f'{a} (computed from the SR volume and BSA)','value':b,'unit':'mL/m²','derived':True} for a,b in (('LAVI',24.3),('LVEDV index',60.)))]
for row in RIGHT:
    for v in VERSIONS: add(f'right {v} {row}',t.with_hidden_row(row,v))
def with_part(path,key,value):
    def change(p):
        for name in path: p=p.setdefault(name,{})
        p[key]=value
    return change
PARTS=[(['allHeads'],'CAD',t.classification('lvh',True)),(['keyHeads'],'CAD',t.classification('lvh',True)),(['summary'],'CAD',{'called':True}),(['summary'],'CAD',{}),
    (['summary','regurgitation'],'pulmonary_regurgitation','severe'),(['summary','aorticStenosis'],'critical',True)]
for part in PARTS:
    for v in t.BEFORE[:2]:
        f=t.stored_by(v,t.LV,'Other',12.,'mm'); with_part(*part)(f['predictions']); add(f'{v} {part[0]} {part[1]}',f)
    f=t.with_hidden_row(None); with_part(*part)(f['predictions']); add(f'0.1.10 {part[0]} {part[1]}',f)
for name,value,unit,site in (('Deceleration Time',-.18,'s','Mitral Valve'),('Deceleration Time',0.,'s','Mitral Valve'),('Aortic Regurgitation Pressure Half-Time',0.,'s',t.AV),
    ('Isovolumic Relaxation Time',.04,'s',t.LV),('Other',999999.,'',t.LV),('LV Mass',1e9,'',t.LV),('Other',-3.,'',t.LV),('Other',0.,'',t.LV),('Other',3.,'',t.LV)):
    for v in t.BEFORE[:2]: add(f'{v} {name} {value} {unit}',t.stored_by(v,site,name,value,unit))
NAMES=[(name,unit,site) for name,unit,site,_neg,_zero in t.SHOWN]+[('Left Ventricular Ejection Fraction','%',t.LV),('Mean Gradient','mmHg',t.AV),('Peak Velocity','m/s',t.AV),
    ('Peak Gradient','mmHg','Tricuspid Valve'),('Deceleration Time','s','Mitral Valve'),('Other','',t.LV),('LVOT/AV Velocity Ratio','',t.AV),('Left Atrial End Systolic Volume Index','mL/m²','Left Atrium')]
for i in range(int(sys.argv[3])):
    name,unit,site=rng.choice(NAMES); more={k:rng.choice(x) for k,x in t.QUALIFIERS.items() if rng.random()<.4}
    row={'site':site,'measurement':name,'value':rng.choice([-3.,0.,.0004,.04,3.,30.,60.,1e6]),'unit':unit}
    if i%5==0: row={'label':rng.choice(['LAVI (x)','LVEDV index (x)','LAVI','Other (x)']),'value':rng.choice([-3.,0.,.5,20.,60.,1501.]),'unit':rng.choice(['mL/m²','mL/m²','mL']),'derived':True}
    else: row['label']=er._measurement_label({**row,**more})
    v=rng.choice(VERSIONS); add(f'hidden random {i} {v}: {row}',t.with_hidden_row(row,v))
json.dump(out,open(sys.argv[2],'w'),ensure_ascii=False,separators=(',',':'))
print(len(out),{k:sum(c[k] for c in out) for k in('normal','refused','impossible','uncertain','notRead')})
