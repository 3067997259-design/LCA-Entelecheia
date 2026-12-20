'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {known}=require('../../blind/known.cjs')
const {register,plan,digest}=require('./design.cjs')
const {review}=require('./review.cjs')
const truth=require('./truth.cjs')
const {payload,isolated}=require('./runner.cjs')
const old=fs.readFileSync(path.resolve(__dirname,'../../../../evidence/e22-extension/B/legacy/observed.txt'),'utf8')
const eq=assert.deepEqual
test('B registration · candidate is never silently assigned during source registration',()=>{
  const r=register()
  const h=r.studies.find(s=>s.family==='duration')
  const d=h.fields.fields.find(f=>f.path==='entity/r2/v/duration')
  eq(d.source,'A1-candidate')
  eq(d.domain,[1,2,3])
  assert.ok(!Object.hasOwn(d,'value'))
  eq(h.fields.counts,{'A1-candidate':1,'A1-explicit':112,'role-expansion':10,'service-expansion':4})
  const trial=r.trials.find(t=>t.family==='duration'&&t.seed===17&&t.fields[d.path]===1)
  const book=r.setups[trial.source],cut=r.setups[trial.intervention]
  eq(cut.entities,book.entities.filter(e=>e.id!=='channel'))
  eq(cut.links,book.links.filter(e=>e.from!=='channel'&&e.to!=='channel'))
  eq(book.entities.find(e=>e.id==='r2').v.duration,1)
  const start=register()
  book.entities[0].id='damage-copy'
  eq(register(),start)
})
test('B registration · public stable identity, per-individual anchor and no implicit replication',()=>{
  const p=register()
  eq(p.budgets.perPhase,{free:90,sameCause:90,acrossValues:54})
  eq([p.trials.length,p.slots.length,p.budgets.freeUnique],[45,234,60])
  eq(p.studies.every(s=>s.grid.exhaustive),true)
  eq(Object.values(p.setups).every(s=>s.entities.every(e=>!Object.hasOwn(e,'label'))),true)
  for(const a of p.trials){
    eq(a.key,digest({family:a.family,seed:a.seed,fields:a.fields}))
    const b=p.trials.find(x=>x.key===a.anchor)
    eq(b.family,a.family)
    eq(b.seed,a.seed)
    eq(b.fields,plan.families.find(f=>f.id===a.family).baseline)
    for(const [arm,key] of Object.entries(a.slots)){
      const slot=p.slots.find(s=>s.slot===key)
      eq(key,digest({key:a.key,arm}))
      if(arm==='held'||arm==='fixed')eq(slot.forced,a.slots.base)
      if(arm==='anchorBase')eq(slot.forced,b.slots.base)
      if(arm==='anchorCut')eq(slot.forced,b.slots.cut)
    }
  }
  const h=truth.legacy(old)
  eq(h.size,18)
  assert.throws(()=>truth.legacy(old.trim()+'\n'+old.split(/\r?\n/)[0]),/legacy-repeat/)
  assert.throws(()=>truth.legacy(old.split(/\r?\n/).slice(1).join('\n')),/legacy-size/)
})
test('B admission · restricted old S1 child, reject hidden scoring and detect tampered observation or application',()=>{
  // Use only the already published S1. No new matrix draw takes place.
  const s=known().find(x=>x.id==='S1').setup
  const r=isolated(payload(s,17))
  eq(r.status,'ok')
  eq(truth.trace(r.trace,s,17).through,s.until)
  for(const mutate of [t=>t.views.artist.observations.pop(),
    t=>t.requests.push({subject:'artist',ordinal:1,attempt:'stand'}),
    t=>t.receipts[1].result.status='blocked',t=>t.book.seed=43]){
    const copy=structuredClone(r.trace)
    mutate(copy)
    assert.throws(()=>truth.trace(copy,s,17))
  }
  const blocked=isolated(JSON.stringify({setup:s,seed:17,expected:true}))
  eq([blocked.status,blocked.reason],['error','shape'])
  eq(isolated('x'.repeat(65537)).status,'budget')
})
test('B failures · no slots, an interrupted trail and an error never produce a stable finding',()=>{
  const p=register(),slots={}
  for(const [i,status] of ['error','pending','budget'].entries())
    slots[p.slots[i].slot]={status,reason:'calibration-only'}
  const r=review(p,{slots,traces:{}},old)
  eq(r.summary.accepted,false)
  eq(r.summary.slots,{error:1,pending:1,budget:1,interrupted:231})
  eq(r.summary.legacyMatches,0)
  eq(r.rows.length,45)
  eq(r.contrasts.length,267)
  eq(r.studies.every(study=>study.undetermined.length===study.checks.length),true)
  assert.throws(()=>review(p,{slots:{extra:{}},traces:{}},old),/unexpected-slot/)
  assert.throws(()=>review(p,{slots:{},traces:{stale:{}}},old),/unexpected-trace/)
})

test('B controls · reject lost assumption owner and misclassified A1 duration before any execution',()=>{
  const f=plan.families.find(x=>x.id==='contest')
  const previous=structuredClone(f)
  try{
    f.domain[0].path='entity/r1/v/duration'
    f.baseline={'entity/r1/v/duration':1}
    assert.throws(()=>register(),/field-owner/)
  }finally{Object.assign(f,previous)}
  const a1=require('../../../../evidence/e22-extension/A/v1/hydro.json')
  const answer=a1.fields.find(x=>x.path==='entity/r2/v/duration')
  const original=structuredClone(answer)
  try{
    answer.source='explicit'
    answer.value=3
    assert.throws(()=>register(),/assumption-mislabeled/)
  }finally{Object.assign(answer,original)}
  eq(register().studies.find(x=>x.family==='duration').fields.controls.map(x=>x.value),['channel',false])
})
