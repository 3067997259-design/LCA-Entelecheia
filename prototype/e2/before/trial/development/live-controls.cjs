'use strict'
// All controls are old E2.1 S1, a zero-horizon prefix or the public cafe.
// These use the live workers and reviewer. No material is new or confidential.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {known}=require('../../../blind/known.cjs')
const {anonymize}=require('../../../blind/aliases.cjs')
const {Trial}=require('../session.cjs')
const {json,digest}=require('../data.cjs')
const {names,amount}=require('../archive.cjs')
const root=path.resolve(__dirname,'../../../../..'),out=path.join(root,'runs/29-trial')
fs.mkdirSync(out,{recursive:true})
const base=fs.mkdtempSync(path.join(out,'controls-'))
const edition=digest('public controls only')
const report={format:'F-development-controls/1',scope:'public-S1-and-cafe-only',base,controls:[],firstDifference:null}
const src={from:1,to:1}
const basis={method:'public-calibration',evidence:'E2.1 公开 S1 的承重与初态条件'}
const first=known().find(b=>b.id==='S1')
const anon=anonymize({setup:first.setup},{checks:first.checks})
const source=anon.w.setup
const entity=Object.fromEntries(anon.aliases.entities),board=entity.board
const barrier={id:'overload',kind:'barrier',source:src,basis,query:anon.c.checks[0].query,expected:'overload'}
const open={id:'scan',kind:'open',source:src}
function prefix(n){
  const b=structuredClone(source)
  b.until=0;b.inputs=b.inputs.slice(0,n)
  return b
}
function kernel(t,setup){
  const {head}=t.firstKernel(json(setup))
  return t.lockWorld(head)
}
function cafe(t){
  const raw=fs.readFileSync(path.resolve(__dirname,'../../public/cafe.txt'))
  const {head}=t.firstLetter(raw)
  const proposal=json({method:'program',writer:'public',session:'repeat',choices:{},
    seenOther:false,seenQuestion:false,seenResults:false})
  const drafts=['A','B'].map(lane=>t.transcribe(head,lane,proposal))
  const comparison=t.compare(head,...drafts.map(r=>r.seal))
  assert.equal(comparison.independence.level,'repeatability-only')
  return t.lockWorld(comparison.comparison)
}
function item(id,expected,material,question,checks,additional){
  const target=path.join(base,id)
  fs.mkdirSync(target)
  const t=new Trial({mode:'public',base:target,edition,guard:()=>edition})
  const rec={id,expected}
  report.controls.push(rec)
  try{
    const lock=typeof material==='function'?material(t):kernel(t,material)
    const q=t.secondLetter(lock.worldPin,Buffer.from(question))
    const spec=t.criteria(q.questionPin,json({format:'criteria/2',checks}))
    const gate=t.lockCriteria(spec.digest)
    const a=t.run(gate.criteriaPin),b=t.replay(gate.criteriaPin,a.pin)
    const {scorePin,report:r}=t.score(gate.criteriaPin,a.pin,b.pin)
    rec.pins={world:lock.worldPin,execution:lock.executionDigest,criteria:gate.criteriaPin,run:a.pin,replay:b.pin,score:scorePin}
    rec.measured={route:r.route,counts:r.counts,gates:r.gates,firstDifference:r.firstDifference,
      resources:r.resources,transfer:r.transfer,kernelTransfer:r.kernelTransfer,
      examples:r.slots[0].checks,candidates:r.candidates.length,
      observations:JSON.parse(fs.readFileSync(path.join(target,'observations','001.json'),'utf8'))?.net?.length??null,
      storage:amount(target),traces:a.results.map(x=>x.trace)}
    assert.equal(lock.executionDigest,gate.executionDigest)
    assert.equal(r.gates.integrity,true)
    assert.equal(r.gates.readyForAuthor,false)
    assert.equal(r.gates.kernelEvidence,false)
    assert.equal(r.transfer,'unproved')
    assert.equal(r.kernelTransfer,'unproved')
    assert.equal(r.counts.slots,3)
    assert.equal(r.counts.checks[expected],checks.length*3)
    assert.deepEqual(a.results.map(x=>x.trace),b.results.map(x=>x.trace))
    assert.equal(names(target).includes('author.json'),false)
    additional(r,rec.measured)
    rec.pass=true
  }catch(e){
    rec.pass=false
    rec.mismatch=e.stack
    report.firstDifference??=id
  }
}
item('S1-capacity','blocked',source,'S1 overload',[barrier],r=>{
  assert.equal(r.counts.verified,3)
  assert.equal(r.counts.byVariant.blocked,1)
  assert.equal(r.gates.failed,0)
  assert.equal(r.gates.measurableCandidates,0)
})
item('S1-unregistered-barrier','error',source,'S1 overload',[
  {id:'blocked',kind:'observe',query:barrier.query,source:src}],r=>{
  assert.equal(r.gates.failed,3)
  assert.equal(r.firstDifference.reason,'wrong-status')
})
item('S1-quiet','simulated',prefix(0),'后来有哪些变化',[open],(r,m)=>{
  assert.equal(r.counts.events,0)
  assert.equal(r.gates.measurableCandidates,0)
  assert.equal(m.observations,0)
})
item('S1-intervention','simulated',prefix(1),'后来有哪些变化',[open],(r,m)=>{
  assert.equal(r.counts.events,3)
  assert.ok(m.observations>0)
  assert.equal(r.gates.measurableCandidates,0)
})
const unknown=prefix(0)
unknown.entities.find(x=>x.id===board).v.mass=null
item('S1-unknown','pending',unknown,'S1 board mass',[
  {id:'mass',kind:'unknown',query:{kind:'state',entity:board,field:'mass',at:0},source:src}],r=>{
  assert.equal(r.slots[0].checks[0].actual,null)
  assert.equal(r.slots[0].checks[0].passed,false)
  assert.equal(r.gates.measurableCandidates,0)
})
item('S1-extend','error',prefix(0),'问题要求多模拟三天，或要求发生初态之外的干预',[
  {id:'time',kind:'observe',query:{kind:'state',entity:board,field:'mass',at:3},source:src},
  {id:'manual',kind:'outside',reason:'extra-intervention',source:src}],r=>{
  assert.equal(r.counts.events,0)
  assert.deepEqual(r.slots[0].checks.map(c=>c.reason),['outside-horizon','extra-intervention'])
})
item('S1-precise','simulated',source,'S1 seat',[
  {id:'seat',kind:'exact',query:anon.c.checks[1].query,source:src,
    expected:{byVariant:{v001:{perSeed:[true,true,true]}}},basis}],r=>{
  assert.ok(r.slots.every(x=>x.checks[0].actual===true))
  assert.equal(r.gates.measurableCandidates,0)
})
item('S1-refuted','error',source,'S1 seat',[
  {id:'seat',kind:'exact',query:anon.c.checks[1].query,source:src,expected:false,
    basis:{...basis,evidence:'S1 公开真值取反，必须识别'}}],r=>{
  assert.equal(r.firstDifference.reason,'different-value')
  assert.equal(r.gates.failed,3)
})
item('Cafe-unresolved','pending',cafe,'后来有哪些变化',[open],r=>{
  assert.equal(r.counts.verified,0)
  assert.equal(r.counts.events,0)
  assert.ok(r.counts.gaps>0)
  assert.equal(r.resources.first.launched,0)
  assert.equal(r.resources.replay.launched,0)
  assert.equal(r.pairing.transcriptions.undecided,3)
  assert.equal(r.methods.scope,'repeatability-only')
})
report.pass=report.firstDifference===null
console.log(JSON.stringify(report,null,2))
if(!report.pass)process.exitCode=1
