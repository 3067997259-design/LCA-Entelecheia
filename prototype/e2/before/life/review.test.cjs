'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {run}=require('./runtime.cjs')
const {sha}=require('./pre.cjs')
const {verify}=require('./verify.cjs')
const {observe}=require('./lifecycle-e.cjs')
const {rights}=require('./audit-views.cjs')
const {makeD,makeE,usedRows,contrast,plan}=require('./review-cases.cjs')
const {replay}=require('../../review/ledger.cjs')
const old=require('../../../../evidence/e22-extension/D/review/before.json')
const digest=t=>sha(JSON.stringify(t))

test('D review · two borrowings of space on one support remain distinct until the last removal',()=>{
  for(const seed of plan.seeds)for(const name of ['two-in-use','two-partially-cleared','two-empty']){
    const {setup,options}=makeD(name)
    const t=run(setup,seed,options)
    const checked=verify(setup,seed,t,options)
    assert.equal(checked.open,1)
    const q=t.openObligations[0]
    const active=replay(t).links('on',null,q.item).map(x=>x.from)
    assert.deepEqual(active.sort(),q.occupied.filter(x=>!q.released.some(y=>x.item===y.item)).map(x=>x.item).sort())
    assert.equal(q.phase,active.length?'in-use':'clear')
    assert.equal(q.returned,null)
    assert.equal(q.occupied.length,2)
    const prior=old.rows.find(x=>x.seed===seed&&x.name===name)
    const former=structuredClone(t)
    const partial=r=>{if(r.occupied.length===2&&r.released.length===1)r.phase='clear'}
    for(const c of former.checkpoints){
      for(const side of [c.before,c.after])for(const l of side.obligations)partial(l)
    }
    for(const l of [...former.obligations,...former.openObligations])partial(l)
    // Reinstating only the old phase must exactly recover the historical
    // trace. It cannot excuse a policy, action, clock or perception change.
    assert.equal(digest(former),prior.trace)
    if(t.now>=10)assert.throws(()=>verify(setup,seed,former,options),/review\/boundary-obligations/)
    if(t.now===10){
      const forged=structuredClone(t)
      forged.obligations[0].phase='clear'
      forged.openObligations[0].phase='clear'
      assert.throws(()=>verify(setup,seed,forged,options),/review\/obligations/)
    }
  }
})
test('D review · confirmation of opening rights is not new debt, actual new grants still need writes',()=>{
  for(const name of ['standing','standing-and-requested','requested']){
    const {setup,options}=makeD(name)
    const t=run(setup,17,options)
    verify(setup,17,t,options)
    assert.deepEqual(rights(t.events,setup.links),t.obligations)
    const answer=t.events.find(e=>e.result.code==='lent')
    assert.equal(!!answer,name!=='standing')
    assert.equal(t.obligations.length,name==='requested'?1:0)
    if(name==='standing-and-requested'){
      assert.equal(answer.changes.some(([k])=>k.startsWith('r:permit:')),false)
      assert.throws(()=>rights(t.events,[]),/review\/reaffirmed-permission/)
      const falseDebt=structuredClone(t)
      falseDebt.obligations=[{item:'f2',to:'r1',grant:answer.seq}]
      assert.throws(()=>verify(setup,17,falseDebt,options),/review\/obligations/)
    }else if(name==='requested'){
      const broken=structuredClone(t.events)
      const row=broken.find(e=>e.result.code==='lent')
      row.changes=row.changes.filter(([k])=>!k.startsWith('r:permit:'))
      assert.throws(()=>rights(broken,setup.links),/review\/missing-grant/)
    }
  }
})
test('E review · concurrent inlets are checked as individual movements and a joint settled change',()=>{
  for(const period of [7,8]){
    const {setup}=makeE({period,initial:0},'joint')
    const t=run(setup,17)
    verify(setup,17,t)
    const note=observe(t)
    const batch=t.events.find(e=>e.at===period&&e.action.op==='resolve')
    assert.equal(note.contact.seq,batch.seq)
    assert.equal(note.basin,3)
    assert.equal(batch.audit.streams.filter(x=>x.result.amount===1).length,2)
    for(const stream of batch.audit.streams){
      const damaged=structuredClone(t)
      const changed=damaged.events.find(x=>x.seq===batch.seq).audit.streams.find(x=>x.subject===stream.subject)
      changed.changes.find(([id])=>id==='m2')[2]++
      assert.throws(()=>observe(damaged),/review\/net-stock/)
      assert.throws(()=>verify(setup,17,damaged))
    }
  }
})
test('E review · late inlets meet the retained earlier stock, before the new opportunity',()=>{
  for(const period of [9,10]){
    const {setup}=makeE({period,initial:0},'joint')
    const t=run(setup,17)
    verify(setup,17,t)
    const n=observe(t)
    assert.equal(n.contact.at,period)
    const wake=t.events[n.contact.seq-2].changes.find(([k])=>k==='p:emerge:u1')
    assert.equal(wake[1].due,null)
    assert.equal(wake[2].due,period+1)
    assert.equal(n.space.birth.at,wake[2].due)
    assert.deepEqual(n.siteUses,[11,14,17])
    assert.ok(n.contact.seq<n.space.birth.seq)
    assert.ok(n.contribution.at(-1).seq<n.contact.seq)
  }
})
test('E review · a real use is not evidence for both causes when opening stock was enough',()=>{
  for(const initial of [0,1,2,3]){
    const arms=new Map()
    let requests
    for(const arm of plan.E.arms){
      const {setup,options}=makeE({initial,period:3},arm,requests)
      const t=run(setup,17,options)
      verify(setup,17,t,options)
      if(arm==='joint'){
        requests=t.requests
        const note=observe(t)
        assert.deepEqual(note.legacyUses,[14,17])
        assert.equal(note.space.birth.at,[8,8,4,1][initial])
        assert.equal(note.classification==='pre-existing-opportunity',initial>=2)
      }
      arms.set(arm,{ledger:usedRows(t)})
    }
    const actual=contrast(arms)
    assert.equal(actual.changes.a.necessary,initial<2)
    assert.equal(actual.changes.b.necessary,initial===0)
    assert.equal(actual.both,initial===0)
  }
})
