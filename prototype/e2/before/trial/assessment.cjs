'use strict'
// This function is reachable only from a real local review. No test signs
// for the author. The decision records an attestation, not an authenticated identity.
const {limits}=require('./limits.cjs')
const {must,shape,plain,lines,sha,json,pin,list,integer,distinct}=require('./data.cjs')
// Exhaustive sampling addresses a declared parameter domain. A paused
// component can still have missing evidence even if that domain is complete.
function conditional(report){
  const {counts,coverage}=report
  return counts.gaps>0||counts.variants>1||coverage.exhaustive===false||
    coverage.uncovered>0||coverage.pending>0
}
function assess(report,statement,decision){
  must(report.mode==='author','author-only')
  const text=lines(plain(statement))
  const direct=report.route==='kernel'
  const flags=['untouched','verified','knownMaterial',...(direct?[]:['faithful','independentTranscription'])]
  shape(decision,['format','reviewer','scorePin','statement',...flags,'claims'])
  must(decision.format==='assessment/2'&&decision.reviewer==='AfterRain','reviewer')
  pin(sha(json(report)),decision.scorePin,'review-score')
  pin(sha(statement),decision.statement,'review-source')
  for(const k of flags)
    must(typeof decision[k]==='boolean','review-flag')
  list(decision.claims,limits.checks)
  distinct(decision.claims.map(x=>x.id),'claim')
  const confirmed=[]
  for(const c of decision.claims){
    shape(c,['id','from','to','novel','causal','substantiated','withinScope','conditional'])
    must(integer(c.from,1,text.length)&&integer(c.to,c.from,text.length)&&
      text.slice(c.from-1,c.to).join('').trim(),'review-lines')
    const record=report.candidates.find(x=>x.id===c.id)
    must(record,'unwitnessed')
    for(const k of ['novel','causal','substantiated','withinScope','conditional'])
      must(typeof c[k]==='boolean','claim-flag')
    if(!c.novel||!c.causal||!c.substantiated||!c.withinScope)continue
    must(!record.known&&!decision.knownMaterial,'already-public')
    confirmed.push({id:c.id,slot:record.slot,seed:record.seed,path:record.path,
      branches:record.checks.map(x=>x.variant),conditional:c.conditional||conditional(report)})
  }
  const eligible=report.gates.readyForAuthor&&decision.untouched&&decision.verified&&
    !decision.knownMaterial&&confirmed.length>0
  const reviewed=report.qualification==='eligible-for-review'&&report.gates.integrity&&decision.untouched&&decision.verified
  const independent=reviewed&&!direct&&decision.independentTranscription&&decision.faithful&&
    report.methods.independence.level==='distinct-proposals-unverified'&&
    report.selection.A.length>0&&report.selection.B.length>0
  const kernelTransfer=eligible?'supported-for-listed-kernel-conditions':'unproved'
  const transfer=eligible&&independent?'supported-for-reviewed-conditions':'unproved'
  return {route:report.route,transfer,kernelTransfer,confirmed,
    independentTranscription:direct?'not-applicable':independent?'declared-and-reviewed':'unverified',
    automaticUnderstanding:direct?'not-applicable':reviewed&&report.methods.automation==='program'&&decision.faithful?
      'human-reviewed-for-this-letter':'unproved',literaryQuality:'unassessed',
    autonomousDiscovery:'unassessed',attestation:'local-human-statement-only'}
}
module.exports={assess,conditional}
