'use strict'
// The restored package may exercise its full workflow on published known
// mechanisms only. No test can create a receipt in the real intake root.
const a=require('node:assert/strict')
const {known,exportKnown}=require('./known.cjs')
const {limits}=require('./program.cjs')
const {read,child}=require('./intake.cjs')
const {sha}=require('./bytes.cjs')
function pilot(app){
  a.equal(app.mode,'public')
  const items=known(),{raw,parts}=exportKnown(items)
  const saved=app.intake(raw.original,raw.notes)
  const preview=app.preview(parts)
  a.deepEqual(app.preview(parts),preview)
  const {lock}=app.lock(preview.digest)
  a.throws(()=>app.lock(preview.digest))
  a.throws(()=>app.clarify(saved.head,Buffer.from('PUBLIC')))
  a.throws(()=>app.first('0'.repeat(64)))
  const first=app.first(lock)
  a.equal(first.results.length,items.length*limits.seeds.length)
  a.ok(first.results.every(r=>r.status==='complete'))
  a.throws(()=>app.first(lock))
  const audit=app.audit(lock,first.pin)
  a.throws(()=>app.audit(lock,first.pin))
  const {report,score}=app.score(lock,first.pin,audit.pin)
  const status=app.status()
  a.equal(status.score,score)
  a.equal(sha(read(child(app.dir,'first'),'seal.json')),first.pin)
  a.equal(report.gates.integrityAndReplay,true)
  a.deepEqual(report.counts.checks,{simulated:48,blocked:3,pending:0,error:0})
  a.equal(report.transfer,'unproved')
  a.equal(report.awaitingAuthorReview,false)
  a.equal(report.gates.measurableCandidates,0)
  const dep=report.slots.flatMap(s=>[s.first,s.audit])
  return {mode:'known-public-only',edition:app.edition,sourceHead:saved.head,
    calibration:items.map(x=>x.id),transcript:preview.digest,lock,first:first.pin,audit:audit.pin,score,
    counts:report.counts,verification:report.gates,transfer:report.transfer,spawned:dep.length,
    peakKiB:Math.max(...dep.map(v=>v.cpu.peakKiB)),longestMs:Math.max(...dep.map(v=>v.resources.elapsedMs)),
    maxBytes:Math.max(...dep.map(v=>v.resources.outputBytes)),
    knownRoot:app.dir,blockedDuplicateFirst:true,blockedDuplicateAudit:true,external:0}
}
module.exports={pilot}
