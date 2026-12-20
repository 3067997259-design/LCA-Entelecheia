'use strict'
// Control plane: only payload() is visible to the execution child. Pass an
// empty environment and a closed list of readable source files.
const {spawnSync}=require('node:child_process')
const path=require('node:path')
const {createHash}=require('node:crypto')
const {isDeepStrictEqual:equal}=require('node:util')
const {execution:limits}=require('./plan.json')
const runtime=['before/pairs/worker.cjs','before/pairs/runtime.cjs','engine.cjs',
  'kernel/store.cjs','kernel/mechanics.cjs','rules/ordinary.cjs','rules/catalog.cjs',
  'rules/processes.cjs','rules/actions.cjs','rules/expansion.cjs','rules/community.cjs',
  'policy/local.cjs','blind/program.cjs','blind/limits.json'].sort()
const root=path.resolve(__dirname,'../..')
const args=['--no-addons','--max-old-space-size='+limits.heapMiB,'--permission',
  ...runtime.map(file=>'--allow-fs-read='+path.join(root,file)),path.resolve(__dirname,'worker.cjs')]
const sha=x=>createHash('sha256').update(x).digest('hex')
function payload(setup,seed,requests){
  const data={setup,seed}
  if(requests!==undefined)data.fixed=requests
  return JSON.stringify(data)
}
function isolated(input){
  const before=performance.now()
  const bytesIn=Buffer.byteLength(input)
  const receipt={bytesIn,input:sha(input),bytesOut:0,elapsedMs:0}
  const stop=(status,reason)=>({status,reason,receipt})
  if(bytesIn>limits.inputBytes)return stop('budget','input')
  const child=spawnSync(process.execPath,args,{cwd:root,input,env:{},encoding:'utf8',windowsHide:true,
    maxBuffer:limits.outputBytes,timeout:limits.maxMs})
  receipt.elapsedMs=Math.round((performance.now()-before)*1000)/1000
  receipt.bytesOut=Buffer.byteLength(child.stdout??'')
  receipt.exit=child.status
  if(child.error)return stop(['ETIMEDOUT','ENOBUFS'].includes(child.error.code)?'budget':'error',child.error.code)
  if(receipt.bytesOut>limits.outputBytes)return stop('budget','output')
  try{
    const cost=JSON.parse(child.stderr)
    if(child.status!==0)return stop('error',cost.error??'unexpected-exit')
    if(!equal(runtime,cost.runtime))return stop('error','module-list')
    const {userCPUTime,systemCPUTime,maxRSS}=cost
    if(![userCPUTime,systemCPUTime,maxRSS].every(x=>Number.isSafeInteger(x)&&x>=0))return stop('error','cost')
    Object.assign(receipt,{userCPUTime,systemCPUTime,maxRSS,output:sha(child.stdout)})
    const trace=JSON.parse(child.stdout)
    if(JSON.stringify(trace)!==child.stdout)return stop('error','output-roundtrip')
    if(trace.events.length>limits.maxEvents||trace.requests.length>limits.maxOpportunities||
      trace.now-trace.book.start>limits.maxStepsPerRun)return stop('budget','events')
    return {status:'ok',trace,receipt}
  }catch{return stop('error','worker-result')}
}
module.exports={runtime,payload,isolated}
