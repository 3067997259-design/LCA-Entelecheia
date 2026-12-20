'use strict'
// Compare settled facts at boundaries. Never count an extra log row, a
// version number, a grant or a requested loan as a physical occupation.
const {requireValue:ok,asc,stable,canonical,equal}=require('./stable.cjs')
const rights=new Set(['permit','requested','offered','owner'])
const stocks=new Set(['water','solute','units'])
const observable=new Set(['phase','work','opened','folded','crease','active','warmth','open'])
const keyOf=w=>w.subject+'#'+w.ordinal
const mapOf=m=>Object.fromEntries([...m].sort(([a],[b])=>asc(a,b)))
function append(map,key,value){
  if(!map.has(key))map.set(key,[])
  map.get(key).push(value)
}
function bump(m,k,n){
  const next=(m.get(k)??0)+n
  if(next)m.set(k,next)
  else m.delete(k)
}
function material(events,at){
  const changes=new Map(),permissions=new Map(),labels=new Map()
  const transfers=[],noticed=new Map(),clock=new Map()
  for(const row of events){
    // For simultaneous circulation, zero net stock can coexist with a real
    // route. Keep each nonzero flow, independently of the atomic batch's ID.
    const streams=row.action.op==='resolve'?row.audit.streams:
      row.action.op==='flow'?[{subject:row.action.subject,result:row.result}]:[]
    for(const {subject,result} of streams){
      if(result.amount||result.alternate)transfers.push({subject,medium:result.medium,
        amount:result.amount,alternate:result.alternate})
    }
    for(const [key,before,after] of row.changes){
      const item=after??before
      if(key.startsWith('r:')){
        const dx=Number(!!after)-Number(!!before)
        if(dx){
          bump(rights.has(item.kind)?permissions:changes,key,dx)
          if(item.kind==='held'||item.kind==='inside')transfers.push({key,dx})
        }
      }else if(key.startsWith('e:')){
        if(!before||!after)bump(changes,key,after?1:-1)
        else for(const k of Object.keys(after.v)){
          const a=before.v[k],b=after.v[k]
          if(equal(a,b))continue
          if(stocks.has(k)&&typeof a==='number'&&typeof b==='number'){
            const dx=b-a
            bump(changes,key+':'+k,dx)
            if(!streams.length)transfers.push({key:key+':'+k,dx})
          }else if(observable.has(k)||stocks.has(k)){
            const addr=key+':'+k
            const first=labels.has(addr)?labels.get(addr)[0]:a
            if(equal(first,b))labels.delete(addr)
            else labels.set(addr,[first,b])
          }
        }
      }else if(key.startsWith('o:')){
        const {who,...view}=item
        append(noticed,who,view)
      }else if(key.startsWith('retired:')){
        append(noticed,'@withdrawn',key.slice(8))
      }else if(key.startsWith('p:')){
        const due=x=>x?{due:x.due,remaining:x.remaining??null,ordinal:x.ordinal??null,target:x.target??null}:null
        clock.set(key,{from:due(before),to:due(after)})
      }
    }
  }
  return {at,changes,permissions,labels,transfers:canonical(transfers),noticed,clock}
}

