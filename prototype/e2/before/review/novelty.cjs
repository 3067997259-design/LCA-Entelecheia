'use strict'
const {hash}=require('../../review/ledger.cjs')
const {identify}=require('../../blind/fingerprint.cjs')
// Conservative screen over public mechanisms. Dropping labels and ordinals
// does not prove equivalence; any unmatched case still needs author review.
function shape(x,k){
  if(Array.isArray(x))return ['services','caps'].includes(k)?[...x].sort():x.map(v=>shape(v))
  if(!x||typeof x!=='object')return x
  return Object.fromEntries(Object.keys(x).sort().map(k=>[k,shape(x[k],k)]))
}
const ordered=xs=>xs.map(hash).sort()
function signature(setup,pattern=false){
  const {entities,links,cells,inputs,life}=setup
  const color=({id,label,origin,...e})=>{
    if(!pattern)return hash(shape(e))
    const keys=Object.keys(e.v).sort()
    return hash([e.caps.slice().sort(),keys,e.v.services?.slice().sort()??null,e.v.need??null,e.v.medium??null,e.v.condition??null])
  }
  let map=new Map(entities.map(e=>[e.id,color(e)]))
  const neighbors=new Map(entities.map(e=>[e.id,[]]))
  for(const {from,to,kind} of links){
    neighbors.get(from)?.push(['out',kind,to])
    neighbors.get(to)?.push(['in',kind,from])
  }
  // Directed, typed neighborhood colors distinguish changes of endpoint.
  for(let round=0;round<Math.min(8,entities.length);round++){
    const next=new Map()
    for(const [id,list] of neighbors)next.set(id,hash([map.get(id),ordered(list.map(([side,k,o])=>[side,k,map.get(o)]))]))
    map=next
  }
  const norm=id=>map.get(id)??null
  const unit=c=>[norm(c.source),norm(c.depends),c.trigger,pattern?null:c.minimum,
    c.variants.map(x=>x?[color(x),norm(x.to)]:null)]
  const action=d=>[d.kind,pattern?null:d.at,norm(d.actor),d.action?.op,
    ['item','on','tool','to'].map(k=>norm(d.action?.[k]??d[k])),
    (d.parties??[]).map(a=>norm(a.actor)).sort(),d.stage,pattern?null:d.action?.value]
  return hash([pattern?'topology':'values',[...map.values()].sort(),ordered(cells.map(unit)),inputs.map(action),
    ordered((life?.actors??[]).map(({id,...v})=>[norm(id),pattern?true:shape(v)]))])
}
// Whole-book signatures are not a sufficient exclusion test. A disconnected
// addition cannot rehabilitate an already published outcome. An action,
// a message, a unit, a required support or a declared link joins its endpoints.
// Independent goals of two people are never joined solely by their policy.
const {identity}=require('../../rules/expansion.cjs')
function components(setup){
  const {entities,links,inputs,cells,life}=setup
  const keys=[...entities.map(x=>x.id),...cells.map(identity),...inputs.map(x=>x.action?.instance).filter(Boolean)]
  const graph=new Map(keys.map(k=>[k,new Set()]))
  function merge(ids){
    const a=ids.filter(k=>graph.has(k))
    for(const k of a.slice(1)){graph.get(a[0]).add(k);graph.get(k).add(a[0])}
    return a[0]
  }
  for(const link of links)merge([link.from,link.to])
  const units=new Map()
  for(const c of cells){
    const id=identity(c)
    units.set(c.unit,id)
    merge([id,c.source,c.depends,...c.variants.map(x=>x?.to)])
  }
  const decisions=new Map(),messages=new Map()
  const endpoints=new Map()
  for(const r of inputs){
    const x=r.action??{}
    const key=merge([r.actor,r.item,r.to,x.item,x.to,x.on,x.tool,x.instance,units.get(r.unit),
      ...(r.parties??[]).map(a=>a.actor),decisions.get(x.source),messages.get(r.message)])
    if(key===undefined)continue
    endpoints.set(r,key)
    decisions.set(r.id,key)
    if(x.message)messages.set(x.message,key)
    for(const row of r.parties??[])decisions.set(row.id,key)
  }
  const done=new Set(),groups=[]
  for(const key of keys){
    if(done.has(key))continue
    const ids=new Set([key])
    for(const id of ids){
      done.add(id)
      for(const other of graph.get(id))ids.add(other)
    }
    const isolated={entities:entities.filter(e=>ids.has(e.id)),links:links.filter(l=>ids.has(l.from)),
      cells:cells.filter(c=>ids.has(identity(c))),inputs:inputs.filter(r=>ids.has(endpoints.get(r))),
      life:{actors:(life?.actors??[]).filter(r=>ids.has(r.id))}}
    groups.push({ids,pattern:signature(isolated,true)})
  }
  return groups
}
module.exports={signature,identify,components}
