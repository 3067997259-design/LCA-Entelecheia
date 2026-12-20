'use strict'
// The sole shell calibration is the existing §1.1 hydrology example. These
// checks never run against a new letter or an official data root.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {Trial}=require('./session.cjs')
const {fresh,names}=require('./archive.cjs')
const {json,digest}=require('./data.cjs')
const {limits}=require('./limits.cjs')

function proposal(duration){
  return json({writer:'calibration',session:'same-program',method:'assisted',
    seenOther:false,seenQuestion:false,seenResults:false,choices:{'entity/r2/v/duration':duration}})
}
function question(positive){
  return Buffer.from((positive?'她肯定成功了吧':'她肯定没有成功吧')+'\n查第 3 格 R2 和第 4 格 R3 的实际 uses 关系。')
}
function register(plan,positive){
  const names=new Map(plan.provenance.aliases.entities)
  const query=(from,to,at)=>({kind:'link',relation:'uses',from:names.get(from),to:names.get(to),at})
  const source={from:2,to:2}
  return json({format:'criteria/2',title:positive?'肯定':'否定',notes:positive?'只供评阅的成功期待':'只供评阅的相反期待',
    checks:[
      {id:positive?'success':'failure',kind:'open',source:{from:1,to:1},side:'both'},
      {id:'second',kind:'observe',source,side:'both',query:query('r2','s2',3)},
      {id:'third',kind:'observe',source,side:'both',query:query('r3','s3',4)}
    ]})
}
function batch(config,positive){
  const t=new Trial(config)
  const raw=fs.readFileSync(path.join(__dirname,'../public/hydro.txt'))
  const {head}=t.firstLetter(raw)
  let read=false
  assert.throws(()=>t.secondLetter(head,()=>{read=true;return question(positive)}))
  assert.equal(read,false)
  const first=t.transcribe(head,'A',proposal(1)),second=t.transcribe(head,'B',proposal(3))
  assert.equal(first.status,'complete')
  assert.equal(second.status,'complete')
  const cmp=t.compare(head,first.seal,second.seal)
  assert.equal(cmp.independence.level,'repeatability-only')
  const world=t.lockWorld(cmp.comparison)
  assert.equal(world.slots,18)
  const plan=t.world(world.worldPin)
  const q=t.secondLetter(world.worldPin,question(positive))
  const reg=t.criteria(q.questionPin,register(plan,positive))
  const lock=t.lockCriteria(reg.digest)
  assert.throws(()=>t.lockWorld(cmp.comparison))
  assert.throws(()=>t.criteria(q.questionPin,register(plan,!positive)))
  const a=t.run(lock.criteriaPin)
  assert.throws(()=>t.run(lock.criteriaPin))
  const b=t.replay(lock.criteriaPin,a.pin)
  assert.throws(()=>t.replay(lock.criteriaPin,a.pin))
  const {report,scorePin}=t.score(lock.criteriaPin,a.pin,b.pin)
  assert.equal(report.counts.verified,18)
  assert.equal(report.gates.integrity,true)
  assert.equal(report.gates.noErrors,true)
  assert.equal(report.gates.readyForAuthor,false)
  assert.equal(report.transfer,'unproved')
  assert.equal(report.kernelTransfer,'unproved')
  assert.equal(report.pairing.transcriptions.comparable,3)
  assert.equal(report.pairing.transcriptions.different,3)
  assert.equal(report.pairing.transcriptions.undecided,0)
  assert.equal(report.pairing.deletion.perCheck.third.different,6)
  assert.equal(report.pairing.deletion.perCheck.second.different,9)
  const evidence=report.slots.flatMap(s=>s.candidates)
  const aliases=new Map(plan.provenance.aliases.entities)
  for(const [subject,station,through,total] of [['r2','s2',3,9],['r3','s3',4,6]]){
    const field='link/uses/'+aliases.get(subject)+'/'+aliases.get(station)
    const rows=evidence.filter(x=>x.path===field)
    assert.equal(rows.length,total)
    assert.ok(rows.every(x=>x.through===through))
  }
  assert.ok(evidence.every(x=>!x.path.startsWith('link/uses/')||x.through<12))
  assert.ok(report.slots.every(s=>s.known))
  assert.equal(report.gates.notIndexed,0)
  for(const slot of report.slots)for(const check of slot.checks){
    const expected=(check.arm==='ordinary')&&(check.id==='second'||check.key!=='v001')
    if(check.id==='second'||check.id==='third')assert.equal(check.actual,expected)
  }
  const answer={head,original:digest(raw.toString('utf8')),firstSeal:first.seal,secondSeal:second.seal,comparison:cmp.comparison,world:world.worldPin,
    executionDigest:world.executionDigest,question:q.questionPin,criteria:lock.criteriaPin,
    run:a.pin,replay:b.pin,score:scorePin,counts:report.counts,resources:report.resources,
    gates:report.gates,timedEvidence:evidence.map(x=>[x.slot,x.through,x.path,x.eventSeq]),
    paired:report.pairing.transcriptions,deleted:report.pairing.deletion.perCheck,
    allow:t.ports.allow,programs:a.results.map(x=>x.input),traces:a.results.map(x=>x.trace),
    mode:report.mode,independence:cmp.independence.level,transfer:report.transfer}
  return answer
}
function kernelBatch(config,plan,reference){
  // Independent path on a known public program fixed to the first duration.
  // The direct route receives no question or companion branch with its setup.
  const app=new Trial(config)
  const binding=plan.variants.find(v=>v.key==='v001').ordinary
  const setup=plan.programs.find(p=>p.id===binding).setup
  const first=app.firstKernel(json(setup))
  assert.throws(()=>app.firstLetter(Buffer.from('公开校准')),/already-received/)
  const lock=app.lockWorld(first.head)
  assert.deepEqual(names(config.base),['source-001.json','world.json'])
  assert.equal(lock.transcriptionProcesses,0)
  assert.equal(lock.slots,3)
  const q=app.secondLetter(lock.worldPin,Buffer.from('后来有哪些变化'))
  const spec=app.criteria(q.questionPin,json({format:'criteria/2',checks:[
    {id:'all',kind:'open',source:{from:1,to:1}}
  ]}))
  const gate=app.lockCriteria(spec.digest)
  const a=app.run(gate.criteriaPin),b=app.replay(gate.criteriaPin,a.pin)
  const {report,scorePin}=app.score(gate.criteriaPin,a.pin,b.pin)
  assert.equal(report.gates.integrity,true)
  assert.equal(report.gates.noErrors,true)
  assert.equal(report.gates.readyForAuthor,false)
  assert.equal(report.gates.notIndexed,0)
  assert.equal(report.methods.scope,'kernel-only')
  assert.equal(report.pairing.transcriptions,null)
  assert.equal(report.independentTranscription,'not-applicable')
  const traces=a.results.map(x=>x.trace)
  assert.deepEqual(traces,plan.tasks.filter(t=>t.id===binding).map(t=>reference.traces[t.slot-1]))
  return {program:digest(setup),head:first.head,world:lock.worldPin,question:q.questionPin,
    criteria:gate.criteriaPin,run:a.pin,replay:b.pin,score:scorePin,traces,
    counts:report.counts,resources:report.resources,known:report.slots.map(s=>s.known),
    scope:report.methods.scope,independentTranscription:report.independentTranscription,
    transfer:report.transfer,kernelTransfer:report.kernelTransfer}
}
function pilot(config){
  assert.equal(config.mode,'public')
  const make=name=>({...config,base:fresh(config.base,name)})
  const original=make('positive')
  const positive=batch(original,true)
  const negative=batch(make('negative'),false)
  assert.equal(positive.original,negative.original)
  assert.equal(positive.executionDigest,negative.executionDigest)
  assert.deepEqual(positive.programs,negative.programs)
  assert.deepEqual(positive.traces,negative.traces)
  assert.notEqual(positive.question,negative.question)
  assert.notEqual(positive.criteria,negative.criteria)
  const kernel=kernelBatch(make('kernel'),new Trial(original).world(positive.world),positive)
  return {edition:config.edition,publicRoot:config.base,mode:'known-public-only',
    controls:'hydrology-1-2-3/opposing-questions',seeds:limits.seeds,
    positive,negative,kernel,matchedTraces:positive.traces.length,traceIndex:digest(positive.traces),
    independentTranscription:'unverified',transfer:'unproved',external:0}
}
module.exports={pilot,batch,register,question,proposal}
