"""Offline cross-implementation oracle. Run with -I -B -X utf8. No model calls."""
from datetime import datetime, timezone
import platform
from collections import defaultdict
from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
import runpy
import subprocess
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
PLAN = json.loads((HERE / 'criteria.json').read_text(encoding='utf-8'))
PAPER = ROOT / 'examples/check-physics-cases.py'
OUT = ROOT / 'runs/e21-compare'


def canonical(obj):
    return json.dumps(obj, sort_keys=True, ensure_ascii=False, separators=(',', ':'), allow_nan=False)


def norm(obj):
    if isinstance(obj, (tuple, list, set)):
        return [norm(x) for x in (sorted(obj) if isinstance(obj, set) else obj)]
    if isinstance(obj, dict):
        return {k:norm(v) for k,v in obj.items()}
    return obj


def eq(label, actual, expected):
    # JSON equality distinguishes bools from integers and enforces exact keysets.
    if canonical(actual) != canonical(expected):
        raise AssertionError({'where':label, 'observed':actual, 'reference':expected})


def digest(obj):
    return sha256(canonical(obj).encode()).hexdigest()


def command(args):
    return subprocess.run(args, cwd=ROOT, stdout=subprocess.PIPE, check=True,
                          encoding='utf-8').stdout


def original():
    module = runpy.run_path(str(PAPER))
    scope = module['check'].__globals__
    checks, ledgers, contrast = defaultdict(list), defaultdict(list), []
    key = None

    # Observe actual arguments before handing the result to the original assertion.
    # Never read the expected argument into the differential.
    def watch(label, value, expected):
        module['check'](label, value, expected)
        checks[label].append(norm(value))
        if label=='S4 petals accounted':
            ledgers['finalPetals'].append(ledgers[key][-1])

    def transfer(stock, *args, **kwargs):
        moved = module['move'](stock, *args, **kwargs)
        ledgers[key].append(dict(stock))
        return moved

    def observe(name):
        def call(*args, **kwargs):
            value = module[name](*args, **kwargs)
            if key == 'contrasts':
                contrast.append([name,norm(value)])
            return value
        return call

    scope.update(check=watch, move=transfer)
    for name in ['melt','placement','steep','leak']:
        scope[name] = observe(name)
    for key in PLAN['paperSections']:
        module[key]()
    eq('number of ablation observations', len(contrast), 5*2*4)
    eq('six public ids', checks['S4 case ids'], [PLAN['publicCases']])
    return checks, ledgers, contrast


def objects(state):
    return (x for k,x in state.items() if k.startswith('e:'))


def amount(state, who, field):
    return state['e:'+who]['v'][field]


def edges(state, kind):
    return [(x['from'],x['to']) for key,x in state.items() if key.startswith('r:'+kind+':')]


def holds(state, entity):
    # Trace actual directed support to an active anchor, never trust a status bit.
    opened, seen = [entity], set()
    while opened:
        current = opened.pop()
        if current in seen:
            continue
        seen.add(current)
        item = state['e:'+current]
        if item['v'].get('phase') == 'ended':
            continue
        if 'anchor' in item['caps']:
            return True
        for kind in ['on','fixed']:
            opened.extend(dst for src,dst in edges(state,kind) if src==current)
    return False


def stock(state):
    return {k:sum(e['v'].get(k,0) for e in objects(state)) for k in ('water','solute','units')}


def flow_totals(row, before, after):
    # The streams are secondary evidence only. Compare their sum with the
    # physical delta and resolve each rain path against its own inlet and outlet.
    if row['action']['op']!='resolve':
        return
    totals=defaultdict(int)
    seen=set()
    for stream in row['audit']['streams']:
        flow=stream['subject']
        eq('no repeated flow in batch',flow in seen,False)
        seen.add(flow)
        for who,kind,n in stream['changes']:
            totals[who+':'+kind]+=n
        if any(dst=='rain' and src==flow for src,dst in edges(before,'inlet')):
            role='outlet' if amount(before,flow,'open') else 'bypass'
            route=[dst for src,dst in edges(before,role) if src==flow]
            eq('one route per rain path',len(route),1)
            eq('individual rain trace '+flow,sorted(stream['changes']),
               sorted([['rain','water',-1],[route[0],'water',1]]))
    actual={}
    for obj in objects(after):
        for key in ('water','solute','units'):
            if key in obj['v']:
                delta=obj['v'][key]-amount(before,obj['id'],key)
                if delta:
                    actual[obj['id']+':'+key]=delta
    eq('streams match atomic commit',{k:v for k,v in totals.items() if v},actual)


