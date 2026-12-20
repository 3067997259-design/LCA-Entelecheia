'use strict'
const {capable}=require('./ordinary.cjs')
const {transfer,retireSupport,chain,grounded,ok,pending}=require('../kernel/mechanics.cjs')
const {range}=require('../kernel/store.cjs')
function start(t,e){
  if(t.first('enroute',e.id))t.schedule('p:arrive:'+e.id,t.at+e.v.arrival,[],{kind:'arrive',subject:e.id})
  for(const kind of ['flow','cooling','work']){
    if(!capable(e,kind))continue
    const first=kind==='flow'?e.v.period:1
    if(kind==='work'&&e.v.work==='finished'||kind==='cooling'&&e.v.warmth===0)continue
    t.schedule('p:'+kind+':'+e.id,t.at+first,[],{kind,subject:e.id,remaining:e.v.cycles??null})
  }
}
function exposed(t,id){
  const item=t.entity(id)
  if(!capable(item,'articulated')||!item.v.opened||!grounded(t,id))return false
  return !!t.entity(chain(t,id).at(-1)).v.air
}
function finishIce(t,id){
  t.alter(id,{phase:'ended'})
  retireSupport(t,id)
  for(const kind of ['cooling','work'])t.write('p:'+kind+':'+id,null)
  for(const key of t.tables.watches.get('v:'+id+':water')??[]){
    if(key.startsWith('p:emerge:')&&t.read(key)?.depends===id)t.write(key,null)
  }
  // Include dormant processes and other deadlines. Keep their original
  // links for historical reconstruction, without scheduling a second exit.
  for(const mode of ['inlet','outlet','bypass']){
    for(const {from} of t.links(mode,null,id))t.write('p:flow:'+from,null)
  }
}
function process(t,key,p,deferPhase=false){
  const {kind,subject:id}=p,e=t.entity(id)
  const later=(delay,watch=[],other={})=>t.schedule(key,delay===null?null:t.at+delay,watch,{...p,...other})
  const end=()=>t.write(key,null)
  if(kind==='arrive'){
    const destination=t.first('enroute',id)
    t.unlink('enroute',id)
    t.link('at',id,destination)
    end()
    return ok('arrived')
  }
  if(kind==='cooling'){
    if(e.v.warmth===null){
      later(null,['v:'+id+':warmth'])
      return pending('unknown-temperature')
    }
    t.alter(id,{warmth:Math.max(0,e.v.warmth-1)})
    if(e.v.warmth>1)later(1)
    else end()
    return ok('cooled')
  }
  if(kind==='work'){
    const target=t.first('requires',id)
    const busy=!!t.links('on',null,target).length
    t.alter(id,{work:busy?'delayed':'finished'})
    if(busy)later(null,[range('on',null,target)])
    else end()
    return ok(busy?'delayed':'finished')
  }
  const {medium,rate,period,condition,open}=e.v
  const src=t.first('inlet',id),dst=t.first('outlet',id),alt=t.first('bypass',id)
  const enabled=open&&(
    condition==='always'||condition==='melt'&&t.entity(src).v.phase==='ice'||
    condition==='exposed'&&(exposed(t,src)||exposed(t,dst))||
    condition==='contact'&&!!t.links('contact',src,dst).length)
  const n=enabled?transfer(t,medium,src,dst,rate):0
  const routed=alt&&n!==null&&n<rate?transfer(t,medium,src,alt,rate-n):0
  // Indivisible unknown routes suspend only this dependency. A lack of
  // evidence is never booked as zero throughput.
  if(n===null||routed===null){
    t.pending.clear()
    later(null,[src,dst,alt].filter(k=>k&&t.entity(k).v[medium]===null)
      .map(k=>'v:'+k+':'+medium))
    return pending('unknown-stock')
  }
  const exhausted=!deferPhase&&condition==='melt'&&t.entity(src).v.water===0
  if(exhausted)finishIce(t,src)
  if(p.remaining===1||exhausted)end()
  else later(period,[],{remaining:p.remaining-1})
  return ok(exhausted?'phase-ended':'flow',{amount:n,alternate:routed,medium})
}
// Simultaneous physical transfers use the contents and spare room at the
// beginning of the interval. Incoming stock cannot leave on another path yet.
// Partition by stock so an unrelated pipeline is never counted as a cause.
function partitions(t,keys){
  const prev=new Map(),parent=new Map(keys.map(k=>[k,k]))
  function root(k){
    while(parent.get(k)!==k)k=parent.get(k)
    return k
  }
  function join(key,cell){
    if(prev.has(cell))parent.set(root(key),root(prev.get(cell)))
    else prev.set(cell,key)
  }
  function disappearing(id){
    const e=t.entity(id)
    return capable(e,'solid')&&e.v.phase==='ice'
  }
  for(const k of keys){
    const task=t.read(k)
    if(task.kind!=='flow')continue
    for(const link of ['inlet','outlet','bypass']){
      const id=t.first(link,task.subject)
      if(!id)continue
      // Phase exit invalidates *all* routes of this particular endpoint.
      // Settle their independent media atomically, counting conflicts below
      // only within a common stock. Otherwise renaming a route can affect
      // whether another task is still present in this very same tick.
      const v=t.entity(task.subject).v
      join(k,id+':'+(disappearing(id)?'*':v.medium))
      // Evaporation during the preceding interval depends on its supporting
      // surface. It must not use the landing that only exists after a melt.
      if(v.condition==='exposed'&&link!=='bypass'){
        for(const parent of chain(t,id)){
          if(disappearing(parent))join(k,parent+':*')
          for(const tie of t.links('fixed',parent))if(disappearing(tie.to))join(k,tie.to+':*')
        }
      }
    }
  }
  const groups=new Map()
  for(const k of keys){
    const r=root(k)
    if(!groups.has(r))groups.set(r,[])
    groups.get(r).push(k)
  }
  return [...groups.values()]
}
function simultaneous(t,keys,Draft){
  const loads=new Map(),contested=new Set(),plans=[]
  for(const key of keys){
    const p=t.read(key),trial=new Draft(t.tables,t.at,t.id)
    const result=process(trial,key,p,true)
    const medium=trial.entity(p.subject).v.medium
    const changes=[]
    for(const [k,b,a] of trial.changes()){
      if(!k.startsWith('e:')||!b||!a||b.v[medium]===a.v[medium])continue
      const stock=k+':'+medium
      if(!loads.has(stock))loads.set(stock,{v:b.v[medium],max:b.limits[medium],changes:[]})
      const d=a.v[medium]-b.v[medium]
      loads.get(stock).changes.push([key,d])
      changes.push([k.slice(2),medium,d])
    }
    for(const k of trial.reads.keys())t.read(k)
    plans.push({key,p,changes,trial,result})
  }
  for(const {v,max,changes} of loads.values()){
    const total=sign=>changes.reduce((s,[,n])=>s+Math.max(sign*n,0),0)
    for(const [key,n] of changes){
      if(n<0&&total(-1)>v||n>0&&total(1)>max-v)contested.add(key)
    }
  }
  const streams=[],melts=new Set()
  for(const {key,p,changes,trial,result} of plans){
    if(contested.has(key)){
      const watch=changes.map(([id,medium])=>'v:'+id+':'+medium)
      watch.push('v:'+p.subject+':open')
      t.schedule(key,null,watch,{...p,reason:'simultaneous-stock'})
      streams.push({key,subject:p.subject,changes:[],result:pending('simultaneous-stock')})
      continue
    }
    for(const [id,medium,n] of changes)t.alter(id,{[medium]:t.entity(id).v[medium]+n})
    t.write(key,trial.read(key))
    if(result.status==='ok'&&t.entity(p.subject).v.condition==='melt')melts.add(t.first('inlet',p.subject))
    streams.push({key,subject:p.subject,changes,result})
  }
  for(const id of melts){
    if(t.entity(id).v.water!==0)continue
    finishIce(t,id)
  }
  const result=contested.size?pending('simultaneous-stock'):
    streams.some(x=>x.result.status==='pending')?pending('unknown-stock'):ok('simultaneous')
  return {result,streams}
}
module.exports={start,process,partitions,simultaneous}
