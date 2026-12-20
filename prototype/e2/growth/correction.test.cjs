'use strict'
const {World}=require('../engine.cjs'),P=require('../content/paper.cjs'),L=require('../content/local.cjs')
const test=require('node:test'),assert=require('node:assert/strict')
test('A06 · one cell cannot turn spelling, default flags or ticket aliases into extra chances',()=>{
  for(const edit of [v=>v.services.reverse(),v=>v.advertised=false,v=>v.ticket++,v=>v.active=true]){
    const b=L.fishing(),c=b.cells[0]
    c.variants[0].v.services.push('rest')
    const other=structuredClone(c.variants[0])
    edit(other.v)
    c.variants.push(other,null)
    assert.throws(()=>new World(b),/duplicate-option/)
  }
  for(const field of ['policy','seed'])assert.throws(()=>new World({...L.crossing(),[field]:null}))
})
test('A13 · a load-specific receipt never proves another instance of the same nominal snapshot',()=>{
  const b=P.spring(),w=new World(b)
  w.advance(792)
  const a=World.restore(w.save()),x=World.restore(w.save())
  for(const [s,item] of [[a,'bend'],[x,'tree']]){
    s.do('q',{op:'observe',item},'saw')
    s.do('q',{op:'report',item,to:'t',message:'reply',source:'saw'},'report')
  }
  const pre=x.save()
  for(const stage of ['sent','delivered','read']){
    const proof={to:'t',message:'reply',stage}
    for(const bad of [a.scope,structuredClone(x.scope)])assert.equal(x.confirm(bad,proof,'m-'+stage).code,'scope')
  }
  assert.deepEqual(x.view('t').observations,[])
  assert.deepEqual(x.save(),pre)
  const original=x.scope
  for(const stage of ['sent','delivered','read']){
    const proof={to:'t',message:'reply',stage}
    assert.equal(x.confirm(original,proof,'m-'+stage).code,stage)
  }
  assert.equal(x.view('t').observations[0].subject,'tree')
  assert.equal(x.dispatch(a.bind('q',{op:'inspect',item:'bend'},'check')).code,'scope')
})
test('A04 · posting from another site is not an eyewitness account',()=>{
  const b=L.crossing()
  b.entities.find(x=>x.id==='walker').v.interest=0
  const w=new World(b)
  w.applyGrant(w.grant({op:'install',unit:'span'},'sign'))
  w.advance(2)
  assert.equal(w.links('at','walker')[0].to,'bank')
  assert.deepEqual(w.view('walker').observations.map(o=>o.mode),['posted'])
})
test('S5 · no travel by incompatible initial anchors, support or unconnected landing',()=>{
  for(const tied of [false,true])for(const cross of [false,true]){
    const b=P.melt({tied})
    b.entities.push(P.entity('room','place'),P.entity('yard','place'))
    b.links.push(...P.at('room','form'),...P.at(cross?'yard':'room','branch','ground'))
    if(cross)assert.throws(()=>new World(b))
    else{
      const w=new World(b);w.advance(1)
      assert.equal(w.links(tied?'fixed':'on','scarf-1')[0].to,tied?'branch':'ground')
    }
  }
})
test('S4 · transfer cannot separate the last counted unit from its individually tracked origin',()=>{
  const b=P.spring()
  P.flow(b,'empty','units','bag','tree',{period:20})
  assert.throws(()=>new World(b))
})
test('A04 · ambiguous opportunity is preserved as indeterminate and never counted as a personal refusal',()=>{
  const b=L.flowers()
  b.entities.find(e=>e.id==='covered').v.water=null
  const w=new World(b)
  w.advance(2)
  assert.deepEqual(w.links('uses'),[])
  assert.deepEqual(w.events().map(e=>e.result.status),['pending','pending'])
  assert.ok(w.events().every(r=>r.audit.windows.every(a=>a.outcome==='unresolved')))
  b.entities.find(e=>e.id==='vendor').v.interest=0
  const x=new World(b)
  x.advance(2,{control:new Map([['worker:1',{attempt:null}]])})
  assert.ok(x.events().every(r=>r.audit.windows.every(a=>a.outcome==='wait')))
})