class Trace:
    """Replay only physical, relation, mail and observation deltas from the raw journal."""
    def __init__(self, raw):
        book = raw['book']
        self.start, self.now = book['start'], raw['now']
        state = {'e:'+e['id']:e for e in book['entities']}
        for edge in book['links']:
            state['r:{kind}:{from}:{to}'.format(**edge)] = dict(edge,since=self.start,via='origin')
        self.rows = raw['events']
        self.states, self.times = [state], [self.start]
        total, ids = stock(state), set()
        for i,row in enumerate(self.rows):
            eq('journal sequence', row['seq'], i+2)
            eq('monotone time', self.times[-1] <= row['at'] <= self.now, True)
            eq('duplicate operation', row['id'] in ids, False)
            ids.add(row['id'])
            self.times.append(row['at'])
            state = dict(state)
            changed = set()
            for key,before,after in row['changes']:
                if not key.startswith(('e:','r:','o:','mail:')):
                    continue
                eq('unique delta '+key, key in changed, False)
                changed.add(key)
                eq('before-image '+key, state.get(key), before)
                if after is None:
                    del state[key]
                    continue
                if key.startswith('e:'):
                    eq('identity '+key, key, 'e:'+after['id'])
                    for field,limit in after.get('limits',{}).items():
                        eq('bounded '+key+' '+field, 0<=after['v'][field]<=limit, True)
                if key.startswith('r:'):
                    eq('link key', key, 'r:{kind}:{from}:{to}'.format(**after))
                    eq('link source', [after['since'],after['via']], [row['at'],row['id']])
                if key.startswith('o:'):
                    eq('witness time', after['at'], row['at'])
                    eq('witness key', key, 'o:{who}:{ref}:{mode}:{topic}:{subject}'.format(**after))
                state[key] = after
            eq('stock after '+row['id'], stock(state), total)
            flow_totals(row,self.states[-1],state)
            self.states.append(state)

    def at(self, when):
        eq('read in range', self.start <= when <= self.now, True)
        return self.states[max(i for i,m in enumerate(self.times) if m<=when)]

    def op(self, name, nth=0):
        ix = [i for i,r in enumerate(self.rows) if r['action']['op']==name][nth]
        return self.rows[ix], self.states[ix], self.states[ix+1]

    @property
    def final(self):
        return self.states[-1]


def location(state, who):
    return any(s==who for s,_ in edges(state,'at'))


def evidence(state, who, mode, what):
    return [v for k,v in state.items() if k.startswith('o:') and
            v['who']==who and v['subject']==what and v['mode']==mode]


def group_fields(p):
    then = p[-1]
    return {'formed':then['formed'], 'visibleAt1325':p[6]['visible'],
            'qingxiSaw':then['qSaw']=='gathered', 'taoziSaw':then['tSaw']=='gathered',
            'taoziHeard':then['heard'], 'petals':then['petals']}


