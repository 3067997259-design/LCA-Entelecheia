'use strict'
const {World,VERSION}=require('../../../engine.cjs')
const {certify}=require('../facts.cjs')
const P=require('../../../content/paper.cjs')
const L=require('../../../content/local.cjs')
const e=(b,id)=>b.entities.find(x=>x.id===id)
const report={version:VERSION}
function run(name,fn){try{report[name]=fn()}catch(err){report[name]={error:err.message}}}
function trace(b,w){
  const views=Object.fromEntries(b.entities.filter(e=>e.caps.includes('person')).map(e=>[e.id,w.view(e.id)]))
  return {book:b,events:w.events(),now:w.now,next:w.next,tasks:w.tasks(),views}
}
function stamp(b,w){
  const t=trace(b,w)
  let checked
  try{certify(t);checked=true}catch(err){checked=err.message}
  return {at:t.now,next:t.next,checked,decisions:t.events.map(r=>[r.at,r.action.op,r.result.code]),
    tasks:t.tasks.map(([k,v])=>[k,v.due,v.remaining??null]),phase:w.entity('form')?.v.phase,ice:w.entity('form')?.v.water,
    puddle:w.entity('puddle')?.v.water,streamResults:t.events.flatMap(r=>r.audit?.streams??[]).map(s=>[s.subject,s.result.code]),
    grounded:w.links('on','scarf-1').map(l=>l.to)}
}
for(const period of [1,2])for(const target of ['outlet','bypass'])run('supply-'+target+'-'+period,()=>{
  const b=P.melt()
  e(b,'form').limits.water=3
  e(b,'puddle').limits.water=4
  e(b,'thaw').v.cycles=3
  b.entities.push(P.water('feed',1,1),P.water('buffer',1,1))
  P.flow(b,'feed-ice','water','feed',target==='outlet'?'form':'buffer',{period},target==='bypass'?'form':null)
  const w=new World(b)
  w.advance(1)
  const first=stamp(b,w)
  const cold=World.restore(w.save())
  w.advance(6);cold.advance(6)
  return {first,last:stamp(b,w),matching:JSON.stringify(w.events())===JSON.stringify(cold.events())}
})
run('sleeping-inlet',()=>{
  const b=P.melt()
  e(b,'thaw').v.period=2
  b.entities.push(P.water('unknown',null,2))
  P.flow(b,'waiting','water','form','unknown')
  const w=new World(b)
  w.advance(1)
  const first=stamp(b,w)
  w.advance(6)
  return {first,last:stamp(b,w)}
})
run('split-same-move',()=>{
  const b=L.crossing()
  e(b,'seat').v.capacity=2
  b.entities.push(L.resident('second',32,'rest',{walk:4,delay:2}),P.entity('parcel','portable',{mass:1,area:1}))
  b.links.push(P.link('at','second','bank'),P.link('held','parcel','walker'),P.link('offered','parcel','second'))
  const w=new World(b)
  w.applyGrant(w.grant({op:'install',unit:'span'},'bridge'))
  w.advance(2)
  const offered=w.links('offered','parcel')
  const receive=w.do('second',{op:'receive',item:'parcel'},'receive')
  return {offered,receive,positions:['walker','second'].map(id=>w.links('at',id)[0].to),status:stamp(b,w)}
})
run('same-time-recheck',()=>{
  const b=L.fishing()
  b.entities.push(P.water('downstream',0,2))
  P.flow(b,'drain','water','inlet','downstream',{period:2})
  e(b,'angler').v.delay=2
  const w=new World(b);w.advance(1)
  const before=w.tasks()
  const partial=w.advance(2,{limit:1})
  const cold=World.restore(w.save())
  w.advance(8);cold.advance(8)
  return {before,partial,after:stamp(b,w),matching:JSON.stringify(w.events())===JSON.stringify(cold.events())}
})
console.log(JSON.stringify(report,null,2))
