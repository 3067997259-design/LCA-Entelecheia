'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {createHash}=require('node:crypto')
const base=path.resolve(__dirname,'../..')
const dir=path.join(base,'contracts/v1')
const {TrialHost}=require('./host.cjs')
const {baseline}=require('./baseline.cjs')
const S=require('../e1/shop.js')
const B=require('../e1/blind.js')
const fixture=require('../../contracts/v1/synthetic.json')
const vectors=require('../../contracts/v1/vectors.json')
const digest=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex')

function run(v){
  const h=new TrialHost(v.initial)
  for(const {request,grant} of v.setup){
    const res=h.issue(grant,request)
    assert.ok(['ok','pending'].includes(res.status),v.id+' setup '+JSON.stringify(res))
  }
  const before=h.snapshot()
  const actual=h.issue(v.grant,v.request)
  const after=h.snapshot()
  assert.deepEqual(actual,v.expected,v.id)
  if(['rejected','unavailable'].includes(actual.status)||['page','context'].includes(actual.op)||
    v.id.endsWith('-repeat')||v.id==='replay-current')assert.deepEqual(before,after)
  if(v.id==='delivery-duplicate-stage'){
    assert.deepEqual(before.events,after.events)
    assert.deepEqual(before.observations,after.observations)
  }
  return {id:v.id,actual,delta:{events:after.events.length-before.events.length,observations:after.observations.length-before.observations.length,used:after.used.length-before.used.length}}
}
for(const v of vectors)test('J0 · '+v.id,()=>run(v))
test('released bytes, independent examples and schema generator',()=>{
  const manifest=require('../../contracts/v1/manifest.json')
  assert.equal(manifest.status,'released')
  assert.equal(manifest.version,'1.0.0')
  assert.equal(manifest.vectors,vectors.length)
  assert.deepEqual(Object.keys(manifest.files).sort(),fs.readdirSync(dir).filter(k=>k!=='manifest.json').sort())
  for(const [name,hash] of Object.entries(manifest.files))assert.equal(digest(path.join(dir,name)),hash)
  assert.deepEqual(vectors,require('../../tools/public-vectors.cjs')())
  for(const [name,spec] of Object.entries(require('../../tools/wire-schema.cjs')))assert.deepEqual(require(path.join(dir,name+'.schema.json')),spec)
})
test('unchanged baseline and paired offline export',async()=>{
  assert.equal(digest(path.join(base,fixture.blind.file)),fixture.blind.sha256)
  assert.equal((await baseline()).runs.length,2)
})
test('C1–C4 · alias fixture grounded in original rules, unrelated clock preserves recent',()=>{
  const c=fixture.C1
  for(const refuse of [false,true]){
    const j=S.open({...c.config,...(refuse?{policy:'refuse'}:{})},c.branch)
    for(const a of c.actions){
      B.turn(j,fixture.blind.seed).submit(a)
      if(j.state().pending)S.next(j)
    }
    if(refuse){
      assert.equal(j.state().grants.length,0)
      assert.equal(j.state().items.i1.on,'hand')
      assert.equal(j.entries()[1].effect.reason,c.mirror.reason)
      continue
    }
    assert.deepEqual(j.entries().map(r=>r.effect.reason),c.expect.reasons)
    const s=j.state()
    assert.equal(S.load(s,'i5'),c.expect.load)
    assert.equal(S.load(s,'i5')+s.items.i2.weight,c.expect.proposed)
    assert.equal(s.items.i5.limit,c.expect.limit)
    assert.equal(s.items.i2.on,'hand')
    j.do('clock',{op:'advance'})
    const a=j.state()
    assert.deepEqual([a.items.i1.wet,a.items.i2.wet],c.C4.wet)
    assert.equal(a.shopWork,c.C4.work)
    assert.deepEqual(a.recent,s.recent)
  }
})
test('full committed snapshot survives reload and rejects stale caller',()=>{
  for(const op of ['attempt','delivery','advance','input']){
    const v=vectors.find(x=>x.id===op+'-repeat'), h=new TrialHost(v.initial)
    for(const x of v.setup)h.issue(x.grant,x.request)
    const cold=TrialHost.resume(JSON.parse(JSON.stringify(h.snapshot())),2)
    const before=cold.snapshot()
    assert.equal(cold.issue(v.grant,v.request).code,'scope')
    const scope={...v.request.scope,epoch:2}
    assert.deepEqual(cold.issue({...v.grant,scope},{...v.request,scope}),v.expected)
    assert.deepEqual(cold.snapshot(),before)
  }
})
test('boundaries do not consume another window or inject text',()=>{
  const v=vectors.find(x=>x.id==='attempt-ok')
  for(const extra of [{actor:'t'},{audience:['q']},{body:{...v.request.body,approved:true}},{id:''},{until:-1}]){
    const h=new TrialHost(v.initial),s=h.snapshot()
    assert.equal(h.issue(v.grant,{...v.request,...extra}).status,'rejected')
    assert.deepEqual(h.snapshot(),s)
  }
  const a=vectors.find(x=>x.id==='advance-ok')
  const h=new TrialHost(a.initial)
  assert.deepEqual(h.issue(a.grant,{...a.request,until:803,body:{...a.request.body,to:803}}).data,{settled:800,next:800,remaining:{from:800,to:803}})
})
module.exports={run}