def spring_e2(t, clocks):
    result, initial_id = [], None
    for at in clocks:
        s=t.at(at)
        index=[(a,b) for a,b in edges(s,'inside') if b=='bag']
        bag=amount(s,'bag','units') if 'e:bag' in s else 0
        eq('one petal per identity', len(index), bag)
        eq('all indexed', sorted(e['id'] for e in objects(s) if 'origin' in e), sorted(a for a,b in index))
        origin=None
        if index:
            identity, dst=index[0]
            first=s['e:'+identity]['origin']
            op,_,_=t.op('collect')
            eq('identity origin', first, {'from':op['action']['item'],'at':op['at'],'via':op['id']})
            eq('receipt destination', [identity,dst], [op['action']['instance'],op['action']['to']])
            if initial_id is None:
                initial_id=identity
            eq('stable identity', identity, initial_id)
            origin=[first['from'],first['at'],dst]
        elif initial_id:
            raise AssertionError('identity vanished')
        seen={}
        for who in ('q','t'):
            obs=evidence(s,who,'seen','bend')
            eq('no duplicate witness', len(obs)<=1, True)
            seen[who]=obs[0]['topic'] if obs else None
            if obs:
                eq('time of observation',obs[0]['at'],792 if who=='q' else 805)
                eq('observer present',location(s,who),True)
        heard=evidence(s,'t','heard','bend')
        mail=[v for k,v in s.items() if k.startswith('mail:')]
        drafts=[r for r in t.rows if r['at']<=at and r['action']['op']=='draft' and r['result']['code']=='draft']
        if mail:
            eq('mail count', len(mail), 1)
            msg=mail[0]
            eq('addressed observation', [msg[k] for k in ('from','to','topic','subject','stage')],
               ['q','t','gathered','bend','read'])
            eq('message source', msg['source'], evidence(s,'q','seen','bend')[0]['ref'])
        eq('read supported', [[v['topic'],v['at']] for v in heard], [['gathered',796]] if mail else [])
        eq('no recipient private collection', evidence(s,'t','seen','single'), [])
        river=amount(s,'bend','units')
        result.append(dict(canopy=amount(s,'tree','units'),bend=river,loose=amount(s,'loose','units'),
            petals=bag,formed=at>=790 and amount(t.at(790),'bend','units')>=2,visible=river>=2,
            qPresent=location(s,'q'),tPresent=location(s,'t'),qSaw=seen['q'],tSaw=seen['t'],
            heard=bool(heard),mail='sent' if mail else 'draft' if drafts else 'none',
            origin=origin,identityStable=initial_id is not None))
    return result


def spring_e0(pages):
    result=[]
    first=pages[3]['nature']['item']
    for p in pages:
        n=p['nature']
        def seen(who):
            obs=[v for v in p[who] if v['mode']=='seen']
            return {'raft':'gathered','scattered':'dispersed'}[obs[0]['claim']] if obs else None
        item=n['item']
        origin=None
        if item:
            h,m=item['since'].split(':')
            origin=[item['from'],int(h)*60+int(m),item['place']]
        result.append(dict(canopy=n['canopy'],bend=n['bend'],loose=n['loose'],petals=int(item is not None),
            formed=n['formed'],visible=n['bend']>=2,qPresent=p['visits']['q'],tPresent=p['visits']['t'],
            qSaw=seen('q'),tSaw=seen('t'),heard=any(v['mode']=='heard' for v in p['t']),
            mail=p['mail'],origin=origin,identityStable=bool(item and item['id']==first['id'])))
    return result


def winter_e2(t):
    result=[]
    for at in PLAN['winter']:
        s=t.at(at)
        exists='e:canopy' in s
        def sight(who):
            records=evidence(s,who,'seen','canopy')
            eq('no duplicate tree observation', len(records)<=1, True)
            if not records:
                return None
            eq('winter arrival time',records[0]['at'],40 if who=='q' else 1000)
            return {'gathered':'blossoms','dispersed':'branches'}[records[0]['topic']]
        result.append(dict(tree=exists,canopy=amount(s,'canopy','units') if exists else 0,
            bank=amount(s,'soil','units') if exists else 0,qPresent=location(s,'q'),tPresent=location(s,'t'),
            qObservedTree=sight('q'),tObservedTree=sight('t')))
    return result


def winter_e0(pages):
    result=[]
    # q has already visited the bank on the previous day. Old visits.q remains
    # true after a skipped revisit. Count only evidence from the new visit.
    for p in pages[1:]:
        n=p['nature']
        q=[r['claim'] for r in p['q'] if r['mode']=='seen' and r['at']=='12.16 · 16:00']
        t=[r['claim'] for r in p['t'] if r['mode']=='seen' and r['at']=='12.17 · 08:00']
        def claim(v):
            return v[0] if v and v[0]!='empty' else None
        result.append(dict(tree=n['tree'] is not None,canopy=n['canopy'],bank=n['bank'],
            qPresent=bool(q),tPresent=bool(t),qObservedTree=claim(q),tObservedTree=claim(t)))
    return result


