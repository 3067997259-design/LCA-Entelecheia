'use strict'
// Immutable development exercise receipts for F. This runner has no author,
// submission or capsule controls. Every material in its command list is public.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {spawnSync}=require('node:child_process')
const {sha}=require('../data.cjs')
const root=path.resolve(__dirname,'../../../../..')
const e=process.argv[2]
assert.ok((/^0[4-9]$/.test(e)||e==='inventory')&&process.argv.length===3)
const to=path.join(root,'evidence/e22-extension/F',e)
const trial='prototype/e2/before/trial/'
function write(name,data){
  const b=Buffer.isBuffer(data)?data:Buffer.from(JSON.stringify(data,null,2)+'\n')
  const p=path.join(to,name)
  fs.writeFileSync(p,b,{flag:'wx'})
  assert.ok(fs.readFileSync(p).equals(b))
  return {file:name,sha256:sha(b),bytes:b.length}
}
const commands=[
  {id:'regression',args:['--test','prototype/e2/before/public/review.test.cjs',
    ...fs.readdirSync(path.join(root,trial)).filter(x=>x.endsWith('.test.cjs')).sort().map(x=>trial+x)]},
  ...['isolation','live-screen','live-history','live-transcription','live-sources','live-kernel',
      'live-faults','live-open','live-value','live-controls','rehearse'].map(id=>({id,args:[trial+'development/'+id+'.cjs']}))
]
function snapshot(){
  const files=new Map()
  const add=file=>{
    if(files.has(file))return
    assert.ok(!file.includes('..')&&/^(?:prototype\/e2\/|tools\/snapshot\/)/.test(file),file)
    const b=fs.readFileSync(path.join(root,file))
    files.set(file,{sha256:sha(b),bytes:b.length})
    if(!file.endsWith('.cjs'))return
    for(const [,reference] of b.toString('utf8').matchAll(/require\(['"](\.[^'"]+)['"]\)/g)){
      const staged=file===trial+'development/isolation.cjs'&&
        ['./source/index.cjs','../engine.cjs','../blind/program.cjs'].includes(reference)
      const name=path.posix.join(staged?'prototype/e2/before':path.posix.dirname(file),reference)
      add(name)
    }
  }
  for(const {args} of commands)for(const name of args)if(!name.startsWith('--'))add(name)
  const map=JSON.parse(fs.readFileSync(path.join(root,trial,'../worker-files.json')))
  for(const name of [...map.transcription,...map.execution])add(name)
  for(const f of ['README.md','first-letter.md','cli.cjs','development/round.cjs','development/check-round.cjs','../public/hydro.txt',
    '../public/restated.txt','../public/cafe.txt','../public/activity.txt','../public/trading.txt','../public/scarcity.txt'])
      add(path.posix.join(trial,f))
  return Object.fromEntries([...files].sort(([a],[b])=>a<b?-1:a>b?1:0))
}
const before=snapshot()
if(e==='inventory'){
  console.log(JSON.stringify({files:Object.keys(before).length,commands:commands.length}))
  process.exit(0)
}
fs.mkdirSync(to)
const stamp=()=>new Date().toISOString()
const manifest={scope:'F development regression, prior public materials only, no issued capsule or author attestation',
  start:stamp(),runtime:{version:process.version,platform:process.platform,arch:process.arch,sha256:sha(fs.readFileSync(process.execPath))},
  commands,deadlineMsPerProcess:300000,files:before}
const inventory=write('plan.json',manifest)
const results=[]
for(const {id,args} of commands){
  const start=stamp(),at=performance.now()
  const proc=spawnSync(process.execPath,args,{cwd:root,windowsHide:true,env:{SystemRoot:process.env.SystemRoot,TZ:'UTC'},
    timeout:manifest.deadlineMsPerProcess,maxBuffer:16*1024*1024})
  const elapsedMs=+(performance.now()-at).toFixed(3)
  const record={id,start,end:stamp(),elapsedMs,exit:proc.status,signal:proc.signal,reason:proc.error?.code??null}
  const b=proc.stdout??Buffer.alloc(0)
  record.output=write(id+(id==='regression'?'.txt':'.json'),b)
  if(proc.stderr?.length)record.diagnostics=write(id+'.err.txt',proc.stderr)
  record.pass=proc.status===0&&!record.diagnostics&&!record.reason&&b.length>0
  if(id!=='regression')try{
    const data=JSON.parse(b)
    if(data.pass===false||data.passed===false||data.error)record.pass=false
  }catch{record.pass=false}
  results.push(record)
  console.log(JSON.stringify(record))
}
const after=snapshot()
const drift=[...new Set([...Object.keys(before),...Object.keys(after)])].filter(k=>before[k]?.sha256!==after[k]?.sha256)
if(drift.length)write('changed.json',after)
const report={inventory,start:manifest.start,end:stamp(),results,drift,
  firstDifference:results.find(x=>!x.pass)?.id??(drift.length?'changed-source':null),external:0}
report.pass=report.firstDifference===null
const receipt=write('results.json',report)
console.log(JSON.stringify({receipt,pass:report.pass,drift}))
if(!report.pass)process.exitCode=1
