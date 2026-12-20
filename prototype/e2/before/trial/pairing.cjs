'use strict'
// Comparisons are indexed by the pre-locked branch and seed, not selected
// after reading the observations. They have no access to the execution API.
const {sensitivity}=require('../pairs/sensitivity.cjs')
const {limits}=require('./limits.cjs')
const {digest,equal,object,json,must,canon}=require('./data.cjs')
const empty=()=>({total:0,comparable:0,different:0,undecided:0})
function mark(record,different){
  record.total++
  if(typeof different!=='boolean')record.undecided++
  else{
    record.comparable++
    if(different)record.different++
  }
}
function pairs(a,b){
  if(!a.length||!b.length)return (a.length?a:[null]).flatMap(x=>(b.length?b:[null]).map(y=>[x,y]))
  const common=a.filter(k=>b.includes(k))
  const onlyA=a.filter(k=>!b.includes(k)),onlyB=b.filter(k=>!a.includes(k))
  const plan=common.map(k=>[k,k])
  if(onlyA.length||onlyB.length){
    for(const x of onlyA.length?onlyA:a)for(const y of onlyB.length?onlyB:b)plan.push([x,y])
  }
  return plan
}
function condition(setup){
  if(!setup)return null
  const {start,until,inputs}=setup
  return digest(canon({start,until,inputs}))
}
function pairReview(ports,ctx,first,slots){
  const {variants,programs,selected}=ctx.world
  const indices=new Map(slots.map((s,i)=>[s.id+'/'+s.seed,i]))
  const programsById=new Map(programs.map(p=>[p.id,p]))
  const arms=new Map(variants.map(v=>[v.key,v]))
  const groups=new Map(),measurements=[]
  const tracePairs=selected===null?null:pairs(selected.A,selected.B)
  let technical=0
  const service=(key,arm,seed)=>{
    if(key===null)return null
    const id=arms.get(key)[arm]
    const index=indices.get(id+'/'+seed)
    const slot=slots[index]
    if(!slot)return null
    return {id,index,slot,scope:condition(programsById.get(id).setup),
      checks:slot.checks.filter(x=>x.key===key&&x.arm===arm)}
  }
  function compare(a,b){
    if(!a||!b)return {changed:null,reason:'unrepresented-selection'}
    if(!a?.slot.verified||!b?.slot.verified)return {changed:null,reason:'unverified'}
    if(a.scope!==b.scope)return {changed:null,reason:'different-intervention'}
    if(a.index===b.index)return {changed:false,scanChanged:false,schedulingOnly:false,internalOnly:false,sameProgram:true,firstDifference:null}
    try{
      const x=first.get(a.index).reply.trace,y=first.get(b.index).reply.trace
      const diff=ports.compare(x,y)
      must(object(diff)&&typeof diff.changed==='boolean'&&
        digest(x)===a.slot.first.trace&&digest(y)===b.slot.first.trace,'comparison')
      const initial=diff.firstDifference??null
      const firstDifference=json(initial).length>8192?
        {rawTraceSlots:[a.slot.slot,b.slot.slot],sha256:digest(initial),inline:false}:initial
      return {changed:diff.changed,scanChanged:a.slot.scan!==b.slot.scan,
        schedulingOnly:diff.schedulingOnly===true,internalOnly:diff.internalOnly===true,firstDifference,comparisonDigest:digest(diff)}
    }catch(e){
      technical++
      return {changed:null,reason:'comparison-fault',diagnostic:digest(String(e.message))}
    }
  }
  function single(a,b,diff){
    if(!a||!b||!a.passed||!b.passed)return null
    // Digest changes include administrative events and unused future plans.
    // An open comparison asks about the already observed consequences.
    if(a.kind==='open'&&b.kind==='open')return diff.changed
    return !equal(a.actual,b.actual)||a.status!==b.status
  }
  function tally(type,items){
    const summary=empty(),perCheck=Object.fromEntries(ctx.checks.map(c=>[c.id,empty()]))
    const witnesses=[]
    for(const [firstKey,secondKey] of items)for(const seed of limits.seeds){
      const a=service(firstKey,type==='transcriptionsDeleted'?'deleted':'ordinary',seed)
      const b=service(secondKey,type==='transcriptions'?'ordinary':'deleted',seed)
      const diff=compare(a,b)
      const left=arms.get(firstKey)?.values??{},right=arms.get(secondKey)?.values??{}
      const changedFields=[...new Set([...Object.keys(left),...Object.keys(right)])].filter(k=>!equal(left[k],right[k])).sort()
      mark(summary,diff.changed)
      const values={}
      for(const c of ctx.checks){
        const u=a?.checks.find(x=>x.id===c.id),v=b?.checks.find(x=>x.id===c.id)
        if(!u&&!v&&a&&b)continue
        const value=diff.changed===null?null:single(u,v,diff)
        mark(perCheck[c.id],value)
        values[c.id]=value
      }
      const record={firstKey,secondKey,seed,slots:[a?.slot.slot??null,b?.slot.slot??null],
        changedFields,changes:values,...diff}
      witnesses.push(record)
      if(type==='deletion')measurements.push(record)
    }
    return {...summary,perCheck,witnesses}
  }
  const transcriptions=tracePairs===null?null:tally('transcriptions',tracePairs)
  const transcriptionsDeleted=tracePairs===null||!variants.some(v=>v.deleted)?
    null:tally('transcriptionsDeleted',tracePairs)
  const deletion=tally('deletion',variants.filter(x=>x.deleted).map(x=>[x.key,x.key]))
  for(const v of variants)for(const seed of limits.seeds){
    const a=service(v.key,'ordinary',seed)
    const x=measurements.find(x=>x.firstKey===v.key&&x.seed===seed)
    const checks={hasNetWitness:a.slot.verified?a.slot.candidates.length>0:null}
    if(deletion.total)checks.deletionChanged=x?.changed??null
    for(const c of a.checks){
      if(typeof c.actual==='boolean')checks['value-'+c.id]=c.status==='ok'?c.actual:null
      if(x&&Object.hasOwn(x.changes,c.id))checks['deletion-'+c.id]=x.changes[c.id]
    }
    const status=a.slot.verified?'ok':a.slot.first.status==='gap'?'pending':
      a.slot.problem?.includes('budget')?'budget':
        ['not-run','unknown-result'].includes(a.slot.problem)?'interrupted':'error'
    const group=a.scope??'no-input'
    if(!groups.has(group))groups.set(group,[])
    groups.get(group).push({key:v.key,seed,fields:v.values,status,checks})
  }
  const dependence=[]
  for(const [intervention,rows] of groups){
    const paths=[...new Set(rows.flatMap(r=>Object.keys(r.fields)))].sort()
    if(rows.some(r=>!equal(Object.keys(r.fields).sort(),paths))){
      dependence.push({intervention,total:rows.length,classification:'undetermined',reason:'nonmatching-domains'})
      continue
    }
    try{
      const table=sensitivity(rows,{fields:paths})
      const coverage=ctx.world.provenance.coverage
      if(coverage.uncovered>0||coverage.exhaustive===false){
        for(const r of Object.values(table.results)){
          r.inSample=r.classification
          r.classification='undetermined'
        }
        table.undetermined=table.checks
      }
      dependence.push({intervention,keys:[...new Set(rows.map(r=>r.key))],coverage,...table})
    }catch(e){
      technical++
      dependence.push({intervention,total:rows.length,classification:'undetermined',
        reason:'sensitivity-fault',diagnostic:digest(String(e.message))})
    }
  }
  return {transcriptions,transcriptionsDeleted,deletion,dependence,technical}
}
module.exports={pairReview,pairs}