def placement(t, nth=0):
    row,prior,current=t.op('place',nth)
    item,base=row['action']['item'],row['action']['on']
    code=row['result']['code']
    if code=='stable':
        eq('actual support '+item,[a for a in edges(current,'on') if a[0]==item],[(item,base)])
        eq('anchor '+item,holds(current,item),True)
    else:
        eq('failed move is atomic '+item,current,prior)
        eq('failure retained by actor', (item,row['actor']) in edges(current,'held'), True)
    return code


def steep(state):
    return [amount(state,'extract','solute'),amount(state,'cup','solute'),amount(state,'cup','warmth')]


def path(t):
    # Observe only the explicit interventions and completed intervals. The number
    # and order of flow commits within an interval are not part of the question.
    turn,before,after=t.op('toggle')
    out=[]
    for i in range(t.now+1):
        if i==turn['at']:
            if i:
                out.append(amount(before,'inside','water'))
            out.append(amount(after,'inside','water'))
        elif i:
            out.append(amount(t.at(i),'inside','water'))
    return out


def melted(t):
    s=t.final
    eq('former support phase',amount(s,'form','phase'),'ended')
    eq('former support water',amount(s,'form','water'),0)
    links=edges(s,'on')+edges(s,'fixed')
    eq('one surviving link',len(links),1)
    eq('surviving object supported',holds(s,links[0][0]),True)
    return [norm(links),amount(s,'puddle','water')]


