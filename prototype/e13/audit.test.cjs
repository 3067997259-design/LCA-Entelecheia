'use strict'
// Independent perturbations of trusted synthetic snapshots. No expected projections
// from the vector file are used to assert behavior here.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {TrialHost}=require('./host.cjs')
const vectors=require('../../contracts/v1/vectors.json')
function sample(id){
  const value=vectors.find(v=>v.id===id)
  assert.ok(value,id)
  return structuredClone(value)
}
function perform(host,{grant,request}){return host.issue(grant,request)}
function onlyRead(host,pair){
  const snapshot=host.snapshot()
  const r=perform(host,pair)
  assert.deepEqual(host.snapshot(),snapshot)
  return r
}
function inEpoch(pair,epoch=2){
  const p=structuredClone(pair)
  p.request.scope.epoch=p.grant.scope.epoch=epoch
  return p
}
function loaded(count=4){
  const pair=sample('context-ok')
  const h=new TrialHost(pair.initial)
  for(const s of pair.setup.slice(0,count))assert.equal(perform(h,s).status,'ok')
  return {h,pair}
}
test('J0 audit · bind evidence to the original address and source even after reloading',()=>{
  for(const rotation of ['recipient','revision','address']){
    const {h,pair}=loaded(3)
    const state=h.snapshot()
    const receipt=inEpoch(pair.setup[3])
    if(rotation==='recipient'){
      state.sources[0].to='z'
      receipt.request.audience=receipt.grant.audience=['z']
      receipt.request.body.recipient='z'
    }
    if(rotation==='revision'){
      state.sources[0].revision=receipt.request.expected.source=2
      state.sources[0].topic='changed'
    }
    if(rotation==='address')state.address=receipt.request.expected.address=2
    const after=TrialHost.resume(state,2)
    const out=onlyRead(after,receipt)
    assert.equal(out.status,'rejected',rotation)
    assert.ok(['binding','source'].includes(out.code))
    assert.equal(out.data,null)
  }
})
test('J0 audit · malformed operations cannot echo a payload into an error',()=>{
  const pair=sample('context-ok')
  pair.request.op={nested:'synthetic-marker'}
  const h=new TrialHost(pair.initial)
  assert.deepEqual(onlyRead(h,pair),{version:'1.0.0',op:null,status:'rejected',code:'shape',data:null})
})
test('J0 audit · require a boolean display grant',()=>{
  const pair=sample('page-ok')
  const h=new TrialHost(pair.initial)
  for(const display of [false,0,1,null,'false',{},[]]){
    pair.grant.display=display
    assert.equal(onlyRead(h,pair).status,'rejected')
  }
  pair.grant.display=true
  assert.equal(onlyRead(h,pair).data.facts[0].topic,'gathered')
})
test('J0 audit · bound output after filtering; private windows must not displace authorized ones',()=>{
  const pair=sample('context-ok')
  pair.request.body.materials=['u1']
  const window=pair.initial.windows[0]
  pair.initial.windows=Array.from({length:64},(_,i)=>({...window,ref:'w'+i,actor:i<32?'t':'q'}))
  const current=onlyRead(new TrialHost(pair.initial),pair)
  assert.equal(current.status,'ok')
  assert.equal(current.data.options.length,32)
  pair.initial.windows.at(-1).actor='t'
  const exceeded=onlyRead(new TrialHost(pair.initial),pair)
  assert.equal(exceeded.status,'unavailable')
  assert.equal(exceeded.code,'capacity')
  assert.equal(exceeded.data,null)
})
test('J0 audit · cannot issue an unrepresentable revision or consume a failed window',()=>{
  const pair=sample('attempt-ok')
  pair.request.expected.object=pair.initial.items[0].revision=Number.MAX_SAFE_INTEGER
  const h=new TrialHost(pair.initial)
  const result=onlyRead(h,pair)
  assert.equal(result.status,'unavailable')
  assert.equal(result.code,'capacity')
  assert.equal(result.data,null)
})
test('J0 audit · read at original time, withdraw, restart, deny replay, preserve independent witness',()=>{
  const {h,pair}=loaded()
  const before=structuredClone(pair)
  before.request.at--
  assert.deepEqual(onlyRead(h,before).data.observations,[])
  const hearing=onlyRead(h,pair).data.observations
  assert.deepEqual(hearing.map(x=>[x.ref,x.mode,x.at]),[['s1','heard',796]])
  hearing[0].topic='untrusted-mutation'
  assert.equal(onlyRead(h,pair).data.observations[0].topic,'gathered')
  const own=sample('page-ok')
  const ownResult=onlyRead(h,own)
  const retract=sample('source-retired').setup.at(-1)
  assert.equal(perform(h,retract).status,'ok')
  const after=TrialHost.resume(JSON.parse(JSON.stringify(h.snapshot())),2)
  assert.equal(onlyRead(after,pair).code,'scope')
  assert.deepEqual(onlyRead(after,inEpoch(pair)).data.observations,[])
  assert.deepEqual(onlyRead(after,inEpoch(own)),ownResult)
  for(const stale of pair.setup){
    const result=onlyRead(after,inEpoch(stale))
    assert.equal(result.status,'rejected')
    assert.equal(result.data,null)
  }
  assert.equal(onlyRead(after,inEpoch(retract)).data.stage,'withdrawn')
})
test('J0 audit · new epoch permits same decision, not another window or a revoked grant',()=>{
  const pair=sample('attempt-ok')
  const h=new TrialHost(pair.initial)
  const licensed=perform(h,pair)
  assert.equal(licensed.code,'licensed')
  const after=TrialHost.resume(JSON.parse(JSON.stringify(h.snapshot())),2)
  assert.equal(onlyRead(after,pair).code,'scope')
  const fresh=inEpoch(pair)
  assert.deepEqual(onlyRead(after,fresh),licensed)
  const denied=inEpoch(pair)
  denied.grant.materials=[]
  assert.equal(onlyRead(after,denied).status,'rejected')
  fresh.request.id='another'
  fresh.request.expected.object=licensed.data.revision
  assert.equal(onlyRead(after,fresh).code,'window')
})
test('J0 audit · skip revoked and unauthorized observations before evaluating capacity',()=>{
  const pair=sample('context-ok')
  pair.initial.observations=Array.from({length:257},(_,i)=>({
    observer:'q',at:i,phase:'observe',mode:'seen',topic:'hidden',ref:'other',precision:'minute'
  }))
  pair.initial.observations.push({observer:'t',at:796,phase:'observe',mode:'seen',topic:'allowed',ref:'o1',precision:'minute'})
  pair.request.body.materials=['o1']
  const visible=onlyRead(new TrialHost(pair.initial),pair)
  assert.deepEqual(visible.data.observations.map(x=>x.topic),['allowed'])
  pair.initial.observations=pair.initial.observations.slice(-1)
  assert.deepEqual(onlyRead(new TrialHost(pair.initial),pair),visible)
})
test('J0 audit · unrelated input does not invalidate an attempt; unknown is neither read nor a retry',()=>{
  const {h,pair}=loaded(2)
  const unknown=sample('delivery-unknown')
  const result=perform(h,unknown)
  assert.equal(result.status,'pending')
  const loan=sample('attempt-ok')
  assert.equal(perform(h,loan).status,'ok')
  assert.deepEqual(onlyRead(h,unknown),result)
  assert.deepEqual(onlyRead(h,pair).data.observations,[])
  const original=pair.setup[0]
  assert.equal(onlyRead(h,original).data.stage,'unknown')
  assert.equal(onlyRead(h,pair.setup[3]).status,'rejected')
  const changed=structuredClone(original)
  changed.request.id='retry'
  changed.request.body.delivery='new-id'
  assert.equal(onlyRead(h,changed).status,'rejected')
  assert.equal(h.snapshot().mail.length,1)
})
test('J0 audit · six operations reject independently altered bindings and malformed fields before changing any state',()=>{
  const mutations=[
    x=>x.request.scope.epoch++,x=>x.grant.scope.epoch++,
    x=>x.request.actor='other',x=>x.grant.actor='other',
    x=>x.grant.purpose='other',x=>x.grant.channel='other',
    x=>x.request.audience=['other'],x=>x.grant.audience=['other'],
    x=>x.request.scope.rules='old',x=>x.request.scope.policy='old',
    x=>x.request.scope.branch='old',x=>x.request.scope.book='old',
    x=>x.request.unused='not-a-field',x=>x.request.body.inject='not-a-field',
    x=>x.request.at=Number.MAX_SAFE_INTEGER+1
  ]
  for(const op of ['advance','input','context','attempt','delivery','page']){
    const ok=sample(op+'-ok')
    const h=new TrialHost(ok.initial)
    for(const s of ok.setup)perform(h,s)
    for(const mutate of mutations){
      const pair=structuredClone(ok)
      mutate(pair)
      const response=onlyRead(h,pair)
      assert.equal(response.status,'rejected',op+' '+String(mutate))
      assert.equal(response.data,null)
    }
  }
})
test('J0 audit · every individual case remains idempotent on immediate replay including unconfirmed and refused',()=>{
  for(const pair of vectors){
    const h=new TrialHost(pair.initial)
    for(const s of pair.setup)perform(h,s)
    const first=perform(h,pair)
    assert.deepEqual(onlyRead(h,pair),first,pair.id)
  }
})
