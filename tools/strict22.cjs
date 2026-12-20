'use strict'
// Rebuild the full public record through the E2.3 read-only checkers.
const a=require('node:assert/strict')
const {archive}=require('./run22.cjs')
const {certify}=require('../prototype/e2/blind/validation/facts.cjs')
const {measureAll}=require('../prototype/e2/blind/measure/read.cjs')
const root='evidence/e22/open-2/'
const v=archive(root+'evidence.json.gz')
const report={scope:'known, distinct trajectory objects only',traces:0,events:0,opportunities:0,observations:0,queries:0,failures:[]}
for(const [id,t] of Object.entries(v)){
  if(!t.events)continue
  try{
    const z=certify(t),questions=[],want=[]
    for(const e of t.events)for(const x of e.audit?.windows??[])for(const field of ['attempt','outcome','available']){
      questions.push({kind:'window',at:e.at,subject:x.subject,ordinal:x.ordinal,field})
      want.push({value:x[field],seq:[e.seq],effect:false})
    }
    if(questions.length)a.deepEqual(measureAll(t,questions),want)
    for(const k of ['events','observations','opportunities'])report[k]+=z[k]
    report.traces++
    report.queries+=questions.length
  }catch(e){report.failures.push({id,code:e.message.slice(0,100)})}
}
console.log(JSON.stringify(report,null,2))
a.equal(report.failures.length,0)
a.equal(report.traces,363)
a.equal(report.events,3221)
