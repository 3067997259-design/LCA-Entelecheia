'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {run}=require('./runtime.cjs')
const {verify}=require('./verify.cjs')
const {source,baseline,sha}=require('./pre.cjs')
const {observe}=require('./lifecycle-e.cjs')
const {grid,variant}=require('./variants-e.cjs')
const {proveReadPath,actualLoss,sensitivityChecks}=require('./checks-e.cjs')
const correction=require('../../../../evidence/e22-extension/E/1/restart-correction.json')
const previous=require('../../../../evidence/e22-extension/E/1/before.json')
const isolated=require('../../../../evidence/e22-extension/E/1/isolated-first.json')
const {plan}=source('E')
function visit(name,value=1,options={},seed=17){
  const {setup,options:controls}=variant(name,options.fixed,value)
  options={...controls,...options}
  const trace=run(setup,seed,options)
  const proof=verify(setup,seed,trace,options)
  return {name,value,seed,setup,options,trace,proof,note:observe(trace)}
}

test('E registration retains an old chooser failure and independent source runs',()=>{
  assert.deepEqual(baseline('E'),previous)
  assert.equal(plan.E.slots,plan.seeds.length*(plan.E.isolatedFirst.length+
    plan.E.values.length*plan.E.grid.length+plan.E.other.length))
  assert.deepEqual(grid().map(x=>x.fields[plan.E.path]),[0,1,2])
  for(const seed of plan.seeds){
    for(const name of plan.E.isolatedFirst){
      const {note,trace}=visit(name,1,{},seed)
      const receipt=isolated.find(r=>r.seed===seed&&r.kind===name)
      assert.equal(receipt.digest,sha(JSON.stringify(trace)))
      assert.equal(note.contact,null)
      assert.equal(note.space.birth,null)
      if(name==='supply-a-only'){
        assert.equal(note.ids.visitor,null)
        assert.equal(note.ids.feed,null)
        assert.equal(note.basin,2)
        assert.ok(note.item.loan.returned)
      }else{
        assert.equal(note.ids.article,null)
        assert.equal(note.ids.stock,null)
        assert.equal(note.basin,1)
        assert.ok(note.usage.length&&note.usage.every(x=>x.held==='s1'))
      }
    }
  }
})

test('E physical contact reads a real predecessor, no predated space or overwritten identity',()=>{
  const {note:n,trace:t,proof}=visit('joint')
  assert.equal(n.classification,'post-exit-effect')
  assert.ok(t.choices.every(c=>c.mode==='free'))
  assert.strictEqual(t.receipts.length,0)
  assert.deepEqual(n.versions.map(x=>[x.at,x.value,x.wrote,x.previous]),
    [[2,2,'i1',1],[3,1,'m2',1],[7,2,'m2',9],[8,3,'m2',27]])
  assert.equal(n.contact.seq,27)
  assert.equal(n.space.birth.seq,32)
  assert.ok(!t.book.entities.some(e=>e.id===n.ids.site))
  assert.deepEqual(n.space.attempts.map(e=>[e.at,e.result]),[[4,'threshold'],[8,'found']])
  assert.equal(proof.facts.uses,17)
  assert.equal(n.item.loan.grant,22)
  assert.equal(n.item.loan.occupied[0].seq,26)
  assert.equal(n.item.loan.released[0].seq,34)
  assert.equal(n.item.loan.returned,39)
  assert.equal(n.lifecycle.lastWindow.at,11)
  assert.equal(n.lifecycle.release.at,12)
  assert.equal(n.lifecycle.end.at,12)
  assert.deepEqual(t.tasks,[])
  assert.deepEqual(t.openObligations,[])
  assert.equal(n.item.holder,'r1')
  assert.equal(n.item.finalWater,0)
  assert.deepEqual(n.observed,{r1:{article:1,moisture:1,station:8},
    r2:{article:2,moisture:null,station:8},r3:{article:2,moisture:null,station:8}})
  assert.deepEqual(n.siteUses,[8,11,14,17])
  assert.deepEqual(n.legacyUses,[14,17])
  assert.equal(n.space.usageAtEnd,0)
  assert.ok(n.usage.slice(2).every(row=>row.held===n.ids.site&&row.available.includes('s1')))
})

test('E removing either input prevents later use even with the same held requests',()=>{
  const {note:n,trace:t}=visit('joint')
  for(const side of ['a','b']){
    const free=visit('without-'+side)
    const fixed=visit('fixed-without-'+side,1,{fixed:t.requests})
    assert.equal(free.note.contact,null)
    assert.deepEqual(actualLoss(n,free.note),[14,17])
    assert.deepEqual(free.note.usage.map(x=>x.held),Array(6).fill('s1'))
    assert.deepEqual(fixed.trace.requests,t.requests)
    assert.deepEqual(fixed.trace.unavailable,[])
    assert.equal(fixed.note.space.birth,null)
    assert.deepEqual(fixed.note.usage.filter(x=>x.outcome==='blocked').map(x=>x.at),[8,11,14,17])
    assert.ok(fixed.note.usage.slice(2).every(c=>c.attempt===n.ids.site&&c.held===null))
    assert.equal(fixed.trace.technical,0)
  }
})

