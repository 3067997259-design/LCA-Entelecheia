'use strict'
// Existing public perturbations only. Mechanical inputs and commands follow
// ../validation/evidence/risk-dynamics.cjs and risk-mixed.cjs verbatim in effect.
const test=require('node:test'),assert=require('node:assert/strict')
const {World,VERSION}=require('../../engine.cjs')
const P=require('../../content/paper.cjs'),L=require('../../content/local.cjs')
const {measureAll}=require('./read.cjs')
const e=(b,id)=>b.entities.find(x=>x.id===id)
const link=(at,relation,from,to)=>({kind:'link',at,relation,from,to})
const state=(at,entity,field)=>({kind:'state',at,entity,field})
function capture(w){
  const {book,events,now}=w.save(),{next}=w
  const views=Object.fromEntries(book.entities.filter(e=>e.caps.includes('person')).map(e=>[e.id,w.view(e.id)]))
  return {book,events,now,next,tasks:w.tasks(),views}
}
function check(w,queries,expected,t){
  const trace=capture(w),read=measureAll(trace,queries)
  const result=read.map(({value,effect})=>[value,effect])
  t.diagnostic(JSON.stringify({revision:VERSION,actual:read,tasks:trace.tasks.map(([k])=>k)}))
  assert.deepEqual(result,expected)
  return read
}
test('R1 S5 non-simultaneous second melt stops at the first phase exit',t=>{
  const b=P.melt()
  for(const id of ['form','puddle'])e(b,id).limits.water=4
  e(b,'form').v.water=1
  P.flow(b,'second','water','form','puddle',{condition:'melt',period:2,cycles:2})
  const w=new World(b);w.advance(1)
  check(w,[state(1,'form','phase'),link(1,'on','scarf-1','ground')],[['ended',true],[true,true]],t)
  assert.deepEqual(w.tasks(),[])
  const x=World.restore(w.save());x.advance(8);w.advance(8)
  assert.deepEqual(w.events(),x.events())
  assert.equal(w.head,1)
})
test('R2 S5 a sleeping stream cannot survive its inlet',t=>{
  const b=P.melt()
  e(b,'thaw').v.period=2
  b.entities.push(P.water('unknown',null,2))
  P.flow(b,'waiting','water','form','unknown')
  const w=new World(b)
  w.advance(1)
  assert.ok(w.tasks().some(([key,p])=>key==='p:flow:waiting'&&p.due===null))
  w.advance(6)
  check(w,[state(1,'form','phase'),state(6,'form','phase'),state(6,'unknown','water')],
    [['ice',false],['ended',true],[null,false]],t)
  assert.deepEqual(w.tasks(),[])
})
for(const target of ['outlet','bypass'])test('R3 S5 no refilling a retired body through '+target,t=>{
  const b=P.melt()
  e(b,'form').limits.water=3
  e(b,'puddle').limits.water=4
  e(b,'thaw').v.cycles=3
  b.entities.push(P.water('feed',1,1),P.water('buffer',1,1))
  P.flow(b,'feed-ice','water','feed',target==='outlet'?'form':'buffer',{period:2},target==='bypass'?'form':null)
  const w=new World(b)
  w.advance(1)
  const before=w.tasks(),cold=World.restore(w.save())
  w.advance(6);cold.advance(6)
  assert.deepEqual(w.events(),cold.events())
  check(w,[state(6,'form','phase'),state(6,'form','water'),state(6,'feed','water')],
    [['ended',true],[0,true],[1,false]],t)
  assert.deepEqual(before,[])
})
for(const mobileHolder of [true,false])test('R4 moving '+(mobileHolder?'giver':'recipient')+
  ' loses the outstanding offer without retroactive erasure',t=>{
  const b=L.crossing()
  b.entities.push(P.entity('parcel','portable articulated',{mass:1,area:1,opened:true}))
  const giver=mobileHolder?'walker':'builder',to=mobileHolder?'builder':'walker'
  b.links.push(P.link('held','parcel',giver))
  const w=new World(b)
  w.do(giver,{op:'offer',item:'parcel',to},'offer')
  w.applyGrant(w.grant({op:'install',unit:'span'},'sign'))
  w.advance(2)
  w.do(to,{op:'receive',item:'parcel'},'accept')
  w.do(giver,{op:'open',item:'parcel',value:false},'open')
  const read=check(w,[link(0,'offered','parcel',to),link(2,'offered','parcel',to),
    link(2,'held','parcel',giver),{kind:'saw',at:2,who:to,mode:'seen',topic:'offer',subject:'parcel'},
    state(2,'parcel','opened')],[[true,true],[false,false],[true,false],[true,false],[false,true]],t)
  assert.deepEqual(read[1].seq,[2,4])
})
test('R5 crossing together keeps an offer until its recipient actually takes it',t=>{
  const b=L.crossing()
  e(b,'seat').v.capacity=2
  b.entities.push(L.resident('second',32,'rest',{walk:4,delay:2}),P.entity('parcel','portable',{mass:1,area:1}))
  b.links.push(P.link('at','second','bank'),P.link('held','parcel','walker'),P.link('offered','parcel','second'))
  const w=new World(b)
  w.applyGrant(w.grant({op:'install',unit:'span'},'bridge'))
  w.advance(2)
  check(w,[link(2,'offered','parcel','second'),link(2,'held','parcel','walker')],[[true,false],[true,false]],t)
  w.do('second',{op:'receive',item:'parcel'},'receive')
  check(w,[link(2,'offered','parcel','second'),link(2,'held','parcel','second')],[[false,true],[true,true]],t)
})
test('R6 a due withdrawal precedes an emergence check even over a cold restart',t=>{
  const b=L.fishing()
  b.entities.push(P.water('downstream',0,2))
  P.flow(b,'drain','water','inlet','downstream',{period:2})
  e(b,'angler').v.delay=2
  const w=new World(b);w.advance(1)
  w.advance(2,{limit:1})
  const cold=World.restore(w.save())
  w.advance(8);cold.advance(8)
  assert.deepEqual(w.events(),cold.events())
  check(w,[state(2,'inlet','water'),{kind:'window',at:2,subject:'angler',ordinal:1,field:'outcome'},
    {kind:'window',at:2,subject:'angler',ordinal:1,field:'available'}],[[0,false],['wait',false],[[],false]],t)
})
