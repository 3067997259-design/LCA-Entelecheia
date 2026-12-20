'use strict'
// Loaded before either backend. Deliberately two distinct entry points.
// Only the controller knows the trial directory and the subsequent question.
const fs=require('node:fs')
const mod=require('node:module')
const builtin=new Set(['node:fs','node:path','node:crypto','node:util','node:assert/strict'])
mod.registerHooks({resolve(name,context,next){
  if(mod.isBuiltin(name)&&!builtin.has(name))throw Error('offline')
  return next(name,context)
}})
globalThis.fetch=undefined
globalThis.WebSocket=undefined
const {limits}=require('./limits.cjs')
const {sha,json,parse,must,shape,object,plain,list}=require('./data.cjs')

function execute(raw,run){
  const request=parse(raw,limits.inputBytes)
  const trace=run(request)
  must(object(trace)&&Array.isArray(trace.events),'trace')
  const opportunities=trace.events.reduce((n,e)=>n+(e.audit?.windows?.length??0),0)
  const problem=trace.events.length>limits.events?'event-budget':
    opportunities>limits.opportunities?'opportunity-budget':
    trace.now!==request.setup.until||trace.next!==null&&!(trace.next>trace.now)?'unsettled':null
  return {status:problem?'error':'complete',code:problem??'settled',trace}
}
function transcribe(raw,compile){
  const req=parse(raw,limits.requestBytes)
  shape(req,['text','clarifications','choices'])
  list(req.clarifications,limits.rounds-1)
  for(const s of [req.text,...req.clarifications]){
    must(typeof s==='string','text')
    plain(Buffer.from(s))
  }
  must(object(req.choices),'choices')
  const draft=compile(req.text,{clarifications:req.clarifications,choices:req.choices})
  must(draft?.format==='transcription/2','draft')
  return {status:'complete',code:'compiled',draft}
}
function main(role,fn){
  const limit=role==='execution'?limits.outputBytes:limits.transcriptBytes
  let raw=Buffer.alloc(0),value
  try{
    must(process.permission&&['fs.write','child','worker','addons','inspector'].every(k=>!process.permission.has(k))&&
      !process.permission.has('fs.read')&&!process.permission.has('fs.read',process.cwd()),'isolation')
    must(process.version===limits.runtime&&process.arch===limits.arch&&process.platform===limits.platform,'runtime')
    must(process.argv.length===2,'arguments')
    raw=fs.readFileSync(0)
    value=role==='execution'?execute(raw,fn):transcribe(raw,fn)
  }catch(e){
    const known=['event-budget','input-budget','opportunity-budget','isolation','runtime','trace','unsettled',
      'arguments','draft','choices','budget','output-budget','world-fields','horizon','choice','invalid-input']
    value={status:'error',code:known.includes(e?.message)?e.message:
      role==='execution'?'execution-fault':'transcription-fault',diagnostic:sha(Buffer.from(String(e?.message)))}
  }
  const use=process.resourceUsage()
  const input=sha(raw),usage={userMicros:use.userCPUTime,systemMicros:use.systemCPUTime,peakKiB:use.maxRSS}
  const out=json({...value,input,usage})
  if(out.length<=limit)process.stdout.write(out)
  else process.stdout.write(json({status:'error',code:'output-budget',input,usage,produced:out.length,diagnostic:sha(out)}))
}
module.exports={main}
