'use strict'
const fs=require('node:fs')
const {isDeepStrictEqual:equal}=require('node:util')
const {limits,compile}=require('./program.cjs')
const {launch}=require('./launch.cjs')
const {must,sha,fingerprint,strict}=require('./bytes.cjs')
const {fresh,child,present,read,store,time}=require('./intake.cjs')
const slot=(n,part)=>String(n+1).padStart(3,'0')+'-'+part+'.json'
const fault=code=>({status:'error',code})
function schedule(plan,prior){
  const result=[]
  for(const [i,world] of plan.worlds.entries())for(const [j,seed] of limits.seeds.entries()){
    const n=result.length
    const disposition=world.setup===null?'gap':prior&&prior.results[n].status!=='complete'?'ineligible':'execute'
    const program=world.setup===null?null:plan.pin.programs[i].programs[j].sha256
    result.push({i,j,id:world.id,n,seed,program,disposition})
  }
  return result
}
function context(session,lock,plan,prior){
  const tasks=schedule(plan,prior)
  const phase=prior?'audit':'first'
  return {edition:session.edition,mode:session.mode,phase,lock,precedent:prior?.pin??null,tasks}
}
function contents(d){
  return fs.readdirSync(d).sort().filter(n=>n!=='seal.json').map(n=>{
    must(n==='start.json'||/^[0-9]{3}-(ticket|result)\.json$/.test(n),'unknown-batch-member')
    return [n,fingerprint(read(d,n))]
  })
}
function seal(session,ctx,interrupted){
  const {phase,lock}=ctx,d=child(session.dir,phase)
  must(!present(d,'seal.json'),'already-sealed')
  session.locked(lock)
  const edition=session.guard()
  const binding={phase,lock,interrupted,edition,at:time(),inventory:contents(d)}
  const pin=store(d,'seal.json',binding)
  session.guard()
  return {pin,...binding}
}
function closed(session,ctx,pin){
  const {phase,tasks,lock}=ctx,d=child(session.dir,phase)
  const bytes=read(d,'seal.json'),seal=strict(bytes)
  must(sha(bytes)===pin&&seal.lock===lock&&seal.phase===phase&&seal.edition===session.edition&&
    typeof seal.interrupted==='boolean'&&equal(contents(d),seal.inventory),'series-changed')
  const results=[]
  let broken=false,previous=null
  try{
    const s=read(d,'start.json')
    must(equal(strict(s).context,ctx),'context')
    previous=sha(s)
  }catch(e){
    if(!seal.interrupted)throw e
    broken=true
  }
  const validFiles=new Set(['start.json'])
  for(const task of tasks){
    const t=slot(task.n,'ticket'),o=slot(task.n,'result')
    validFiles.add(t);validFiles.add(o)
    if(broken){
      results.push(fault('not-run'))
      continue
    }
    try{
      const ticket=read(d,t),promise=strict(ticket)
      must(promise.lock===lock&&promise.previous===previous&&promise.phase===phase&&equal(promise.task,task),'slot')
      const raw=read(d,o),record=strict(raw)
      must(record.ticket===sha(ticket)&&record.phase===phase&&record.n===task.n,'result-slot')
      const r=record.result
      if(task.disposition==='execute')must(['complete','error'].includes(r.status),'outcome')
      else must(r.status===task.disposition,'non-execution')
      results.push(r)
      previous=sha(raw)
    }catch(e){
      if(!seal.interrupted)throw e
      results.push(fault(present(d,t)?'unknown-result':'not-run'))
      broken=true
    }
  }
  must(seal.inventory.every(([n])=>validFiles.has(n)),'extra-slot')
  return {phase,pin,interrupted:seal.interrupted,results}
}
function runSeries(session,lock,plan,prior=null){
  const ctx=context(session,lock,plan,prior)
  const {tasks,phase}=ctx
  session.guard()
  const d=fresh(session.dir,phase)
  let previous=store(d,'start.json',{context:ctx,at:time()})
  for(const task of tasks){
    session.guard()
    session.locked(lock)
    must(!present(d,'seal.json'),'terminated')
    const {i,n,seed,disposition}=task
    const ticket=store(d,slot(n,'ticket'),{task,previous,at:time(),phase,lock})
    // Only an exclusive, flushed reservation authorizes a worker. A process
    // dying anywhere after the reservation is never automatically restarted.
    let result
    if(disposition!=='execute')result={status:disposition,code:'no-execution'}
    else{
      const program=compile(plan.worlds[i].setup,seed)
      must(sha(Buffer.from(JSON.stringify(program)))===task.program,'program-drift')
      try{result=launch(program)}catch(e){result=fault('process-'+e.message.slice(0,128))}
    }
    must(!present(d,'seal.json'),'terminated')
    previous=store(d,slot(n,'result'),{ticket,phase,n,at:time(),result})
  }
  const end=seal(session,ctx,false)
  return closed(session,ctx,end.pin)
}
function interrupted(session,lock,plan,prior=null){
  const ctx=context(session,lock,plan,prior)
  const sealResult=seal(session,ctx,true)
  return closed(session,ctx,sealResult.pin)
}
function recover(session,lock,plan,pin,prior=null){
  return closed(session,context(session,lock,plan,prior),pin)
}
function describe(batch){
  return {phase:batch.phase,pin:batch.pin,interrupted:batch.interrupted,results:batch.results.map((r,i)=>
    ({slot:i+1,status:r.status,code:r.code,output:r.stats?.outputSha256??null}))}
}
module.exports={recover,describe,runSeries,interrupted,context,slot}
