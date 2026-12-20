'use strict'
const {World}=require('../../engine.cjs')
const {compile,limits}=require('../../blind/program.cjs')
const {copy,demand,hash,equal}=require('../../kernel/store.cjs')
const {validate,validateOptions,key}=require('./shape.cjs')
const {index,sense,obligations}=require('./senses.cjs')
const {startMemory,observe,record,account}=require('./goals.cjs')
const {choose}=require('./care.cjs')
const version='life-engine/1'

function intervention(w,d) {
  const {id,actor,action,message,to,stage,unit}=d
  switch(d.kind){
    case 'attempt':return w.do(actor,action,id)
    case 'receipt':return w.confirm(w.scope,{message,to,stage},id)
    case 'install':return w.applyGrant(w.grant({op:'install',unit},id))
    case 'joint':return w.compete(d.parties.map(x=>w.bind(x.actor,{op:'take',item:d.item},x.id)),id)
    case 'survey':return w.search(actor,unit,id)
    default:throw Error('operation')
  }
}
function run(setup,seed,options={}) {
  validate(setup)
  validateOptions(setup,options)
  const {life,...base}=copy(setup)
  const {book,until,inputs}=compile(base,seed)
  const strategy=options.strategy??'care/1'
  const actors=new Map((life?.actors??[]).map(p=>[p.id,p]))
  const residents=book.entities.filter(x=>x.caps.includes('person'))
  const entity=new Map(book.entities.map(x=>[x.id,x]))
  const fixed=options.fixed&&new Map(options.fixed.map(x=>[key(x.subject,x.ordinal),x]))
  const checkpoints=[]
  let runtime
  function load(saved=null) {
    const journal=saved?.events??[]
    const tables=index(book,journal)
    const waiting=[]
    const sink={persist:e=>waiting.push(e)}
    const w=saved?World.restore(saved,sink):new World(book,sink)
    demand(w.head===journal.length&&tables.next()===w.next,'reindex')
    return {w,tables,journal,waiting}
  }
  runtime=load()
  let data={choices:[],requests:[],receipts:[],spentFailure:false,
    minds:[...actors.keys()].sort().map(id=>startMemory(entity.get(id),book.start))}
  function sync() {
    const {w,tables,journal,waiting}=runtime
    const rows=waiting.splice(0)
    for(const row of rows){tables.apply(row);journal.push(row)}
    demand(journal.length===w.head&&tables.next()===w.next,'mirror')
    return rows
  }
  const ensure=()=>demand(runtime.w.head<limits.events,'event-budget')
  const views=()=>Object.fromEntries(residents.map(e=>[e.id,runtime.w.view(e.id)]))
  function updateResponsibilities() {
    if(!data.minds.length)return
    const loans=obligations(runtime.journal)
    for(const m of data.minds)account(m,loans)
  }
  function snapshot() {
    const {w,journal}=runtime
    return {at:w.now,head:w.head,next:w.next,facts:hash(journal),tasks:hash(w.tasks()),views:hash(views()),
      obligations:obligations(journal),memory:hash(data.minds),requests:hash(data.requests),control:hash(data)}
  }
  function restart() {
    const before=snapshot()
    const image={world:runtime.w.save(),data}
    const digest=hash(image)
    const recovered=JSON.parse(JSON.stringify(image))
    demand(hash(recovered)===digest,'resume-bytes')
    runtime=load(recovered.world)
    data=recovered.data
    const after=snapshot()
    demand(equal(before,after),'resume')
    checkpoints.push({before,after})
  }

  function prepare(task,at) {
    const {subject,ordinal}=task
    const address=key(subject,ordinal)
    const profile=actors.get(subject)
    const m=data.minds.find(x=>x.who===subject)
    const base={subject,ordinal}
    const ticket=entity.get(subject).v.ticket
    let local=null,observations=[],reads=[]
    let decision={candidates:[],pick:null,retire:[]}
    if(profile&&strategy!=='local-utility/1') {
      const sensed=sense(runtime.tables,at,profile,options.withhold??[])
      local=observe(m,sensed,at,ordinal)
      observations=sensed.observations
      reads=sensed.reads
      decision=choose(copy(local),hash([seed,ticket,ordinal]))
    }
    const picked=decision.pick
    let request=null
    let mode='free'
    if(fixed){
      // A disappeared application is retained as unavailable. A newly
      // appearing window never receives a replacement free proposal.
      mode=fixed.has(address)?'fixed':'unmatched'
      request=copy(fixed.get(address)??{...base,attempt:null,kind:'technical',failure:'unpaired'})
      if(request.kind==='physical')demand(profile,'fixed-actor')
    }else if(picked?.kind==='physical'){
      request={...base,attempt:null,kind:'physical',action:picked.action}
      if(!data.spentFailure&&options.fail?.subject===subject&&options.fail.operation===picked.action.op){
        request={...base,attempt:null,kind:'technical',failure:'offline'}
        data.spentFailure=true
      }
    }else if(picked?.kind==='pause')request={...base,attempt:null}
    return {subject,ordinal,address,mode,m,ticket,decision,request,local,reads,observations}
  }

  function window(at,due) {
    const {w,tables}=runtime
    demand(data.choices.length+due.length<=limits.opportunities,'opportunity-budget')
    // Every intention is sealed against the same state. Only after all are
    // fixed can resource allocation, movement or a reply become observable.
    const plans=due.map(k=>prepare(tables.records.get(k),at))
    const control=new Map()
    for(const p of plans){
      if(!p.request)continue // honest delegation to the original selector
      const {attempt,failure}=p.request
      control.set(p.address,failure?{failure}:{attempt})
    }
    w.advance(at,{limit:1,control})
    const [e,...rest]=sync()
    demand(e?.action.op==='window'&&!rest.length&&e.audit.windows.length===plans.length,'one-window')
    // Only the original public ticket orders same-time physical attempts.
    plans.sort((a,b)=>a.ticket-b.ticket)
    for(const p of plans){
      const {subject,ordinal,local,observations,decision,m,mode}=p
      const u=e.audit.windows.find(x=>x.subject===subject&&x.ordinal===ordinal)
      demand(u,'missing-window')
      const request=p.request??{subject,ordinal,attempt:u.attempt}
      let kind=request.kind??'station'
      let outcome=u.outcome,code=outcome,outcomeSeq=e.seq
      const action=request.action??null
      if(kind==='physical'){
        demand(u.outcome==='wait'&&u.attempt===null&&u.mode==='fixed','double-choice')
        ensure()
        const id='lc-'+p.ticket+'-'+ordinal
        const result=w.do(subject,action,id)
        demand(result.status!=='rejected','physical-binding')
        const [row,...extra]=sync()
        demand(row?.id===id&&!extra.length,'physical-replay')
        outcomeSeq=row.seq
        outcome=result.status
        code=result.code
      }else if(kind==='technical'){
        demand(u.outcome==='technical'&&!u.attempt,'technical-write')
        code=request.failure
      }
      const selected=action?decision.candidates.find(z=>equal(z.action,action))??null:
        kind==='station'&&u.attempt===null&&decision.pick?.kind==='pause'?decision.pick:
          kind==='station'?decision.candidates.find(z=>z.kind==='routine')??null:null
      const choice=copy({subject,ordinal,at,seq:e.seq,kind,mode,available:u.available,attempt:u.attempt,
        action,outcome,outcomeSeq,code,input:{station:u.input,local},observations,candidates:decision.candidates,
        selected:selected?.reason??null,reads:[...new Map([...u.reads,...p.reads])]})
      if(m&&local)record(m,choice,{...decision,selected})
      data.choices.push(choice)
      data.requests.push(copy(request))
    }
    updateResponsibilities()
  }
  function settle(target){
    const {w,tables}=runtime
    while(w.next!==null&&w.next<=target){
      ensure()
      const at=w.next
      const due=[...tables.due.get(at)].sort()
      if(due.every(k=>k.startsWith('p:window:')))window(at,due)
      else{
        // A one-record slice uses World.advance's existing order. No resident
        // gets a glimpse of a future interval or a provisional award.
        w.advance(at,{limit:1})
        const rows=sync()
        demand(rows.length===1&&rows[0].action.op!=='window','phase')
      }
    }
    w.advance(target,{limit:0})
    demand(w.settled===target,'settled')
  }
  const boundaries=new Set([...inputs.map(x=>x.at),...(options.restart??[]),until])
  for(const at of [...boundaries].sort((a,b)=>a-b)){
    settle(at)
    for(const item of inputs.filter(i=>i.at===at)){
      ensure()
      const result=intervention(runtime.w,item)
      sync()
      demand(result.status!=='rejected','invalid-input')
      data.receipts.push({id:item.id,at,result})
    }
    updateResponsibilities()
    if(options.restart?.includes(at))restart()
  }
  const {w,journal}=runtime
  const used=new Set(data.requests.map(x=>key(x.subject,x.ordinal)))
  const unavailable=(options.fixed??[]).filter(x=>!used.has(key(x.subject,x.ordinal)))
  const loans=obligations(journal)
  const trace={book,events:w.events(),now:w.now,next:w.next,views:views(),tasks:w.tasks(),version,strategy,
    choices:data.choices,requests:data.requests,goals:data.minds.flatMap(m=>m.goals),obligations:loans,
    openObligations:loans.filter(x=>!x.returned),receipts:data.receipts,checkpoints,unavailable:copy(unavailable),
    technical:data.choices.filter(x=>x.kind==='technical').length}
  demand(equal(trace.events,journal),'event-index')
  demand(Buffer.byteLength(JSON.stringify(trace))<=limits.outputBytes,'output-budget')
  return trace
}
module.exports={run,validate,version}
