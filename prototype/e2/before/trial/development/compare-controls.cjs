'use strict'
// Compare old and revised public evidence directly. No application import,
// data-root traversal, model, signature or author role is involved.
const fs=require('node:fs'),path=require('node:path')
const {createHash}=require('node:crypto')
const assert=require('node:assert/strict')
const group=process.argv[2]
assert.ok(/^0[5-9]$/.test(group))
const root=path.resolve(__dirname,'../../../../../evidence/e22-extension/F')
const sha=b=>createHash('sha256').update(b).digest('hex')
const files={}
function read(file){
  const b=fs.readFileSync(path.join(root,file))
  files[file]={sha256:sha(b),bytes:b.length}
  return b.toString('utf8').replace(/^\uFEFF/,'')
}
const prior=id=>JSON.parse(read('03/'+id+'.json'))
const current=id=>JSON.parse(read(group+'/'+id+'.json'))
const check=(a,b)=>assert.deepEqual(a,b)
const screen=[prior('screen-before'),current('live-screen')]
check(screen[0].rows.map(x=>x.example),screen[1].rows.map(x=>x.example))
const retained=screen.map(x=>x.rows.filter(r=>r.pass).length)
check(retained,[4,16])
assert.ok(screen[1].pass&&screen[1].unrelated.publicClean)
const open=prior('open-before'),o=current('live-open')
const value=prior('value-before'),v=current('live-value')
for(const [a,b,n] of [[open,o,18],[value,v,12]]){
  check(a.programs,b.programs)
  check(a.traces,b.traces)
  check(b.traces.length,n)
  assert.ok(b.pass)
}
check(open.perCheck.success.different,3)
check(o.perCheck.success.different,0)
assert.ok(o.witnesses.every(w=>w.scanChanged&&w.schedulingOnly&&!w.changed))
for(const arm of ['ordinary','deleted']){
  check(value.calibration[arm].different,3)
  check(v.calibration[arm].different,0)
  assert.ok(v.calibration[arm].witnesses.every(w=>!w.changed&&!w.scanChanged&&w.internalOnly))
}
const h0=prior('history-before'),h=current('live-history')
check(h0.history.changed,h.history.changed)
check(h0.history.original,h.history.original)
check(h0.history.revised,h.history.legacy)
check(h.history.revised,h.history.direct)
check(h0.history.revisedEvidenceTimes,[796,809])
check(h.history.revisedEvidenceTimes,[796])
check(h0.view.map(x=>x.trace),h.view.map(x=>x.trace))
check(h0.view.map(x=>x.correct),[0,0])
check(h.view.map(x=>x.correct),[7,7])
assert.ok(h.history.finalHearing[0].present===false)
const loss=prior('transcription-before'),l=current('live-transcription')
for(const lane of ['A','joint']){
  assert.ok(loss[lane].resent&&!l[lane].resent)
  check(l[lane].firstRound,3)
  check(l[lane].secondRound,3)
  check(l[lane].afterExit.transcription[lane].status,'unknown-result')
}
const r=read(group+'/regression.txt')
const partial=prior('partial-observed')
const records=r.split(/\r?\n/).map(s=>s.replace(/^# /,'')).filter(s=>s.startsWith('{"base":')&&s.includes('"fieldsMissing"')).map(x=>JSON.parse(x))
check(records.length,3)
for(const row of partial.rows){
  const target=records.find(x=>x.source===row.source)
  check(row.fieldsMissing,target.fieldsMissing)
  check(row.oldMachineCondition,false)
  check(row.expectedMustRestrict,target.fieldsMissing>0)
  check(target.verified,3)
}
assert.ok(r.includes('F25')&&r.includes('F26')&&r.includes('fail 0'))
const p=current('rehearse'),s=current('live-sources'),a=current('live-faults')
check(p.positive.programs,p.negative.programs)
check(p.positive.traces,p.negative.traces)
check(p.positive.traces,s.executions.map(x=>x.trace))
check(p.positive.deleted.second.different,9)
check(p.positive.deleted.third.different,6)
check(p.positive.gates.notIndexed,0)
check(p.kernel.traces,p.positive.traces.slice(0,3))
assert.ok(a.pass&&s.passed)
const q=group+'/results.json'
const outcome=JSON.parse(read(q))
assert.ok(outcome.pass&&!outcome.drift.length)
for(const entry of outcome.results){
  const path=group+'/'+entry.output.file
  read(path)
  check(files[path].sha256,entry.output.sha256)
}
const summary={scope:'pre/post controls on explicitly published inputs, not an independent semantic appraisal',
  group,checker:sha(fs.readFileSync(__filename)),files,
  comparison:{prefixMask:{n:16,retained},schedule:{unchangedTraces:o.traces.length,old:3,now:0},
    initialValue:{unchangedTraces:v.traces.length,originalAndDeleted:{old:6,now:0}},
    hearing:{priorReferences:h0.history.revisedEvidenceTimes,currentReferences:h.history.revisedEvidenceTimes},
    physicalCorrect:{old:[0,0],now:[7,7]},sameLaneResend:{before:2,now:0},missingField:records.map(x=>x.fieldsMissing),
    knownCalibration:{sameCompleteTraces:p.matchedTraces,matchedDirect:p.kernel.traces.length,
      checks:2*p.positive.counts.checks.simulated,knownCandidateEvents:p.positive.gates.measurableCandidates}},
  status:'pass',external:0}
console.log(JSON.stringify(summary,null,2))
