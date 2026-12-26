"""Makes engineResults13.json.br and engineResults12.json.br: invented exams, no patient data.

    engineResults.py panecho|echoalign N OUT.json          N results of the engine in /be (a pacs-ai-backend checkout)
    engineResults.py panecho|echoalign 0 OUT.json IN.json  adds what that engine draws for the stored results of IN.json

Run it in the image of EchoAlign, without network, with the checkout mounted read-only on /be. First command with the
engine of today: the cases of engineResults13. First command with the engine before it (99d45c79), then the second one with
the engine of today: the cases of engineResults12. Each file is the PanEcho cases then the EchoAlign ones in one JSON
array, compressed with zlib.brotliCompressSync (quality 11, window 24). engineResults.test.ts reads them."""
import ast,os,sys,json,random,copy,io,contextlib,types
from pathlib import Path
SEED=int(os.environ.get('SEED','134'))
fam,n,out=sys.argv[1],int(sys.argv[2]),sys.argv[3]
name={'panecho':'PanEcho','echoalign':'EchoAlign'}[fam]
root=Path('/be/inference-models')/name
sys.path[:0]=[str(root),str(root/'tests')]
from utils import echo_report as er
if len(sys.argv)>4:
    from utils import stored_report as st
    cases=json.load(open(sys.argv[4])); k=0
    for c in cases:
        r=c['result']; rep=r.get('structuredReport')
        try: c['redrawn']=st.rebuilt(r,rep,name) if rep else None
        except ValueError as e: c['redrawn']=None; c['why']=str(e)
        if rep and c['redrawn']==rep: c['redrawn']='same'
    json.dump(cases,open(out,'w'),ensure_ascii=False)
    print(len(cases),'same',sum(c['redrawn']=='same' for c in cases),'redrawn',sum(isinstance(c['redrawn'],dict) for c in cases),'refused',sum(c['redrawn'] is None and bool(c['result'].get('structuredReport')) for c in cases),{c.get('why') for c in cases})
    sys.exit()
import report_mutations as rm
rnd=random.Random(SEED)
CFG=er.load_config(); NR=er.MEASURED_NOT_READ
mv=rm.measured_values
def attempt(res,sr,sex):
    for m in ([sr] if sr is None or sr is NR else [sr,NR]):
        try:
            with contextlib.redirect_stdout(io.StringIO()): r=er.build_report(name,res,m,sex)
            if er.assessed(r): return r
        except Exception: pass
    return None
