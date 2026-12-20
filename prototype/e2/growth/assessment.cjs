'use strict'
// Retrospective comparison only. The engine and local selectors do not import
// this file. A label, a picture and the same trigger repeated cannot score.
const {reconstruct,assess}=require('../review/check.cjs')
const {plan,projection,record,alone,remove,fixedControls,rename}=require('./experiment.cjs')
const {demand,equal,hash,copy}=require('../kernel/store.cjs')
const around=(xs,r)=>xs.find(s=>s.kind===r.kind&&s.domain===r.domain&&s.seed===r.seed&&s.change==='none')
const withoutLabels=x=>{
  for(const row of x.events)for(const [k,b,a] of row.records)if(k.startsWith('e:')){
    if(b)delete b.label
    if(a)delete a.label
  }
  return x
}
function inspect(rows,r,raw,test){
  const trace=raw(r.trace)
  const {counts,interactions,excluded}=reconstruct(trace)
  const actual=projection(trace,{newcomer:r.overlay.visitor})
  const other=around(rows,r)
  demand(other&&other.trace,'missing-control')
  demand(equal(actual,projection(raw(other.trace))),'overlay-influence')
  const consensus=hash(actual)
  const primary=r.kind==='ordinary'||r.kind==='restore'
  if(primary)demand(r.trace===rows.find(s=>s.group===r.group&&s.kind==='ordinary').trace,'positive-drift')
  const proofs=[]
  const cited=new Set(interactions.flatMap(x=>x.sources.map(s=>s.subject)))
  if(primary)cited.add(r.removed)
  for(const subject of [...cited].sort()){
    const prescribed=primary&&subject===r.removed
    const key='remove-'+subject
    const book=remove(trace.book,new Set([subject]))
    const deleted=prescribed?rows.find(x=>x.group===r.group&&x.kind==='delete').trace:test(book,key)
    const fixed=test(book,key+'-fixed',{control:fixedControls(trace,subject)})
    const only=test(alone(trace.book,subject),key+'-alone')
    const evidence=assess({ordinary:trace,deleted:raw(deleted),fixed:raw(fixed),alone:raw(only),removed:subject})
    proofs.push({subject,prescribed,deleted,fixed,alone:only,...evidence})
  }
  const all=proofs.flatMap(x=>x.aftereffects)
  const verified=new Set(proofs.flatMap(p=>p.interactions.filter(i=>i.verified).map(i=>i.id)))
  const later=new Set(all.map(a=>a.id))
  for(const i of later)demand(verified.has(i),'missing-interaction')
  const fixedLater=new Set(all.filter(a=>a.fixedAlso).map(a=>a.id))
  const prespecified=proofs.some(x=>x.prescribed&&x.aftereffects.length>0)
  const label=counts.pending||counts.technical?'pending':later.size?'effect':interactions.length?'interaction':'quiet'
  if(r.kind==='quiet')demand(!interactions.length,'calm-interaction')
  const adjacent={}
  if(r.change==='none'){
    adjacent.fixed=test(trace.book,'replay',{control:record(trace)})
    adjacent.resumed=test(trace.book,'restart',{split:true})
    adjacent.relabelled=test(rename(trace.book),'permutation')
    demand(equal(projection(raw(adjacent.fixed)),actual),'fixed-drift')
    demand(adjacent.resumed===r.trace,'checkpoint-drift')
    demand(equal(withoutLabels(copy(projection(raw(adjacent.relabelled)))),actual),'label-drift')
    for(const key of Object.values(adjacent))reconstruct(raw(key))
  }
  return {counts,interactions,excluded,proofs,consensus,adjacent,
    verdict:{label,interactions:interactions.length,verified:verified.size,later:later.size,
      fixedLater:fixedLater.size,prespecified,counts}}
}
function totals(items){
  const count=f=>items.filter(f).length
  const sum=f=>items.reduce((n,r)=>n+(f(r)??0),0)
  const result={runs:items.length}
  for(const k of ['failed','timeout','budget','pending','quiet','interaction','effect'])result[k]=count(r=>r.label===k)
  demand(Object.values(result).slice(1).reduce((a,n)=>a+n,0)===items.length,'loss')
  return {...result,registeredEffects:count(r=>r.prespecified),alsoFixed:count(r=>r.fixedLater>0),
    intersections:sum(r=>r.interactions),verified:sum(r=>r.verified),withLaterChange:sum(r=>r.later),
    witnessedAgain:sum(r=>r.fixedLater),
    ...Object.fromEntries(['opportunities','attempts','used','observations','wait','contested','blocked'].map(k=>[k,sum(r=>r.counts?.[k])])),
    narrated:sum(r=>r.displays?.narrated),pictures:sum(r=>r.displays?.pictures)}
}
function summarize(rows){
  const split=(list,k)=>Object.fromEntries([...new Set(list.map(x=>x[k]))].map(v=>[v,totals(list.filter(x=>x[k]===v))]))
  const base=rows.filter(x=>x.change==='none')
  const unique=list=>list.filter((x,i)=>i===list.findIndex(y=>y.input===x.input))
  demand(rows.length===plan.freeruns&&base.length===36,'denominator')
  const total=totals(rows)
  return {all:total,primary:totals(base),distinctBooks:totals(unique(rows)),distinctBase:totals(unique(base)),
    byChannel:split(rows,'change'),byFamily:split(base,'domain'),byInitial:split(base,'kind'),
    byCell:Object.fromEntries(plan.domains.map(([d])=>[d,split(base.filter(r=>r.domain===d),'kind')])),
    hardFailures:rows.filter(x=>x.label==='failed').map(x=>[x.id,x.failure]),
    discovery:total.failed+total.budget+total.timeout+total.pending===0&&
      base.some(x=>x.kind==='ordinary'&&x.prespecified)&&base.some(x=>x.kind==='quiet'&&x.label==='quiet'),
    human:'pending',model:'not-run',transfer:'not-tested'}
}
module.exports={inspect,summarize,totals}
