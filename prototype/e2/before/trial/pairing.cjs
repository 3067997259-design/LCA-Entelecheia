'use strict'
// Pure, review-only projection. It receives closed slots and the registered
// candidate order. No scoring question can cause a new world to run.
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
  // Compare a shared hypothesis with itself once. Disagreements *within*
  // the shared set belong to sensitivity, not to disagreement between drafts.
  // Keep both exclusive-to-shared directions even when both drafts are partial.
  const common=new Set(a.filter(k=>b.includes(k)))
  const plan=[...common].map(k=>[k,k])
  for(const x of a)for(const y of b)if(!common.has(x)||!common.has(y))plan.push([x,y])
  return plan
}
function condition(setup){
  if(!setup)return null
  const {start,until,inputs}=setup
  return digest(canon({start,until,inputs}))
}
function disposition(slot){
  if(!slot)return 'pending'
  if(slot.verified)return 'ok'
  if(slot.first.status==='gap'&&!slot.problem)return 'pending'
  const code=slot.problem??slot.first.code??''
  if(/^(?:replay-)?(?:not-run|unknown-result)$/.test(code))return 'interrupted'
  if(/budget|timeout|^(?:replay-)?(?:time|size)$/.test(code))return 'budget'
  return 'error'
}
// One status per registered comparison, plus separate counts on each arm.
// If both failed, both failures still appear in the arm-specific denominators.
function worst(...states){
  return ['error','interrupted','budget','pending'].find(s=>states.includes(s))??'ok'
}
function assessment(service,check){
  if(service?.status!=='ok')return service?.status??'pending'
  if(check?.passed)return 'ok'
  return check?.category==='error'?'error':'pending'
}
function valueOf(c){
  if(c.status==='ok'&&typeof c.actual==='boolean')return c.actual
  // Null (e.g. waiting) is an observed value, not a missing adjudication.
  // Keep the outcome in the original slot. Only its equivalence class is used.
  return digest(canon([c.status??'ok',c.actual]))
}
function compactFirst(initial,a,b){
  if(!initial||json(initial).length<=1024)return initial??null
  return {rawTraceSlots:[a.slot.slot,b.slot.slot],sha256:digest(initial),inline:false,
    kind:initial.kind??null,at:initial.at??null}
}
function pairReview(ports,ctx,first,slots){
  const {variants,programs,selected}=ctx.world
  const indices=new Map(slots.map((s,i)=>[s.id+'/'+s.seed,i]))
  const programsById=new Map(programs.map(p=>[p.id,p]))
  const arms=new Map(variants.map(v=>[v.key,v]))
  const groups=new Map(),measurements=new Map(),services=new Map(),compared=new Map()
  const tracePairs=selected===null?null:pairs(selected.A,selected.B)
  const hasDeletion=variants.some(v=>v.deleted)
  let technical=0
  function service(key,arm,seed){
    if(key===null)return null
    const id=arms.get(key)[arm]
    const index=indices.get(id+'/'+seed)
    const slot=slots[index]
    if(!slot)return null
    const token=[key,arm,seed].join('/')
    if(!services.has(token))services.set(token,{id,index,slot,status:disposition(slot),
      scope:condition(programsById.get(id).setup),
      checks:new Map(slot.checks.filter(x=>x.key===key&&x.arm===arm).map(x=>[x.id,x]))})
    return services.get(token)
  }
  function compare(a,b){
    if(!a||!b)return {changed:null,reason:'unrepresented-selection'}
    if(a.status!=='ok'||b.status!=='ok')return {changed:null,reason:'unverified'}
    if(a.scope!==b.scope)return {changed:null,reason:'different-intervention'}
    if(a.index===b.index)return {changed:false,scanChanged:false,schedulingOnly:false,internalOnly:false,sameProgram:true,firstDifference:null}
    const key=a.index+'/'+b.index
    if(compared.has(key))return {...compared.get(key),sharedComparison:true}
    let result
    try{
      const x=first.get(a.index).reply.trace,y=first.get(b.index).reply.trace
      const diff=ports.compare(x,y)
      must(object(diff)&&typeof diff.changed==='boolean'&&
        digest(x)===a.slot.first.trace&&digest(y)===b.slot.first.trace,'comparison')
      result={changed:diff.changed,scanChanged:a.slot.scan!==b.slot.scan,
        schedulingOnly:diff.schedulingOnly===true,internalOnly:diff.internalOnly===true,
        firstDifference:compactFirst(diff.firstDifference,a,b),comparisonDigest:digest(diff)}
    }catch(e){
      technical++
      result={changed:null,reason:'comparison-fault',diagnostic:digest(String(e.message))}
    }
    compared.set(key,result)
    return result
  }
  function single(a,b,diff){
    if(!a?.passed||!b?.passed||diff.changed===null)return null
    // Digest changes include administrative events and unused future plans.
    if(a.kind==='open'&&b.kind==='open')return diff.changed
    return !equal(a.actual,b.actual)||a.status!==b.status
  }
  function tally(type,items){
    const summary=empty(),perCheck=Object.fromEntries(ctx.checks.map(c=>[c.id,empty()]))
    const witnesses=[]
    const checks=ctx.checks.filter(c=>c.side==='both'||(type==='transcriptions'&&c.side!=='deleted')||
      (type==='transcriptionsDeleted'&&c.side==='deleted'))
    for(const [firstKey,secondKey] of items)for(const seed of limits.seeds){
      const a=service(firstKey,type==='transcriptionsDeleted'?'deleted':'ordinary',seed)
      const b=service(secondKey,type==='transcriptions'?'ordinary':'deleted',seed)
      const diff=compare(a,b)
      const left=arms.get(firstKey)?.values??{},right=arms.get(secondKey)?.values??{}
      const paths=[...new Set([...Object.keys(left),...Object.keys(right)])].sort()
      const changedFields=firstKey&&secondKey?paths.filter(k=>!equal(left[k],right[k])):[]
      mark(summary,diff.changed)
      const values={}
      for(const c of checks){
        const value=single(a?.checks.get(c.id),b?.checks.get(c.id),diff)
        mark(perCheck[c.id],value)
        values[c.id]=value
      }
      // The registered variant table already records every field name.
      const fields=json(changedFields).length<=512?{changedFields}:
        {changedFieldIndexes:changedFields.map(k=>paths.indexOf(k))}
      const record={firstKey,secondKey,seed,slots:[a?.slot.slot??null,b?.slot.slot??null],
        ...fields,changes:values,...diff}
      witnesses.push(record)
      if(type==='deletion')measurements.set(firstKey+'/'+seed,record)
    }
    return {...summary,perCheck,witnesses}
  }
  const transcriptions=tracePairs===null?null:tally('transcriptions',tracePairs)
  const transcriptionsDeleted=tracePairs===null||!hasDeletion?null:tally('transcriptionsDeleted',tracePairs)
  const deletion=tally('deletion',variants.filter(x=>x.deleted).map(x=>[x.key,x.key]))
  for(const v of variants)for(const seed of limits.seeds){
    const a=service(v.key,'ordinary',seed),b=service(v.key,'deleted',seed)
    const x=measurements.get(v.key+'/'+seed)
    const row=observations(ctx.checks,v,a,b,x,hasDeletion)
    // Never put different external interventions in a common sensitivity
    // group, including when only the deleted programs have different inputs.
    const group=b?.scope&&a.scope!==b.scope?digest([a.scope,b.scope]):a.scope??'no-input'
    if(!groups.has(group))groups.set(group,[])
    groups.get(group).push({key:v.key,seed,fields:v.values,ordinaryScope:a.scope,deletedScope:b?.scope??null,...row})
  }
  const dependence=[]
  const {coverage,gaps=[]}=ctx.world.provenance
  const population=denominator(coverage,variants,[...groups.values()].flat().filter(r=>r.ordinaryScope===null).length)
  for(const [intervention,rows] of groups){
    const paths=[...new Set(rows.flatMap(r=>Object.keys(r.fields)))].sort()
    if(rows.some(r=>!equal(Object.keys(r.fields).sort(),paths))){
      dependence.push({intervention,total:rows.length,classification:'undetermined',reason:'nonmatching-domains'})
      continue
    }
    try{
      // Exhausting a declared sampling grid does not resolve missing facts
      // in other components. Preserve the local answer, withhold a global one.
      const partial=population.uncoveredSlots!==0||coverage.exhaustive===false||population.unlocatedSlots>0||
        coverage.pending>0||gaps.length>0||coverage.unresolved?.length>0
      const keys=[...new Set(rows.map(r=>r.key))]
      const grid=indexGrid(rows,paths)
      const table=analyze(rows,paths,keys,'primary',partial,grid)
      const deleted=hasDeletion?analyze(rows,paths,keys,'deleted',partial,grid):null
      const scope={registered:coverage.registered??variants.length,exhaustive:coverage.exhaustive??null,
        uncovered:coverage.uncovered??0,pending:coverage.pending??0,gaps:gaps.length,
        unresolved:coverage.unresolved?.length??0}
      const comparableDeletion=rows.every(r=>r.ordinaryScope&&r.ordinaryScope===r.deletedScope)
      dependence.push({intervention,keys,anchor:keys[0],coverage:scope,population,...table,deleted,
        sameIntervention:hasDeletion?comparableDeletion:null})
    }catch(e){
      technical++
      dependence.push({intervention,total:rows.length,classification:'undetermined',
        reason:'sensitivity-fault',diagnostic:digest(String(e.message))})
    }
  }
  const shared=selected===null?null:selected.A.filter(k=>selected.B.includes(k))
  const policy={method:'shared-self-plus-exclusive-cross/1',shared,
    pairsPerSeed:tracePairs?.length??null,distinctOrderedSlotComparisons:compared.size,
    omittedCommonCross:shared?shared.length*(shared.length-1):0,
    unit:'registered hypothesis pairs per seed; repeated slot references do not add independent evidence',
    fieldIndexes:'zero-based sorted field paths of the registered variants',
    unavailableDeleted:hasDeletion?[]:ctx.checks.filter(c=>['both','deleted'].includes(c.side)).map(c=>c.id),
    open:'semantic contrasts and witnessed candidate presence only; no whole-scan stability claim',
    sensitivity:'first registered anchor per intervention; observations, counterfactual flips and deleted values separate'}
  return {transcriptions,transcriptionsDeleted,deletion,dependence,technical,policy}
}