def compare_paper(raw, public):
    checks,ledgers,contrast = original()
    refs=raw['traces']
    aux=raw['extra']
    ts={k:Trace(v) for k,v in refs.items()}
    extras={k:Trace(aux[k]) for k in ['dry','rain','early','last','alternative']}
    paired={}

    def match(label, actual):
        eq('unique original check '+label,len(checks[label]),1)
        paired[label]=[checks[label][0],actual]
        eq(label,actual,paired[label][0])

    main=ts['load']
    match('S1 single',placement(main,1))
    match('S1 second',placement(main,2))
    match('S1 no board',placement(ts['without']))
    match('S1 slanted back',placement(ts['slope']))
    match('S1 unknown',placement(ts['unknown']))
    _,supported,removed=main.op('remove')
    match('S1 supported',holds(supported,'first'))
    match('S1 support lost',holds(removed,'first'))
    eq('two-object cycle rejection',aux['errors']['cycle'],'cycle')
    match('S1 floating cycle',aux['errors']['cycle'] is None)
    eq('two-object edges',len(aux['cycle']['links']),2)
    # The stock of the second untouched book is excluded on BOTH subledgers.
    water=[]
    for name,label in [('dry','dries'),('rain','rain')]:
        ref=ts[name]
        match('S1 '+label,[amount(ref.at(i),'first','water') for i in range(3)])
        for i in (1,2):
            s=extras[name].at(i)
            eq('unused second book',amount(s,'second','water'),2)
            water.append({key:amount(s,who,'water') for key,who in
                          [('book','first'),('air','out'),('cloud','cloud')]})
    eq('finite source, air and first book',water,ledgers['easel'])
    eq('water balance', [sum(water[i].values()) for i in (1,3)], checks['water accounted'][:2])

    _,before,after=ts['exposed'].op('divide')
    match('S2 just added',steep(ts['exposed'].states[0]))
    match('S2 exposed',steep(before))
    for name in ['sealed','removed']:
        match('S2 '+name,steep(ts[name].final))
    shares=[{'a':amount(after,'cup',k),'b':amount(after,'other',k)} for k in ['water','solute','warmth']]
    match('S2 divided',shares+[amount(after,'extract','solute')+sum(shares[1].values())])

    routes=[]
    accounted=[]
    for title,name in [('repair first','early'),('repair later','later'),('bypass','bypass'),
                       ('no retroactive fix','last')]:
        match('S3 '+title,path(ts[name]))
        exact=extras.get(name,ts[name])
        eq('same indoor timeline with finite rain',path(exact),path(ts[name]))
        accounted.append(stock(exact.final)['water'])
        for at in range(1,exact.now+1):
            s=exact.at(at)
            routes.append({k:amount(s,k,'water') for k in ['rain','inside','drain']})
    eq('both roof paths after each full rain',routes,ledgers['roof'][3::4])
    eq('finite roof budget',accounted,checks['roof accounted'][:4])
    separate=[]
    for item in aux['separate']:
        t=Trace(item['trace'])
        _,before,after=t.op('toggle')
        for key in ['drain','drain-b','inside','rain']:
            eq('sealing cannot alter old water '+key,amount(after,key,'water'),amount(before,key,'water'))
        a,b=item['early'],not item['bypass']
        values=[amount(t.final,k,'water') for k in ['drain','drain-b','inside','rain']]
        eq('separate outlets',values,[int(a),int(b),int(not a)+int(not b),0])
        separate.append({'early':item['early'],'bypass':item['bypass'],'A_B_room_rain':values})

    named={}
    eq('all named E0 cases',sorted(public),PLAN['publicCases'])
    for i,name in enumerate(PLAN['publicCases']):
        t=ts[name]
        e2=spring_e2(t,PLAN['spring'][:-1])
        e0=spring_e0(public[name]['pages'][:-1])
        eq('public E0 stage alignment '+name,e2,e0)
        fields=group_fields(e2)
        eq('six queried fields',sorted(fields),sorted(PLAN['fields']))
        match(name,fields)
        eq('three-way '+name,fields,public[name]['fields'])
        final={k:amount(t.final,k,'units') for k in ['tree','bend','loose']}
        final['bag']=fields['petals']
        eq('river destinations '+name,final,ledgers['finalPetals'][i])
        eq('river budget '+name,sum(final.values()),checks['S4 petals accounted'][i])
        eq('individuals '+name,fields['petals'],checks['S4 identity index matches bag'][i])
        named[name]={'quantities':final,'e0Hash':digest(e0),'e2Hash':digest(e2),'boundaries':e2}
    eq('read confirmed vs delivery only',evidence(ts['unread'].final,'t','heard','bend'),[])
    holds_before=[]
    for i,(label,name) in enumerate([('loose','loose'),('tied','tied'),('distinct scarf','distinct')]):
        t=ts[name]
        scarf=edges(t.states[0],'on')[0][0]
        holds_before.append(holds(t.states[0],scarf))
        match('S5 '+label,melted(t))
    for label,name in [('C1 roof sealed first','comboEarly'),('C1 roof sealed later','comboLast'),
                       ('W1 baseline','baseline'),('W1 wish alone','wish'),('W2 closed in time','closed')]:
        match(label,amount(ts[name].final,'inside','water'))
    eq('W1 complete journal unchanged',refs['wish'],refs['baseline'])
    match('W1 direct wish as driver',aux['errors']['wish'])

    combo=[]
    for name in ['comboEarly','comboLast']:
        t=ts[name]
        accounted.append(stock(t.final)['water']-amount(t.states[0],'inside','water'))
        combo.append(amount(t.final,'inside','water'))
    eq('C1 inlet and initial receiver budget',combo,checks['water accounted'][2:])
    witnesses={}
    for i,axis in enumerate(PLAN['witnesses']):
        rows=[]
        for mutate in [False,True]:
            key=axis if mutate else None
            scarf=(extras['alternative'] if key=='identity' else ts['tied'] if key=='linked' else ts['loose'])
            count=2 if key=='count' else 1
            cup=ts['sealed'] if key=='permeable' else ts['exposed']
            pot=cup.final if key=='permeable' else before_divide(ts['exposed'])
            roof=extras['last' if key=='early' else 'early']
            source={'identity':edges(scarf.states[0],'on')[0][0],
                    'linked':bool(edges(scarf.states[0],'fixed')),'count':count,
                    'permeable':bool(edges(cup.states[0],'contact')),
                    'early':roof.op('toggle')[0]['at']==0}
            result=[['melt',melted(scarf)],['placement',placement(main,count)],
                    ['steep',steep(pot)],['leak',path(roof)]]
            start=(2*i+int(mutate))*4
            eq('original contrast tuple '+axis,result,contrast[start:start+4])
            holds_before.append(holds(scarf.states[0],source['identity']))
            accounted.append(stock(roof.final)['water'])
            rows.append({'input':source,'observed':result})
            eq('same residual input '+axis,{k:v for k,v in source.items() if k!=axis},
               checks['same remaining inputs'][i])
        match('distinguishable before projecting out '+axis,rows[0]['observed']!=rows[1]['observed'])
        witnesses[axis]=rows

    eq('all former scarf supports',holds_before,checks['S5 before melt'])
    eq('all roof budgets across composites and ablations',accounted,checks['roof accounted'])
    # Any new assertion on the reference side requires an explicit adjudication.
    nested={'water accounted','roof accounted','S4 case ids','S4 petals accounted',
            'S4 identity index matches bag','S5 before melt','same remaining inputs'}
    eq('all original labels accounted for',sorted(checks),sorted(set(paired)|nested))
    return {'originalThenE2':paired,'originalChecks':checks,'finiteWater':water,'roofRain':routes,
            'splitOutlets':separate,'named':named,'witnesses':witnesses,'cycle':aux['errors']['cycle']}


