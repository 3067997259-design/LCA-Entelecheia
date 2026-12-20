'use strict'
// Public calibration input is extracted once before the direct route begins.
// A successful result is evidence about this setup, never about independent
// transcription or the author's opinion of its natural-language source.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {compile}=require('../../compile.cjs')
const {Trial}=require('../session.cjs')
const {names,amount}=require('../archive.cjs')
const {sha,digest,json}=require('../data.cjs')
const root=path.resolve(__dirname,'../../../../..')
const raw=fs.readFileSync(path.join(root,'prototype/e2/before/public/activity.txt'))
const work=path.join(root,'runs/29-trial')
fs.mkdirSync(work,{recursive:true})
const base=fs.mkdtempSync(path.join(work,'kernel-'))
const setup=compile(raw.toString('utf8')).variants[0].setup
const edition=digest({development:'known activity',input:sha(raw)})
const scope='development only, public activity normalized once to an anonymous program'
try{
  const session=new Trial({base,mode:'public',edition,guard:()=>edition})
  const first=session.firstKernel(json(setup))
  assert.ok(setup.life)
  assert.throws(()=>session.firstLetter(raw),/already-received/)
  assert.throws(()=>session.transcribe(first.head,'A',json({})),/kernel-only/)
  let read=false
  const readQuestion=()=>{read=true;return Buffer.from('后来有哪些变化')}
  assert.throws(()=>session.secondLetter(first.head,readQuestion),/question-stage/)
  assert.equal(read,false)
  const world=session.lockWorld(first.head)
  assert.equal(world.slots,3)
  assert.equal(world.transcriptionProcesses,0)
  assert.equal(world.variants,1)
  assert.deepEqual(names(base),['source-001.json','world.json'])
  const question=session.secondLetter(world.worldPin,readQuestion)
  const criteria=session.criteria(question.questionPin,
    json({format:'criteria/2',checks:[{id:'all',kind:'open',source:{from:1,to:1}}]}))
  const gate=session.lockCriteria(criteria.digest)
  const a=session.run(gate.criteriaPin)
  const b=session.replay(gate.criteriaPin,a.pin)
  const {report,scorePin}=session.score(gate.criteriaPin,a.pin,b.pin)
  const result={scope,base,raw:sha(raw),first,world:world.worldPin,execution:world.executionDigest,
    gate:gate.criteriaPin,run:a.pin,replay:b.pin,score:scorePin,files:names(base),bytes:amount(base),
    known:report.slots.map(x=>x.known),events:report.slots.map(x=>x.metrics?.events??null),
    problems:report.slots.map(x=>x.problem),traces:a.results.map(x=>x.trace),
    route:report.route,counts:report.counts,gates:report.gates,methods:report.methods,
    resources:report.resources,transfer:report.transfer,kernelTransfer:report.kernelTransfer,external:report.external}
  console.log(JSON.stringify(result,null,2))
  assert.equal(session.status().scorePin,scorePin)
  assert.equal(report.pairing.transcriptions,null)
  assert.equal(report.methods.automaticUnderstanding,'not-applicable')
  assert.equal(report.independentTranscription,'not-applicable')
  assert.equal(report.gates.integrity,true)
  assert.equal(report.gates.readyForAuthor,false)
  assert.equal(report.gates.noErrors,true)
  assert.equal(report.transfer,'unproved')
  assert.equal(report.counts.verified,3)
  assert.deepEqual(a.results.map(x=>x.trace),b.results.map(x=>x.trace))
}catch(e){
  console.error(e.stack)
  process.exitCode=1
}
