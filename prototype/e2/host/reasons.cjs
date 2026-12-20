'use strict'
// B/V limited host projection for synthetic evidence. It never acquires an
// authority to act and cannot supply an event to K. Only the trusted test
// harness passes the complete, pre-authenticated record list.
const {hash,copy,nat,token,demand}=require('../kernel/store.cjs')
function reading(rows,{book,branch,who,at,topic,publicOnly=false,limit=4}){
  demand([who,book,branch,topic].every(token)&&nat(at)&&nat(limit,32),'binding')
  // Filter before compacting, ranking, numbering or computing a cache key.
  const admitted=rows.filter(r=>r.book===book&&r.branch===branch&&r.topic===topic&&
    nat(r.at)&&r.at<=at&&!r.retired&&(r.access==='public'&&r.basis==='notice'||
    !publicOnly&&r.access==='direct'&&r.to===who&&r.stage==='read'&&nat(r.read)&&r.read<=at&&r.read>=r.at))
  const ordered=admitted.map(x=>({id:x.id,from:x.from,topic:x.topic,at:x.access==='public'?x.at:x.read,
    basis:x.access==='public'?'public-record':'statement',kind:x.kind}))
    .sort((a,b)=>b.at-a.at||a.id.localeCompare(b.id))
  const seen=new Set()
  const selected=[]
  for(const {id,...r} of ordered){
    const key=hash([id,r.from])
    if(seen.has(key)||selected.length>=limit)continue
    seen.add(key)
    selected.push({...r,source:'s'+(selected.length+1)})
  }
  return {materials:copy(selected),cacheKey:hash([book,branch,who,at,topic,publicOnly,limit,selected,[...seen]])}
}
function introductions(received,{motivated,answered=[],quota=1}){
  demand(nat(quota,2)&&typeof motivated==='boolean','proposal')
  if(!motivated||!quota)return []
  const positive=new Map()
  for(const r of received.materials){
    if(r.basis!=='statement'||positive.has(r.from)||!['interest','decline'].includes(r.kind))continue
    positive.set(r.from,r)
  }
  const people=[...positive.values()].filter(r=>r.kind==='interest'&&!answered.includes(r.from))
  const options=[]
  for(let i=0;i<people.length;i++)for(let j=i+1;j<people.length;j++){
    const a=people[i],b=people[j]
    if(a.topic===b.topic&&options.length<quota)options.push({kind:'consider-inviting',
      to:[a.from,b.from].sort(),basis:[a.source,b.source],topic:a.topic})
  }
  return options
}
module.exports={reading,introductions}
