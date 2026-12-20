'use strict'
const path=require('node:path'),fs=require('node:fs')
const {spawnSync}=require('node:child_process')
const {limits}=require('./limits.cjs')
const {request}=require('./input.cjs')
const {shape,must,list,distinct,json,sha,parse,integer,equal}=require('./data.cjs')
const root=path.resolve(__dirname,'../../../..')
const name=role=>'prototype/e2/before/trial/'+role+'-worker.cjs'
function isolationMap(map){
  shape(map,['format','transcription','execution'])
  must(map.format==='isolation/2','allow-version')
  for(const role of ['transcription','execution']){
    const other=role==='transcription'?'execution':'transcription'
    const allowed=map[role]
    list(allowed,256,1)
    distinct(allowed)
    must(allowed.includes(name(role))&&!allowed.includes(name(other)),'entry')
    for(const p of allowed){
      must(typeof p==='string'&&/^prototype\/e2\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9._-]+\.(?:cjs|json)$/.test(p)&&
        !p.includes('..')&&!/\/(?:test|development|trial-data|submissions|evidence)\/|\.test\.|(?:criteria|grading|session|support|author|pilot)\.cjs$/.test(p),'allow-member')
      if(role==='execution')must(!p.endsWith('/compile.cjs')&&!/\/(?:public|review|transcript)\//.test(p)&&
        !/\/(?:published\.json|review\.cjs|transcript\.cjs)$/.test(p),'execution-role')
      else must(!p.endsWith('/execute.cjs'),'transcription-role')
      const f=path.join(root,p)
      must(fs.lstatSync(f).isFile()&&path.relative(f,fs.realpathSync.native(f))==='','allow-file')
    }
  }
  return map
}
function launch(role,data,map){
  must(role==='execution'||role==='transcription','role')
  if(role==='execution')request(data)
  else shape(data,['text','clarifications','choices'])
  const files=isolationMap(map)[role]
  const raw=json(data)
  const cap=role==='execution'?limits.outputBytes:limits.transcriptBytes
  must(raw.length<=(role==='execution'?limits.inputBytes:limits.requestBytes),'input-budget')
  const allow=files.map(f=>'--allow-fs-read='+path.join(root,f))
  const flags=['--permission','--no-addons','--max-old-space-size='+limits.heapMiB,...allow,path.join(root,name(role))]
  const started=new Date().toISOString(),begin=performance.now()
  const result=spawnSync(process.execPath,flags,{cwd:root,input:raw,windowsHide:true,
    env:{SystemRoot:process.env.SystemRoot,TZ:'UTC'},maxBuffer:cap,timeout:limits.timeoutMs})
  const elapsedMs=+(performance.now()-begin).toFixed(3)
  const output=result.stdout??Buffer.alloc(0),diagnostics=result.stderr??Buffer.alloc(0)
  const stats={started,elapsedMs,launched:integer(result.pid,1,0x7fffffff),exit:result.status,signal:result.signal,
    inputSha:sha(raw),inputBytes:raw.length,outputSha:sha(output),outputBytes:output.length,
    allow:sha(json(files)),diagnostics:diagnostics.length?sha(diagnostics):null}
  function fail(code){
    return {status:'error',code,stats,partial:output.toString('base64')}
  }
  if(result.error)return fail(result.error.code==='ETIMEDOUT'?'timeout':
    result.error.code==='ENOBUFS'?'output-budget':'launch-fault')
  if(!stats.launched||stats.exit!==0||stats.signal||diagnostics.length)return fail('process')
  if(elapsedMs>limits.timeoutMs)return fail('timeout')
  let reply
  try{reply=parse(output,cap)}catch{return fail('unreadable')}
  if(reply.input!==stats.inputSha||!['complete','error'].includes(reply.status)||
    !equal(output,json(reply)))return fail('bad-receipt')
  return {status:reply.status,code:reply.code,stats,reply}
}
module.exports={isolationMap,launch}
