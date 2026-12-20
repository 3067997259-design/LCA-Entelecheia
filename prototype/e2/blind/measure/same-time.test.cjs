'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {World}=require('../../engine.cjs')
const P=require('../../content/paper.cjs'),L=require('../../content/local.cjs')
const {measureAll}=require('./read.cjs')
function trace(w){
  const {book,events,now}=w.save()
  const views=Object.fromEntries(book.entities.filter(e=>e.caps.includes('person')).map(e=>[e.id,w.view(e.id)]))
  return {book,events,now,next:w.next,tasks:w.tasks(),views}
}
// Public S5/S3 net-balance controls from ../../growth/interval.test.cjs.
test('R7 net rather than per-stream exit, invariant under source order',()=>{
  for(const reverse of [false,true]){
    const b=P.melt()
    const form=b.entities.find(e=>e.id==='form')
    form.v.water=1;form.limits.water=4
    b.entities.find(e=>e.id==='puddle').limits.water=4
    b.entities.push(P.water('upstream',1,4),P.entity('other','liquid',{water:0},{water:4}))
    b.entities.find(e=>e.id==='thaw').v.cycles=2
    P.flow(b,'inflow','water','upstream','form')
    if(reverse){b.links.reverse();b.entities.reverse()}
    const w=new World(b);w.advance(6)
    const t=trace(w),q=(at,field)=>({kind:'state',at,entity:'form',field})
    const queries=[q(1,'phase'),q(1,'water'),q(2,'phase'),q(2,'water')]
    assert.deepEqual(measureAll(t,queries),[
      {value:'ice',seq:[],effect:false},{value:1,seq:[],effect:false},
      {value:'ended',seq:[3],effect:true},{value:0,seq:[3],effect:true}])
    t.events[0].audit.streams.find(s=>s.subject==='thaw').result.code='phase-ended'
    assert.throws(()=>measureAll(t,queries),/premature-stream-exit/)
  }
})
test('R8 the public moving-party controls reject forged retention and unrelated withdrawal',()=>{
  for(const holder of ['walker','builder'])for(const route of [true,false]){
    const b=L.crossing({route}),to=holder==='walker'?'builder':'walker'
    b.entities.push(P.entity('parcel','portable articulated',{mass:1,area:1,opened:true}))
    b.links.push(P.link('held','parcel',holder),P.link('owner','parcel',holder))
    const w=new World(b)
    w.do(holder,{op:'offer',item:'parcel',to},'offer')
    w.applyGrant(w.grant({op:'install',unit:'span'},'build'))
    w.advance(2)
    const t=trace(w),queries=['held','owner','offered'].map(relation=>(
      {kind:'link',relation,at:2,from:'parcel',to:relation==='offered'?to:holder}))
    const unchanged={value:true,seq:[],effect:false}
    assert.deepEqual(measureAll(t,queries),[unchanged,unchanged,route?
      {value:false,seq:[2,4],effect:false}:{value:true,seq:[2],effect:true}])
    const key='r:offered:parcel:'+to,r=t.events.at(-1)
    if(route){
      r.changes=r.changes.filter(([k])=>k!==key)
      assert.throws(()=>measureAll(t,queries),/separated-offer/)
    }else{
      const old=t.events[0].changes.find(([k])=>k===key)[2]
      r.changes.push([key,old,null]);r.reads.push([key,2])
      assert.throws(()=>measureAll(t,queries),/premature-cancellation/)
    }
  }
})
