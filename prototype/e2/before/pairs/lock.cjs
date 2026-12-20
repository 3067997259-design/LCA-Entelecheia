'use strict'
// Enrollment and source lock only. The registered data are complete before a
// single child runs. Never import generated reports during preregistration.
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const {register,plan,sha}=require('./design.cjs')
const {runtime}=require('./runner.cjs')
const root=path.resolve(__dirname,'../../../..')
const evidence=path.join(root,'evidence/e22-extension/B')
const runs=path.join(root,'runs/29-pairs')
const rel=p=>path.relative(root,p).split(path.sep).join('/')
const json=x=>Buffer.from(JSON.stringify(x)+'\n')
function place(version){
  assert.match(version,/^v[1-9][0-9]{0,2}$/)
  return {version,dir:path.join(evidence,version),journal:path.join(runs,version)}
}
function save(file,bytes){
  const fd=fs.openSync(file,'wx')
  try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
}
function files(){
  const set=new Set()
  function add(filename){
    const name=rel(filename)
    assert.match(name,/^(?:prototype\/e2\/|evidence\/e22-extension\/A\/v1\/hydro\.json$)/)
    assert.ok(!name.includes('..'),'unexpected-source')
    set.add(name)
  }
  function walk(m){
    if(set.has(rel(m.filename)))return
    add(m.filename)
    for(const child of m.children)walk(child)
  }
  for(const name of ['./design.cjs','./truth.cjs','./review.cjs','./index.cjs','./runner.cjs','./worker.cjs']){
    require(name)
    walk(require.cache[require.resolve(name)])
  }
  for(const file of runtime)add(path.join(root,'prototype/e2',file))
  for(const file of ['lock.cjs','campaign.cjs','audit.cjs','protocol.md','runtime.test.cjs',
    'variants.test.cjs','sensitivity.test.cjs','difference.test.cjs','admission.test.cjs'])add(path.join(__dirname,file))
  for(const file of ['docs/29-before-blind-trial.md','prototype/e2/before/public/hydro.txt',
    'evidence/e22/open-2/cases.json','evidence/e22/open-2/evidence.json.gz',
    'evidence/e22-extension/B/legacy/reproduce.ps1','evidence/e22-extension/B/legacy/receipt.json',
    'evidence/e22-extension/B/legacy/observed.txt'])set.add(file)
  return [...set].sort()
}
function manifest(dir,names){
  return Object.fromEntries([...names].sort().map(name=>{
    const file=path.join(dir,name)
    assert.ok(fs.lstatSync(file).isFile(),'regular-file-only')
    const data=fs.readFileSync(file)
    return [name,{sha256:sha(data),bytes:data.length}]
  }))
}
function build(version){
  const {dir,journal}=place(version)
  const {arch,platform,version:node}=process
  assert.deepEqual({arch,platform,node},
    {arch:plan.execution.arch,platform:plan.execution.platform,node:plan.execution.node},'runtime')
  const registration=register(),data=json(registration)
  const lock={version,format:'paired-lock/1',scope:'public-structural-calibration',
    node:{arch,platform,node,sha256:sha(fs.readFileSync(process.execPath))},
    sources:manifest(root,files()),readable:runtime,registration:sha(data),budgets:registration.budgets}
  const bytes=json(lock),id=sha(bytes)
  return {version,dir,journal,registration,data,lock,bytes,id}
}
function seal(version){
  const p=build(version)
  assert.ok(!fs.existsSync(p.journal),'prior-reservations')
  fs.mkdirSync(p.dir)
  save(path.join(p.dir,'registration.json'),p.data)
  save(path.join(p.dir,'lock.json'),p.bytes)
  save(path.join(p.dir,'lock.sha256'),p.id+'\n')
  return p
}
function verify(version){
  const p=build(version)
  const same=(name,body)=>assert.ok(fs.readFileSync(path.join(p.dir,name)).equals(body),name+' drift')
  same('lock.sha256',Buffer.from(p.id+'\n'))
  same('lock.json',p.bytes)
  same('registration.json',p.data)
  return p
}
if(require.main===module){
  const [command,version,...rest]=process.argv.slice(2)
  assert.ok(['check','seal','verify'].includes(command)&&version&&!rest.length,'check|seal|verify vN')
  const x=({check:build,seal,verify})[command](version)
  console.log(JSON.stringify({command,version,lock:x.id,sources:Object.keys(x.lock.sources).length,
    registration:x.lock.registration,budgets:x.lock.budgets}))
}
module.exports={verify,manifest,json,save,evidence,place}