function jobsOf(trace){
  const plans=new Map(),windows=new Map(),origins=new Set()
  for(const row of trace.events){
    for(const w of row.audit?.windows??[]){
      const key=keyOf(w)
      ok(!windows.has(key),'duplicate-window')
      windows.set(key,{...w,at:row.at,seq:row.seq})
    }
  }
  for(const w of trace.choices??windows.values()){
    const key=keyOf(w),origin=windows.get(key)
    ok(!plans.has(key)&&origin&&w.at===origin.at,'choice-binding')
    if(w.outcomeSeq!==undefined&&w.outcomeSeq!==origin.seq)origins.add(w.outcomeSeq)
    const station=w.input?.station??w.input
    const local=w.input?.local??null
    const kind=w.kind??'station'
    const action=kind==='physical'?{kind,action:w.action}:kind==='station'?w.attempt:{kind}
    // Motivation changes rank, never the list of technically available actions.
    // Routine choices are already represented by their station IDs.
    const priorities=canonical(w.candidates??[])
    const candidates=canonical(priorities.filter(c=>c.action!=null).map(({kind,action})=>({kind,action})))
    const menu={available:[...w.available].sort(),candidates}
    const outcome={code:w.code??w.outcome,outcome:w.outcome}
    const readings=(w.observations??[]).map(({source,...obs})=>obs)
    plans.set(key,{key,at:w.at,subject:w.subject,seq:origin.seq,
      input:{station,local},feasible:menu,priorities,attempt:action,outcome,
      decision:{feasible:menu,attempt:action,outcome,interest:station?.self?.interest??null},
      readings:canonical(readings),reads:w.reads,mode:w.mode})
  }
  ok(windows.size===plans.size,'choice-count')
  return {plans,origins}
}
function group(trace){
  const byTime=new Map()
  let seq=1,clock=trace.book.start
  for(const row of trace.events){
    ok(row.seq===++seq&&row.at>=clock&&row.at<=trace.now,'timeline')
    clock=row.at
    append(byTime,row.at,row)
  }
  return byTime
}
function project(trace,ticks,byTime){
  const jobs=jobsOf(trace)
  const uses=new Map(trace.book.links.filter(r=>r.kind==='uses').map(r=>[r.from,r.to]))
  const physical=new Map(),rightsNet=new Map(),labelsNet=new Map(),external=new Map()
  const frames=new Map()
  for(const at of ticks){
    const events=byTime.get(at)??[]
    for(const row of events){
      if(!row.id.startsWith('@')&&!jobs.origins.has(row.seq)){
        external.set(row.id,{at,actor:row.actor,action:row.action,result:row.result})
      }
      for(const [key,b,a] of row.changes)if(key.startsWith('r:uses:')){
        const actor=(b??a).from
        ok((uses.get(actor)??null)===(b?.to??null),'lease-order')
        if(a)uses.set(actor,a.to)
        else uses.delete(actor)
      }
    }
    const {changes,permissions,labels,transfers,noticed,clock}=material(events,at)
    for(const [k,n] of changes)bump(physical,k,n)
    for(const [k,n] of permissions)bump(rightsNet,k,n)
    for(const [k,[a,b]] of labels){
      const original=labelsNet.has(k)?labelsNet.get(k)[0]:a
      if(equal(original,b))labelsNet.delete(k)
      else labelsNet.set(k,[original,b])
    }
    for(const [id,list] of noticed)noticed.set(id,canonical(list))
    frames.set(at,{physical:new Map([...changes,...labels]),uses:new Map(uses),transfer:transfers,
      observations:noticed,obligations:permissions,schedule:clock})
  }
  const net={physical:mapOf(new Map([...physical,...labelsNet])),uses:mapOf(uses),
    obligations:mapOf(rightsNet),views:trace.views}
  const actors=new Set(trace.book.entities.map(e=>e.id))
  return {jobs:jobs.plans,frames,net,actors,external}
}
function union(a,b){return [...new Set([...a.keys(),...b.keys()])].sort()}
function delta(map1,map2,fn){
  for(const key of union(map1,map2)){
    const x=map1.get(key)??null,y=map2.get(key)??null
    if(!equal(x,y))fn(key,x,y)
  }
}
function coordinates(x,y){
  const a=x?.at??null,b=y?.at??null
  return {at:Math.min(a??Infinity,b??Infinity),...(a===b?{}:{leftAt:a,rightAt:b})}
}
function differences(left,right){
  const a=group(left),b=group(right)
  const ticks=[...new Set([...a.keys(),...b.keys()])].sort((i,j)=>i-j)
  const l=project(left,ticks,a),r=project(right,ticks,b)
  const layers=['input','feasible','priorities','attempt','outcome','decision','observations','uses',
    'physical','transfer','obligations','schedule','external','opportunity']
  const out=Object.fromEntries(layers.map(k=>[k,[]]))
  const emit=(kind,key,at,x,y)=>out[kind].push({key,...(typeof at==='number'?{at}:at),left:x,right:y})
  const excluded=[]
  for(const key of union(l.jobs,r.jobs)){
    const x=l.jobs.get(key),y=r.jobs.get(key),actor=(x??y).subject
    if(!l.actors.has(actor)||!r.actors.has(actor)){excluded.push(key);continue}
    const when=coordinates(x,y)
    if(!x||!y||x.at!==y.at)emit('opportunity',key,when,x?.at??null,y?.at??null)
    for(const layer of ['input','feasible','priorities','attempt','outcome','decision','readings']){
      const before=x?.[layer]??null,after=y?.[layer]??null
      if(!equal(before,after))emit(layer==='readings'?'observations':layer,key,when,before,after)
    }
  }
  const leases=new Map()
  for(const at of ticks){
    const x=l.frames.get(at),y=r.frames.get(at)
    for(const kind of ['physical','obligations','schedule','observations'])
      delta(x[kind],y[kind],(key,v,w)=>emit(kind,key,at,v,w))
    if(!equal(x.transfer,y.transfer))emit('transfer','gross',at,x.transfer,y.transfer)
    // An ongoing discrepancy is a single interval, not a new observation
    // every time an unrelated person's clock ticks.
    const differing=new Set()
    delta(x.uses,y.uses,(key,v,w)=>{
      differing.add(key)
      if(!equal(leases.get(key)?.pair,[v,w])){
        if(leases.has(key))leases.get(key).item.until=at
        emit('uses',key,at,v,w)
        const item=out.uses.at(-1)
        item.until=null
        leases.set(key,{item,pair:[v,w]})
      }
    })
    for(const [key,live] of leases)if(!differing.has(key)){
      live.item.until=at
      leases.delete(key)
    }
  }
  delta(l.external,r.external,(key,x,y)=>emit('external',key,coordinates(x,y),x,y))
  const net={}
  for(const k of Object.keys(l.net)){
    const fields=[]
    delta(new Map(Object.entries(l.net[k])),new Map(Object.entries(r.net[k])),
      (key,x,y)=>fields.push({key,left:x,right:y}))
    net[k]=fields
  }
  const first={}
  for(const [k,items] of Object.entries(out)){
    items.sort((x,y)=>x.at-y.at||asc(x.key,y.key)||asc(stable(x),stable(y)))
    const at=items[0]?.at
    first[k]=items.length?{at,rows:items.filter(row=>row.at===at)}:null
  }
  return {first,differences:out,net,excluded:excluded.sort(),left:l.jobs,right:r.jobs}
}
module.exports={differences,keyOf}
