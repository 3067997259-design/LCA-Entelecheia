'use strict'
const {verify,restore,describe,sha,label}=require('./recover.cjs')
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict')
const {spawnSync}=require('node:child_process')
const runtime='63c259c81e5d472b5f11c8d506070130cb04a1ecf84b80377a34ed6ec9048088'
const guard=`
  const m=require('node:module')
  const allowed=new Set(['fs','crypto','assert/strict','util','path','child_process','zlib'])
  m.registerHooks({resolve(name,context,forward){
    if(m.isBuiltin(name)&&!allowed.has(name.replace(/^node:/,'')))throw Error('offline')
    return forward(name,context)
  }})
  globalThis.fetch=undefined
  globalThis.WebSocket=undefined
  require('node:assert/strict').equal(process.permission.has('child'),false)
  require('node:assert/strict').equal(process.permission.has('worker'),false)
  process.argv=[process.execPath,require('node:path').resolve('tools/run22.cjs'),...process.argv.slice(1)]
  m.runMain()
`
function recoverPublic(name,pin,version,target){
  const folder=path.resolve('sealed/history',label(name))
  const checked=verify(folder,pin,name)
  const descriptor=describe(checked)
  assert.equal(descriptor.node.file.sha256,runtime)
  const executable=path.join(folder,'node.exe')
  const dir=restore(checked,process.cwd(),target)
  const sourcePath=path.join(dir,'runs')
  fs.mkdirSync(sourcePath)
  const args=['--permission','--allow-fs-read='+dir,'--allow-fs-write='+sourcePath,'--no-addons','-e',guard,version,'--cold']
  const env={SystemRoot:process.env.SystemRoot,TZ:'UTC'}
  const child=spawnSync(executable,args,{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:240000,maxBuffer:2e6})
  if(child.status!==0){
    console.error(child.stderr,child.stdout)
    throw child.error??Error('cold run failed '+child.status)
  }
  const answer=JSON.parse(child.stdout)
  const log=path.join(dir,answer.log)
  const content=fs.readFileSync(path.join(log,'evidence.json.gz'))
  const original=fs.readFileSync('evidence/e22/'+version+'/evidence.json.gz')
  assert.equal(sha(content),sha(original))
  for(const file of checked.manifest.files){
    assert.equal(sha(fs.readFileSync(path.join(dir,file.path))),file.sha256)
  }
  verify(folder,pin,name)
  return {verified:descriptor,restored:target,version,script:'node tools/run22.cjs '+version+' --cold',
    sourcesAfter:'identical',networkModules:'disabled',inheritedConfig:false,gitRequired:false,
    regeneratedArchive:sha(content),completed:new Date().toISOString(),exit:child.status,answer}
}
if(require.main===module){
  const [name,pin,version,target]=process.argv.slice(2)
  console.log(JSON.stringify(recoverPublic(name,pin,version,target),null,2))
}
module.exports={recoverPublic}
