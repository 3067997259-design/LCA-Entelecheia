'use strict'
// Public calibration only. The intentional exit affects this newly spawned
// development controller after its second reservation. No process is killed.
const assert=require('node:assert/strict')
const {spawnSync}=require('node:child_process')
const fs=require('node:fs'),path=require('node:path')
const {Trial}=require('../session.cjs')
const {production}=require('../ports.cjs')
const {compile}=require('../../compile.cjs')
const {json,digest,sha}=require('../data.cjs')
const {fresh,names,amount}=require('../archive.cjs')
const published=fs.readFileSync(path.resolve(__dirname,'../../public/hydro.txt'))
const out=path.resolve(__dirname,'../../../../../runs/29-trial')
const edition=digest('public budget and interruption only')
function recorder(base,ports){
  assert.ok(path.dirname(path.dirname(base))===out&&/^faults-[a-zA-Z0-9_-]+$/.test(path.basename(path.dirname(base))))
  const ctx={base,mode:'public',edition,guard:()=>edition}
  return new Trial(ports?{...ctx,ports}:ctx)
}
function interrupted(base,pin,first){
  const live=production()
  let calls=0
  const t=recorder(base,{...live,execute:req=>{
    if(++calls===2)process.exit(73)
    return live.execute(req)
  }})
  if(first)t.replay(pin,first)
  else t.run(pin)
  throw Error('expected exit at second reservation')
}
function lock(t,world,side='ordinary'){
  const q=t.secondLetter(world.worldPin,Buffer.from('后来有哪些变化'))
  const spec=t.criteria(q.questionPin,json({format:'criteria/2',checks:[
    {id:'all',kind:'open',source:{from:1,to:1},side}
  ]}))
  return t.lockCriteria(spec.digest).criteriaPin
}
function result(t,gate,first,replay){
  const before=amount(t.dir)
  const {report,scorePin}=t.score(gate,first.pin,replay.pin)
  const after=amount(t.dir)
  const status=t.status()
  assert.ok(status.run.pin===first.pin&&status.replay.pin===replay.pin&&status.scorePin===scorePin)
  assert.equal(amount(t.dir),after)
  return {first:first.pin,replay:replay.pin,scorePin,storage:{before,after},
    firstCodes:first.results.map(s=>s.code),coldCodes:replay.results.map(s=>s.code),
    counts:report.counts,gates:report.gates,resources:report.resources,
    firstDifference:report.firstDifference,transcriptions:report.pairing.transcriptions,
    deletion:report.pairing.deletion,transfer:report.transfer,kernelTransfer:report.kernelTransfer,
    inputDigests:first.results.map(x=>x.input),traceDigests:first.results.map(x=>x.trace)}
}
function crash(base,phase,rec){
  const dir=fresh(base,phase)
  const t=recorder(dir)
  const source=compile(published.toString('utf8')).variants[0].setup
  const intake=t.firstKernel(json(source))
  const world=t.lockWorld(intake.head)
  const pin=lock(t,world)
  const first=phase==='replay'?t.run(pin):null
  const proc=spawnSync(process.execPath,[__filename,'child',dir,pin,...(first?[first.pin]:[])],{
    cwd:__dirname,windowsHide:true,timeout:60000,encoding:'utf8',env:{SystemRoot:process.env.SystemRoot,TZ:'UTC'}})
  rec.exit=proc.status
  assert.equal(proc.status,73)
  assert.equal(proc.stderr,'')
  const restored=recorder(dir)
  rec.beforeClose=restored.status()[phase]
  rec.filesAfterExit=names(path.join(dir,phase))
  assert.deepEqual(rec.beforeClose,{uncertain:true,noResend:true,registered:3,tickets:2})
  const repeat=()=>first?restored.replay(pin,first.pin):restored.run(pin)
  assert.throws(repeat)
  const closed=first?restored.closeReplay(pin,first.pin):restored.closeRun(pin)
  assert.throws(repeat)
  assert.ok(closed.interrupted)
  assert.deepEqual(closed.results.map(r=>r.code),['settled','unknown-result','not-run'])
  const replay=first?closed:restored.replay(pin,closed.pin)
  const r=rec.measured=result(restored,pin,first??closed,replay)
  assert.equal(r.gates.integrity,false)
  assert.equal(r.gates.readyForAuthor,false)
  assert.equal(r.counts.slots,3)
  assert.equal(r.counts.verified,1)
  assert.equal(r.resources.replay.launched,1)
  assert.equal(r.firstDifference.slot,2)
}
function budget(base,rec){
  const raw=published.toString('utf8').replace('到第12格','到第256格')
    .replace('短暂工作，时长未明','持续3格').replace(/试验假设r2.+。/,'')
    .replace('每次至多2份，共1次。','每次至多2份，次数未明。试验假设channel的次数取1、256次。')
  rec.input=raw
  const t=recorder(fresh(base,'budget'))
  const intake=t.firstLetter(Buffer.from(raw))
  const seals=[1,256].map((n,i)=>t.transcribe(intake.head,i===0?'A':'B',json({
    writer:'public',session:'same',method:'assisted',seenOther:false,seenQuestion:false,seenResults:false,
    choices:{'entity/channel/v/cycles':n}})))
  assert.ok(seals.every(x=>x.status==='complete'))
  const review=t.compare(intake.head,...seals.map(x=>x.seal))
  assert.ok(review.complete)
  rec.cmp={different:review.difference.differing,comparable:review.difference.comparable}
  assert.equal(rec.cmp.different,1)
  const world=t.lockWorld(review.comparison)
  rec.world=world.worldPin
  const plan=t.world(world.worldPin)
  rec.registration={variants:plan.variants,programs:plan.programs.map(p=>[p.id,p.structural,p.bindings]),tasks:plan.tasks}
  assert.equal(world.programs,3)
  assert.equal(world.slots,9)
  const k=lock(t,world,'both')
  const a=t.run(k),b=t.replay(k,a.pin)
  const r=rec.measured=result(t,k,a,b)
  assert.equal(r.counts.slots,9)
  assert.equal(r.counts.verified,6)
  assert.equal(r.firstCodes.filter(x=>x==='event-budget').length,3)
  assert.equal(r.resources.first.launched,9)
  assert.equal(r.resources.first.complete,6)
  assert.equal(r.resources.replay.launched,6)
  assert.equal(r.resources.replay.ineligible,3)
  assert.equal(r.firstDifference.reason,'event-budget')
  assert.equal(r.transcriptions.undecided,3)
  assert.equal(r.transcriptions.comparable,0)
  assert.equal(r.deletion.total,6)
  assert.equal(r.deletion.undecided,3)
  assert.equal(r.deletion.comparable,3)
  assert.equal(r.gates.integrity,false)
  assert.equal(r.transfer,'unproved')
  assert.equal(r.kernelTransfer,'unproved')
}
function parent(){
  fs.mkdirSync(out,{recursive:true})
  const base=fs.mkdtempSync(path.join(out,'faults-'))
  const report={base,format:'public-F-faults/1',scope:'pre-release development only',external:0,
    known:'public/hydro.txt',original:sha(published),firstDifference:null}
  for(const phase of ['budget','run','replay']){
    const rec=report[phase]={}
    try{
      if(phase==='budget')budget(base,rec)
      else crash(base,phase,rec)
      rec.pass=true
    }catch(e){
      rec.pass=false
      rec.error=e.stack
      report.firstDifference??=phase
    }
  }
  report.pass=report.firstDifference===null
  console.log(JSON.stringify(report,null,2))
  if(!report.pass)process.exitCode=1
}
if(process.argv[2]==='child')interrupted(...process.argv.slice(3))
else parent()
