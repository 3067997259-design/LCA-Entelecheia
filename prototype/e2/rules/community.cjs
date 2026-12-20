'use strict'
const {Draft,copy,range,hash,demand}=require('../kernel/store.cjs')
const {ok,pending}=require('../kernel/mechanics.cjs')
const {roads}=require('./expansion.cjs')
const {choose,publicOptions}=require('../policy/local.cjs')

// One read-only context per independent opportunity. The raw reads, locations
// and aliases stay on the trusted side. A ticket only denotes a perceived site.
function propose(t,key,seed,control){
  const p=t.read(key)
  const {subject,ordinal}=p
  const resident=t.entity(subject)
  const v=resident.v,personal=resident.caps.includes('routine')
  const start=t.first('at',subject)
  const watching=new Set(),candidates=[]
  const attentive=personal?v.attention:v.consent&&v.units>0
  if(attentive){
    const dist=roads(t,start,personal?v.walk:0)
    for(const [place,distance] of dist){
      const section=(place===start?'sites:':'listed:')+place
      watching.add(section+':'+v.need)
      if(personal&&v.walk>distance)watching.add('routes:'+place)
      for(const {id} of t.entries(section)){
        const s=t.entity(id)
        // Only a current, public station can reach the observer. No user
        // names, leaseholder identities or next reservations cross this edge.
        const used=t.links('uses',null,id).length
        const free=s.v.capacity-used
        const compatible=s.v.services.includes(v.need)
        const eligible=!!(compatible&&s.v.active&&free>0&&s.v.water!==null&&
          s.v.water>=v.low&&s.v.water<=v.high)
        if(compatible)for(const k of ['v:'+id+':water','v:'+id+':active',range('uses',null,id)])watching.add(k)
        candidates.push({id,place,data:{slot:s.v.ticket,services:[...s.v.services].sort(),
          quality:s.v.quality,water:s.v.water,free,distance,open:s.v.active,eligible}})
      }
    }
  }
  candidates.sort((a,b)=>a.data.slot-b.data.slot)
  const lookup=slot=>candidates.find(x=>x.data.slot===slot)
  const postings=candidates.filter(x=>x.place===start)
    .map(x=>({slot:x.data.slot,open:x.data.open,free:x.data.free,services:x.data.services}))
  const recommended=publicOptions(copy(postings))
  const input={self:{need:v.need,interest:v.interest,low:v.low,high:v.high},perceived:candidates.map(x=>x.data),
    entropy:hash([seed,v.ticket,ordinal]),public:recommended}
  const specific=control?.get(subject+':'+ordinal)
  let attempt=null,failure=null,mode='free'
  if(specific){
    mode='fixed'
    if(specific.failure)failure=specific.failure
    else attempt=specific.attempt
  }else{
    const proposal=choose(copy(input))
    if(proposal.kind==='use'){
      const target=lookup(proposal.slot)
      demand(target,'unknown-alias')
      attempt=target.id
    }
  }
  const available=candidates.filter(x=>x.data.eligible).map(x=>x.id)
  const unknown=v.interest>0&&!(specific&&attempt===null)&&(
    !personal&&v.consent&&v.units===null||candidates.some(({data:c})=>
      c.services.includes(v.need)&&c.open&&c.free>0&&c.water===null&&v.interest+c.quality-c.distance-1>0))
  const outcome=failure?'technical':unknown&&available.length===0?'unresolved':
    attempt===null?'wait':available.includes(attempt)?'proposed':'blocked'
  const record={subject,ordinal,public:recommended.map(k=>lookup(k).id),postings,input,available,attempt,
    outcome,mode,failure,reads:[...t.reads]}
  return {key,p,v,personal,candidates,record,watching,start}
}
function window(t,keys,seed,control){
  const edition=t.read('law:effort')?.edition??1
  const plans=keys.map(key=>propose(new Draft(t.tables,t.at,t.id),key,seed,control))
  const groups=new Map()
  for(const {record:r,v} of plans){
    for(const [k] of r.reads)t.read(k)
    if(r.outcome!=='proposed')continue
    if(!groups.has(r.attempt))groups.set(r.attempt,[])
    groups.get(r.attempt).push({r,rank:hash([seed,t.at,v.ticket])})
  }
  const conflicts=[]
  for(const [target,members] of groups){
    const count=t.entity(target).v.capacity-t.links('uses',null,target).length
    members.sort((a,b)=>a.rank<b.rank?-1:1)
    for(const [i,{r}] of members.entries())r.outcome=i<count?'used':'contested'
    if(members.length>count)conflicts.push({target,count,claims:members.map(({r,rank})=>[r.subject,rank])})
  }
  const decisions=[],movers=new Set()
  for(const {p,key,v,personal,record:r,watching,candidates,start} of plans){
    const id=p.subject
    const nextUsage=r.attempt,used=r.outcome==='used'
    if(personal)for(const x of candidates)t.notice(id,x.place===start?'seen':'posted','station',x.id)
    if(used){
      demand(!t.first('uses',id),'already-in-use')
      const where=candidates.find(x=>x.id===nextUsage).place
      if(where!==start){
        demand(personal,'stationary')
        t.unlink('at',id)
        t.link('at',id,where)
        movers.add(id)
      }
      t.link('uses',id,nextUsage)
      t.schedule('p:release:'+id,t.at+v.duration,[],{kind:'release',subject:id,target:nextUsage,via:t.id})
      if(personal){
        t.notice(id,'seen','using',nextUsage)
        t.alter(id,{interest:Math.max(0,v.interest-edition*v.fatigue)})
      }
    }else if(r.outcome==='contested'&&personal){
      const remote=candidates.find(x=>x.id===nextUsage).place!==start
      t.notice(id,remote?'posted':'seen','occupied',nextUsage)
    }
    if(p.remaining>1){
      const asleep=v.onChange&&r.available.length===0&&watching.size>0
      const earliest=t.at+v.period
      t.schedule(key,asleep?null:earliest,asleep?[...watching]:[],{kind:'window',subject:id,
        ordinal:p.ordinal+1,remaining:p.remaining-1,earliest})
    }else t.write(key,null)
    decisions.push(r)
  }
  // An outstretched hand is a local offer, not a perpetual remote right.
  // Wait until both ends have moved before testing whether it still holds.
  const affected=new Set()
  for(const id of movers){
    for(const kind of ['held','offered'])for(const {from} of t.links(kind,null,id))affected.add(from)
  }
  for(const item of [...affected].sort()){
    const to=t.first('offered',item)
    if(to&&t.first('at',to)!==t.first('at',t.first('held',item)))t.unlink('offered',item,to)
  }
  const result=decisions.some(r=>r.failure)?pending('technical'):
    decisions.some(r=>r.outcome==='unresolved')?pending('unknown-stock'):ok('adjudicated')
  return {result,audit:{edition,windows:decisions,conflicts}}
}
function release(t,key,p){
  demand(t.links('uses',p.subject,p.target).length===1,'release')
  t.unlink('uses',p.subject,p.target)
  t.write(key,null)
  return ok('released')
}
module.exports={window,release}
