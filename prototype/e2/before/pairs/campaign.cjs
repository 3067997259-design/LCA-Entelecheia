'use strict'
// Irreversible slot reservations for the public calibration. The first raw
// wave and the fresh verification wave finish before first scoring.
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const {gzipSync,gunzipSync}=require('node:zlib')
const {isDeepStrictEqual:equal}=require('node:util')
const {verify,manifest,json,save,evidence}=require('./lock.cjs')
const {isolated,payload}=require('./runner.cjs')
const {sha,plan}=require('./design.cjs')
const {review}=require('./review.cjs')
const classic=()=>fs.readFileSync(path.join(evidence,'legacy/observed.txt'),'utf8')
const clock=()=>new Date().toISOString()
const compressed=x=>gzipSync(json(x),{level:9})
const registered=['lock.sha256','lock.json','registration.json']
const expected=[...registered,'started.json','archive.json.gz','comparisons.json.gz',
  'rows.json','sensitivity.json','costs.json','summary.json','cold.json.gz']
const read=(dir,file)=>{
  const bytes=fs.readFileSync(path.join(dir,file))
  return JSON.parse(file.endsWith('.gz')?gunzipSync(bytes):bytes)
}
function nextSlot(r,s,archive){
  const source=r.setups[s.setup]
  const forced=s.forced?archive.traces[archive.slots[s.forced]?.output]:null
  if(s.forced&&!forced)return {status:'pending',reason:'request-source-failed',receipt:null}
  try{return isolated(payload(source,s.seed,forced?.requests))}
  catch{return {status:'error',reason:'invocation',receipt:null}}
}
function wave(p,where,mode){
  const archive={lock:p.id,slots:{},traces:{}}
  const costs={}
  const record=mode==='record',recover=mode==='recover'
  if(record)fs.mkdirSync(where)
  for(const s of p.registration.slots){
    const {slot}=s
    const reserved=path.join(where,slot+'.reserved'),file=path.join(where,slot+'.json.gz')
    if(record)save(reserved,json({slot,lock:p.id,time:clock()}))
    let x
    if(recover){
      if(fs.existsSync(reserved)&&fs.existsSync(file)){
        try{x=JSON.parse(gunzipSync(fs.readFileSync(file)))}catch{}
      }
      if(!x)x={status:'interrupted',reason:fs.existsSync(reserved)?'unfinished':'unstarted',receipt:null}
    }else x=nextSlot(p.registration,s,archive)
    if(record)save(file,compressed(x))
    if(x.status==='ok'){
      archive.traces[x.receipt.output]=x.trace
      archive.slots[slot]={status:'ok',input:x.receipt.input,output:x.receipt.output}
    }else archive.slots[slot]={status:x.status,reason:x.reason}
    costs[slot]=x.receipt
  }
  return {archive,costs}
}
function coldComparison(main,next,why=null){
  const different=[],traces={}
  for(const [slot,first] of Object.entries(main.slots)){
    const cold=next?.slots[slot]??null
    if(!cold||!equal(first,cold)){
      different.push({slot,first,cold})
      if(cold?.output)traces[cold.output]=next.traces[cold.output]
    }
  }
  return {checked:next?Object.keys(next.slots).length:0,why,different,traces,
    expected:sha(json(main)),actual:next?sha(json(next)):null}
}
function costsOf(items){
  const entries=Object.values(items).filter(Boolean)
  const sum=k=>entries.reduce((n,r)=>n+(r[k]??0),0)
  const max=k=>Math.max(0,...entries.map(r=>r[k]??0))
  return {children:entries.length,inputBytes:sum('bytesIn'),outputBytes:sum('bytesOut'),
    elapsedMs:Math.round(sum('elapsedMs')*1000)/1000,maxChildMs:max('elapsedMs'),maxChildRSSKiB:max('maxRSS'),
    userCPUTimeUs:sum('userCPUTime'),systemCPUTimeUs:sum('systemCPUTime')}
}
function writeResults(p,primary,cold,dir,recover){
  const archive=primary.archive
  const verification=coldComparison(archive,cold?.archive,recover?'interrupted':cold?null:'failed-slot')
  const write=(name,value)=>save(path.join(dir,name),name.endsWith('.gz')?compressed(value):json(value))
  write('archive.json.gz',archive)
  write('cold.json.gz',verification)
  const {summary,rows,studies,...comparisons}=review(p.registration,archive,classic())
  if(verification.different.length||verification.expected!==verification.actual||recover){
    summary.accepted=false
    summary.issues.push({error:recover?'interrupted':'cold-mismatch',different:verification.different.length})
  }
  write('comparisons.json.gz',comparisons)
  write('rows.json',rows)
  write('sensitivity.json',studies)
  const costs={primary:primary.costs,cold:cold?.costs??{},end:clock()}
  write('costs.json',costs)
  const timing={primary:costsOf(costs.primary),cold:costsOf(costs.cold),end:costs.end,start:read(p.dir,'started.json').time}
  const files={lock:p.id,summary,limits:p.registration.budgets,timing,cold:{checked:verification.checked,
    different:verification.different.length,expected:verification.expected,actual:verification.actual},
    external:0,scope:'public-only, structural track, deterministic'}
  write('summary.json',files)
  const journalBytes=fs.readdirSync(p.journal).reduce((n,k)=>n+fs.statSync(path.join(p.journal,k)).size,0)
  const materials=manifest(dir,expected)
  const body=json({version:p.version,lock:p.id,files:materials,journalBytes})
  const bytes=Object.values(materials).reduce((n,x)=>n+x.bytes,journalBytes+body.length+65)
  assert.ok(bytes<=plan.execution.artifactMiB*1048576,'storage-bound')
  save(path.join(dir,'manifest.json'),body)
  save(path.join(dir,'manifest.sha256'),sha(body)+'\n')
  return {accepted:summary.accepted,lock:p.id,manifest:sha(body),slots:summary.slots,
    cold:files.cold,issues:summary.issues.length,examples:summary.issues.slice(0,3),bytes,timing}
}
function run(p){
  fs.mkdirSync(path.dirname(p.journal),{recursive:true})
  assert.ok(!fs.existsSync(p.journal),'reserved-before')
  save(path.join(p.dir,'started.json'),json({version:p.version,lock:p.id,time:clock(),slots:p.registration.slots.length}))
  const primary=wave(p,p.journal,'record')
  verify(p.version)
  const complete=Object.values(primary.archive.slots).every(x=>x.status==='ok')
  const cold=complete?wave(p,p.journal,'cold'):null
  verify(p.version)
  return writeResults(p,primary,cold,p.dir,false)
}
function interrupted(p){
  assert.ok(fs.existsSync(p.journal)&&fs.existsSync(path.join(p.dir,'started.json'))&&
    !fs.existsSync(path.join(p.dir,'manifest.json')),'recovery-inapplicable')
  const dir=path.join(p.dir,'interrupted')
  fs.mkdirSync(dir)
  for(const file of [...registered,'started.json'])save(path.join(dir,file),fs.readFileSync(path.join(p.dir,file)))
  return writeResults(p,wave(p,p.journal,'recover'),null,dir,true)
}
function validate(p){
  const dir=p.dir
  const body=fs.readFileSync(path.join(dir,'manifest.json'))
  const id=sha(body)
  assert.equal(fs.readFileSync(path.join(dir,'manifest.sha256'),'utf8'),id+'\n','manifest')
  const m=JSON.parse(body)
  assert.equal(m.version,p.version)
  assert.equal(m.lock,p.id)
  assert.deepEqual(m.files,manifest(dir,expected),'archive-mismatch')
  assert.deepEqual(fs.readdirSync(dir).sort(),[...expected,'manifest.json','manifest.sha256'].sort(),'unexpected-artifact')
  const archive=read(dir,'archive.json.gz'),cold=read(dir,'cold.json.gz')
  const {summary,rows,studies,...comparisons}=review(p.registration,archive,classic())
  if(cold.different.length||cold.expected!==cold.actual){
    summary.accepted=false
    summary.issues.push({error:'cold-mismatch',different:cold.different.length})
  }
  assert.deepEqual(read(dir,'comparisons.json.gz'),comparisons,'comparison-recomputed')
  assert.deepEqual(read(dir,'rows.json'),rows,'predicate-recomputed')
  assert.deepEqual(read(dir,'sensitivity.json'),studies,'sensitivity-recomputed')
  const observed=read(dir,'summary.json'),cost=read(dir,'costs.json')
  assert.deepEqual(observed.summary,summary,'summary-recomputed')
  assert.deepEqual(observed.limits,p.registration.budgets,'limits')
  assert.deepEqual(observed.timing.primary,costsOf(cost.primary),'costs')
  assert.deepEqual(observed.timing.cold,costsOf(cost.cold),'costs-cold')
  assert.equal(observed.cold.expected,sha(json(archive)),'cold-reference')
  assert.equal(cold.expected,observed.cold.expected)
  assert.equal(cold.actual,observed.cold.actual)
  assert.equal(cold.checked,observed.cold.checked)
  if(summary.accepted){
    assert.equal(cold.checked,p.registration.slots.length)
    assert.equal(cold.why,null)
    assert.deepEqual(cold.different,[])
    assert.equal(cold.expected,cold.actual)
    for(const {slot} of p.registration.slots){
      for(const k of ['primary','cold']){
        assert.equal(cost[k][slot].input,archive.slots[slot].input)
        assert.equal(cost[k][slot].output,archive.slots[slot].output)
      }
    }
  }
  return {accepted:summary.accepted,lock:p.id,manifest:id,slots:summary.slots,
    legacy:summary.legacyMatches,comparisons:summary.comparisons,issues:summary.issues.length}
}
function replay(p){
  const checked=validate(p)
  assert.ok(checked.accepted,'incomplete-original')
  const fresh=wave(p,p.journal,'detached')
  const status=coldComparison(read(p.dir,'archive.json.gz'),fresh.archive)
  return {accepted:!status.different.length&&status.expected===status.actual,lock:p.id,checked:status.checked,
    different:status.different.length,expected:status.expected,actual:status.actual,cost:costsOf(fresh.costs)}
}
if(require.main===module){
  const [command,version,...rest]=process.argv.slice(2)
  assert.ok(['run','verify','recover','replay'].includes(command)&&version&&!rest.length,'run|verify|recover|replay vN')
  const p=verify(version)
  const report=({run,verify:validate,recover:interrupted,replay})[command](p)
  console.log(JSON.stringify(report))
  if(!report.accepted)process.exitCode=1
}
module.exports={validate}
