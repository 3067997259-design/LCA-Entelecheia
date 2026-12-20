'use strict'
// Read-only crosscheck. No imports of World, any selector or the execution
// adapter. Recompute commitments, personal material, candidate priorities and
// the one-to-one pairing of reservations, physical attempts and opportunities.
const {replay,must,equal,hash,sorted}=require('../../review/ledger.cjs')
const {certify}=require('../../blind/validation/facts.cjs')
const {startTasks,tasks,finalViews}=require('../../blind/validation/state.cjs')
const {material,rights}=require('./audit-views.cjs')
const {eligible,lineage,matchMenu}=require('./audit-policy.cjs')

const only=(x,k)=>!!x&&Object.getPrototypeOf(x)===Object.prototype&&equal(sorted(Object.keys(x)),sorted(k))
const token=s=>typeof s==='string'&&/^[a-z][a-z0-9_-]{0,39}$/i.test(s)&&!Object.hasOwn(Object.prototype,s)
const key=x=>x.subject+':'+x.ordinal
const physical=new Set(['take','open','place','answer','borrow','giveBack'])
// Only an untouched initial window has a different insertion order in the
// independent initializer. All subsequent versions come directly from the
// journal. Never sort their fields or change their byte representation.
function storageTasks(t){
  return tasks(t).map(([k,p])=>{
    if(p.kind!=='window'||t.rev(k)!==1)return [k,p]
    const {kind,subject,ordinal,remaining,due,watch}=p
    const original={kind,subject,ordinal,remaining,due,watch}
    must(ordinal===1&&equal(original,p),'genesis-window-shape')
    return [k,original]
  })
}
function scope(setup,seed,trace,options) {
  must(only(setup,['start','until','entities','links','cells','inputs',...('life'in setup?['life']:[])]),'setup-fields')
  const {start,entities,links,cells,life}=setup
  const expected={format:'book/1',book:'anonymous',branch:'main',start,entities,links,cells,policy:'daily-2',seed}
  must([17,43,107].includes(seed)&&equal(trace.book,expected)&&trace.now===setup.until,'episode')
  must(only(trace,['book','events','now','next','views','tasks','version','strategy','choices','requests','goals',
    'obligations','openObligations','receipts','checkpoints','unavailable','technical']),'trace-fields')
  must(['care/1','local-utility/1'].includes(trace.strategy)&&trace.strategy===(options.strategy??'care/1')&&
    trace.version==='life-engine/1','edition')
  must(trace.events.length<=192&&trace.choices.length<=128&&
    Buffer.byteLength(JSON.stringify(trace))<=4194304,'life-budgets')
  must(entities.every(e=>only(e,['id','caps','v',...('limits'in e?['limits']:[])])&&token(e.id)),'anonymous')
  if(!('life'in setup))return new Map()
  must(only(life,['version','actors'])&&life.version==='life/1'&&life.actors.length>0&&life.actors.length<=8,'profile')
  const roles=new Map()
  for(const p of life.actors){
    const r=entities.find(e=>e.id===p.id)
    must(only(p,['id','care','share','reserve'])&&r?.caps.includes('person')&&r.caps.includes('routine')&&
      !r.v.onChange&&r.v.cycles<=24&&!roles.has(p.id)&&[p.care,p.share,p.reserve].every(n=>
        Number.isSafeInteger(n)&&n>=0&&n<=16),'life-evidence')
    roles.set(p.id,p)
  }
  return roles
}