def e(site,nm,value,unit,code='00000-0',**more): return {'site':site,'measurement':nm,'code':code,**more,'value':value,'unit':unit,'samples':1,'rule':'mean'}
LV,MV,AV,TV,PV='Left Ventricle','Mitral Valve','Aortic Valve','Tricuspid Valve','Pulmonic Valve'
# (what, entry): every sign class, by code, unit and name.
SIGN={
 'signed by code':e(LV,'Device value',-12.,'%','20354-7'),'signed by code, zero':e(LV,'Device value',0.,'%','20354-7'),
 'signed by unit':e(LV,'Peak Strain Rate',-1.1,'1/s'),'signed by unit m/s':e(PV,'Device velocity',-0.8,'m/s'),
 'signed by name':e(LV,'Septal to Posterior Wall Motion Delay',-20.,'ms'),'signed integral':e(PV,'Velocity Time Integral',-14.,'cm'),
 'signed tapse-like zero':e(MV,'MAPSE',0.,'cm'),
 'change by code':e(LV,'Device thickening',-8.,'%','18054-7'),'change by name':e('Inferior Vena Cava','IVC Collapse',-20.,'%'),
 'change by name, zero':e(LV,'Wall Thickening',0.,'%'),'change over':e(LV,'Wall Thickening',35.,'%'),
 'absent by code, zero':e(PV,'Device gradient',0.,'mmHg','20256-4'),'absent by unit, zero':e(MV,'Peak Gradient',0.,'mmHg'),
 'absent by unit, negative':e(MV,'Peak Gradient',-6.,'mmHg'),
 'blood pressure of zero':e(LV,'Systolic Blood Pressure',0.,'mmHg'),
 'present by code, negative':e(LV,'Device size',-3.2,'cm','29438-9'),'present by code, zero':e(LV,'Device size',0.,'cm','29438-9'),
 'present by unit, zero':e(LV,'Heart Rate',0.,'1/min'),'present by unit, negative':e(LV,'Left Ventricle Mass',-120.,'g'),
 'present by name, negative':e(LV,'Left Ventricle Internal Systolic Dimension',-50.,'cm'),
 'present by name, zero':e(LV,'Left Ventricle Internal Systolic Dimension',0.,'cm'),
 'printed as zero':e(LV,'Left Ventricle Posterior Wall Thickness',0.004,'cm'),'printed as zero ms':e(LV,'Isovolumic Relaxation Time',0.3,'ms'),
 'ratio of zero':e(MV,'Device Ratio',0.,''),'index of zero':e(LV,'Left Ventricle Mass Index',0.,'g/m2.7'),
 'positive by unit, zero':e(LV,'Device filling',0.,'mL/s'),'positive by unit, negative':e(LV,'Device filling',-3.5,'mL/s'),
 'score of zero':e(LV,'Device Score',0.,''),
 'unknown, negative':e(LV,'Device marker',-3.25,'%'),'unknown, zero':e(LV,'Device marker',0.,'%'),
 'unknown with a point':e(LV,'Device No. 2 marker',-1.5,'%'),
 'can be absent':e('Pericardium','Pericardial Effusion Diameter',0.,'cm'),'regurgitant zero':e(MV,'Effective Orifice Area',0.,'cm2',flowDirection='Regurgitant Flow'),
 'regurgitant volume zero':e(AV,'Regurgitant Volume',0.,'ml'),'retrograde zero':e(AV,'Volume Flow',0.,'ml/s',flowDirection='Retrograde Flow'),
 'antegrade zero':e(AV,'Volume Flow',0.,'mL/s',flowDirection='Antegrade Flow'),
 'defect without a ratio':e(LV,'Septal Defect Ratio',0.,''),'site that can be absent':e('Pericardial Effusion','Size',0.,'cm'),
 'regurgitant time of zero':e(AV,'Regurgitation Duration',0.,'ms'),
 'output of zero':e(LV,'Cardiac Output',0.,'l/min'),'not shown':e('Patient','Device marker',-3.,'%'),'not shown, size':e('Patient','Device Diameter',-3.,'cm'),
 'unknown unit':e(LV,'Device marker',-5.,'furlong'),'over its limit':e(LV,'Left Ventricle Internal Systolic Dimension',4000.,'cm'),
 'graded, zero':e(TV,'Tricuspid Annular Plane Systolic Excursion (TAPSE)',0.,'cm'),'ivc of zero':e('Inferior Vena Cava','Inferior Vena Cava Diameter',0.,'cm'),
}
def sr_with(*x,**k): return rm.sr_result(mv(**k)['measurements']+[copy.deepcopy(i) for i in x])
def damaged_sr(): m=mv(); m['measurements'].append({'site':LV,'measurement':'LVEF','value':'?','unit':'%'}); return m
MEASURED=[{}, {}, {'lvef':32.},{'lvef':45.},dict(rm.ABNORMAL),{'tapse':1.1,'ivc':2.5},{'sPrime':7.},{'eOverEPrime':18.},{'tr':45.},{'tr':55.},{'vmax':3.5,'mg':25.},{'vmax':4.5,'mg':50.},{'lvidd':5.5},{'lvidd':6.0,'ivsd':0.95},{'laVolume':95.},{'ascending':4.6},{'ivc':0.0}]
F={}
if fam=='panecho':
    import invented_result as ir
    KEYOF={v:k for k,v in ir.QUANTITIES.items()}
    def store(changed,sr,sex,normal=True,alter=None):
        s=ir.stored_result(normal,**changed)
        if alter: alter(s)
        res={k:s[k] for k in('diagnosis','predictions','binaryProbabilities','asScreening')}; r=attempt(res,sr,sex)
        return {'diagnosis':json.dumps(s['diagnosis']),**{k:s[k] for k in('predictions','binaryProbabilities','asScreening')},'structuredReport':r,
                'reportNotAssessed':None if r else er.not_assessed(name,res,sex),'viewSelection':s['viewSelection']}
    if hasattr(er,'NOT_LISTED'):
        # The cases of the engine's own test. Its module needs the model: only its tables are read.
        names={'MR','ROOT_CM','ROWS','SYSTOLIC','SIZE','TAPSE','classes','REDUCED','VERY_REDUCED','DILATED','DOUBTFUL','CASES','NAMES_WORSE','GLS','RVSP','BOUNDARIES'}
        def is_table(node):
            if isinstance(node,ast.FunctionDef): return node.name in names
            return isinstance(node,ast.Assign) and any(isinstance(x,ast.Tuple) or getattr(x,'id',None) in names for x in node.targets)
        source=(root/'tests/test_not_listed.py').read_text(encoding='utf-8'); tables={'CFG':CFG}
        exec(compile(ast.Module([node for node in ast.parse(source).body if is_table(node)],[]),'tables','exec'),tables)
        t=types.SimpleNamespace(**tables)
        for k,(ch,vals,said) in t.CASES.items(): F['pointer '+('said' if said else 'not said')+': '+k]=store(ch,None if vals is None else mv(**vals),None)
        for key,v,_ in getattr(t,'BOUNDARIES',[]):
            for g in(40.,55.): F[f'{key} {v} beside a gradient of {g}']=store({key:v},mv(tr=g),None); F[f'{key} {v} beside an AI gradient of {g}']=store({key:v,'Tricuspid valve peak gradient':g},None,None)
        for k,v in t.ROWS.items(): F['row beside a finding: '+k]=store({**t.MR,k:v},None,None); F['row alone: '+k]=store({k:v},None,'female')
    LIM=dict(rm.AI_MAX) if hasattr(rm,'AI_MAX') else {'lvidd':12,'lvids':12,'rvBasal':12,'laDimension':12,'raLength':12,'aorticRoot':8,'rvsp':200,'trPeakGradient':200}
    LIM={KEYOF[q]:m for q,m in LIM.items() if q in KEYOF and q!='avVmax'}
    MRF={"Mitral valve regurgitation":[0.05,0.9,0.05]}
    for k,m in LIM.items():
        for tag,v in(('at',float(m)),('above',m*1.02),('negative',-1.)):
            F[f'AI value {tag} its limit: {k}']=store({k:v},None,None); F[f'AI value {tag} its limit beside a finding: {k}']=store({k:v,**MRF},None,None)
    F['velocity above its limit']=store({ir.VMAX:9.},None,None)
    F['normal, an AI result not read']=store({},None,None,alter=lambda s:s['diagnosis'].update({'Pericardial effusion':'?'}))
    F['abnormal exam']=store({},None,'male',normal=False)
    plain=lambda: {}
    find=lambda: MRF
    def rand():
        ch={}
        for k,v in ir.outputs().items():
            if rnd.random()<rnd.choice([.35,.75,.97]): continue
            if isinstance(v,list): p=[rnd.random()**2 for _ in v]; s=sum(p); ch[k]=[x/s for x in p]
            elif k in ir.UNITS: ch[k]=v*rnd.uniform(.5,1.7)
            else: ch[k]=rnd.random()
        if rnd.random()<.15: k=rnd.choice(list(LIM)); ch[k]=LIM[k]*rnd.uniform(.9,1.3)
        return ch
    sel={'status':'skipped','totalClips':3,'clipsUsed':0,'viewCounts':{},'clips':[]}
    for c in list(CFG['strings']['skipReasons'])[:3]:
        F['skipped: '+c]={'diagnosis':'{}','predictions':{'skipReason':c},'binaryProbabilities':{},'asScreening':None,'viewSelection':{**sel,'skipReason':c}}
    F['model error']={'diagnosis':'Error in PanEcho: x','predictions':{},'binaryProbabilities':{},'asScreening':None}
