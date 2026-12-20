'use strict'
// Reads only committed events. No callback in this module receives a live
// World or has authority to turn a question into a new action.
const {must,equal,digest,object,integer,json,summaryError}=require('./data.cjs')
const {limits}=require('./limits.cjs')
const {prefix,review}=require('../review/witness.cjs')
const {checkReceipt}=require('./world.cjs')
const {expected}=require('./criteria.cjs')
const categories=['simulated','blocked','pending','error']
function tally(items){
  return Object.fromEntries(categories.map(k=>[k,items.filter(x=>x.category===k).length]))
}
function combine(items){
  if(items.some(x=>x.category==='error'))return 'error'
  if(!items.length||items.some(x=>x.category==='pending'))return 'pending'
  return items.every(x=>x.category==='blocked')?'blocked':'simulated'
}
function verified(ports,setup,seed,first,replay){
  const req={setup,seed}
  const inspect=x=>{
    const {trace}=checkReceipt(x,'execution',req,ports.allow.execution)
    must(trace.now===setup.until&&(trace.next===null||trace.next>trace.now)&&trace.events.length<=limits.events,'timeline')
    const original=digest(trace),before=digest(req)
    const checked=ports.verify(setup,seed,trace)
    must(digest(req)===before&&digest(trace)===original,'mutation')
    must(object(checked),'verification')
    const opportunities=trace.events.reduce((n,e)=>n+(e.audit?.windows?.length??0),0)
    must(opportunities<=limits.opportunities&&
      (checked.opportunities===undefined||checked.opportunities<=limits.opportunities),'opportunity-budget')
    return {trace,original,checked,events:trace.events.length,opportunities}
  }
  const a=inspect(first),b=inspect(replay)
  must(a.original===b.original&&equal(a.trace,b.trace)&&equal(a.checked,b.checked),'replay-mismatch')
  return a
}
function fullObservation(ports,trace,at){
  const all=at===undefined?ports.observe(trace):ports.observe(trace,undefined,at)
  for(const key of ['changes','net','effects','observations','decisions','unfinished'])must(Array.isArray(all?.[key]),'observation')
  return all
}
function interpretation(q,reading,trace){
  const row=trace.events.find(e=>e.seq===reading.seq[0])
  if(q.kind==='action'){
    must(row&&reading.seq.length===1,'missing-action')
    return row.result.status
  }
  if(q.kind==='window'){
    const w=row?.audit?.windows?.find(x=>x.subject===q.subject&&x.ordinal===q.ordinal)
    must(w,'missing-window')
    if(reading.seq.length===2){
      const action=trace.events.find(e=>e.seq===reading.seq[1])
      must(action&&action.at===row.at&&action.actor===q.subject&&action.at<=q.at,'missing-action')
      return action.result.status
    }
    if(w.outcome==='unresolved')return 'pending'
  }
  if(q.kind==='state'&&reading.value===null)return 'pending'
  return 'ok'
}
function judge(ports,c,target,trace,all,seed,problem){
  const item={...target,kind:c.kind}
  const result=(category,passed,reason)=>({...item,category,passed,...(reason?{reason}:{})})
  if(problem)return result('error',false,problem)
  if(target.reason){
    const gap=target.reason==='no-program'||c.kind==='gap'
    return result(gap?'pending':'error',false,target.reason)
  }
  if(c.kind==='open'){
    item.actual=digest(all)
    item.net=all.net.length
    item.effects=all.effects.length
    return result('simulated',true)
  }
  const query=c.query
  item.query=query
  if(['barrier','exact'].includes(c.kind))item.expected=expected(c,target.key,seed)
  let status
  try{
    const observed=ports.observe(trace,query)
    must(object(observed)&&Object.hasOwn(observed,'value')&&Array.isArray(observed.seq)&&
      typeof observed.effect==='boolean','invalid-observation')
    status=interpretation(query,observed,trace)
    item.actual=observed.value
    item.seq=observed.seq
    item.effect=observed.effect
    item.status=status
  }catch(e){
    return result('error',false,summaryError(e,['missing-action','missing-window','invalid-observation',
      'review/missing-window','review/missing-action','review/missing-endpoint','review/missing-state'],'measurement'))
  }
  if(status==='pending')return result('pending',false,c.kind==='unknown'?'declared-unknown':'unresolved')
  if(c.kind==='unknown')return result('error',false,'unknown-refuted')
  if(c.kind!=='observe'&&!equal(item.expected,item.actual))return result('error',false,'different-value')
  if(c.kind==='barrier'&&status==='blocked')return result('blocked',true)
  if(c.kind!=='barrier'&&status==='ok')return result('simulated',true)
  return result('error',false,'wrong-status')
}
// Reconstruct each path independently of the observation's claimed net.
// A terminal write on a different path, an unrelated revision of an entity,
// and merely overlapping cause sequences cannot satisfy a measured query.
function verifyEffects(trace,all,through){
  must(all.at===through&&integer(through,trace.book.start,trace.now),'effect-witness')
  const cut=prefix(trace,through),local=review(cut)
  const seen=new Set()
  for(const group of ['effects','counteracting','controlled'])for(const e of all[group]??[]){
    must(typeof e.path==='string'&&!seen.has(e.path)&&Array.isArray(e.sources)&&
      new Set(e.sources).size>=2&&Array.isArray(e.seq)&&new Set(e.seq).size>=2&&
      Array.isArray(e.netSeq)&&!equal(e.before,e.after),'effect-witness')
    seen.add(e.path)
    const parts=e.path.split('/'),[kind,id,v,field]=parts
    const relation=kind==='link'&&parts.length===4
    const scalar=kind==='entity'&&parts.length===4&&v==='v'&&field==='water'
    must(relation||scalar||kind==='entity'&&parts.length===2,'effect-witness')
    const key=relation?'r:'+parts.slice(1).join(':'):'e:'+id
    const value=x=>scalar?x?.v[field]??null:!!x
    const writes=[]
    for(const r of cut.events){
      const change=r.changes.find(([k])=>k===key)
      if(!change)continue
      const before=value(change[1]),after=value(change[2])
      if(equal(before,after))continue
      writes.push({before,after,at:r.at,seq:[r.seq]})
    }
    const last=writes.at(-1)
    must(last&&(!scalar||Number.isSafeInteger(writes[0].before)&&Number.isSafeInteger(last.after)),'no-net-effect')
    const net={path:e.path,before:writes[0].before,after:last.after,at:last.at,seq:writes.map(x=>x.seq[0])}
    must(!equal(net.before,net.after)&&equal(net.seq,e.netSeq)&&
      equal(all.net.filter(x=>x.path===e.path),[net]),'no-net-effect')
    const rebuilt=local.certificate(net,last)
    must(rebuilt?.disposition===group&&equal(e,rebuilt.value),'effect-witness')
  }
  return all.effects
}
function matches(read,effect){
  if(!read.passed)return false
  if(read.kind==='open')return true
  if(!read.effect||!equal(read.seq,effect.netSeq)||!equal(read.actual,effect.after))return false
  const q=read.query
  const p=q.kind==='state'?'entity/'+q.entity+'/v/'+q.field:
    q.kind==='exists'?'entity/'+q.entity:
    q.kind==='link'?'link/'+q.relation+'/'+q.from+'/'+q.to:null
  return p!==null&&p===effect.path
}
function candidates(summary,trace,all,claimed,published,through){
  const findings=[]
  for(const [index,e] of verifyEffects(trace,all,through).entries()){
    const checks=summary.checks.filter(c=>c.arm==='ordinary'&&
      (c.query?.at??trace.now)===through&&matches(c,e))
    if(!checks.length)continue
    const parts=e.path.split('/')
    const entities=parts[0]==='entity'?[parts[1]]:parts[0]==='link'?parts.slice(2,4):[]
    const publicEntities=entities.filter(id=>published.has(id))
    findings.push({id:'s'+summary.slot+'t'+through+'e'+(index+1),slot:summary.slot,through,program:summary.id,
      seed:summary.seed,path:e.path,known:claimed||publicEntities.length>0,publicEntities,ref:digest(e),eventSeq:e.seq,
      netSeq:e.netSeq,local:e.local,net:{before:e.before,after:e.after},
      checks:checks.map(c=>({variant:c.key,check:c.id}))})
  }
  return findings
}
function gradeSlot(ports,ctx,first,replay,i){
  const task=ctx.world.tasks[i],p=ctx.world.programs.find(x=>x.id===task.id)
  const one=first.results[i],other=replay.results[i]
  const slot={slot:task.slot,id:p.id,seed:task.seed,first:one,replay:other,known:false,verified:false,
    problem:null,checks:[],candidates:[],metrics:null,scan:null}
  const targets=ctx.index.filter(x=>x.program===p.id||!x.program&&p.bindings.some(b=>b.key===x.key&&b.arm==='ordinary'))
  let recorded=null,all=null
  if(p.setup===null){
    if(one.status!=='gap'||other.status!=='gap')slot.problem='missing-gap'
  }else if(one.status!=='complete')slot.problem=one.code
  else if(other.status!=='complete')slot.problem='replay-'+other.code
  else try{
    const data=verified(ports,p.setup,task.seed,first.get(i),replay.get(i))
    const {trace,original,...metrics}=data
    slot.metrics=metrics
    slot.known=ports.known(p.setup)
    must(typeof slot.known==='boolean','known')
    all=fullObservation(ports,trace)
    slot.scan=digest(all)
    recorded=trace
    slot.verified=true
  }catch(e){
    slot.problem=summaryError(e,['timeline','mutation','replay-mismatch','observation','known',
      'allowlist','input-receipt','output-receipt','opportunity-budget','process','time','size'],'verification')
    slot.diagnostic=digest(String(e?.message))
  }
  for(const item of targets){
    const c=ctx.checks.find(x=>x.id===item.id)
    slot.checks.push(judge(ports,c,item,recorded,all,task.seed,slot.problem))
  }
  if(slot.verified)try{
    const published=ports.publicPaths?.(p.setup)??new Set()
    must(published instanceof Set,'published-components')
    // A mid-story assertion cannot borrow a terminal event as its evidence.
    // These read-only cuts are fixed by predeclared observation times.
    slot.candidates=candidates(slot,recorded,all,slot.known,published,recorded.now)
    const cuts={},times=new Set(slot.checks.filter(c=>c.arm==='ordinary'&&c.effect&&c.passed&&
      c.query?.at!==recorded.now).map(c=>c.query.at))
    for(const through of [...times].sort((a,b)=>a-b)){
      const part=fullObservation(ports,recorded,through)
      const supported=candidates(slot,recorded,part,slot.known,published,through)
      slot.candidates.push(...supported)
      cuts[through]={digest:digest(part),effects:part.effects.filter(e=>supported.some(s=>s.ref===digest(e)))}
      // Keep the explanation for a requested intermediate reading even
      // when later activity clears that path. Never put these into findings.
      for(const name of ['counteracting','controlled']){
        const evidence=part[name]?.filter(e=>slot.checks.some(c=>c.arm==='ordinary'&&
          c.query?.at===through&&matches(c,e)))
        if(evidence?.length)cuts[through][name]=evidence
      }
    }
    if(times.size)all={...all,cuts}
    must(digest(recorded)===one.trace,'mutation')
  }catch(e){
    slot.problem=summaryError(e,['effect-witness','no-net-effect','mutation'],'effect-review')
    slot.verified=false
    slot.candidates=[]
  }
  if(all&&json(all).length>limits.detailBytes){
    slot.problem='review-budget'
    slot.verified=false
    slot.candidates=[]
    all={omitted:'review-budget',sha:digest(all),bytes:json(all).length}
  }
  slot.counts=tally(slot.checks)
  slot.category=slot.problem?'error':!p.setup?'pending':!slot.checks.length?'simulated':combine(slot.checks)
  slot.firstDifference=slot.problem?{reason:slot.problem}:slot.checks.find(c=>c.category==='error'||c.mandatory&&!c.passed)??null
  slot.observation=all?digest(all):null
  return {slot,all}
}
module.exports={gradeSlot,tally,combine,verifyEffects}