function intervention(t,d,event) {
  const {action:x,actor}=event
  if(d.kind==='attempt')must(d.actor===actor&&equal(d.action,x),'input-attempt',event)
  else if(d.kind==='survey')must(actor===d.actor&&equal(x,{op:'survey',unit:d.unit}),'input-survey',event)
  else if(d.kind==='install')must(actor==='@host'&&equal(x,{op:'install',unit:d.unit}),'input-grant',event)
  else if(d.kind==='receipt')must(actor==='@host'&&equal(x,{op:'receipt',message:d.message,to:d.to,stage:d.stage}),'input-receipt',event)
  else {
    must(d.kind==='joint'&&actor==='@joint'&&x.op==='compete'&&x.attempts.length===d.parties.length,'input-compete',event)
    for(const part of x.attempts)must(d.parties.some(p=>p.id===part.id&&p.actor===part.actor)&&
      equal(part.action,{op:'take',item:d.item}),'input-party',event)
  }
  for(const who of [d.actor,...(d.parties??[]).map(p=>p.actor)].filter(Boolean)){
    const r=t.entity(who)
    must(r.caps.includes('person')&&!r.caps.includes('routine'),'external-routine',event)
  }
}
function verify(setup,seed,trace,options={}) {
  const profiles=scope(setup,seed,trace,options)
  const checked=certify(trace)
  const minds=new Map(sorted(profiles.keys()).map(id=>[id,lineage(id,setup.entities.find(e=>e.id===id).v,setup.start)]))
  const eventIndex=new Map(trace.events.map(e=>[e.seq,e]))
  const designated=new Set()
  const attempted=new Set()
  const frozen=options.fixed&&new Map(options.fixed.map(r=>[key(r),r]))
  const receipts=[]
  let i=0,j=0,k=0,technical=0,spent=false,places=0
  if(frozen)must(frozen.size===options.fixed.length,'duplicate-fixed')
  const schedules=options.restart??[]
  const actualMinds=()=>[...minds.values()].map(m=>m.view())
  function checkpoints(t,count,until){
    while(k<schedules.length&&schedules[k]<until){
      const at=schedules[k],record=trace.checkpoints[k++]
      must(record&&equal(record.before,record.after),'recovery')
      const prior=trace.events.slice(0,count),loans=rights(prior,setup.links)
      for(const m of minds.values())m.account(loans)
      const pending=storageTasks(t),dues=pending.map(([,v])=>v.due).filter(s=>s!==null)
      const snapshot={choices:trace.choices.slice(0,i),requests:trace.requests.slice(0,i),receipts,
        spentFailure:spent,minds:actualMinds()}
      const fields={at,head:count,next:dues.length?Math.min(...dues):null,
        facts:hash(prior),tasks:hash(pending),views:hash(finalViews(t)),obligations:loans,
        memory:hash(snapshot.minds),requests:hash(snapshot.requests),control:hash(snapshot)}
      for(const [field,value] of Object.entries(fields))must(equal(record.before[field],value),'boundary-'+field)
      must(equal(record,{before:fields,after:fields}),'boundary-shape')
    }
  }
  function checkWindow(t,e){
    let offset=0
    const order=[...e.audit.windows].sort((a,b)=>t.entity(a.subject).v.ticket-t.entity(b.subject).v.ticket)
    for(const u of order){
      const {subject,ordinal}=u,base={subject,ordinal}
      const address=key(u)
      must(!attempted.has(address),'duplicate-opportunity',e)
      attempted.add(address)
      const ticket=t.entity(subject).v.ticket
      const p=profiles.get(subject),memory=minds.get(subject)
      const live=p&&trace.strategy==='care/1'
      let menu=null,local=null,reads=u.reads,observations=[]
      if(live){
        const rebuilt=material(t,u,e.at,p,options.withhold??[])
        ;({local,reads,observations}=rebuilt)
        local.memory=memory.inspect({at:e.at,ordinal},local,observations)
        menu=eligible(local,u.input.entropy)
      }
      const proposal=menu?.preferred
      let controlled=false
      let mode='free',request={...base,attempt:u.attempt}
      if(frozen){
        mode=frozen.has(address)?'fixed':'unmatched'
        controlled=true
        request=frozen.get(address)??{...base,attempt:null,kind:'technical',failure:'unpaired'}
      }else if(proposal?.kind==='physical'){
        controlled=true
        if(!spent&&options.fail?.subject===subject&&proposal.action.op===options.fail.operation){
          request={...base,attempt:null,kind:'technical',failure:'offline'}
          spent=true
        }else request={...base,attempt:null,kind:'physical',action:proposal.action}
      }else if(proposal?.kind==='pause'){
        controlled=true
        request={...base,attempt:null}
      }
      must(equal(trace.requests[i],request)&&u.attempt===request.attempt&&u.mode===(controlled?'fixed':'free')&&
        u.failure===(request.failure??null),'station-reservation',e)
      const kind=request.kind??'station',action=request.action??null
      let outcome=u.outcome,outcomeSeq=e.seq,code=outcome
      if(kind==='physical'){
        must(p&&physical.has(action?.op)&&u.attempt===null&&u.outcome==='wait','separate-physical',e)
        const row=eventIndex.get(e.seq+(++offset))
        must(row&&row.at===e.at&&row.id==='lc-'+ticket+'-'+ordinal&&row.actor===subject&&
          equal(row.action,action),'bound-physical',e)
        outcomeSeq=row.seq
        designated.add(row.seq)
        outcome=row.result.status
        code=row.result.code
      }else if(kind==='technical'){
        must(u.outcome==='technical'&&['offline','unpaired'].includes(u.failure)&&action===null,'failure-effects',e)
        technical++
        code=u.failure
      }else{
        must(kind==='station'&&action===null&&u.failure===null,'station-command',e)
        if(u.outcome==='used')places++
      }
      const actual=matchMenu(menu,request)
      const expected={subject,ordinal,at:e.at,seq:e.seq,kind,mode,available:u.available,attempt:u.attempt,
        action,outcome,outcomeSeq,code,input:{station:u.input,local},observations,candidates:menu?.actions??[],
        selected:actual?.reason??null,reads}
      const c=trace.choices[i++]
      for(const [name,v] of Object.entries(expected))must(equal(c?.[name],v),'choice-'+name,e)
      must(equal(c,expected),'choice-fields',e)
      if(live)memory.end(expected,menu,actual)
    }
  }
  replay(trace,{
    start(t){startTasks(t,trace.book)},
    before(t,e){
      checkpoints(t,e.seq-2,e.at)
      if(e.action.op==='window')checkWindow(t,e)
      else if(!['@nature','@community'].includes(e.actor)&&!designated.has(e.seq)){
        const d=setup.inputs[j++]
        must(d?.id===e.id&&d.at===e.at,'undeclared-command',e)
        intervention(t,d,e)
        receipts.push({id:d.id,at:d.at,result:e.result})
      }
    },
    end(t){checkpoints(t,trace.events.length,Infinity)}
  })
  must(i===checked.opportunities&&i===trace.choices.length&&i===trace.requests.length&&checked.uses===places,'opportunity-count')
  must(k===trace.checkpoints.length&&k===schedules.length,'restarts')
  must(j===setup.inputs.length&&equal(trace.receipts,receipts),'inputs')
  must(equal(trace.unavailable,(options.fixed??[]).filter(r=>!attempted.has(key(r)))),'unavailable')
  must(trace.technical===technical,'technical-denominator')
  const obligations=rights(trace.events,setup.links)
  must(equal(trace.obligations,obligations)&&equal(trace.openObligations,obligations.filter(x=>!x.returned)),'obligations')
  for(const m of minds.values())m.account(obligations)
  const goals=actualMinds().flatMap(x=>x.goals)
  must(equal(trace.goals,goals),'history-of-purposes')
  return {scope:'life-review/1',facts:checked,physicalAttempts:designated.size,technical,
    goals:goals.length,care:goals.filter(g=>g.kind==='care').length,maxDepth:Math.max(0,...goals.map(g=>g.depth)),
    open:trace.openObligations.length,checkpoints:k}
}
module.exports={verify}
