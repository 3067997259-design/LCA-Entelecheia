'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {known,setup}=require('../../blind/known.cjs')
const {certify}=require('../../blind/validation/facts.cjs')
const {flowers,fishing}=require('../../content/local.cjs')
const {spring}=require('../../content/paper.cjs')
const {run}=require('./runtime.cjs')
const eq=assert.deepEqual

test('B runtime · original five known input programs certify, including interrupted segments',()=>{
  for(const sample of known()){
    const s=sample.setup,copy=structuredClone(s)
    const trace=run(s,17)
    eq(s,copy)
    eq(trace,JSON.parse(JSON.stringify(trace)))
    eq([trace.book.start,trace.now],[s.start,s.until])
    eq(trace.receipts.map(x=>x.id),s.inputs.map(x=>x.id))
    certify(trace)
    const cuts=[...new Set([s.start,...s.inputs.map(d=>d.at),s.until])].sort((a,b)=>a-b)
    eq(run(s,17,{restart:cuts}),trace)
    assert.ok(!Object.hasOwn(trace,'control')&&!Object.hasOwn(trace,'fixed'))
  }
})
test('B runtime · joint and survey use the same settlement boundary as other interventions',()=>{
  const s=known().find(x=>x.id==='crossing').setup
  s.cells[0].trigger='action'
  s.inputs=[{id:'look',kind:'survey',at:1,actor:'builder',unit:'span'}]
  const a=run(s,17)
  eq(a.receipts[0].result.code,'found')
  certify(a)
  const paper=known().find(x=>x.id==='S1').setup
  paper.inputs=[{id:'touch',at:0,kind:'joint',item:'board',
    parties:[{actor:'artist',id:'one'},{actor:'owner',id:'two'}]}]
  const b=run(paper,17)
  eq(b.receipts[0].result.code,'shared-contact')
  certify(b)
})
test('B runtime · remove a participant, retain a now impossible proposal, never award a missing site',()=>{
  const b=setup(flowers(),12),before=run(b,17)
  const no=structuredClone(b)
  no.entities=no.entities.filter(e=>e.id!=='worker')
  no.links=no.links.filter(l=>l.from!=='worker'&&l.to!=='worker')
  no.entities.find(e=>e.id==='covered').v.active=false
  const fixed=run(no,17,{fixed:before.requests})
  const jobs=fixed.events.flatMap(e=>e.audit?.windows||[])
  assert.ok(jobs.length&&jobs.every(w=>w.mode==='fixed'&&w.subject==='vendor'&&w.outcome==='blocked'))
  eq(fixed.requests,before.requests.filter(r=>r.subject!=='worker'))
  certify(fixed)
})
test('B runtime · empty replay does not silently switch to free choice',()=>{
  const result=run(setup(fishing(),12),17,{fixed:[]})
  const jobs=result.events.flatMap(e=>e.audit?.windows||[])
  assert.ok(jobs.length&&jobs.every(w=>w.mode==='fixed'&&w.outcome==='technical'&&w.failure==='unpaired'))
  certify(result)
})
test('B runtime · no scoring fields, executable variations, hidden callbacks or order repair',()=>{
  const s=setup(flowers(),12)
  for(const bad of [{fixed:[{subject:'worker',ordinal:1,attempt:null,answer:true}]},
    {fixed:[{subject:'worker',ordinal:1,attempt:null},{subject:'worker',ordinal:1,attempt:null}]},
    {restart:[2,1]},{restart:[13]},{strategy:'unknown'},{control:{}},{notes:'yes'}])
    assert.throws(()=>run(s,17,bad))
  assert.throws(()=>run({...s,criteria:[]},17))
  assert.throws(()=>run({...s,until:Infinity},17))
  assert.throws(()=>run(s,12345))
  const invalid=setup(spring(),810,[{at:800,id:'later',actor:'q',kind:'attempt',action:{op:'observe',item:'bend'}},
    {at:792,id:'early',actor:'q',kind:'attempt',action:{op:'observe',item:'bend'}}])
  assert.throws(()=>run(invalid,17))
})
