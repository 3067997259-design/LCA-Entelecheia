'use strict'
// Public-only high-branch calibration. All world operations use the recovered
// package. Nothing here can import a letter or address the author data root.
const fs=require('node:fs'),path=require('node:path'),a=require('node:assert/strict')
const {verify,restore,verifyTree,sha,label}=require('./recover.cjs')
const [edition,pin,tag,...extra]=process.argv.slice(2)
a.equal(extra.length,0)
a.match(edition,/^e23-(?:2|pre2\.[1-9][0-9]*)$/)
a.match(label(tag),/^[a-z][a-z0-9-]{0,16}$/)
const root=path.resolve(__dirname,'../..')
const checked=verify(path.join(root,'sealed/history',edition),pin,edition)
a.equal(sha(fs.readFileSync(process.execPath)),checked.manifest.node.file.sha256)
const snapshot=restore(checked,root,'load-'+tag)
const source=path.join(snapshot,'prototype/e2/before')
const guard=()=>{verifyTree(snapshot,checked.manifest);return pin}
guard()
const {Trial}=require(path.join(source,'trial/session.cjs'))
const {amount}=require(path.join(source,'trial/archive.cjs'))
const {json,digest}=require(path.join(source,'trial/data.cjs'))
const parent=path.join(root,'runs/29-load')
fs.mkdirSync(parent,{recursive:true})
const base=path.join(parent,tag)
fs.mkdirSync(base)
const save=(f,s)=>fs.writeFileSync(path.join(base,f+'.json'),JSON.stringify(s,null,2)+'\n',{flag:'wx'})
const t=new Trial({base,edition:pin,mode:'public',guard})
const material=fs.readFileSync(path.join(source,'public/hydro.txt'),'utf8')
const wide=material.replace('s2在yard，可供工作、阅读，开放，可容纳1人','s2在yard，可供工作、阅读，开放，容量未明')+
  '试验假设s2的容量取1、2、3、4、5、6人。'
const clarifications=['yard是地点。','north是地点。','禁止外界干预。','从第0格到第12格。']
const proposal=(d,c)=>json({writer:'calibration',session:'same-program',method:'assisted',
  seenOther:false,seenQuestion:false,seenResults:false,choices:{'entity/r2/v/duration':d,'entity/s2/v/capacity':c}})
const start=new Date().toISOString(),clock=performance.now(),marks=[]
const mark=stage=>marks.push({stage,ms:+(performance.now()-clock).toFixed(3)})
const context={calibration:'hydro-wide',mode:'public',edition,pin,source:checked.manifest.source.sha256,
  start,script:sha(fs.readFileSync(__filename)),material:sha(Buffer.from(material)),wide:sha(Buffer.from(wide))}
