'use strict'
// Negative control using only the original World and old unconstrained local
// utility. The result is a missing capability, not a regression in the old task.
const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')
const assert = require('node:assert/strict')
const {World} = require('../../engine.cjs')
const {compile} = require('../../blind/program.cjs')
const {certify} = require('../../blind/validation/facts.cjs')
const {identity} = require('../../rules/expansion.cjs')
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const bytes=name=>fs.readFileSync(path.join(__dirname,name))
function source(batch) {
  assert.ok(['D','E'].includes(batch))
  const lock=bytes('plan.sha256').toString().trim()
  assert.equal(lock,'95237f332692ef8f31a13eb54ad65ddf386736ac5a5763ef7194a6c183d63c31')
  const spec=bytes('plan.json')
  assert.equal(sha(spec),lock)
  const plan=JSON.parse(spec)
  const raw=bytes('public/'+batch+'.json')
  assert.equal(sha(raw),plan.publicSha256[batch])
  assert.equal(sha(bytes('../../engine.cjs')),plan.base.worldSha256)
  assert.equal(sha(bytes('../../policy/local.cjs')),plan.base.choiceSha256)
  assert.equal(process.version,plan.runtime)
  return {lock,plan,setup:JSON.parse(raw)}
}
function baseline(batch){
  const {lock,plan,setup}=source(batch)
  const {life,...base}=setup
  const records=[]
  for(const seed of plan.seeds){
    const {book,until,inputs}=compile(base,seed)
    assert.equal(inputs.length,0)
    const w=new World(book)
    w.advance(until,{limit:plan.limits.events})
    assert.equal(w.settled,until)
    const views=Object.fromEntries(book.entities.filter(e=>e.caps.includes('person')).map(e=>[e.id,w.view(e.id)]))
    const trace={book,events:w.events(),now:w.now,next:w.next,tasks:w.tasks(),views}
    const proof=certify(trace)
    const attempts=trace.events.filter(e=>life.actors.some(a=>a.id===e.actor))
    const open=trace.events.flatMap(e=>(e.audit?.windows??[]).map(a=>[e.at,a.subject,a.ordinal,a.attempt,a.outcome]))
    const target=batch==='D'?'protective physical response':'newly materialized station'
    const actual=batch==='D'?attempts.length>0:!!w.entity(identity(book.cells[0]))
    const witness={target,expected:true,actual,matched:actual===true}
    const first=trace.events.find(e=>e.changes.some(([k,b,a])=>k==='e:i1'&&a.v.water>b.v.water))
    records.push({seed,proof,worldDigest:sha(JSON.stringify(trace)),witness,firstPressure:first?.seq??null,
      itemWater:w.entity('i1').v.water,receiverWater:w.entity('m2').v.water,actions:attempts.map(e=>e.id),open})
    assert.equal(actual,false,'old selector unexpectedly meets new requirement')
  }
  return {batch,lock,source:plan.publicSha256[batch],version:'before-care/1',strategy:plan.base.choice,
    runtime:process.version,externalCalls:0,records}
}
module.exports={baseline,source,sha}
if(require.main===module)console.log(JSON.stringify(baseline(process.argv[2]),null,2))