else:
    import invented_heads as ih
    ih.NUMBERS.setdefault('aortic_root_dimension',(3.4,5.4)); sp=ih.stored_predictions
    def store(ch,sr,sex,normal=True,pred=None):
        pred=copy.deepcopy(pred or sp(normal,**ch)); res={'predictions':pred}; r=attempt(res,sr,sex)
        return {'predictions':pred,'diagnosis':ih.diagnosis_of(pred) if pred.get('summary') else pred.get('skipMessage'),'structuredReport':r,'reportNotAssessed':None if r else er.not_assessed(name,res,sex)}
    MRF={'mitral_stenosis':ih.classification('mitral_stenosis',True)}
    LIMITS={'ejection_fraction':100.,'rvsp':200.,'pa_pressure':200.,'transaortic_mean_gradient':200.,'transaortic_peak_gradient':256.,'transaortic_peak_velocity':8.,'aortic_root_dimension':8.}
    for k,m in LIMITS.items():
        for tag,v in(('at',m),('above',round(m*1.02,2)),('negative',-1.)):
            F[f'AI value {tag} its limit: {k}']=store({k:ih.regression(k,v)},None,None); F[f'AI value {tag} its limit beside a finding: {k}']=store({k:ih.regression(k,v),**MRF},None,None)
    for g in(0,1,2,3):
        o={'aortic_stenosis_grade':ih.ordinal('aortic_stenosis_grade',g)}; s={'lv_systolic_dysfunction_grade':ih.ordinal('lv_systolic_dysfunction_grade',g)}
        F[f'stenosis grade {g} without a call']=store(o,None,None); F[f'stenosis grade {g} beside a finding']=store({**o,**MRF},None,None)
        F[f'stenosis grade {g} with a call']=store({**o,'aortic_stenosis_classification':ih.classification('aortic_stenosis_classification',True)},None,None)
        for v,mg in((4.5,50.),(3.5,25.),(2.8,12.)): F[f'stenosis grade {g} beside a measured Vmax {v}']=store(o,mv(vmax=v,mg=mg),None)
        for v in(25.,45.,62.): F[f'systolic grade {g} beside an AI ejection fraction of {v}']=store({**s,'ejection_fraction':ih.regression('ejection_fraction',v)},None,None)
        for v in(26.,35.,45.,62.): F[f'systolic grade {g} beside a measured ejection fraction of {v}']=store(s,mv(lvef=v),None)
    F['abnormal exam']=store({},None,'male',normal=False); F['abnormal exam, normal measured values']=store({},mv(),'female',normal=False)
    skip=lambda c:{'attribution':'x','license':'x','skipReason':c,'skipMessage':'Not run: x','instanceSelection':'multiframe','clipsUsed':0,'skipped':{'tee':0},'summary':None,'keyHeads':{},'allHeads':{},'zeroShotScores':{},'perClip':[]}
    for c in list(CFG['strings']['skipReasons'])[:4]:
        for k,sr in{'no measurement':None,'normal measured values':mv(),'a measured finding':mv(lvef=32.),'an uncertain value':sr_with(SIGN['unknown, negative']),'measured values not read':NR}.items(): F[f'skipped: {c}, {k}']=store({},sr,None,pred=skip(c))
    d=sp(); d['allHeads']['mitral_stenosis']={'type':'x'}; F['damaged head']=store({},None,None,pred=d)
    def rand():
        ch={}; p=rnd.choice([.05,.25,.6])
        for k in ih.GRADES:
            if rnd.random()<p: ch[k]=ih.ordinal(k,rnd.randrange(len(ih.GRADES[k])))
        for k in ih.CALLS:
            if rnd.random()<p/2: ch[k]=ih.classification(k,probability=round(rnd.random(),4))
        for k in ih.UNITS:
            if rnd.random()<p: ch[k]=ih.regression(k,round(20*rnd.uniform(.1,3),3) if k not in('transaortic_peak_velocity','aortic_root_dimension') else round(rnd.uniform(1,6),2))
        if rnd.random()<.15: k=rnd.choice(list(LIMITS)); ch[k]=ih.regression(k,round(LIMITS[k]*rnd.uniform(.9,1.3),2))
        return ch