// Status never comes from a successful neighboring question. The first and
// deleted values and the fact that deletion changed an answer are three
// different estimands, even if some observed bits coincide.
function observations(checks,v,a,b,x,hasDeletion){
  const primary={},deleted={}
  const status=a.status,cutStatus=b?.status??'pending'
  const pairStatus=worst(status,cutStatus,x?.reason==='comparison-fault'?'error':
    typeof x?.changed==='boolean'?'ok':'pending')
  if(hasDeletion)primary.deletionChanged={status:pairStatus,value:x?.changed}
  const relevant=[]
  for(const c of checks){
    const u=a.checks.get(c.id),w=b?.checks.get(c.id)
    const first=assessment(a,u),other=assessment(b,w)
    if(c.side!=='deleted'){
      if(c.kind==='open'||['state','exists','link'].includes(c.query?.kind))relevant.push(first)
      if(c.kind!=='open')primary['value-'+c.id]={status:first,value:first==='ok'?valueOf(u):null}
    }
    if(hasDeletion&&['both','deleted'].includes(c.side)&&c.kind!=='open')
      deleted['value-'+c.id]={status:other,value:other==='ok'?valueOf(w):null}
    if(hasDeletion&&c.side==='both'){
      const value=x?.changes[c.id]
      primary['deletion-'+c.id]={status:worst(pairStatus,first,other,typeof value==='boolean'?'ok':'pending'),value}
    }
  }
  // Slots may be shared by several registrations. An eligible witness has
  // to belong to this binding. Silence requires a successful relevant check.
  const seen=a.slot.candidates.some(candidate=>candidate.checks.some(ref=>ref.variant===v.key))
  primary.hasNetWitness={status:worst(status,seen?'ok':relevant.length?worst(...relevant):'pending'),value:seen}
  return {primary,deleted,status,cutStatus,pairStatus}
}
function denominator(coverage,variants,unlocated){
  const n=BigInt(coverage.uncovered??0)*BigInt(limits.seeds.length)
  const safe=v=>v>BigInt(Number.MAX_SAFE_INTEGER)?String(v):Number(v)
  const placeholder=coverage.registered===0&&variants[0]?.key==='v000'
  const registeredSlots=placeholder?0:variants.length*limits.seeds.length
  return {registeredSlots,uncoveredSlots:safe(n),totalSlots:safe(n+BigInt(registeredSlots)),
    unlocatedSlots:placeholder?0:unlocated,placeholderSlots:placeholder?limits.seeds.length:0,
    unit:'whole registered grid plus uncovered assignments, once per seed; group totals are sampled rows'}
}
function histogram(rows,field){
  const out={ok:0,pending:0,error:0,budget:0,interrupted:0,uncovered:0}
  for(const row of rows)out[row[field]]++
  return out
}
// Index an entire same-seed rectangle before looking at any answer. The
// maximum of 12 registrations admits at most 3 simultaneous binary changes.
// Rows are addressed by registration order, then the fixed three-seed order.
function indexGrid(rows,paths){
  const tag=(seed,fields)=>JSON.stringify([seed,...paths.map(k=>fields[k])])
  const indices=new Map(rows.map((p,i)=>[tag(p.seed,p.fields),i]))
  must(indices.size===rows.length,'duplicate-coordinate')
  const ref=p=>indices.get(tag(p.seed,p.fields))
  const rectangles=[]
  for(const [i,p] of rows.entries())for(const [j,q] of rows.entries()){
    if(i===j||p.seed!==q.seed)continue
    const changes=paths.filter(k=>!equal(p.fields[k],q.fields[k]))
    if(changes.length<2||2**changes.length>limits.maxVariants)continue
    const points=[i,j]
    for(let mask=1;mask<2**changes.length-1;mask++){
      const corner={...p.fields}
      for(const [index,k] of changes.entries())if(mask&(1<<index))corner[k]=q.fields[k]
      const slot=indices.get(tag(p.seed,corner))
      if(slot===undefined)break
      points.push(slot)
    }
    if(points.length===2**changes.length)rectangles.push(points)
  }
  return {ref,rectangles}
}
function combineWitnesses(items){
  const result=[]
  for(const item of items.slice().sort((a,b)=>a.fields.length-b.fields.length)){
    if(!result.some(w=>w.fields.every(k=>item.fields.includes(k))))result.push(item)
  }
  return result
}
function measure(rows,paths,points,grid){
  const values=points.map(p=>p.status==='ok'?p.value:null)
  const symbols=[...new Set(values.filter(x=>x!==null))]
  const boolean=symbols.every(x=>typeof x==='boolean')
  // B evaluates Boolean predicates. Every distinct non-Boolean answer is
  // represented by one membership predicate. For k>2 a pair of unequal
  // answers differs in exactly two such predicates, never k. At k<=2 a
  // single predicate suffices. Do not impose an ordering on attempt IDs.
  const tokens=boolean?[null]:symbols.length===2?[symbols[0]]:symbols
  const names=tokens.map((_,i)=>'p'+i)
  const data=rows.map(({seed,fields},i)=>({seed,fields,status:points[i].status,
    checks:Object.fromEntries(names.map((name,j)=>[name,boolean?values[i]:values[i]===tokens[j]]))}))
  const table=sensitivity(data,{fields:paths,checks:names,baseline:rows[0].fields})
  const facets=Object.values(table.results)
  const result={...facets[0]}
  const summary=items=>items.map(item=>{
    const fields=items.length<=6&&json(item.fields).length<=256?{fields:item.fields}:
      {fieldIndexes:item.fields.map(k=>paths.indexOf(k))}
    const itemRef={...fields,witness:item.witness.map(grid.ref)}
    if(item.corners)itemRef.corners=item.corners.map(grid.ref)
    return itemRef
  })
  if(!boolean){
    result.kind='observed-value'
    result.perSeed=result.perSeed.map(({seed,unknown})=>{
      const distinct=new Set(values.filter((x,i)=>x!==null&&rows[i].seed===seed)).size
      return {seed,unknown,distinct,flip:distinct>1}
    })
  }
  if(facets.length>1){
    for(const k of ['within','between']){
      const n=facets.reduce((s,r)=>s+r[k].different,0)
      must(n%2===0,'non-binary-distance')
      result[k]={...result[k],different:n/2}
    }
    result.conditional=result.within.different>0
    result.seedDifference=result.between.different>0
    if(result.classification!=='undetermined')
      result.classification=result.conditional?(result.seedDifference?'mixed':'conditional'):result.seedDifference?'seed':'stable'
    result.seedWitness=facets.find(x=>x.seedWitness)?.seedWitness??null
    for(const k of ['minimal','fromBaseline'])result[k]=combineWitnesses(facets.flatMap(x=>x[k]))
  }
  // B's primary anchor is always the first registered point in this scope.
  // Also retain *every* complete directional witness at other origins. A
  // missing corner is never interpreted as a failed single-field substitution.
  result.rectangles=grid.rectangles.filter(([a,b,...corners])=>values[a]!==null&&values[b]!==null&&
    values[a]!==values[b]&&corners.every(i=>values[i]===values[a]))
  if(facets.length>1){
    // A shared complement can hide the fact that two intermediate outcomes
    // differ. Check every corner against the original category itself.
    result.joint=combineWitnesses(result.rectangles.filter(([i])=>rows[i].key===rows[0].key).map(([i,j,...rest])=>({
      fields:paths.filter(k=>!equal(rows[i].fields[k],rows[j].fields[k])),
      witness:[rows[i],rows[j]],corners:rest.map(n=>rows[n])})))
  }
  for(const k of ['minimal','fromBaseline','joint'])result[k]=summary(result[k])
  if(result.seedWitness)result.seedWitness=result.seedWitness.map(grid.ref)
  return result
}
function analyze(rows,fields,keys,arm,partial,grid){
  const checks=Object.keys(rows[0][arm]).sort()
  const results={},memo=new Map()
  for(const name of checks){
    const points=rows.map(row=>row[arm][name])
    const pattern=JSON.stringify(points.map(p=>p.status==='ok'?p.value:[p.status]))
    if(!memo.has(pattern)){
      const result=measure(rows,fields,points,grid)
      if(partial){
        result.inSample=result.classification
        result.classification='undetermined'
      }
      memo.set(pattern,result)
    }
    results[name]=memo.get(pattern)
  }
  const ordinary=arm==='primary'
  return {total:rows.length,statuses:histogram(rows,ordinary?'status':'cutStatus'),
    ...(ordinary&&checks.includes('deletionChanged')?{pairedStatuses:histogram(rows,'pairStatus')}:{}),
    fields,checks,results,affectedChecks:checks.filter(k=>results[k].conditional),
    seedChecks:checks.filter(k=>results[k].seedDifference),
    undetermined:checks.filter(k=>results[k].classification==='undetermined'),
    references:{row:'zero-based index in keys x seeds; rectangles are [origin, flip, ...all strict corners]',
      keys,seeds:limits.seeds}}
}
module.exports={pairReview,pairs}
