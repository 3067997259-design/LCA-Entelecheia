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
module.exports={signature,identify}
