'use strict'
// Two public process-loss rehearsals, each in a fresh controller. A worker
// really returns. The development controller exits before persisting it.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {spawnSync}=require('node:child_process')
const {Trial}=require('../session.cjs')
const {production}=require('../ports.cjs')
const {digest,sha}=require('../data.cjs')
const {proposal}=require('../pilot.cjs')
const source=fs.readFileSync(path.resolve(__dirname,'../../public/hydro.txt'))
const root=path.resolve(__dirname,'../../../../../runs/29-trial')
const edition=digest('public-transcription-loss')
function fixture(base,ports){
  assert.ok(path.dirname(path.dirname(base))===root&&/^draft-[0-9a-zA-Z_-]+$/.test(path.basename(path.dirname(base))))
  return new Trial({base,edition,mode:'public',guard:()=>edition,...(ports?{ports}:{})})
}
function interrupt(base,lane,head,...seals){
  const real=production()
  const t=fixture(base,{...real,transcribe(req){
    const answer=real.transcribe(req)
    fs.writeSync(1,JSON.stringify({lane,status:answer.status,input:answer.stats.inputSha,output:answer.stats.outputSha,
      launched:answer.stats.launched,elapsedMs:answer.stats.elapsedMs})+'\n')
    process.exit(73)
  }})
  if(lane==='joint')t.compare(head,...seals)
  else t.transcribe(head,lane,proposal(1))
  throw Error('missing-interruption')
}
function exercise(base,lane,rec){
  const dir=path.join(base,lane)
  fs.mkdirSync(dir)
  const real=production()
  const measured={...real,transcribe(req){
    const answer=real.transcribe(req)
    rec.observed.push({status:answer.status,launched:answer.stats.launched,input:answer.stats.inputSha})
    return answer
  }}
  const t=fixture(dir,measured)
  const {head}=t.firstLetter(source)
  const seals=lane==='joint'?[t.transcribe(head,'A',proposal(1)).seal,t.transcribe(head,'B',proposal(3)).seal]:[]
  const sub=spawnSync(process.execPath,[__filename,'worker',dir,lane,head,...seals],{
    env:{SystemRoot:process.env.SystemRoot,TZ:'UTC'},windowsHide:true,timeout:60000,encoding:'utf8'})
  assert.equal(sub.status,73)
  assert.equal(sub.stderr,'')
  rec.observed.push(JSON.parse(sub.stdout))
  assert.equal(rec.observed.at(-1).status,'complete')
  const recovered=fixture(dir,measured)
  rec.afterExit=recovered.status()
  rec.filesAfterExit=fs.readdirSync(dir).sort()
  try{
    if(lane==='joint')recovered.compare(head,...seals)
    else recovered.transcribe(head,lane,proposal(1))
    rec.resent=true
  }catch(e){rec.resent=false;rec.refused=e.message}
  rec.launches=rec.observed.length
  assert.equal(rec.resent,false)
  assert.equal(rec.afterExit.transcription[lane].status,'unknown-result')
  assert.equal(rec.afterExit.transcription[lane].noResend,true)
  assert.equal(rec.launches,lane==='joint'?3:1)
  let comparison=rec.afterExit.comparison
  if(lane!=='joint'){
    const B=recovered.transcribe(head,'B',proposal(3))
    const cmp=recovered.compare(head,rec.afterExit.seals.A,B.seal)
    assert.equal(cmp.complete,false)
    assert.equal(cmp.issues.A,'unknown-result')
    comparison=cmp.comparison
  }
  assert.throws(()=>recovered.lockWorld(comparison))
  assert.equal(rec.observed.length,3)
  rec.firstRound=rec.observed.length
  const later=recovered.clarify(comparison,Buffer.from('r1又名晴汐。'))
  const a=recovered.transcribe(later.head,'A',proposal(1))
  const b=recovered.transcribe(later.head,'B',proposal(3))
  const next=recovered.compare(later.head,a.seal,b.seal)
  assert.equal(next.complete,true)
  const lock=recovered.lockWorld(next.comparison)
  assert.equal(lock.slots,18)
  rec.secondRound=rec.observed.length-rec.firstRound
  rec.issues=next.revisions
  rec.recovered=lock.worldPin
  assert.equal(rec.secondRound,3)
}
function main(){
  fs.mkdirSync(root,{recursive:true})
  const base=fs.mkdtempSync(path.join(root,'draft-'))
  const report={edition,base,public:sha(source),scope:'public prior hydrology without questions',pass:true}
  for(const lane of ['A','joint']){
    const rec=report[lane]={observed:[]}
    try{exercise(base,lane,rec);rec.pass=true}
    catch(e){rec.pass=report.pass=false;rec.difference=e.stack}
  }
  console.log(JSON.stringify(report,null,2))
  if(!report.pass)process.exitCode=1
}
if(process.argv[2]==='worker')interrupt(...process.argv.slice(3))
else main()