test('E calm, unused, failed answer and old chooser retain distinct evidence',()=>{
  const calm=visit('calm'),unused=visit('unused'),fault=visit('fault'),old=visit('old')
  assert.equal(calm.note.classification,'autonomous-calm')
  assert.equal(calm.note.item.finalWater,2)
  assert.ok(calm.trace.choices.every(c=>c.mode==='free'&&c.outcome==='used'))
  assert.equal(unused.note.classification,'contact-without-later-use')
  assert.equal(unused.note.space.birth.at,8)
  assert.ok(unused.note.usage.every(x=>x.attempt===null&&x.held===null&&x.outcome==='wait'))
  assert.equal(fault.note.classification,'technical')
  assert.equal(fault.trace.choices.filter(c=>c.kind==='technical').length,1)
  assert.equal(fault.trace.events.filter(e=>e.action.op==='borrow').length,1)
  assert.equal(fault.trace.events.filter(e=>e.action.op==='answer').length,0)
  assert.deepEqual(fault.trace.obligations,[])
  assert.equal(old.proof.physicalAttempts,0)
  assert.equal(old.note.space.birth,null)
  for(const record of [calm,unused,fault,old])assert.equal(record.trace.choices.length,26)
})

test('E initial revision keeps the original storage order, later versions remain exact',()=>{
  const {setup,trace,options,proof}=visit('restart')
  const base=visit('joint').trace
  assert.deepEqual({...trace,checkpoints:[]},base)
  assert.deepEqual(proof,correction.after.report)
  assert.deepEqual(trace.checkpoints.map(({before:b})=>({at:b.at,digest:b.tasks})),correction.after.stored)
  assert.notEqual(correction.before.recomputed[0].expected,correction.after.stored[0].digest)
  for(const index of [0,1,2,3]){
    const damaged=structuredClone(trace)
    const hash=correction.before.recomputed[(index+1)%4].expected
    damaged.checkpoints[index].before.tasks=hash
    damaged.checkpoints[index].after.tasks=hash
    assert.throws(()=>verify(setup,17,damaged,options),/review\/boundary-tasks/)
  }
  const provisional=visit('joint',1,{restart:[4,6,8,9,12,14]})
  assert.deepEqual({...provisional.trace,checkpoints:[]},base)
  const loans=provisional.trace.checkpoints.map(c=>c.before.obligations[0])
  assert.equal(loans[0],undefined)
  assert.equal(loans[1].occupied[0].item,'i1')
  assert.equal(loans[1].released.length,0)
  assert.equal(loans[2].released[0].item,'i1')
  assert.ok(!loans[2].returned)
  assert.ok(loans[3].returned)
  assert.ok(loans.slice(3).every(x=>x.returned===loans[3].returned))
})

test('E rejects invented observations, shifted rights, a broken stock version and hidden act',()=>{
  const {setup,trace,options,note}=visit('joint')
  for(const change of [
    t=>{t.views.r3.observations.find(o=>o.subject===note.ids.site).at=1},
    t=>{t.obligations[0].returned=t.obligations[0].grant},
    t=>{t.events.find(e=>e.seq===30).reads.find(([k])=>k==='e:m2')[1]=9},
    t=>{t.choices.find(c=>c.subject==='r3').observations.push(t.choices[0].observations[0])},
    t=>{t.choices.find(c=>c.subject==='r3'&&c.at===14).attempt='s1'},
    t=>{t.goals[0].expires.ordinal++}
  ]){
    const damaged=structuredClone(trace)
    change(damaged)
    assert.throws(()=>verify(setup,17,damaged,options))
  }
  const unseen=structuredClone(trace)
  unseen.views.r3.observations=unseen.views.r3.observations.filter(o=>o.topic!=='using')
  assert.throws(()=>observe(unseen),/review\/use-evidence/)
})

test('E stocked-value effect requires the actual read at 3 and a full path to the later use',()=>{
  const rows=[]
  const {E}=plan
  for(const v of E.values){
    const base=visit('joint',v)
    rows.push(base)
    for(const side of ['a','b'])rows.push(visit('without-'+side,v),
      visit('fixed-without-'+side,v,{fixed:base.trace.requests}))
  }
  const data=sensitivityChecks(rows,E.path,[17],E.values)
  assert.deepEqual(data.matrix.affectedChecks,['emergence','postExit'])
  assert.equal(data.matrix.results.recovered.classification,'stable')
  assert.equal(data.matrix.results.postExit.classification,'conditional')
  assert.deepEqual(data.comparisons.map(c=>c.allLaterValidated),[true,true,null])
  const first=data.comparisons[0]
  assert.equal(first.firstRecord.at,2)
  assert.equal(first.firstRead.at,3)
  assert.equal(first.first.uses,8)
  assert.equal(first.certifiedPath.at,14)
  assert.deepEqual(first.certifiedPath.via.map(x=>x.version),[1,9,27,30,32])
  const witness=rows.find(x=>x.value===1&&x.name==='joint')
  for(const relation of first.certifiedPath.via){
    const copy=structuredClone(first.certifiedPath)
    copy.via.find(x=>x.seq===relation.seq).version++
    assert.equal(proveReadPath(copy,witness.trace),false)
  }
  assert.equal(data.comparisons[2].first.transfer,3)
  assert.equal(data.comparisons[2].first.uses,null)
  assert.equal(data.comparisons[2].changedUse,false)
})

test('C public activity and anonymous reference both use the same E executor and reviewer',()=>{
  const receipt=require('./compiled-e.cjs').bridge()
  assert.deepEqual(receipt,require('../../../../evidence/e22-extension/E/1/compiled.json'))
  assert.equal(receipt.pairs,6)
  assert.equal(receipt.executions,12)
  assert.ok(receipt.rows.every(x=>x.structured.result===x.compiled.result))
})
