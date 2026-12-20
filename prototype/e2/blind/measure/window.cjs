'use strict'
const {must,nat,equal,edge,hash,sorted}=require('../../review/ledger.cjs')
const {token}=require('./query.cjs')

// Rebuild from endpoint relations. Neither the navigation cache nor station
// listings are authorities for distance or actual available space.
function graph(f){
  const paths=new Map(),ends=new Map(),stations=[],occupied=new Map(),places=new Map()
  for(const [key,e] of f.rows){
    if(key.startsWith('e:')){
      if(e.caps.includes('place')&&e.v.phase!=='ended')paths.set(e.id,[])
      if(e.caps.includes('station'))stations.push(e)
    }
    if(!key.startsWith('r:'))continue
    if(e.kind==='at')places.set(e.from,e.to)
    if(e.kind==='endA'||e.kind==='endB'){
      if(!ends.has(e.from))ends.set(e.from,{})
      ends.get(e.from)[e.kind]=e.to
    }
    if(e.kind==='uses')occupied.set(e.to,(occupied.get(e.to)??0)+1)
  }
  for(const [key,e] of f.rows)if(key.startsWith('e:')&&e.caps.includes('connector')){
    const {endA:a,endB:b}=ends.get(e.id)??{},d=e.v.distance
    must(paths.has(a)&&paths.has(b)&&a!==b&&nat(d)&&d>0&&d<=64&&typeof e.v.active==='boolean','connector')
    if(e.v.active){
      paths.get(a).push([b,d])
      paths.get(b).push([a,d])
    }
  }
  function costs(start){
    must(paths.has(start),'place')
    const distance=new Map([[start,0]]),unvisited=new Set(paths.keys())
    while(unvisited.size){
      let best=null,min=Infinity
      for(const place of unvisited){
        const d=distance.get(place)
        if(d<min){min=d;best=place}
      }
      if(best===null)break
      unvisited.delete(best)
      for(const [to,steps] of paths.get(best)){
        distance.set(to,Math.min(distance.get(to)??Infinity,min+steps))
      }
    }
    return distance
  }
  return {paths,costs,stations:stations.sort((a,b)=>a.v.ticket-b.v.ticket),places,
    space:id=>f.entity(id).v.capacity-(occupied.get(id)??0)}
}
function distance(f,from,to){
  const road=graph(f)
  must(road.paths.has(to),'place')
  return road.costs(from).get(to)??null
}

function currentOptions(road,actor){
  const v=actor.v,person=actor.caps.includes('routine'),home=road.places.get(actor.id)
  const available=[],perceived=[],observations=[]
  if(person?v.attention:v.consent&&v.units>0){
    const range=road.costs(home)
    for(const site of road.stations){
      const s=site.v,place=road.places.get(site.id),distance=range.get(place)
      if(distance===undefined||distance>(person?v.walk:0)||home!==place&&!s.advertised)continue
      const free=road.space(site.id)
      const eligible=s.services.includes(v.need)&&s.active&&free>0&&s.water!==null&&v.low<=s.water&&s.water<=v.high
      if(eligible)available.push(site.id)
      perceived.push({slot:s.ticket,services:sorted(s.services),quality:s.quality,water:s.water,
        free,distance,open:s.active,eligible})
      if(person)observations.push([home===place?'seen':'posted','station',site.id])
    }
  }
  return {available,perceived,observations,person,home}
}

