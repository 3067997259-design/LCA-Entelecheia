'use strict'
// Calibration only. Explicit test books from hand.cjs, no registered packages
// or trial runner. Only this compatibility test has a dependency on World.
const assert=require('node:assert/strict')
const test=require('node:test')
const {World}=require('../engine.cjs')
const {assess,reconstruct,auditFacts}=require('./check.cjs')
const {mechanism,without,example}=require('./hand.cjs')
const get=(b,id)=>b.entities.find(e=>e.id===id)
function trace(book,now,control=null){
  const w=new World(book)
  w.advance(now,{control})
  return {book,now:w.now,next:w.next,events:w.events()}
}
function controls(book,now){
  const ordinary=trace(book,now)
  const retained=without(book,['u'])
  const intents=new Map(ordinary.events.flatMap(e=>e.audit?.windows??[])
    .map(w=>[w.subject+':'+w.ordinal,{attempt:w.attempt}]))
  const other=book.entities.filter(e=>e.id!=='u'&&e.caps.some(c=>['routine','market'].includes(c))).map(e=>e.id)
  return {ordinary,deleted:trace(retained,now),fixed:trace(retained,now,intents),
    alone:trace(without(book,other),now),removed:'u'}
}
test('calibration · replay of the manual four traces has exactly the same witnesses',()=>{
  for(const market of [false,true])for(const direct of [false,true]){
    const r=assess(controls(mechanism({market,direct}),3)),manual=assess(example({market,direct}))
    assert.deepEqual(r.interactions,manual.interactions)
    assert.deepEqual(r.aftereffects,manual.aftereffects)
    assert.deepEqual(r.differences,manual.differences)
  }
})
test('calibration · separate simultaneous proposals, one counted contest and a later use based on changed interest',()=>{
  const b=without(mechanism({market:true}),['b'])
  get(b,'u').v.duration=1
  Object.assign(get(b,'a').v,{delay:1,duration:1,cycles:2,period:2,fatigue:1})
  const x=controls(b,7),r=assess(x)
  assert.equal(r.interactions.filter(i=>i.kind==='competition').length,1)
  const effect=r.aftereffects.find(i=>i.kind==='competition')
  assert.deepEqual(effect.later.map(e=>[e.at,e.subject,e.via[0].via]),[[3,'a','interest']])
  assert.equal(effect.fixedAlso,false)
  const altered=structuredClone(x.ordinary)
  const w=altered.events[0].audit.windows
  ;[w[0].outcome,w[1].outcome]=[w[1].outcome,w[0].outcome]
  assert.throws(()=>reconstruct(altered),/arbitration/)
  get(b,'x').v.capacity=2
  const spare=reconstruct(trace(b,7))
  assert.equal(spare.interactions.filter(i=>i.kind==='competition').length,0)
  assert.ok(spare.excluded.some(i=>i.reason==='spare-capacity'))
})
test('calibration · an expired lease releases capacity, including at the same time as a new opportunity',()=>{
  const b=without(mechanism({market:true}),['b'])
  get(b,'u').v.duration=1
  const t=trace(b,7)
  const r=reconstruct(t)
  assert.deepEqual(r.interactions.map(i=>[i.kind,i.target,i.at]),[['release','x',2]])
  assert.equal(r.counts.releases,2)
  assert.equal(r.counts.used,2)
  t.events.pop()
  assert.throws(()=>reconstruct(t),/missed-release/)
})
test('calibration · interest changed but remained positive, and the route differs only due to an original lease',()=>{
  const b=without(mechanism({market:true}),['b'])
  Object.assign(get(b,'a').v,{delay:1,duration:1,cycles:2,period:2,fatigue:1,interest:2})
  const r=assess(controls(b,7))
  assert.equal(r.interactions.find(i=>i.kind==='competition').verified,true)
  assert.deepEqual(r.aftereffects,[])
  const later=r.differences.find(d=>d.variant==='free'&&d.at===3)
  assert.deepEqual([later.ordinary.attempt,later.alternative.attempt],['y','x'])
  assert.deepEqual([later.ordinary.interest,later.alternative.interest],[2,1])
})
test('calibration · a fixed intention is revalidated, not forced across a missing precondition',()=>{
  const b=without(mechanism(),['b'])
  Object.assign(get(b,'a').v,{low:1,high:1})
  const r=assess(controls(b,9))
  assert.equal(r.counts.fixed.blocked,1)
  assert.equal(r.counts.deleted.wait,1)
  assert.equal(r.counts.ordinary.used,1)
  assert.deepEqual(r.aftereffects,[])
})
test('calibration · a technical failure remains visible and creates no lease',()=>{
  const b=without(mechanism(),['b'])
  const t=trace(b,7,new Map([['a:1',{failure:'timeout'}]]))
  const r=reconstruct(t)
  assert.equal(r.counts.technical,1)
  assert.equal(r.counts.wait,0)
  assert.equal(r.counts.used,0)
  assert.equal(r.counts.observations,2)
  assert.deepEqual(r.interactions,[])
  const four=controls(b,7)
  four.fixed=trace(four.fixed.book,7,new Map([['a:1',{failure:'timeout'}]]))
  assert.throws(()=>assess(four),/technical-interruption/)
})
test('calibration · each repeated opportunity advances its own task, only if due, without losing the final release',()=>{
  const b=mechanism()
  Object.assign(get(b,'u').v,{cycles:3,period:2})
  for(const x of ['a','b'])Object.assign(get(b,x).v,{duration:2,period:2,cycles:3})
  const t=trace(b,9)
  const r=reconstruct(t)
  assert.deepEqual([r.counts.flows,r.counts.opportunities,r.counts.releases,t.next],[3,6,r.counts.used,null])
  const bad=structuredClone(t)
  bad.events.flatMap(e=>e.changes).find(([k,b,a])=>k==='p:window:a'&&a)[2].remaining++
  assert.throws(()=>reconstruct(bad),/appointment-value/)
  assert.equal(reconstruct(trace(b,2)).counts.opportunities,1)
})
test('calibration · two independent streams are checked from a common prestate, including saturation',()=>{
  const b=mechanism()
  b.entities.push({...structuredClone(get(b,'u')),id:'stream'})
  get(b,'stock').limits.water=get(b,'stock').v.water=2
  b.links.push({kind:'inlet',from:'stream',to:'stock'},{kind:'outlet',from:'stream',to:'x'})
  const t=trace(b,3)
  const r=reconstruct(t)
  assert.equal(r.counts.flows,2)
  assert.equal(r.interactions.filter(i=>i.kind==='flow').length,0)
  t.events[0].audit.streams[0].changes[0][2]=0
  assert.throws(()=>reconstruct(t),/stream-delta/)
})
test('ledger-only · materialization must retain a declared origin and state, independent of the registered matrix',()=>{
  const b=without(mechanism(),['u','x','y','a','b'])
  const {id,...prototype}=get(mechanism(),'x')
  prototype.v.water=1
  b.cells=[{unit:'local',source:'pool',revision:1,trigger:'authorized',variants:[prototype]}]
  const w=new World(b)
  w.applyGrant(w.grant({op:'install',unit:'local'},'allow'))
  const t={book:b,now:w.now,next:w.next,events:w.events()}
  const r=auditFacts(t)
  assert.equal(r.knownStocks.water,2)
  assert.equal(r.scope,'ledger-only')
  t.events[0].changes.find(([k])=>k.startsWith('e:'))[2].v.water=2
  assert.throws(()=>auditFacts(t),/instance-basis/)
})
test('ledger-only · nested load, capacity, location and area are checked independently',()=>{
  const b=without(mechanism(),['u','x','y','a','b'])
  b.entities.push({id:'base',caps:['surface','anchor'],v:{area:2,limit:3}},
    {id:'box',caps:['portable'],v:{area:2,mass:1}},{id:'weight',caps:['portable'],v:{mass:2,area:1}})
  b.links.push({kind:'on',from:'box',to:'base'},{kind:'inside',from:'weight',to:'box'})
  const t=trace(b,0)
  assert.equal(auditFacts(t).counts.links,2)
  const overloaded=structuredClone(t)
  get(overloaded.book,'weight').v.mass++
  assert.throws(()=>auditFacts(overloaded),/overload/)
  const wide=structuredClone(t)
  get(wide.book,'box').v.area++
  assert.throws(()=>auditFacts(wide),/fit/)
  const duplicate=structuredClone(t)
  duplicate.book.links.push({kind:'at',from:'box',to:'pool'})
  assert.throws(()=>auditFacts(duplicate),/double-location/)
})
test('ledger-only · an observed claim needs its channel, read proof and withdrawal',()=>{
  const book=without(mechanism(),['u','x','y','stock'])
  book.entities.push({id:'count',caps:['aggregate'],v:{units:1,threshold:1},limits:{units:2}})
  book.links.push({kind:'at',from:'count',to:'pool'},{kind:'channel',from:'a',to:'b'})
  const w=new World(book)
  assert.equal(w.do('a',{op:'observe',item:'count'},'saw').status,'ok')
  assert.equal(w.do('a',{op:'report',item:'count',to:'b',source:'saw',message:'sample'},'record').status,'ok')
  for(const stage of ['sent','delivered','read','withdrawn'])
    assert.equal(w.confirm(w.scope,{message:'sample',to:'b',stage},'step-'+stage).status,'ok')
  const t={book,events:w.events(),now:w.now,next:w.next}
  assert.equal(auditFacts(t).counts.observations,2)
  const forged=structuredClone(t)
  forged.events[1].action.source='elsewhere'
  assert.throws(()=>auditFacts(forged),/mail-source/)
  const noRead=structuredClone(t)
  noRead.events[4].changes=noRead.events[4].changes.filter(([k])=>!k.startsWith('o:'))
  assert.throws(()=>auditFacts(noRead),/missing-read/)
  const noEnd=structuredClone(t)
  noEnd.events[5].changes=noEnd.events[5].changes.filter(([k])=>!k.startsWith('retired:'))
  assert.throws(()=>auditFacts(noEnd),/missing-retirement/)
})
