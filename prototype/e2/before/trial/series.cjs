'use strict'
const {Criteria}=require('./criteria.cjs')
const {limits}=require('./limits.cjs')
const {must,json,strict,sha,digest,pin,equal,label}=require('./data.cjs')
const {fresh,has,dir,names,bytes,append,read,now,num}=require('./archive.cjs')
const {stamp,check}=require('./letters.cjs')
const slotFile=(slot,suffix)=>num(slot)+'-'+suffix+'.json'

function schedule(t,ctx,first){
  const phase=first?'replay':'run'
  const tasks=ctx.world.tasks.map((x,i)=>{
    const role=x.input===null?'gap':first&&first.results[i].status!=='complete'?'ineligible':'execute'
    return {...x,role}
  })
  return {phase,edition:t.edition,mode:t.mode,criteriaPin:ctx.criteriaPin,worldPin:ctx.worldPin,
    execution:ctx.world.executionDigest,prior:first?.pin??null,tasks}
}
function brief(task,r){
  const s=r.stats
  const events=r.reply?.trace?.events
  return {slot:task.slot,id:task.id,seed:task.seed,status:r.status,code:r.code,input:task.input,
    launched:s?.launched??false,output:s?.outputSha??null,trace:r.reply?.trace?digest(r.reply.trace):null,
    inputBytes:s?.inputBytes??null,outputBytes:s?.outputBytes??null,
    returnedEvents:Array.isArray(events)?events.length:null,
    returnedOpportunities:Array.isArray(events)?events.reduce((n,e)=>n+(e.audit?.windows?.length??0),0):null,
    elapsedMs:s?.elapsedMs??null,usage:r.reply?.usage??null}
}
function snapshot(d){
  return names(d).filter(f=>f!=='seal.json').map(file=>{
    must(file==='start.json'||/^\d{3}-(ticket|result)\.json$/.test(file),'batch-member')
    const b=bytes(d,file)
    return [file,b.length,sha(b)]
  })
}
// A broken tail is meaningful only when explicitly closed as interrupted.
// File order, IDs and predecessor receipts are part of the seal.
function inspect(session,plan,d,inventory,interrupted){
  const byName=new Map(inventory.map(([name,n,h])=>[name,[n,h]]))
  const files=new Set(['start.json'])
  function take(name){
    const b=bytes(d,name),h=sha(b)
    must(equal(byName.get(name),[b.length,h]),'batch-member')
    return {value:strict(b),hash:h}
  }
  let previous=null,broken=false
  try{
    const start=take('start.json')
    check(session,start.value)
    must(equal(start.value.plan,plan),'batch-context')
    previous=start.hash
  }catch(e){
    if(!interrupted)throw e
    broken=true
  }
  const results=[]
  for(const task of plan.tasks){
    const n=task.slot,ticket=slotFile(n,'ticket'),result=slotFile(n,'result')
    files.add(ticket);files.add(result)
    if(broken){
      results.push(brief(task,{status:'error',code:byName.has(ticket)?'unknown-result':'not-run'}))
      continue
    }
    try{
      const a=take(ticket),b=take(result)
      must(a.value.previous===previous&&a.value.criteriaPin===plan.criteriaPin&&
        a.value.phase===plan.phase&&equal(a.value.task,task),'reservation')
      must(b.value.ticket===a.hash&&b.value.slot===n&&b.value.phase===plan.phase,'completion')
      const r=b.value.outcome
      must(label(r.code)&&(
        task.role==='execute'?['complete','error'].includes(r.status):r.status===task.role
      ),'disposition')
      if(r.stats)must(r.stats.inputSha===task.input,'slot-input')
      results.push(brief(task,r))
      previous=b.hash
    }catch(e){
      if(!interrupted)throw e
      results.push(brief(task,{status:'error',code:byName.has(ticket)?'unknown-result':'not-run'}))
      broken=true
    }
  }
  must(inventory.every(([file])=>files.has(file)),'extra-slot')
  return results
}
function close(session,ctx,first,interrupted){
  const plan=schedule(session,ctx,first),d=dir(session.dir,plan.phase)
  must(!has(d,'seal.json'),'already-sealed')
  session.guard()
  session.locked(ctx.criteriaPin)
  const inventory=snapshot(d)
  const results=inspect(session,plan,d,inventory,interrupted)
  const seal=stamp(session,{phase:plan.phase,criteriaPin:ctx.criteriaPin,prior:plan.prior,
    interrupted,inventory,summary:digest(results)})
  append(d,'seal.json',seal)
  session.guard()
  return recover(session,ctx,first,digest(seal))
}
function recover(session,ctx,first,pinValue){
  const plan=schedule(session,ctx,first),d=dir(session.dir,plan.phase)
  const r=read(d,'seal.json'),s=r.value
  pin(r.pin,pinValue,'batch-pin')
  check(session,s)
  must(s.phase===plan.phase&&s.criteriaPin===plan.criteriaPin&&s.prior===plan.prior&&
    typeof s.interrupted==='boolean'&&equal(s.inventory,snapshot(d)),'batch-changed')
  const results=inspect(session,plan,d,s.inventory,s.interrupted)
  pin(digest(results),s.summary,'batch-summary')
  const inventory=new Map(s.inventory.map(([name,n,h])=>[name,h]))
  function get(index){
    const reference=results[index]
    if(['not-run','unknown-result'].includes(reference.code))return {status:'error',code:reference.code}
    const f=slotFile(index+1,'result'),record=read(d,f)
    pin(record.pin,inventory.get(f),'result-changed')
    return record.value.outcome
  }
  return {phase:plan.phase,pin:r.pin,interrupted:s.interrupted,results,get}
}
function publicReceipt(batch){
  const {phase,pin,interrupted,results}=batch
  return {phase,pin,interrupted,results}
}
function issue(session,ctx,first){
  const plan=schedule(session,ctx,first),{phase}=plan
  session.guard()
  const d=fresh(session.dir,phase)
  let previous=append(d,'start.json',stamp(session,{plan}))
  for(const task of plan.tasks){
    session.guard()
    must(!has(d,'seal.json'),'phase-closed')
    const ticket=append(d,slotFile(task.slot,'ticket'),{
      phase,criteriaPin:ctx.criteriaPin,previous,task,at:now()})
    let outcome={status:task.role,code:'not-applicable'}
    if(task.role==='execute'){
      const setup=ctx.world.programs.find(p=>p.id===task.id).setup
      const request={setup,seed:task.seed}
      pin(digest(request),task.input,'changed-program')
      try{outcome=session.ports.execute(request)}
      catch{outcome={status:'error',code:'launch-fault'}}
    }
    must(!has(d,'seal.json'),'phase-closed')
    const record={phase,slot:task.slot,ticket,at:now(),outcome}
    if(json(record).length>limits.slotBytes){
      record.outcome={status:'error',code:'record-budget',diagnostic:digest(outcome),
        ...(outcome.stats?{stats:outcome.stats}:{})}
    }
    previous=append(d,slotFile(task.slot,'result'),record)
  }
  return close(session,ctx,first,false)
}
class Series extends Criteria{
  run(criteriaPin){
    this.guard()
    return publicReceipt(issue(this,this.locked(criteriaPin),null))
  }
  replay(criteriaPin,runPin){
    this.guard()
    const ctx=this.locked(criteriaPin)
    const first=recover(this,ctx,null,runPin)
    const batch=issue(this,ctx,first)
    recover(this,ctx,null,runPin)
    return publicReceipt(batch)
  }
  closeRun(criteriaPin){
    this.guard()
    return publicReceipt(close(this,this.locked(criteriaPin),null,true))
  }
  closeReplay(criteriaPin,runPin){
    this.guard()
    const ctx=this.locked(criteriaPin)
    return publicReceipt(close(this,ctx,recover(this,ctx,null,runPin),true))
  }
}
module.exports={Series,recover,publicReceipt}