// Check all co-timed contenders against the same pre-state. The attempted
// target is a recorded proposal. This reader never chooses one for the actor.
function adjudication(f,row,seed){
  const windows=row.audit?.windows,changed=new Map(row.changes.map(([key,,after])=>[key,after]))
  const pending=Array.from(f.rows).filter(([key,p])=>key.startsWith('p:')&&p.due===row.at)
  must(row.actor==='@community'&&row.id==='@window:'+row.at&&Array.isArray(windows)&&windows.length&&
    equal(sorted(pending.map(([k])=>k)),sorted(windows.map(x=>'p:window:'+x.subject))),'window-deadline',row)
  const road=graph(f),contenders=new Map(),plans=[]
  for(const x of windows){
    const {subject,ordinal,attempt,mode,failure}=x
    const key='p:window:'+subject,task=f.rows.get(key),actor=f.entity(subject)
    must(actor&&task?.ordinal===ordinal&&task.due===row.at&&changed.has(key),'window-ordinal',row)
    const next=changed.get(key)
    must(task.remaining===1?next===null:next?.subject===subject&&next.ordinal===ordinal+1&&
      next.remaining===task.remaining-1&&next.earliest===row.at+actor.v.period&&
      (next.due===next.earliest||next.due===null&&actor.v.onChange&&next.watch.length),'window-next',row)
    must(['free','fixed'].includes(mode)&&(attempt===null||token(attempt))&&
      (failure===null||mode==='fixed'&&token(failure)&&attempt===null),'proposal',row)
    const candidates=currentOptions(road,actor),{available,perceived}=candidates
    must(equal(available,x.available)&&equal(perceived,x.input?.perceived),'window-options',row)
    const {need,interest,low,high,ticket}=actor.v
    must(equal(x.input.self,{need,interest,low,high})&&x.input.entropy===hash([seed,ticket,ordinal]),'window-input',row)
    const reads=f.checkReads(x.reads,row)
    must(reads.has(key)&&reads.has('e:'+subject),'window-reads',row)
    const uncertain=interest>0&&!(mode==='fixed'&&attempt===null)&&available.length===0&&(
      !candidates.person&&actor.v.consent&&actor.v.units===null||perceived.some(s=>s.open&&s.free>0&&
        s.services.includes(need)&&s.water===null&&interest+s.quality>s.distance+1))
    const verdict=failure?'technical':uncertain?'unresolved':
      attempt===null?'wait':available.includes(attempt)?'contender':'blocked'
    const plan={x,candidates,verdict,rank:hash([seed,row.at,ticket])}
    plans.push(plan)
    if(verdict==='contender'){
      if(!contenders.has(attempt))contenders.set(attempt,[])
      contenders.get(attempt).push(plan)
    }
  }
  for(const [target,members] of contenders){
    members.sort((a,b)=>a.rank<b.rank?-1:a.rank>b.rank?1:0)
    members.forEach((plan,i)=>{plan.verdict=i<road.space(target)?'used':'contested'})
  }
  const awarded=new Set(),witnesses=new Set()
  for(const {x,candidates,verdict} of plans){
    must(x.outcome===verdict,'window-outcome',row)
    const {subject,attempt}=x,{person,observations,home}=candidates
    if(verdict==='used'){
      const lease=edge('uses',subject,attempt),release=changed.get('p:release:'+subject)
      must(!f.rows.has(lease)&&changed.get(lease)&&release?.target===attempt&&release.subject===subject&&
        release.due===row.at+f.entity(subject).v.duration&&release.via===row.id,'window-grant',row)
      awarded.add(lease)
      const there=road.places.get(attempt)
      if(there!==home)must(changed.get(edge('at',subject,home))===null&&
        changed.get(edge('at',subject,there)),'window-travel',row)
      if(person)observations.push(['seen','using',attempt])
    }
    if(person&&verdict==='contested')observations.push([road.places.get(attempt)===home?'seen':'posted','occupied',attempt])
    for(const [mode,topic,id] of observations)witnesses.add(['o',subject,row.id,mode,topic,id].join(':'))
  }
  for(const key of changed.keys()){
    if(key.startsWith('r:uses:'))must(awarded.delete(key),'unearned-grant',row)
    if(key.startsWith('o:'))must(witnesses.delete(key),'window-witness',row)
  }
  must(awarded.size===0&&witnesses.size===0,'missing-grant-or-witness',row)
  return windows
}
module.exports={distance,adjudication}