def before_divide(t):
    return t.op('divide')[1]


def compare_public(public):
    grouped=defaultdict(list)
    for row in public['rows']:
        season=row['season']
        t=Trace(row['e2'])
        if season=='winter':
            left=winter_e0(row['e0']['pages'])
            right=winter_e2(t)
            fields=PLAN['commonWinter']
        else:
            eq('known season',season,'spring')
            left=spring_e0(row['e0']['pages'])
            right=spring_e2(t,PLAN['spring'])
            fields=PLAN['commonSpring']
            eq('E0 outcome',group_fields(right),row['e0']['fields'])
        eq('number of observed boundaries',len(right),len(PLAN[season]))
        for at,prior,actual in zip(PLAN[season],left,right):
            eq('projection fields',sorted(actual),sorted(fields))
            eq({'season':season,'inputs':row['config'],'at':at},actual,prior)
        grouped[season].append({'config':row['config'],'e0':digest(left),'e2':digest(right)})
    for season in ('winter','spring'):
        count=PLAN[season+'Configurations']
        eq('configuration count',len(grouped[season]),count)
        eq('distinct configurations',len({canonical(x['config']) for x in grouped[season]}),count)
    return grouped


def negative(raw, public):
    failures=[]
    for control in PLAN['controls']:
        edited=deepcopy(raw)
        changed=edited['traces']
        if control=='break-stock':
            wind=changed['H01']['events'][0]
            next(a for k,b,a in wind['changes'] if k=='e:tree')['v']['units']+=1
        elif control=='promote-hearsay':
            heard=next(c for r in changed['H01']['events'] for c in r['changes']
                       if c[0].startswith('o:t:') and c[2]['mode']=='heard')
            heard[0]=heard[0].replace(':heard:',':seen:')
            heard[2]['mode']='seen'
        elif control=='alter-source':
            created=next(a for r in changed['H01']['events'] for k,b,a in r['changes'] if k=='e:single')
            created['origin']['from']='loose'
        elif control=='rubber-stamp-placement':
            failed=next(r for r in changed['load']['events'] if r['action'].get('item')=='second')
            failed['result']={'status':'ok','code':'stable'}
        elif control=='misattribute-link':
            fixed=next(r for r in changed['tied']['book']['links'] if r['kind']=='fixed')
            fixed['to']='ground'
        else:
            raise ValueError(control)
        try:
            compare_paper(edited,public)
        except AssertionError as error:
            failures.append({'injected':control,'caught':error.args[0]})
        else:
            raise AssertionError('Undetected mutation '+control)
    return failures


