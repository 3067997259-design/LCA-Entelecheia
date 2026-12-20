'use strict'
// Separate C bridge. The structured study never reads text, compiler receipts,
// answers or the bridge's outputs. Only the public controlled example is used.
const assert=require('node:assert/strict')
const {source,sha}=require('./pre.cjs')
const {variant}=require('./variants-e.cjs')
const {run}=require('./runtime.cjs')
const {verify}=require('./verify.cjs')
const {observe}=require('./lifecycle-e.cjs')
const digest=x=>sha(JSON.stringify(x))

function sample(setup,seed){
  const trace=run(setup,seed)
  const proof=verify(setup,seed,trace)
  const item=observe(trace)
  const actor=x=>trace.book.entities.find(e=>e.id===x).v.ticket
  const field=x=>x===item.ids.site?'new':x?'original':null
  const qty=rows=>rows.map(r=>[r.at,r.before,r.amount,r.after])
  const result={
    class:item.classification,pressure:qty(item.pressure),independent:qty(item.independent),
    contribution:qty(item.contribution),firstContact:item.contact?.at??null,birth:item.space.birth?.at??null,
    amount:item.basin,exit:item.lifecycle.end.at,open:trace.openObligations.length,remaining:item.lifecycle.remaining.length,
    recorded:[item.ids.caregiver,item.ids.keeper,item.ids.visitor].map(x=>item.observed[x]),
    usage:item.usage.map(x=>[x.at,field(x.held),x.outcome,x.afterExit]),
    legacy:item.legacyUses,
    physical:trace.choices.filter(c=>c.kind==='physical').map(c=>[c.at,actor(c.subject),c.action.op,c.code]),
    attempts:trace.choices.map(c=>[c.at,actor(c.subject),c.ordinal,c.kind,c.mode,field(c.attempt),c.outcome])
  }
  const {attempts,...display}=result
  return {setup:digest(setup),trace:digest(trace),result:digest(result),report:display,proof}
}
function bridge(){
  const {raw,control}=require('../public/reference.cjs')
  const {compile}=require('../compile.cjs')
  const input=raw('activity')
  const program=compile(input)
  const {plan}=source('E')
  assert.equal(program.variants.length,1)
  const p=program.variants[0]
  const rows=[]
  for(const [name,s,cut] of [['joint',p.setup,null],['without-b',p.deleted,'n3']]){
    const structured=variant(name).setup
    assert.deepEqual(s,control('activity',{},cut))
    for(const seed of plan.seeds){
      const text=sample(s,seed)
      const hand=sample(structured,seed)
      assert.deepEqual(text.proof,hand.proof)
      assert.equal(text.result,hand.result)
      rows.push({name,seed,structured:{setup:hand.setup,trace:hand.trace,result:hand.result},
        compiled:{setup:text.setup,trace:text.trace,result:text.result},proof:text.proof,observed:text.report})
    }
  }
  return {version:'public-bridge/1',input:sha(input),mode:program.mode,scope:'controlled Chinese and structured, separate from E denominator',
    seeds:plan.seeds,pairs:rows.length,executions:2*rows.length,rows}
}
if(require.main===module)console.log(JSON.stringify(bridge(),null,2))
module.exports={bridge}