for k,x in SIGN.items():
    F['measured, '+k]=store({},sr_with(x),'male'); F['measured beside a finding, '+k]=store({},sr_with(x,lvef=32.),'female')
for lv in(5.0,5.3,5.5,5.9,6.5):
    for sex in(None,'male','female'): F[f'LVIDd {lv}, sex {sex}']=store({},mv(lvidd=lv,ivsd=0.95),sex)
F['measured values not read']=store({},NR,None); F['some measured values not read']=store({},damaged_sr(),None); F['some not read beside a finding']=store(MRF,damaged_sr(),None)
F['four uncertain values']=store({},sr_with(*[e(LV,f'Device marker {i}',-i-.5,'%') for i in range(4)]),None)
F['uncertain, impossible and not read']=store({},(lambda m:(m['measurements'].append({'site':LV,'measurement':'x','value':'?','unit':'%'}),m)[1])(sr_with(SIGN['unknown, negative'],SIGN['present by name, negative'])),None)
i=0
while len(F)<n:
    i+=1; sex=(None,'male','female')[i%3]; q=rnd.random()
    if q<.3: sr=None
    elif q<.35: sr=NR
    else: sr=sr_with(*rnd.sample(list(SIGN.values()),rnd.choice([0,0,1,1,2,4])),**rnd.choice(MEASURED))
    F[f'random {i}']=store(rand(),sr,sex)
# A word of a flow that is not the direction of one: it says nothing of the sign.
for i,x in enumerate([e(AV,'Volume Flow',0.,'ml/s','33878-0',method='Antegrade Doppler'),*(e(LV,'Other',0.,'cm',**more) for more in(
        {'mode':'Regurgitant PISA'},{'method':'Antegrade'},{'view':'Antegrade view'},{'cardiacPhase':'Retrograde phase'}))]):
    F[f'word of a flow {i}']=store({},sr_with(x),'male'); F[f'word of a flow {i} beside a finding']=store({},sr_with(x,lvef=32.),'female')
cases=json.loads(json.dumps([{'name':k,'model':name,'result':v} for k,v in F.items()]))
json.dump(cases,open(out,'w'),ensure_ascii=False)
R=[c['result'].get('structuredReport') for c in cases]; Q=[r for r in R if r]
print(name,CFG['version'],len(cases),'reports',len(Q),'pointer',sum(any(i['concept']=='abnormalNotRetained' for i in r['conclusion']) for r in Q),'uncertain',sum('uncertainValues' in r for r in Q),'impossible',sum('impossibleValues' in r for r in Q),'normal',sum(r['noAbnormality'] for r in Q),'findings without pointer',sum(bool(r['conclusion']) and r['conclusion'][-1]['concept']!='abnormalNotRetained' for r in Q),'skipped',sum(bool(r['aiSkipped']) for r in Q))
