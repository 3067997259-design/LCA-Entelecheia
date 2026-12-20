'use strict'
// Stand-alone evidence tool. Not included in the runtime's dependency graph.
// Compressed rows contain the complete public input, request controls, trace
// and independent review for every preregistered slot, in issuance order.
const {readFileSync,writeFileSync,existsSync,readdirSync}=require('node:fs')
const path=require('node:path')
const zlib=require('node:zlib')
const assert=require('node:assert/strict')
const {source,sha}=require('./pre.cjs')
const {verify}=require('./verify.cjs')
const root=path.resolve(__dirname,'../../../..')
const json=o=>Buffer.from(JSON.stringify(o,null,2)+'\n')
const relative=file=>path.relative(root,file).split(path.sep).join('/')
const folder=batch=>path.join(root,'evidence','e22-extension',batch,'1')
const read=(batch,name)=>readFileSync(path.join(folder(batch),name))
const write=(batch,name,data)=>writeFileSync(path.join(folder(batch),name),data,{flag:'wx'})
function sources(batch) {
  const p='prototype/e2/before/life/'
  const names=[
    'docs/29-before-blind-trial.md',p+'plan.json',p+'plan.sha256',p+'public/'+batch+'.json',
    p+batch.toLowerCase()+'.test.cjs',p+batch.toLowerCase()+'.md',
    ...Object.keys(require.cache).map(relative).filter(name=>name.startsWith('prototype/'))
  ]
  const fixed=[...new Set(names)].sort()
  return Object.fromEntries(fixed.map(name=>[name,sha(readFileSync(path.join(root,name)))]))
}
function witnesses(batch) {
  const names=readdirSync(folder(batch)).filter(name=>name!=='manifest.json').sort()
  return Object.fromEntries(names.map(n=>[n,sha(read(batch,n))]))
}
async function execute(batch){
  const {plan,lock}=source(batch)
  const {collect}=require('./checks-'+batch.toLowerCase()+'.cjs')
  const slots=[],packed=[],clock=[]
  const since=process.hrtime.bigint()
  const usage=process.cpuUsage()
  const beforeBytes=process.memoryUsage().rss
  const extra=await collect((kind,seed,name,fn)=>{
    assert.equal(kind,batch)
    const key=[batch,seed,name].join('/')
    assert.ok(!slots.some(row=>row.key===key),'duplicate-slot')
    const row={key,seed,name,status:'reserved'}
    slots.push(row)
    const started=process.hrtime.bigint()
    let entry={key,seed,name}
    try{
      const {setup,options,trace,proof,summary}=fn()
      entry={...entry,setup,options,trace,proof}
      const failed=summary.evidence.filter(x=>!x.pass).map(x=>x.id)
      Object.assign(row,{status:failed.length?'mismatch':trace.technical?'technical':'complete',
        failed,events:trace.events.length,windows:trace.choices.length,technical:trace.technical,
        applications:trace.choices.filter(c=>c.kind==='physical').length,
        inputBytes:Buffer.byteLength(JSON.stringify({setup,options})),
        traceBytes:Buffer.byteLength(JSON.stringify(trace)),
        evidence:summary.evidence.length,summary})
    }catch(err){
      row.status='error'
      row.reason=String(err?.message??'unclassified').slice(0,170)
      entry.reason=row.reason
    }
    const line=Buffer.from(JSON.stringify(entry)+'\n')
    packed.push(line)
    row.line=packed.length
    row.recordSha256=sha(line)
    const elapsedMs=Number(process.hrtime.bigint()-started)/1e6
    clock.push({key,elapsedMs})
    if(elapsedMs>plan.limits.timeoutMs)row.status='timeout'
  })
  const raw=Buffer.concat(packed)
  const compressed=zlib.gzipSync(raw,{level:9})
  assert.equal(slots.length,plan[batch].slots,'denominator')
  assert.ok(raw.length<=plan.limits.rawEvidenceBytesPerEdition,'storage')
  const sum=field=>slots.reduce((n,s)=>n+(s[field]??0),0)
  const max=field=>Math.max(...slots.map(s=>s[field]??0))
  const counts=Object.fromEntries(['complete','technical','error','timeout','mismatch'].map(k=>
    [k,slots.filter(s=>s.status===k).length]))
  const stats={registered:plan[batch].slots,recorded:slots.length,counts,windows:sum('windows'),
    events:sum('events'),applied:sum('applications'),technicalWindows:sum('technical'),
    assertions:sum('evidence'),maxWindows:max('windows'),maxEvents:max('events'),maxInputBytes:max('inputBytes'),
    maxTraceBytes:max('traceBytes'),rawBytes:raw.length,gzipBytes:compressed.length}
  const data={batch,lock,version:'life-evidence/1',stats,slots,...extra}
  const resources={runtime:process.version,arch:process.arch,os:process.platform,externalCalls:0,
    note:'One in-memory public batch including evidence checks, not a service benchmark. Timing includes review. Extra unit regressions are separate.',
    wallMs:Number(process.hrtime.bigint()-since)/1e6,cpuMicros:process.cpuUsage(usage),
    initialRss:beforeBytes,peakKiB:process.resourceUsage().maxRSS,clock,
    worstCase:{slots:slots.length,events:slots.length*plan.limits.events,windows:slots.length*plan.limits.opportunities,
      traceBytes:slots.length*plan.limits.traceBytes,slotWallMs:slots.length*plan.limits.timeoutMs}}
  return {data,raw,compressed,resources}
}
function assertOK(stats){
  assert.equal(stats.counts.error+stats.counts.timeout+stats.counts.mismatch,0,'incomplete-public-batch')
  assert.equal(stats.counts.technical,3,'fault-control')
  assert.equal(stats.technicalWindows,3,'fault-opportunity')
}
async function audit(batch,seal) {
  const {plan}=source(batch)
  let historical
  if(!seal){
    historical=JSON.parse(read(batch,'manifest.json'))
    assert.deepEqual(witnesses(batch),historical.artifacts)
  }
  const stored=JSON.parse(read(batch,'results.json'))
  const raw=zlib.gunzipSync(read(batch,'records.jsonl.gz'),{maxOutputLength:plan.limits.rawEvidenceBytesPerEdition})
  const lines=raw.toString('utf8').trimEnd().split('\n')
  assert.equal(lines.length,plan[batch].slots)
  assertOK(stored.stats)
  for(const [n,line] of lines.entries()){
    const entry=JSON.parse(line),slot=stored.slots[n]
    assert.equal(entry.key,slot.key)
    assert.equal(sha(line+'\n'),slot.recordSha256)
    assert.deepEqual(verify(entry.setup,entry.seed,entry.trace,entry.options),entry.proof)
  }
  const current=await execute(batch)
  assert.equal(sha(raw),sha(current.raw),'full-record-replay')
  assert.equal(sha(json(stored)),sha(json(current.data)),'planned-results')
  const manifest={version:'life-evidence/1',batch,node:process.version,plan:current.data.lock,
    command:'node --permission --allow-fs-read=. --max-old-space-size=192 prototype/e2/before/life/capture.cjs '+batch+' --verify',
    offline:true,fullRecordsSha256:sha(raw),checked:lines.length,sources:sources(batch),artifacts:witnesses(batch)}
  if(seal)write(batch,'manifest.json',json(manifest))
  else assert.deepEqual(manifest,historical)
  return {batch,checked:lines.length,records:manifest.fullRecordsSha256,stats:stored.stats}
}
async function main(batch,op){
  assert.ok(['D','E'].includes(batch))
  if(op==='--verify'||op==='--seal')return audit(batch,op==='--seal')
  assert.equal(op,'--capture')
  for(const name of ['results.json','records.jsonl.gz','resources.json','manifest.json'])
    assert.ok(!existsSync(path.join(folder(batch),name)),'already-captured')
  const {data,compressed,resources}=await execute(batch)
  write(batch,'records.jsonl.gz',compressed)
  write(batch,'resources.json',json(resources))
  write(batch,'results.json',json(data))
  assertOK(data.stats)
  return {batch,stats:data.stats}
}
if(require.main===module)main(...process.argv.slice(2)).then(x=>console.log(JSON.stringify(x)))
  .catch(err=>{console.error(err);process.exitCode=1})
module.exports={execute}
