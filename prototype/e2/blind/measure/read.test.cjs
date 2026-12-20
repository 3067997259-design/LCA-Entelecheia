'use strict'
// Drivers and public fixtures belong only in tests. No case or proposed
// answer crosses into the reader; it gets a trace plus field coordinates.
const assert=require('node:assert/strict'),test=require('node:test')
const {validate,measure,measureAll}=require('./read.cjs')
const {World}=require('../../engine.cjs')
const {suite,runSpring}=require('../../reference/run.cjs')
const {open,advanceVisit,attempt}=require('../../library/run.cjs')
const L=require('../../content/local.cjs')
const publicPlan=require('../../growth/registry/plan.json')
function capture(w){
  const {book,events,now}=w.save()
  const views=Object.fromEntries(book.entities.filter(e=>e.caps.includes('person')).map(e=>[e.id,w.view(e.id)]))
  return {book,events,now,next:w.next,tasks:w.tasks(),views}
}
function play(t){
  const w=new World(t.book)
  for(const c of t.commands){
    if(Object.hasOwn(c,'advance'))w.advance(c.advance)
    else if(c.action)w.do(c.actor,c.action,c.id)
    else w.confirm(w.scope,c.proof,c.id)
  }
  assert.deepEqual(w.events(),t.events)
  return capture(w)
}
const state=(at,entity,field)=>({kind:'state',at,entity,field})
const exists=(at,entity)=>({kind:'exists',at,entity})
const link=(at,relation,from,to)=>({kind:'link',at,relation,from,to})
const saw=(at,who,mode,topic,subject)=>({kind:'saw',at,who,mode,topic,subject})
const distance=(at,from,to)=>({kind:'distance',at,from,to})
const window=(at,subject,ordinal,field)=>({kind:'window',at,subject,ordinal,field})
const action=(at,id)=>({kind:'action',at,id})
const result=(value,seq=[],effect=false)=>({value,seq,effect})
function check(trace,...cases){
  const queries=cases.map(([q])=>q)
  const before=structuredClone({trace,queries})
  const expected=cases.map(([,value,seq,effect])=>result(value,seq,effect))
  assert.deepEqual(measureAll(trace,queries),expected)
  assert.deepEqual(cases.map(([q])=>measure(trace,q)),expected)
  assert.deepEqual({trace,queries},before)
}
function corrupt(trace,q,edit){
  const x=structuredClone(trace)
  edit(x)
  assert.throws(()=>measure(x,q),/review\//)
}
const base=suite().traces.map(play)
test('sealed query vocabulary and time, separate unknown values from absent or misspelled fields',()=>{
  const q=state(1,'first','water')
  assert.equal(validate(q),true)
  let touched=false
  for(const bad of [undefined,null,[],{...q,note:true},{...q,at:1.1},{...q,at:'1'},{...q,at:1e9+1},
    {...q,entity:'constructor'},{...q,field:'services'},{...q,kind:'constructor'},Object.create(q),
    {...q,get field(){touched=true;return 'water'}},{...q,[Symbol('extra')]:true},
    link(0,'permitx','stand','artist'),saw(1,'q','sent','gathered','bend'),
    saw(1,'q','seen','gathred','bend'),saw(1,'q','posted','gathered','bend'),
    window(1,'worker',0,'attempt'),window(1,'worker',1,'input'),action(1,'mail-d1')]){
    assert.throws(()=>validate(bad),/review\/query-/)
  }
  assert.equal(touched,false)
  for(const bad of [state(1,'first','crease'),exists(3,'first'),action(0,'step-5'),action(1,'missing'),
    distance(0,'artist','owner'),link(0,'on','first','missing'),window(0,'artist',1,'available')])
    assert.throws(()=>measure(base[0],bad),/review\//)
  check(base[5],[state(0,'stand','seat'),null])
  assert.throws(()=>measure(base[21],exists(base[21].book.start-1,'bend')))
})
test('S1–S5, C1, W and H public replays, exact original decisions and chronological proofs',()=>{
  for(const trace of base){
    const queries=trace.events.map(r=>action(r.at,r.id))
    assert.deepEqual(measureAll(trace,queries),trace.events.map(r=>result(r.result.code,[r.seq])))
  }
  check(base[0],[link(0,'on','first','board'),true,[4],true],
    [link(1,'on','first','board'),false,[4,8]],[action(0,'step-4'),'overload',[5]],
    [state(1,'shift','work'),'delayed',[7],true],[state(2,'shift','work'),'finished',[7,10],true])
  check(base[1],[link(0,'requested','stand','artist'),false,[2,3]],
    [link(0,'permit','stand','artist'),true,[3],true],[saw(0,'artist','heard','lent','stand'),true,[3]])
  check(base[2],[state(2,'first','water'),0,[5,7],true])
  check(base[6],[state(2,'first','water'),2,[5,11]])
  check(base[8],[state(2,'cup','solute'),1,[3,5,6],true],
    [state(2,'cup','warmth'),1,[2,4],true],[state(2,'other','water'),2,[6],true])
  check(base[16],[state(1,'inside','water'),1])
  check(base[17],[state(1,'inside','water'),2,[2],true])
  check(base[28],[exists(1,'form'),true],[state(1,'form','phase'),'ended',[2],true],
    [link(1,'on','scarf-1','form'),false,[2],true],[link(1,'on','scarf-1','ground'),true,[2],true])
})
test('H01/H05 and unread arrival, later withdrawal also hides the historical cut',()=>{
  const heard=saw(796,'t','heard','gathered','bend')
  const {w}=runSpring().x
  check(capture(w),[heard,true,[9]],[{...heard,at:795},false],[{...heard,mode:'seen'},false],
    [saw(792,'q','seen','gathered','bend'),true,[4]],[saw(805,'t','seen','dispersed','bend'),true,[13]],
    [exists(792,'single'),false],[exists(794,'single'),true,[5],true],
    [state(794,'bend','units'),3,[2,5],true],[state(805,'bend','units'),0,[2,5,11]])
  check(base[25],[heard,false],[action(796,'step-2'),'draft',[6]])
  check(base[27],[heard,false],[action(796,'receipt-delivered'),'delivered',[8]])
  assert.equal(w.confirm(w.scope,{message:'d1',to:'t',stage:'withdrawn'},'withdraw').code,'withdrawn')
  const withdrawn=capture(w)
  check(withdrawn,[heard,false,[9,14]],[{...heard,at:795},false],
    [saw(792,'q','seen','gathered','bend'),true,[4]],[action(796,'receipt-read'),'read',[9]])
  corrupt(withdrawn,heard,t=>{t.views.t=base[21].views.t})
  corrupt(withdrawn,heard,t=>{t.events.at(-1).changes.pop()})
  corrupt(withdrawn,heard,t=>{delete t.views.t})
})
test('library E02 and E03 — reach, offer, receipt and crease are different facts; retries add nothing',()=>{
  const w=open();advanceVisit(w,4)
  const before=capture(w)
  attempt(w,4)
  assert.deepEqual(capture(w),before)
  advanceVisit(w,5)
  const t=capture(w)
  check(t,[action(1,'visit-1'),'reached',[2]],[saw(1,'t','seen','reach','copy-a'),true,[2]],
    [link(1,'held','copy-a','q'),false],[link(3,'held','copy-a','q'),true,[3],true],
    [link(3,'offered','copy-a','t'),true,[4],true],[link(3,'held','copy-a','t'),false],
    [link(4,'offered','copy-a','t'),false,[4,5]],[link(4,'held','copy-a','t'),true,[5],true],
    [state(4,'copy-a','crease'),false],[state(5,'copy-a','crease'),true,[6],true],
    [state(5,'copy-b','crease'),false])
  corrupt(t,action(4,'visit-4'),x=>{x.events.push({...x.events.at(-1),seq:7,changes:[],reads:[]})})
  corrupt(t,action(4,'visit-4'),x=>{x.events[2].seq++})
  corrupt(t,state(5,'copy-a','crease'),x=>{x.events[4].changes[0][1].v.crease=true})
  corrupt(t,state(5,'copy-a','crease'),x=>{x.events[4].action.op='reach'})
  corrupt(t,state(5,'copy-a','crease'),x=>{x.events[4].reads=[]})
})
test('A10 real installed route, distinct detached endpoint, remote posting and on-site use',()=>{
  const w=new World(L.crossing())
  w.advance(1)
  const grant=w.grant({op:'install',unit:'span'},'live'),{instance}=w.applyGrant(grant)
  assert.equal(w.applyGrant(grant).instance,instance)
  w.advance(2)
  const t=capture(w)
  check(t,[distance(0,'bank','islet'),7],[distance(1,'bank','islet'),2,[2],true],
    [distance(2,'islet','bank'),2,[2],true],[distance(2,'bank','bank'),0],
    [distance(1,'bank','slope'),null],[exists(0,instance),false],[exists(1,instance),true,[2],true],
    [state(1,instance,'distance'),2,[2]],[link(1,'endB',instance,'islet'),true,[2],true],
    [saw(2,'walker','posted','station','seat'),true,[3]],[saw(2,'walker','seen','station','seat'),false],
    [saw(2,'walker','seen','using','seat'),true,[3]],[window(2,'walker',1,'outcome'),'used',[3]],
    [window(2,'walker',1,'available'),['seat'],[3]],[window(2,'walker',1,'attempt'),'seat',[3]],
    [link(2,'uses','walker','seat'),true,[3],true])
  assert.throws(()=>measure(t,window(1,'walker',1,'attempt')),/missing-window/)
  const detached=new World(L.crossing({route:false}))
  detached.applyGrant(detached.grant({op:'install',unit:'span'},'ink'));detached.advance(2)
  check(capture(detached),[distance(2,'bank','islet'),7],[distance(2,'bank','slope'),2,[2],true],
    [window(2,'walker',1,'attempt'),null,[3]],[link(2,'uses','walker','seat'),false])
  const q=window(2,'walker',1,'outcome')
  corrupt(t,q,x=>{x.events[1].audit.windows[0].available=[]})
  corrupt(t,q,x=>{x.events[1].audit.windows[0].outcome='wait'})
  corrupt(t,q,x=>{x.events[1].audit.windows[0].attempt=null})
  corrupt(t,q,x=>{x.events[1].audit.windows[0].input.perceived[0].free=0})
  corrupt(t,q,x=>{x.tasks.pop()})
  corrupt(t,q,x=>{x.next++})
  corrupt(t,q,x=>{x.events[1].changes.find(([k])=>k.startsWith('p:window:'))[1].ordinal++})
  corrupt(t,q,x=>{x.views.walker.observations[0].mode='seen'})
})
test('A04, A06. Materialized identity, released use, no false equivalence between unknown and wait',()=>{
  const w=new World(L.fishing())
  w.advance(12)
  const t=capture(w),site=t.events[1].result.instance
  check(t,[exists(1,site),false],[exists(2,site),true,[3],true],
    [window(3,'angler',1,'attempt'),site,[4]],[link(3,'uses','angler',site),true,[4],true],
    [link(12,'uses','angler',site),false,[4,5]],[state(12,'angler','interest'),0,[4],true],
    [window(12,'angler',2,'outcome'),'wait',[6]],[window(12,'angler',2,'available'),[site],[6]])
  const b=L.flowers();b.entities.find(e=>e.id==='covered').v.water=null
  const pending=new World(b);pending.advance(2)
  check(capture(pending),[window(1,'vendor',1,'outcome'),'unresolved',[2]],
    [window(2,'worker',1,'outcome'),'unresolved',[3]],[state(2,'covered','water'),null])
})
test('public registered control packs with all declared seeds, complete windows and no shared array state',()=>{
  for(const [domain] of publicPlan.domains)for(const suffix of ['','-quiet'])for(const seed of publicPlan.seeds){
    const book=require('../../growth/registry/'+domain+suffix+'.json')
    const w=new World({...book,seed})
    w.advance(publicPlan.horizon)
    const t=capture(w),queries=[],expected=[]
    for(const row of t.events)for(const item of row.audit?.windows??[]){
      for(const k of ['outcome','attempt','available']){
        queries.push(window(row.at,item.subject,item.ordinal,k))
        expected.push(result(item[k],[row.seq]))
      }
    }
    const results=measureAll(t,queries)
    assert.deepEqual(results,expected)
    results.find(r=>Array.isArray(r.value)).value.push('mutated')
    assert.deepEqual(measureAll(t,queries),expected)
  }
})
