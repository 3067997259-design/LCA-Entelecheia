'use strict'
// A public structural port only. This builds an empty temporary public
// fixture and never submits a letter, starts a trial run or computes a score.
const a=require('node:assert/strict')
const {fixture,variant,run}=require('../trial/development/fixture.cjs')
const {observe}=require('../review.cjs')
const {verifyEffects}=require('../trial/judgment.cjs')
const {ports,spy}=fixture()
a.equal(ports.observe,observe)
const result={programs:0,cuts:0,effects:0,exact:0,scope:'public structural adapter'}
for(const seed of [17,43,107])for(const deleted of [false,true])for(const duration of [1,2,3]){
  const setup=variant(duration,deleted)
  const trace=run({setup,seed})
  result.programs++
  for(let at=setup.start;at<=setup.until;at++){
    const other=run({setup:{...setup,until:at},seed})
    const reading=ports.observe(trace,undefined,at)
    a.equal(reading.at,at)
    a.deepEqual(reading,observe(other))
    result.cuts++
    for(const e of verifyEffects(trace,reading,at)){
      result.effects++
      const [kind,relation,from,to]=e.path.split('/')
      if(kind!=='link')continue
      const q={kind:'link',relation,from,to,at}
      const answer=ports.observe(trace,q)
      a.deepEqual(answer,{value:e.after,effect:true,seq:e.netSeq})
      a.deepEqual(answer,observe(other,q))
      a.throws(()=>ports.observe(trace,q,at+1),/conflicting-cut/)
      result.exact++
    }
  }
}
a.equal(result.cuts,234)
a.ok(result.effects>0&&result.exact>0)
a.equal(spy.calls,0)
console.log(JSON.stringify({...result,trialExecutions:spy.calls},null,2))
