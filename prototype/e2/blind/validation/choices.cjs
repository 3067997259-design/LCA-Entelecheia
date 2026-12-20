'use strict'
const {equal,hash,edge,sorted}=require('../../review/ledger.cjs')
const {cap}=require('./vocabulary.cjs')
const all=(t,kind)=>[...t.rows].flatMap(([k,v])=>k.startsWith('e:')&&cap(v,kind)?[v]:[])
// Compute reachable places by bounded relaxation of both directed arcs,
// independent of the engine's priority walk and station indices.
function reach(t,start,budget){
  const paths=all(t,'connector').filter(c=>c.v.active).map(c=>[t.first('endA',c.id),t.first('endB',c.id),c.v.distance])
  const distances=new Map([[start,0]])
  for(let i=0;i<paths.length;i++){
    let changed=false
    for(const [a,b,len] of paths)for(const [u,v] of [[a,b],[b,a]]){
      const d=(distances.get(u)??Infinity)+len
      if(d<=budget&&d<(distances.get(v)??Infinity)){distances.set(v,d);changed=true}
    }
    if(!changed)break
  }
  return distances
}
function candidate(p,w){
  const {t}=p,{subject:id,ordinal,attempt}=w
  const prior=p.consume('window',id)
  const agent=t.entity(id),v=agent.v,person=cap(agent,'routine')
  p.require(prior.ordinal===ordinal&&['fixed','free'].includes(w.mode),'ordinal')
  const reads=t.checkReads(w.reads,p.r)
  for(const [k,n] of reads)p.require(p.reads.get(k)===n,'opportunity-version')
  p.require(reads.has('p:window:'+id)&&reads.has('e:'+id),'opportunity-actor')
  const start=t.first('at',id),taking=person?v.attention:v.consent&&v.units>0,walk=person?v.walk:0
  const scope=taking?reach(t,start,walk):new Map()
  const watch=new Set(),local=[]
  for(const [place,d] of scope){
    watch.add((place===start?'sites:':'listed:')+place+':'+v.need)
    if(walk>d)watch.add('routes:'+place)
  }
  for(const {id:target,v:s} of all(t,'station')){
    const place=t.first('at',target)
    if(!scope.has(place)||place!==start&&!s.advertised)continue
    const occupancy='g:uses:*:'+target
    p.require(reads.has('e:'+target)&&reads.has(occupancy),'station-reads')
    const used=t.links('uses',null,target).length
    const compatible=s.services.includes(v.need),free=s.capacity-used
    if(compatible)for(const k of [occupancy,'v:'+target+':active','v:'+target+':water'])watch.add(k)
    const eligible=s.active&&compatible&&free>0&&s.water!==null&&v.low<=s.water&&v.high>=s.water
    const data={slot:s.ticket,quality:s.quality,services:sorted(s.services),open:s.active,water:s.water,
      distance:scope.get(place),free,eligible}
    local.push({id:target,place,data,score:v.interest+s.quality-data.distance-1})
  }
  local.sort((a,b)=>a.data.slot-b.data.slot)
  const required=new Set(['e:'+id,'p:window:'+id,'g:at:'+id+':*',edge('at',id,start)])
  for(const place of scope.keys()){
    required.add('routes:'+place)
    required.add((place===start?'sites:':'listed:')+place)
    for(const c of all(t,'connector'))if(['endA','endB'].some(k=>t.first(k,c.id)===place)){
      required.add('route:'+place+':'+c.id)
      required.add('e:'+c.id)
    }
  }
  for(const site of local){
    required.add('e:'+site.id);required.add('station:'+site.id);required.add('g:uses:*:'+site.id)
    for(const l of t.links('uses',null,site.id))required.add(edge(l.kind,l.from,l.to))
  }
  p.require(equal(sorted(reads.keys()),sorted(required)),'private-context')
  const onSite=local.filter(c=>c.place===start)
  const postings=onSite.map(({data:{slot,open,free,services}})=>({slot,open,free,services}))
  const menu=onSite.filter(c=>c.data.open&&c.data.free>0).slice(0,2)
  const options=local.filter(c=>c.data.eligible)
  const entropy=hash([p.seed,v.ticket,ordinal])
  const input={self:{need:v.need,interest:v.interest,low:v.low,high:v.high},entropy,
    perceived:local.map(c=>c.data),public:menu.map(c=>c.data.slot)}
  p.require(equal(input,w.input)&&equal(w.postings,postings)&&equal(w.public,menu.map(c=>c.id))&&
    equal(w.available,options.map(c=>c.id)),'permitted-choices')
  if(w.mode==='free'){
    const rank=c=>hash([entropy,c.data.slot])
    const best=options.filter(c=>v.interest>0&&c.score>0)
      .sort((a,b)=>b.score-a.score||rank(a).localeCompare(rank(b)))[0]
    p.require(!w.failure&&attempt===(best?.id??null),'free-intention')
  }
  const unknown=!options.length&&v.interest>0&&!(w.mode==='fixed'&&attempt===null)&&(
    !person&&v.consent&&v.units===null||local.some(c=>c.data.open&&c.data.free>0&&c.data.services.includes(v.need)&&
      c.score>0&&c.data.water===null))
  const expected=w.failure?'technical':unknown?'unresolved':attempt===null?'wait':
    options.some(c=>c.id===attempt)?null:'blocked'
  if(expected)p.require(w.outcome===expected,'unjustified-choice')
  if(person)for(const c of local)p.notice(id,c.place===start?'seen':'posted','station',c.id)
  if(prior.remaining>1){
    const earliest=p.now+v.period
    const sleep=v.onChange&&!options.length&&watch.size
    p.schedule('window',id,sleep?null:earliest,sleep?[...watch]:[],
      {ordinal:ordinal+1,remaining:prior.remaining-1,earliest})
  }
  return {w,v,id,expected,person,start,rank:hash([p.seed,p.now,v.ticket])}
}
function opportunities(p){
  const {r,t}=p,edition=p.read('law:effort')?.edition??1
  p.require(r.audit?.edition===edition&&r.audit.windows?.length&&[...p.due].every(k=>k.startsWith('p:window:')),
    'window-boundary')
  const group=r.audit.windows.map(w=>candidate(p,w)),conflicts=[],moved=new Map()
  p.require(!p.due.size,'incomplete-window')
  for(const station of all(t,'station')){
    const target=station.id,place=t.first('at',target)
    const claims=group.filter(x=>!x.expected&&x.w.attempt===target).sort((a,b)=>a.rank.localeCompare(b.rank))
    const count=station.v.capacity-t.links('uses',null,target).length
    if(claims.length>count)conflicts.push({target,count,claims:claims.map(x=>[x.id,x.rank])})
    for(const [n,{id,w,v,start,person}] of claims.entries()){
      p.require(w.outcome===(n<count?'used':'contested'),'allocation')
      if(n>=count){
        if(person)p.notice(id,start===place?'seen':'posted','occupied',target)
        continue
      }
      p.require(!t.links('uses',id).length&&!t.rows.has('p:release:'+id),'duplicate-lease')
      if(place!==start){
        p.require(person,'remote-business')
        p.drop('at',id,start);p.add('at',id,place)
        moved.set(id,place)
      }
      p.add('uses',id,target)
      p.schedule('release',id,p.now+v.duration,[],{target,via:r.id})
      if(person){
        p.notice(id,'seen','using',target)
        p.alter(id,{interest:Math.max(0,v.interest-edition*v.fatigue)})
      }
    }
  }
  // Check both final positions, including two people taking the same route.
  const final=id=>moved.get(id)??t.first('at',id)
  for(const {from,to} of t.links('offered'))if(moved.size){
    const holder=t.first('held',from)
    if((moved.has(holder)||moved.has(to))&&final(holder)!==final(to))p.drop('offered',from,to)
  }
  p.require(r.audit.conflicts.length===conflicts.length&&conflicts.every(x=>r.audit.conflicts.some(c=>equal(c,x))),
    'conflict-evidence')
  if(group.some(x=>x.expected==='technical'))p.result('pending','technical')
  else if(group.some(x=>x.expected==='unresolved'))p.result('pending','unknown-stock')
  else p.result('ok','adjudicated')
}
function expansion(p){
  const {t,x,r}=p
  if(x.op==='adopt-effort'){
    const previous=p.read('law:effort')?.edition??1
    p.require([1,2].includes(x.edition)&&x.edition!==previous&&equal(r.audit,{previous}),'edition')
    p.write('law:effort',{edition:x.edition,since:r.at,via:r.id})
    return p.result('ok','adopted')
  }
  const unit=x.op==='emerge'?x.subject:x.unit
  const source=p.read('x:'+unit)
  const trigger={emerge:'nature',survey:'action',install:'authorized'}[x.op]
  if(!source||source.trigger!==trigger)return p.result('blocked','unavailable')
  if(trigger==='action'){
    const caller=t.entity(p.actor)
    if(!cap(caller,'person')||!caller.v.attention||t.first('at',p.actor)!==source.source)
      return p.result('blocked','unavailable')
  }
  if(trigger==='nature'){
    const prev=p.consume('emerge',unit),water=p.read('e:'+source.depends).v.water
    if(water===null||water<source.minimum){
      p.schedule('emerge',unit,null,prev.watch,{depends:source.depends})
      return water===null?p.result('pending','unknown-stock'):p.result('blocked','threshold')
    }
  }
  let instance=source.instance
  if(!Object.hasOwn(source,'instance')){
    const {revision,seed,variants}=source,at=source.source
    const selected=parseInt(hash([seed,unit,at,revision]).slice(0,12),16)%variants.length
    const input={task:'expansion/1',unit,source:at,revision,seed,variants}
    const excluded=variants.flatMap((_,i)=>i===selected?[]:[[i,'fixed-draw']])
    p.require(equal(r.audit,{selected,input,excluded}),'expansion-basis')
    const choice=variants[selected]
    instance=choice===null?null:'x-'+hash([at,unit,revision]).slice(0,24)
    if(instance){
      const {to,...attrs}=choice
      const origin={at:r.at,via:r.id,edition:revision,unit,source:at,match:attrs.caps}
      p.write('e:'+instance,{...attrs,id:instance,origin})
      if(to){
        p.add('endA',instance,at);p.add('endB',instance,to)
        for(const [from,end] of [[at,to],[to,at]])p.write('route:'+from+':'+instance,{id:instance,from,to:end})
      }else{
        p.add('at',instance,at)
        p.write('ticket:'+attrs.v.ticket,{id:instance})
        p.write('station:'+instance,{id:instance,at,services:attrs.v.services,advertised:!!attrs.v.advertised})
      }
    }
    p.write('x:'+unit,{...source,instance,via:r.id})
  }else if(trigger==='authorized')return p.result('blocked','occupied')
  const code=instance===null?'checked-empty':trigger==='authorized'?'installed':'found'
  if(trigger==='action')p.notice(p.actor,'seen',code,instance??unit)
  p.result('ok',code,{instance})
}
module.exports={opportunities,expansion}
