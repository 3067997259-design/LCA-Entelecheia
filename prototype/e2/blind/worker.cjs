'use strict'
// This program reads one bounded JSON document, then exits. The process
// launcher grants read access to these sources only. No callbacks, registry,
// evaluation criteria or textual scenario are available in this process.
const fs=require('node:fs')
const mod=require('node:module')
const allowed=new Set(['node:fs','node:crypto','node:util'])
mod.registerHooks({resolve(name,ctx,next){
  if(mod.isBuiltin(name)&&!allowed.has(name))throw Error('offline')
  return next(name,ctx)
}})
globalThis.fetch=undefined
globalThis.WebSocket=undefined
const {must,json,strict,sha}=require('./bytes.cjs')
const {parseProgram,limits}=require('./program.cjs')
const {World}=require('../engine.cjs')

function execute(raw){
  const {book,until,inputs}=parseProgram(strict(raw))
  const world=new World(book),receipts=[]
  const emit=(status,code)=>{
    const ok=status==='complete'
    const views=ok?Object.fromEntries(book.entities.filter(e=>e.caps.includes('person')).map(e=>[e.id,world.view(e.id)])):null
    const trace={book,events:world.events(),now:world.now,next:world.next,views,tasks:world.tasks()}
    return {status,code,receipts,trace}
  }
  function settle(at){
    return world.advance(at,{limit:limits.events-world.head}).code!=='budget'
  }
  try{
    for(const d of inputs){
      if(!settle(d.at)||world.head>=limits.events)return emit('error','event-budget')
      const {id,actor,action,message,to,stage,unit}=d
      let result
      switch(d.kind){
        case 'attempt':result=world.do(actor,action,id);break
        case 'receipt':result=world.confirm(world.scope,{message,to,stage},id);break
        case 'install':result=world.applyGrant(world.grant({op:'install',unit},id));break
        case 'joint':result=world.compete(d.parties.map(x=>world.bind(x.actor,{op:'take',item:d.item},x.id)),id);break
        case 'survey':result=world.search(actor,unit,id);break
        default:throw Error('operation')
      }
      receipts.push({id,at:d.at,result})
      if(result.status==='rejected')return emit('error','invalid-input')
    }
    if(!settle(until))return emit('error','event-budget')
    must(world.now===until&&world.settled===until,'unsettled')
    return emit('complete','settled')
  }catch(e){
    return emit('error','execution-'+e.message)
  }
}
function main(){
  must(process.permission&&['fs.write','child','worker','addons','inspector'].every(k=>!process.permission.has(k)),'isolation')
  must(!process.permission.has('fs.read')&&!process.permission.has('fs.read',process.cwd()),'input-isolation')
  must(process.version===limits.runtime&&process.arch===limits.arch&&process.platform===limits.platform,'runtime')
  const raw=fs.readFileSync(0)
  must(raw.length<=limits.inputBytes,'input-bytes')
  const result=execute(raw)
  const usage=process.resourceUsage()
  const output=json({...result,program:sha(raw),usage:{userMicros:usage.userCPUTime,sysMicros:usage.systemCPUTime,peakKiB:usage.maxRSS}})
  if(output.length>limits.outputBytes){
    process.stdout.write(json({status:'error',code:'output-budget',program:sha(raw),produced:output.length,sha256:sha(output)}))
  }else process.stdout.write(output)
}
try{main()}catch(e){process.stderr.write(String(e.message).slice(0,256));process.exitCode=1}
