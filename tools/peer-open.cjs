'use strict'
// Only the peer's published handoff. Never load or execute host application code.
const fs=require('node:fs'),assert=require('node:assert/strict')
const {sha}=require('./snapshot/recover.cjs')
const {archive}=require('./run22.cjs')
const {certify}=require('../prototype/e2/blind/validation/facts.cjs')
const {measure}=require('../prototype/e2/blind/measure/read.cjs')
const source='D:/lca-entelecheia-host/docs/handoff/host-open-2.json'
const raw=fs.readFileSync(source),peer=JSON.parse(raw)
const folder='evidence/e22/open-2/'
const valueHash=value=>sha(Buffer.from(JSON.stringify(value)))
const ids=Object.fromEntries(['evidence.json.gz','cases.json'].map(name=>[name,sha(fs.readFileSync(folder+name))]))
assert.equal(peer.version,'open-2')
assert.deepEqual(ids,peer.ids)
const {rows}=require('../evidence/e22/open-2/cases.json')
const objects=archive(folder+'evidence.json.gz')
const counters={cases:rows.length,base:0,eyes:0,facts:0,actions:0,releases:0,overlay:0,restart:0}
let attempts=0,used=0
for(const x of rows){
  const trace=objects[x.trace]
  assert.equal(valueHash(trace.book),x.input)
  assert.equal(valueHash(trace),x.trace)
  if(x.change!=='none'){
    const base=rows.find(r=>r.domain===x.domain&&r.kind===x.kind&&r.seed===x.seed&&r.change==='none')
    assert.equal(x.comparison,base.comparison)
    counters.overlay++
    continue
  }
  const proof=certify(trace)
  counters.base++
  counters.eyes+=Object.keys(trace.views).length
  counters.facts+=Object.values(trace.views).reduce((n,v)=>n+v.observations.length,0)
  counters.actions+=proof.opportunities
  counters.releases+=trace.events.filter(e=>e.action.op==='release').length
  const windows=trace.events.flatMap(e=>e.audit?.windows??[])
  attempts+=windows.filter(w=>w.attempt!==null).length
  used+=windows.filter(w=>w.outcome==='used').length
  assert.equal(x.runs.find(r=>r.name==='restart').id,x.trace)
  counters.restart++
}
assert.deepEqual(counters,peer.counters)
assert.deepEqual(peer.selections.map(x=>x.id),['hydrology-17-none-ordinary','hydrology-17-none-delete'])
const selections=peer.selections.map(x=>{
  const r=rows.find(y=>y.id===x.id)
  const t=objects[r.trace]
  const who='r3',at=4
  const fact=t.views[who].observations.find(o=>o.at===at&&o.topic==='using')
  const actual={id:r.id,input:r.input,trace:r.trace,witness:who,...fact}
  assert.deepEqual(actual,x)
  const seen=measure(t,{kind:'saw',at,who,mode:'seen',topic:'using',subject:x.subject})
  const taken=measure(t,{kind:'link',at,relation:'uses',from:who,to:x.subject})
  assert.ok(seen.value&&taken.value)
  assert.deepEqual(seen.seq,taken.seq)
  const event=t.events[taken.seq.at(-1)-2]
  assert.equal(event.id,x.ref)
  const w=event.audit.windows.find(d=>d.subject===who)
  assert.equal(w.outcome,'used')
  assert.equal(w.attempt,x.subject)
  return {...actual,available:w.available,proof:seen.seq}
})
assert.deepEqual(selections.map(x=>x.subject),['s3','s2'])
assert.deepEqual(fs.readFileSync(source),raw)
console.log(JSON.stringify({version:'open-2',hostReceipt:sha(raw),ids,counters,attempts,used,selections,
  firstDifference:null,scope:'Synthetic archive and handoff only. actions counts opportunities. No live host run or J3.'},null,2))
