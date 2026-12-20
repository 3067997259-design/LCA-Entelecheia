'use strict'
// Directed perturbations of S3, S4, S5 and the published bridge / angler.
const {World}=require('../../../engine.cjs')
const {certify}=require('../facts.cjs')
const P=require('../../../content/paper.cjs')
const L=require('../../../content/local.cjs')
const e=(b,id)=>b.entities.find(x=>x.id===id)
const report={}
function check(k,fn){try{report[k]=fn()}catch(error){report[k]={error:error.message,stack:error.stack}}}
function status(book,w){
  try{
    const views=Object.fromEntries(book.entities.filter(e=>e.caps.includes('person')).map(e=>[e.id,w.view(e.id)]))
    const t={book,events:w.events(),now:w.now,next:w.next,tasks:w.tasks(),views}
    const x=certify(t);return {events:x.events,pending:x.pending,next:x.next}
  }catch(error){return {error:error.message}}
}
function snapshot(b,w){
  return {status:status(b,w),jobs:w.tasks().map(([k,j])=>[k,j.due,j.reason??null]),
    decisions:w.events().map(r=>[r.at,r.action.op,r.result.code])}
}
function melt(amount,period,recipient='puddle'){
  const b=P.melt()
  for(const id of ['form','puddle'])e(b,id).limits.water=4
  e(b,'form').v.water=amount
  if(recipient!=='puddle')b.entities.push(P.entity(recipient,'liquid',{water:0},{water:4}))
  P.flow(b,'second','water','form',recipient,{condition:'melt',period,cycles:2})
  const w=new World(b)
  w.advance(1)
  const early={...snapshot(b,w),phase:w.entity('form').v.phase,water:w.entity('form').v.water}
  const z=World.restore(w.save());z.advance(8);w.advance(8)
  return {early,late:snapshot(b,w),phase:w.entity('form').v.phase,scarf:w.links('on','scarf-1'),
    stable:JSON.stringify(w.events())===JSON.stringify(z.events())}
}
for(const amount of [0,null,1,2,3])for(const period of [1,2])for(const recipient of ['puddle','other'])
  check('melt '+[amount,period,recipient].map(String).join('/'),()=>melt(amount,period,recipient))
for(const mobileHolder of [true,false])check('mobile holder '+mobileHolder,()=>{
  const b=L.crossing()
  b.entities.push(P.entity('parcel','portable articulated',{mass:1,area:1,opened:true}))
  const giver=mobileHolder?'walker':'builder',to=mobileHolder?'builder':'walker'
  b.links.push(P.link('held','parcel',giver))
  const w=new World(b)
  const offer=w.do(giver,{op:'offer',item:'parcel',to},'offer')
  w.applyGrant(w.grant({op:'install',unit:'span'},'sign'))
  w.advance(2)
  const accept=w.do(to,{op:'receive',item:'parcel'},'accept')
  const open=w.do(giver,{op:'open',item:'parcel',value:false},'open')
  return {offer,accept,open,positions:[giver,to].map(id=>w.links('at',id)[0].to),
    retained:w.links('offered','parcel'),holder:w.links('held','parcel'),...snapshot(b,w)}
})
for(const initial of [0,1,null])for(const delay of [1,2])check('threshold '+String(initial)+'/'+delay,()=>{
  const b=L.fishing({wet:initial===0})
  e(b,'inlet').v.water=initial
  b.entities.push(P.water('downstream',0,4))
  P.flow(b,'drain','water','inlet','downstream',{period:delay})
  const w=new World(b);w.advance(8)
  return {...snapshot(b,w),water:w.entity('inlet').v.water,
    prior:w.events().filter(r=>r.action.op==='emerge').map(r=>r.result),uses:w.events().flatMap(r=>
      (r.audit?.windows??[]).map(x=>[r.at,x.outcome]))}
})
for(const max of [0,1,2,3])check('capacity '+max,()=>{
  const b=P.catchment({bypass:true,capacity:max})
  const w=new World(b);w.advance(5)
  return {...snapshot(b,w),stock:['rain','inside','drain'].map(id=>w.entity(id).v.water)}
})
for(const variant of ['expire','refresh','occupied','full-unknown'])check('occupation '+variant,()=>{
  const b=L.flowers(),vendor=e(b,'vendor'),worker=e(b,'worker')
  Object.assign(worker.v,{delay:3,cycles:2,onChange:true})
  if(variant==='refresh')Object.assign(vendor.v,{period:2})
  if(variant==='occupied')Object.assign(vendor.v,{duration:3})
  if(variant==='full-unknown')e(b,'covered').v.water=null
  const w=new World(b);w.advance(12)
  return {...snapshot(b,w),uses:w.events().flatMap(r=>(r.audit?.windows??[]).map(x=>[r.at,x.subject,x.outcome]))}
})
check('retired receipt alias',()=>{
  const b=P.spring(),w=new World(b);w.advance(792)
  w.do('q',{op:'observe',item:'bend'},'saw')
  const text={op:'report',item:'bend',to:'t',message:'message',source:'saw'}
  w.do('q',text,'report')
  for(const stage of ['sent','delivered','read','withdrawn'])w.confirm(w.scope,{stage,message:'message',to:'t'},stage)
  const cold=World.restore(w.save())
  const prior=cold.view('t',792),old=cold.do('q',text,'report')
  const fork=World.restore(w.save())
  const wrong=cold.confirm(fork.scope,{message:'message',to:'t',stage:'read'},'misbound')
  const again=cold.confirm(cold.scope,{message:'message',to:'t',stage:'read'},'late')
  return {...snapshot(b,cold),prior,old,wrong,again}
})
console.log(JSON.stringify(report,null,2))
