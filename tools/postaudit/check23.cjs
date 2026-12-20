'use strict'
// Only pre-disclosed calibration and regression mechanisms. Rebuild each
// observed outcome from the archived probe inputs, never a submission.
const fs=require('node:fs'),path=require('node:path'),a=require('node:assert/strict')
const {execFileSync}=require('node:child_process')
const {sha}=require('../../prototype/e2/blind/bytes.cjs')
const root=path.resolve(__dirname,'../..')
const all={},index={}
for(const key of ['semantics','coverage','review','delay']){
  const base=path.join(root,'evidence/e23/checks',key)
  const before=fs.readFileSync(base+'-before.json'),after=fs.readFileSync(base+'-after.json')
  const script=path.join(__dirname,'public-'+key+'.cjs')
  const grown=JSON.parse(execFileSync(process.execPath,[script],{cwd:root,windowsHide:true,timeout:180000,
    env:{SystemRoot:process.env.SystemRoot,TZ:'UTC'}}))
  const names=Object.keys(JSON.parse(before))
  a.deepEqual(Object.keys(grown),names)
  a.deepEqual(grown,JSON.parse(after))
  a.ok(names.every(n=>!Object.hasOwn(all,n)))
  Object.assign(all,grown)
  index[key]={cases:names.length,probe:sha(fs.readFileSync(script)),before:sha(before),after:sha(after)}
}
for(const [n,error] of Object.entries({
  'H01-same-label-single':'taken-id','H01-same-label-negative':'taken-id','H01-receipt-order':'receipt-order',
  'S5-duplicate-check':'duplicate-query','S1-S5-omission':'uncovered-line','S1-S5-revised-mapping':'uncovered-line',
  'S1-unmeasured-assertion':'check-property','S1-untyped-negatives':'check-ends'
}))a.deepEqual(all[n],{error})
for(const name of ['S3-batch-order-false','S3-batch-order-true','H01-same-label-other'])a.equal(all[name].graded.passed,true)
for(const name of ['S1-inactive-support','S1-silent-observer'])a.equal(all[name].candidate.traceable,false)
for(const name of ['S5-all-cases-pending','S1-inactive-support','S5-with-outside']){
  a.equal(all[name].preAuthor,false);a.equal(all[name].gates.measurableCandidates,0)
}
const repeated=all['S5-same-run-twice']
a.deepEqual(repeated[0].keys,repeated[1].keys)
a.equal(all['S5-gap-error-propagation'].case,'error')
a.equal(all['S3-all-inputs-pending'].score.category,'pending')
a.equal(all['S1-delay'].ready,false)
a.equal(all['S1-delay'].gates.measurableCandidates,0)
const budget=all['S3-budget']
a.deepEqual([budget.counts.executed,budget.counts.verifiedExecutions],[3,0])
a.deepEqual(budget.problems,['event-budget','event-budget','event-budget'])
a.equal(Object.keys(all).length,20)
console.log(JSON.stringify({knownOnly:true,cases:Object.keys(all).length,matched:true,index},null,2))
