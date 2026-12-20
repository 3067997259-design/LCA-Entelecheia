'use strict'
const path=require('node:path')
const {spawnSync}=require('node:child_process')
const {limits,parseProgram}=require('./program.cjs')
const {must,strict,sha}=require('./bytes.cjs')
const dependencies=['kernel/store.cjs','kernel/mechanics.cjs','policy/local.cjs','engine.cjs',
  'rules/actions.cjs','rules/catalog.cjs','rules/community.cjs','rules/expansion.cjs','rules/ordinary.cjs',
  'rules/processes.cjs','blind/worker.cjs','blind/limits.json','blind/program.cjs','blind/bytes.cjs']
  .map(s=>'prototype/e2/'+s)
function launch(program){
  const input=Buffer.from(JSON.stringify(parseProgram(program)))
  must(input.length<=limits.inputBytes,'input-bytes')
  const dir=path.resolve(__dirname,'../../..')
  const allowed=dependencies.map(x=>'--allow-fs-read='+path.join(dir,x))
  const args=['--permission','--no-addons','--max-old-space-size='+limits.heapMiB,...allowed,path.join(__dirname,'worker.cjs')]
  const started=new Date().toISOString(),initial=performance.now()
  const result=spawnSync(process.execPath,args,{input,cwd:dir,env:{SystemRoot:process.env.SystemRoot,TZ:'UTC'},
    windowsHide:true,maxBuffer:limits.outputBytes,timeout:limits.timeoutMs})
  const elapsedMs=+(performance.now()-initial).toFixed(3)
  const {stdout,stderr,status:exit,signal,error}=result
  const output=stdout??Buffer.alloc(0),diagnostics=stderr??Buffer.alloc(0)
  const stats={started,launched:Number.isInteger(result.pid)&&result.pid>0,elapsedMs,exit,signal,outputBytes:output.length,outputSha256:sha(output),
    inputBytes:input.length,program:sha(input),stderr:diagnostics.toString('utf8').slice(0,512)}
  const failed=code=>({status:'error',code,stats,partial:output.toString('base64')})
  if(error)return failed(error.code==='ETIMEDOUT'?'timeout':error.code==='ENOBUFS'?'output-budget':'launch-'+error.code)
  if(exit!==0||signal||diagnostics.length)return failed('process')
  if(elapsedMs>limits.timeoutMs)return failed('timeout')
  if(output.length>limits.outputBytes)return failed('output-budget')
  let data
  try{data=strict(output)}catch{return failed('unreadable')}
  if(data.program!==stats.program||!['complete','error'].includes(data.status))return failed('receipt')
  return {status:data.status,code:data.code,data,stats}
}
module.exports={launch,dependencies}