def sources():
    # Relative paths make the receipt usable after a restore into a fresh directory.
    e=HERE.parent
    files=[PAPER,PAPER.with_name('hanaikada-cases.json'),e.parent/'engine.js',e/'engine.cjs',
           e/'content/paper.cjs',e/'reference/run.cjs',e/'reference/paper.json',
           HERE/'criteria.json',HERE/'probe.cjs',HERE/'diff.py']
    for d in [e/'kernel',e/'rules']:
        files.extend(sorted(d.glob('*.cjs')))
    return {x.relative_to(ROOT).as_posix():sha256(x.read_bytes()).hexdigest() for x in files}


def main():
    if len(sys.argv)!=1:
        raise SystemExit('Run diff.py without arguments')
    start=datetime.now(timezone.utc)
    folder=OUT/start.strftime('%Y%m%dT%H%M%S%fZ')
    folder.mkdir(parents=True,exist_ok=False)

    def save(name,obj):
        (folder/name).write_bytes((json.dumps(obj,ensure_ascii=False,indent=2)+'\n').encode())

    versions=sources()
    meta={'revision':PLAN['revision'],'utc':start.isoformat(),'runtime':{
        'node':command(['node','--version']).strip(),'python':platform.python_version()},
        'inputs':versions,'classification':'fixed mechanism differential','realCalls':0}
    print('Output',folder.relative_to(ROOT))
    save('inputs.json',meta)
    try:
        reference=command([sys.executable,'-I','-B','-X','utf8',str(PAPER)])
        eq('original test sections',[l[5:] for l in reference.splitlines() if l.startswith('PASS ')],
           PLAN['paperSections'])
        for which in ('paper','public'):
            # Separate process runs save the actual journal and E0 projections even
            # when the later independent checks reject a result.
            data=command(['node',str(HERE/'probe.cjs'),which])
            (folder/(which+'.json')).write_bytes(data.encode('utf-8'))
        raw=json.loads((folder/'paper.json').read_bytes())
        public=json.loads((folder/'public.json').read_bytes())
        diff=compare_paper(raw,public['named'])
        grouped=compare_public(public)
        controls=negative(raw,public['named'])
        save('paper-results.json',diff)
        save('per-config.json',grouped)
        eq('sources remained stable',sources(),versions)
        # Emit a small portable receipt with exact sample data and aggregate hashes.
        display={k:v for k,v in diff['named'].items()}
        summary={**meta,'reference':reference.splitlines(),'direct':diff['originalThenE2'],
            'traceCount':len(raw['traces']),'cycleAdmission':diff['cycle'],
            'finiteWater':diff['finiteWater'],'roofRain':diff['roofRain'],
            'separateOutlets':diff['splitOutlets'],'ablations':diff['witnesses'],
            'springCases':{k:{a:b for a,b in v.items() if a!='boundaries'} for k,v in display.items()},
            'springAfterLift':display['H01']['boundaries'][3],
            'springAtBridge':display['H01']['boundaries'][6],
            'e0Version':public['version'],'matched':{},'negativeControls':controls,
            'raw':{p.name:sha256(p.read_bytes()).hexdigest() for p in sorted(folder.glob('*.json'))}}
        for season,rows in grouped.items():
            summary['matched'][season]={
                'configurations':len(rows),'boundariesPerConfig':len(PLAN[season]),
                'e0':digest([(r['config'],r['e0']) for r in rows]),
                'e2':digest([(r['config'],r['e2']) for r in rows])}
        save('receipt.json',summary)
    except Exception as error:
        save('failure.json',{'kind':type(error).__name__,'detail':str(error)})
        raise
    print('Reference',len(summary['direct']),'paired scalar or composite checks')
    print('Destinations',json.dumps(summary['separateOutlets']))
    for season,stats in summary['matched'].items():
        print(season,stats['configurations'],'configurations',stats['boundariesPerConfig'],'boundaries',stats['e2'])
    print('Mutation controls',len(controls),'caught')
    print('Fixed-input differential complete. No claim about autonomous growth.')


if __name__=='__main__':
    main()
