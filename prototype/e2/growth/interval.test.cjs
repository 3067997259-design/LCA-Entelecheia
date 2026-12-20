'use strict'
const test=require('node:test'),a=require('node:assert/strict')
const {World}=require('../engine.cjs')
const P=require('../content/paper.cjs')
const L=require('../content/local.cjs')
function ice(n){
  const b=P.melt()
  const source=b.entities.find(e=>e.id==='form')
  source.v.water=n
  source.limits.water=4
  b.entities.find(e=>e.id==='puddle').limits.water=4
  b.entities.push(P.water('upstream',1,4),P.entity('other','liquid',{water:0},{water:4}))
  return b
}
function replayed(b,through){
  const w=new World(b)
  w.advance(through)
  const piece=new World(b)
  for(let i=0;i<256;i++){
    const step=piece.advance(through,{limit:1})
    if(step.code!=='budget')break
    const reloaded=World.restore(piece.save())
    reloaded.advance(through)
    a.deepEqual(reloaded.events(),w.events())
    a.deepEqual(reloaded.tasks(),w.tasks())
  }
  a.deepEqual(piece.events(),w.events())
  return w
}
test('S5 · 同一相变只退出一次，其他时点或休眠中的入流、出流和支流随介质退出',()=>{
  for(const n of [0,1]){
    const b=ice(n)
    P.flow(b,'second','water','form','other',{period:2,condition:'melt',cycles:2})
    P.flow(b,'late','water','upstream','form',{period:4})
    P.flow(b,'branching','water','upstream','other',{period:6},'form')
    const w=replayed(b,10)
    a.equal(w.entity('form').v.phase,'ended')
    a.equal(w.entity('form').v.water,0)
    a.equal(w.entity('upstream').v.water,1)
    a.equal(w.events().length,1)
    a.deepEqual(w.tasks(),[])
    a.deepEqual(w.links('on','scarf-1').map(x=>x.to),['ground'])
  }
  const b=ice(1)
  b.entities.find(x=>x.id==='other').v.water=null
  P.flow(b,'suspended','water','form','other',{condition:'melt',cycles:2})
  const w=replayed(b,8)
  a.deepEqual(w.tasks(),[])
  a.equal(w.events().length,1)
  a.equal(w.entity('form').v.phase,'ended')
})
test('S5/S3 · 同刻补入与融化的净余量未归零，不得提前宣告退出或吞掉下一次融化',()=>{
  for(const reverse of [false,true]){
    const b=ice(1)
    b.entities.find(e=>e.id==='thaw').v.cycles=2
    P.flow(b,'inflow','water','upstream','form')
    if(reverse){b.links.reverse();b.entities.reverse()}
    const w=replayed(b,6)
    a.equal(w.entity('form',1).v.phase,'ice')
    a.equal(w.entity('form',1).v.water,1)
    a.equal(w.events()[0].audit.streams.some(s=>s.result.code==='phase-ended'),false)
    a.equal(w.entity('form',2).v.phase,'ended')
    a.equal(w.entity('puddle').v.water,2)
    a.equal(w.links('on','scarf-1')[0].to,'ground')
    a.deepEqual(w.tasks(),[])
  }
})
test('木桥与递出 · 双方一旦分隔，保持所有和持有，撤下这一次仍未完成的递出',()=>{
  for(const holder of ['walker','builder'])for(const route of [true,false]){
    const b=L.crossing({route})
    const to=holder==='walker'?'builder':'walker'
    b.entities.push(P.entity('parcel','portable articulated',{mass:1,area:1,opened:true}))
    b.links.push(P.link('held','parcel',holder),P.link('owner','parcel',holder))
    const w=new World(b)
    a.equal(w.do(holder,{op:'offer',item:'parcel',to},'offer').code,'offered')
    w.applyGrant(w.grant({op:'install',unit:'span'},'build'))
    const z=World.restore(w.save())
    w.advance(2);z.advance(2)
    a.deepEqual(z.events(),w.events())
    a.equal(w.links('offered','parcel',to).length,route?0:1)
    a.equal(w.links('offered','parcel',to,0).length,1)
    for(const key of ['held','owner'])a.equal(w.links(key,'parcel')[0].to,holder)
    a.ok(w.view(to).observations.some(o=>o.ref==='offer'))
    // A remote actor cannot inspect the state of the handoff.
    a.deepEqual(w.do(to,{op:'receive',item:'parcel'},'receive'),route?
      {status:'blocked',code:'unavailable'}:{status:'ok',code:'received'})
    if(route)a.equal(w.do(holder,{op:'open',item:'parcel',value:false},'check').code,'changed')
  }
})
test('钓客与流量 · 边界先结上一段流量，重验阈值后才能产生地点，不能靠任务键排序抢跑',()=>{
  for(const initial of [0,1])for(const name of ['a','z']){
    const b=L.fishing({wet:initial===0})
    b.entities.find(e=>e.id==='inlet').v.water=initial
    b.entities.push(P.water('downstream',0,4))
    P.flow(b,name,'water','inlet','downstream',{period:initial===0?2:1})
    const w=replayed(b,8)
    const x=w.events().find(e=>e.action.op==='emerge')
    a.equal(x.result.code,'threshold')
    a.equal(w.entity('inlet').v.water,0)
    a.equal(w.entity('downstream').v.water,1)
    a.ok(w.tasks().some(([key,p])=>key==='p:emerge:waterfront'&&p.due===null))
    a.equal(w.events().some(e=>e.action.op==='window'&&e.audit.windows.some(j=>j.outcome==='used')),false)
  }
})
