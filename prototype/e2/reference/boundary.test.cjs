'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {World}=require('../engine.cjs')
const P=require('../content/paper.cjs')

test('A08 · simultaneous contact in one decision cannot be decided by arrival order',()=>{
  for(const reverse of [false,true]){
    const w=new World(P.support())
    const requests=['artist','owner'].map(actor=>w.bind(actor,{op:'take',item:'board'},'try-'+actor))
    if(reverse)requests.reverse()
    const expected={status:'ok',code:'shared-contact',touches:2}
    assert.deepEqual(w.compete(requests,'same'),expected)
    assert.equal(w.links('held','board').length,0)
    assert.equal(w.links('at','board').length,1)
    assert.equal(w.head,1)
    for(const req of requests){
      assert.ok(w.view(req.actor).observations.some(o=>o.topic==='contact'))
      assert.equal(w.dispatch(req).code,'window')
    }
    assert.deepEqual(w.compete(requests.reverse(),'same'),expected)
    assert.equal(w.compete(requests.slice(1),'same').code,'id-conflict')
    const x=World.restore(w.save())
    assert.equal(x.compete(requests,'same').code,'scope')
    const fresh=requests.map(r=>({...r,scope:x.scope}))
    assert.deepEqual(x.compete(fresh,'same'),expected)
    assert.equal(x.do('artist',requests[0].action,'try-artist').code,'window')
    assert.equal(x.do('owner',requests[0].action,'later').code,'taken')
    assert.equal(x.links('held','board').length,1)
  }
})
test('A08 · no ghost, repeated, stale or unlicensed contact can cost the other person the resource',()=>{
  const w=new World(P.support({licensed:false}))
  const pair=['artist','owner'].map(actor=>w.bind(actor,{op:'take',item:'board'},'try-'+actor))
  assert.equal(w.compete([pair[1],pair[1]],'dup').status,'rejected')
  assert.equal(w.compete(pair,'contest').code,'taken')
  assert.equal(w.links('held','board')[0].to,'owner')
  const x=new World(P.support())
  const competing=pair.map(({actor,id,action})=>x.bind(actor,action,id))
  x.do('owner',pair[0].action,'prior')
  assert.equal(x.compete(competing,'race').code,'stale')
  assert.equal(x.head,1)
})
test('A12 · idempotent submission must bind the entire decision window',()=>{
  const w=new World(P.support())
  const r=w.bind('artist',{op:'take',item:'board'},'once',1)
  assert.equal(w.dispatch(r).code,'taken')
  for(const changed of [{until:2},{pre:[]},{from:1}]){
    assert.equal(w.dispatch({...r,...changed}).code,'id-conflict')
  }
  assert.equal(w.dispatch(r).code,'taken')
  assert.equal(w.head,1)
})
test('A14 · an unfinished time slice can checkpoint but never act like settled ground',()=>{
  const normal=new World(P.steep())
  normal.advance(4)
  let w=new World(P.steep())
  const result=w.advance(4,{limit:1})
  assert.equal(result.pending,1)
  assert.equal(result.settled,0)
  assert.equal(w.entity('cup',0).v.solute,0)
  assert.throws(()=>w.view('maker'),/unsettled/)
  assert.equal(w.do('maker',{op:'inspect',item:'cup'},'ask').code,'unsettled')
  assert.equal(w.head,1)
  while(w.next!==null){
    w=World.restore(w.save())
    w.advance(4,{limit:1})
  }
  assert.deepEqual(w.events(),normal.events())
  assert.deepEqual(w.tasks(),normal.tasks())
})
test('A12/14 · adjacent flows read the same prestate, including a dry middle and a full outlet',()=>{
  for(const middle of [0,1,2])for(const reverse of [false,true]){
    const b=P.book([P.water('left',2,2),P.water('mid',middle,2),P.water('right',0,2)],[])
    P.flow(b,reverse?'z':'a','water','left','mid',{cycles:2})
    P.flow(b,'m','water','mid','right',{cycles:2})
    const w=new World(b)
    w.advance(1)
    const read=x=>['left','mid','right'].map(k=>x.entity(k).v.water)
    assert.deepEqual(read(w),[middle===2?2:1,1,middle===0?0:1])
    const x=World.restore(w.save())
    x.advance(2)
    assert.deepEqual(read(x),[middle===2?1:0,1,middle===0?1:2])
  }
})
