'use strict'
// Independent, read-only custody check. Does not import any compiler, worker,
// evaluation code or application modules. Works on unsealed public receipts only.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {createHash}=require('node:crypto')
const root=path.resolve(__dirname,'../../../../..')
const group=process.argv[2]
assert.ok(/^0[4-9]$/.test(group))
const round=path.join(root,'evidence/e22-extension/F',group)
const working=path.join(root,'runs/29-trial')
const bytes=x=>Buffer.from(JSON.stringify(x)+'\n')
const sha=b=>createHash('sha256').update(b).digest('hex')
const digest=x=>sha(bytes(x))
const read=(file,summary)=>{const b=fs.readFileSync(file);if(summary)assert.equal(sha(b),summary);return JSON.parse(b)}
const report=read(path.join(round,'results.json'))
assert.ok(report.pass&&!report.drift.length)
const index=read(path.join(round,'plan.json'),report.inventory.sha256)
assert.equal(index.commands.length,report.results.length)
const products={}
for(const [i,r] of report.results.entries()){
  assert.equal(r.id,index.commands[i].id)
  assert.ok(r.pass&&!r.diagnostics&&!r.reason&&!r.exit&&!r.signal)
  const b=fs.readFileSync(path.join(round,r.output.file))
  assert.equal(b.length,r.output.bytes)
  assert.equal(sha(b),r.output.sha256)
  products[r.id]=r.output.file.endsWith('.json')?JSON.parse(b):b.toString('utf8')
}
function location(p){
  const dir=fs.realpathSync.native(p)
  const rel=path.relative(working,dir)
  assert.ok(rel&&!rel.startsWith('..')&&!path.isAbsolute(rel))
  return dir
}
const fmt=n=>String(n).padStart(3,'0')
function raw(v){
  const b=Buffer.from(v.base64,'base64')
  assert.equal(v.bytes,b.length)
  assert.equal(v.sha256,sha(b))
  return b
}
function inspect(title,base,pin){
  const home=location(base)
  const file=(f,h)=>read(path.join(home,f),h)
  const summary=file('score.json',pin)
  assert.equal(summary.mode,'public')
  assert.equal(summary.qualification,'practice-only')
  assert.equal(summary.kernelTransfer,'unproved')
  assert.equal(summary.transfer,'unproved')
  assert.equal(summary.gates.readyForAuthor,false)
  assert.ok(!fs.existsSync(path.join(home,'author.json')))
  const world=file('world.json',summary.world)
  const gate=file('gate.json',summary.criteria)
  const question=file('question.json',summary.question)
  assert.equal(gate.worldPin,summary.world)
  assert.equal(gate.questionPin,summary.question)
  assert.equal(question.worldPin,summary.world)
  raw(question.source)
  const plan=world.plan
  assert.equal(plan.executionDigest,summary.executionDigest)
  assert.equal(gate.executionDigest,summary.executionDigest)
  assert.equal(plan.tasks.length,summary.counts.slots)
  assert.equal(plan.programs.length*3,plan.tasks.length)
  assert.deepEqual(plan.limits.seeds,[17,43,107])
  assert.equal(plan.cost.slots,plan.tasks.length)
  const src=file('source-001.json',plan.sources.head)
  assert.equal(src.route,summary.route)
  raw(src.source)
  if(src.route==='language'){
    const link=file('comparison-001.json',plan.sources.comparison)
    for(const lane of ['A','B','joint']){
      const result=lane==='joint'?link:file(lane+'-001.json',link.seals[lane])
      const ticket=file('ticket-'+lane+'-001.json',result.ticket)
      assert.equal(ticket.lane,lane)
      assert.equal(ticket.head,plan.sources.head)
      const receipt=lane==='joint'?result.joint:result.receipt
      assert.equal(ticket.input,receipt.stats.inputSha)
      assert.equal(receipt.stats.outputSha,digest(receipt.reply))
      if(lane!=='joint')assert.deepEqual(raw(ticket.proposal),raw(result.proposal))
    }
  }else{
    assert.deepEqual(JSON.parse(raw(src.source)),plan.programs[0].setup)
    assert.equal(summary.selection,null)
    assert.equal(summary.independentTranscription,'not-applicable')
  }
  const details=summary.slots
  for(const row of details)file('observations/'+row.detail,row.detailSha)
  const traces=new Map()
  for(const phase of ['run','replay']){
    const prefix=phase+'/'
    const seal=file(prefix+'seal.json',summary[phase])
    const info=new Map(seal.inventory.map(([f,n,h])=>[f,{n,h}]))
    assert.deepEqual(fs.readdirSync(path.join(home,phase)).filter(x=>x!=='seal.json').sort(),[...info.keys()].sort())
    function checked(name){
      const data=info.get(name),f=path.join(home,prefix+name)
      assert.equal(fs.statSync(f).size,data.n)
      return read(f,data.h)
    }
    const registration=checked('start.json')
    assert.equal(registration.plan.worldPin,summary.world)
    assert.equal(registration.plan.criteriaPin,summary.criteria)
    assert.equal(registration.plan.prior,phase==='run'?null:summary.run)
    let previous=info.get('start.json').h
    const seen=[],actual=[]
    for(const [i,task] of registration.plan.tasks.entries()){
      const {role,...item}=task
      assert.deepEqual(item,plan.tasks[i])
      assert.equal(task.seed,[17,43,107][i%3])
      const decision=plan.programs.find(p=>p.id===task.id)
      const input=decision.setup?digest({setup:decision.setup,seed:task.seed}):null
      assert.equal(input,task.input)
      const expected=details[i][phase==='run'?'first':'replay']
      const f=fmt(i+1),ticket=f+'-ticket.json',result=f+'-result.json'
      if(!info.has(ticket)){
        assert.ok(seal.interrupted&&expected.code==='not-run')
        continue
      }
      const entry=checked(ticket)
      assert.equal(entry.previous,previous)
      assert.deepEqual(entry.task,task)
      if(!info.has(result)){
        assert.ok(seal.interrupted&&expected.code==='unknown-result')
        continue
      }
      const record=checked(result)
      previous=info.get(result).h
      assert.equal(record.ticket,info.get(ticket).h)
      const r=record.outcome
      assert.equal(expected.status,r.status)
      assert.equal(expected.code,r.code)
      if(!r.stats)continue
      seen.push(task.slot)
      assert.equal(r.stats.inputSha,input)
      if(r.reply)assert.equal(digest(r.reply),r.stats.outputSha)
      if(!r.reply?.trace)continue
      const trace=r.reply.trace
      actual.push(task.slot)
      assert.equal(expected.trace,digest(trace))
      if(phase==='run')traces.set(i,expected.trace)
      else assert.equal(expected.trace,traces.get(i))
      const time=new Map(trace.events.map(e=>[e.seq,e.at]))
      for(const c of details[i].checks)for(const n of c.seq??[])assert.ok(time.has(n)&&time.get(n)<=c.query.at)
      for(const x of details[i].candidates)for(const n of x.eventSeq)assert.ok(time.has(n)&&time.get(n)<=x.through)
    }
    const costs=summary.resources[phase==='run'?'first':'replay']
    assert.equal(seen.length,costs.launched)
    assert.equal(actual.length,costs.returnedTraces)
  }
  const {first,replay,transcription}=summary.resources
  return {title,pin,route:summary.route,programs:plan.programs.length,slots:plan.tasks.length,
    first:first.launched,replay:replay.launched,transcription:transcription.launched,
    verified:summary.counts.verified,events:summary.counts.events,opportunities:summary.counts.opportunities,
    peakKiB:Math.max(first.peakKiB??0,replay.peakKiB??0,transcription.peakKiB??0),
    workerMicros:[first,replay,transcription].reduce((n,x)=>n+x.userMicros+x.systemMicros,0),
    trialMs:[first,replay,transcription].reduce((n,x)=>n+x.measuredElapsedMs,0)}
}
const rows=[]
const run=(title,p,pin)=>rows.push(inspect(title,p,pin))
const pilot=products.rehearse
for(const name of ['positive','negative','kernel'])run(name,path.join(pilot.publicRoot,name),pilot[name].score)
for(const name of ['live-open','live-value']){
  const p=products[name]
  run(name,p.base,p.seals.at(-1))
}
const k=products['live-kernel']
run('activity',k.base,k.score)
const controls=products['live-controls']
for(const c of controls.controls)run(c.id,path.join(controls.base,c.id),c.pins.score)
const faults=products['live-faults']
for(const phase of ['run','replay','budget'])run('interruption-'+phase,path.join(faults.base,phase),faults[phase].measured.scorePin)
for(const line of products.regression.split(/\r?\n/)){
  const entry=line.replace(/^# /,'')
  if(!entry.startsWith('{"base":')||!entry.includes('"fieldsMissing"'))continue
  const p=JSON.parse(entry)
  run('partial-'+p.source.slice(0,10),p.base,p.scorePin)
}
const totals={}
for(const k of ['programs','slots','first','replay','transcription','verified','events','opportunities','workerMicros','trialMs'])
  totals[k]=+rows.reduce((n,x)=>n+x[k],0).toFixed(3)
totals.maxWorkerKiB=Math.max(...rows.map(x=>x.peakKiB))
console.log(JSON.stringify({scope:'explicitly indexed end-to-end development sessions only, excludes stand-alone probes and remaining unit tests',
  group,manifest:report.inventory.sha256,sessions:rows.length,totals,rows,external:0},null,2))