let step='initial'
try{
  save('registration',context)
  step='first-letter'
  let {head}=t.firstLetter(Buffer.from(wide)),pair
  const rounds=[]
  for(let i=0;i<5;i++){
    step='transcribe-'+i
    if(i>0)({head}=t.clarify(pair.comparison,Buffer.from(clarifications[i-1])))
    const A=t.transcribe(head,'A',proposal(1,1)),B=t.transcribe(head,'B',proposal(3,6))
    pair=t.compare(head,A.seal,B.seal)
    rounds.push({head,A,B,comparison:pair.comparison,issues:pair.issues})
    a.ok(pair.complete)
    a.equal(pair.independence.level,'repeatability-only')
  }
  mark('transcribed')
  step='world'
  const world=t.lockWorld(pair.comparison)
  const plan=t.world(world.worldPin)
  const {coverage}=plan.provenance
  a.equal(coverage.exhaustive,false)
  a.equal(coverage.uncovered,6)
  a.equal(coverage.allocation.uncoveredSet.length,6)
  a.equal(plan.variants.length,12)
  a.equal(plan.programs.length,24)
  a.equal(plan.tasks.length,72)
  a.equal(plan.cost.attempts,144)
  a.equal(plan.cost.workerWallMs,2385000)
  a.equal(plan.cost.reservedBytes,1722*1024*1024)
  save('plan',{rounds,world:world.worldPin,executionDigest:world.executionDigest,
    coverage,cost:plan.cost,selection:plan.selected,variants:plan.variants})
  mark('world')
  step='criteria'
  const q=t.secondLetter(world.worldPin,Buffer.from('后来有哪些变化'))
  const aliases=new Map(plan.provenance.aliases.entities)
  const both={side:'both',source:{from:1,to:1}}
  const checks=[{...both,id:'scan',kind:'open'}]
  for(let i=0;i<47;i++)checks.push({...both,id:'place'+i,kind:'observe',
    query:{kind:'link',relation:'uses',from:aliases.get('r'+(1+i%4)),to:aliases.get('s'+(1+Math.floor(i/4)%3)),at:3+Math.floor(i/12)}})
  const revisions=[]
  for(let i=1;i<=8;i++){
    const reg=t.criteria(q.questionPin,json({format:'criteria/2',checks:checks.slice(0,i*6)}))
    a.equal(reg.number,i)
    revisions.push(reg.digest)
  }
  const gate=t.lockCriteria(revisions.at(-1))
  a.equal(gate.slots,72)
  a.equal(gate.executionDigest,world.executionDigest)
  mark('criteria')
  step='run'
  const first=t.run(gate.criteriaPin)
  mark('first')
  step='replay'
  const cold=t.replay(gate.criteriaPin,first.pin)
  mark('cold')
  step='score'
  const {report,scorePin}=t.score(gate.criteriaPin,first.pin,cold.pin)
  mark('score')
  step='summary'
  const {rounds:proposals,...transcription}=report.resources.transcription
  const readings=row=>({checks:row.checks,undetermined:row.undetermined,
    results:Object.entries(row.results??{}).map(([name,r])=>[name,r.classification,r.inSample])})
  const deps=report.pairing.dependence.map(readings)
  const current=!['e23-pre2.1','e23-pre2.2'].includes(edition)
  const deleted=current?report.pairing.dependence.map(row=>readings(row.deleted)):null
  const index=first.results.map((v,i)=>({slot:plan.tasks[i].slot,seed:plan.tasks[i].seed,
    input:v.input,trace:v.trace,replay:cold.results[i].trace,observation:report.slots[i].detailSha}))
  const totals={...context,world:world.worldPin,executionDigest:world.executionDigest,question:q.questionPin,
    revisions,criteria:gate.criteriaPin,first:first.pin,replay:cold.pin,score:scorePin,
    coverage:coverage.allocation,omitted:coverage.uncovered,counts:report.counts,
    slotsKnown:report.slots.filter(s=>s.known).length,checks:report.slots.reduce((n,s)=>n+s.checks.length,0),
    limits:report.limits,resources:{...report.resources,transcription},gates:report.gates,
    qualification:report.qualification,scope:report.methods.scope,firstDifference:report.firstDifference,
    transfer:report.transfer,kernelTransfer:report.kernelTransfer,dependence:deps,...(current?{deleted}:{}),marks,index,
    indexSha256:digest(index),storageBytes:amount(t.dir),observedAt:new Date().toISOString()}
  save('observed',totals)
  step='expectations'
  a.equal(report.qualification,'practice-only')
  a.equal(report.methods.scope,'repeatability-only')
  a.equal(report.transfer,'unproved')
  a.equal(report.kernelTransfer,'unproved')
  a.equal(report.counts.verified,72)
  a.equal(totals.slotsKnown,72)
  a.equal(totals.checks,3456)
  a.equal(report.gates.integrity,true)
  a.equal(report.gates.noErrors,true)
  a.equal(report.gates.notIndexed,0)
  a.equal(report.gates.failed,0)
  a.equal(report.firstDifference,null)
  a.equal(report.external,0)
  a.equal(transcription.complete,15)
  for(const r of [report.resources.first,report.resources.replay]){
    a.equal(r.complete,72)
    a.equal(r.unknown+r.errors+r.gaps+r.unstarted,0)
  }
  a.ok(deps.length>0)
  for(const row of deps){
    a.ok(row.results.length>0)
    a.deepEqual(row.undetermined,row.checks)
    a.ok(row.results.every(([,domain,sampled])=>domain==='undetermined'&&typeof sampled==='string'))
  }
  if(current){
    const fixture=file=>JSON.parse(fs.readFileSync(path.join(root,'evidence/e22-extension',file+'.json')))
    const prior=fixture('F/limits/pre2-2/observed')
    const reference=fixture('F/pairing/load-summary').independent
    const beforeReview=({observation,...r})=>r
    a.deepEqual(index.map(beforeReview),prior.index.map(beforeReview))
    a.equal(totals.executionDigest,prior.executionDigest)
    a.deepEqual(deps,prior.dependence)
    a.equal(deleted.length,1)
    const status=(row,n)=>{
      a.equal(row.checks.length,n)
      a.deepEqual(row.undetermined,row.checks)
      a.equal(row.results.length,n)
      const histogram={}
      for(const [name,scope,status] of row.results){
        a.ok(row.checks.includes(name))
        a.equal(scope,'undetermined')
        a.ok(['stable','conditional'].includes(status))
        histogram[status]=(histogram[status]??0)+1
      }
      return histogram
    }
    a.deepEqual({primary:status(deps[0],97),deleted:status(deleted[0],47)},reference.results)
  }
  a.ok(index.every(r=>r.trace===r.replay&&/^[a-f0-9]{64}$/.test(r.trace)))
  a.ok(totals.storageBytes<plan.cost.reservedBytes)
  guard()
  save('pass',{ok:true,pin,scorePin,index:totals.indexSha256,observed:sha(fs.readFileSync(path.join(base,'observed.json')))})
  console.log(JSON.stringify({ok:true,pin,scorePin,index:totals.indexSha256,counts:totals.counts,bytes:totals.storageBytes,marks}))
}catch(e){
  save('failure',{...context,step,marks,code:e.code??null,message:String(e.message),elapsedMs:performance.now()-clock})
  throw e
}
