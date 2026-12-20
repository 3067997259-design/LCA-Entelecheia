'use strict'
// One-way projection of the published run. No simulator, selector or host.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {createHash}=require('node:crypto')
const {archive}=require('../../../tools/run22.cjs')
const edition=require('./edition.json')
const root=path.resolve(__dirname,'../../..')
const folder=path.join(root,'evidence/e22',edition.version)
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const eq=assert.deepEqual
const one=(x,values)=>{assert.ok(values.includes(x),'unknown public category');return x}
const int=(n,max=1e6)=>{assert.ok(Number.isSafeInteger(n)&&n>=0&&n<=max);return n}
const time=n=>int(n,edition.time)
const station=x=>one(x,['s1','s2','s3','s8','s9'])
const actor=x=>one(x,['r1','r2','r3','r4','r8','r9','m1'])
const trigger=x=>x==='channel'?x:actor(x)
const purpose=x=>one(x,['work','reading','rest','display','wash','angling'])
const key=w=>actor(w.subject)+'#'+int(w.ordinal,9)
const sorted=items=>[...items].sort()
const sameItems=(a,b)=>eq(sorted(a),sorted(b))
const trackKeys=['runs','effect','quiet','interaction','pending','failed','budget','timeout','registeredEffects',
  'alsoFixed','intersections','verified','withLaterChange','witnessedAgain','opportunities','attempts','used',
  'observations','wait','contested','blocked','narrated','pictures']

function readSource(){
  const bytes=name=>fs.readFileSync(path.join(folder,name))
  const indexBytes=bytes('deterministic.json')
  eq(sha(indexBytes),edition.indexSha256,'wrong published edition')
  const index=JSON.parse(indexBytes)
  const cases=bytes('cases.json')
  eq(sha(cases),index.result,'cases')
  eq(sha(bytes('lock.json')),index.lock,'lock')
  eq(sha(bytes('reading.md')),index.reading,'reading')
  const {summary,rows}=JSON.parse(cases)
  eq(JSON.parse(bytes('metrics.json')),summary,'metrics')
  const raw=archive(path.join(folder,'evidence.json.gz'))
  sameItems(Object.keys(raw),index.vaultKeys)
  return {summary,rows,raw,index}
}

// A window is projected from the common prestate. Only subsequent confirmed
// uses change occupancy. Public announcements and personal feasibility differ.
function simplifyTrace(t){
  eq([t.book.start,t.now,t.next],[0,edition.time,null])
  const entities=new Map(t.book.entities.map(e=>[e.id,e]))
  const place=id=>t.book.links.find(l=>l.from===id&&l.kind==='at')?.to
  const stations=t.book.entities.filter(e=>e.caps.includes('station')).map(({id,v})=>({
    id:station(id),place:one(place(id),['yard','north','south']),capacity:int(v.capacity,8),water:int(v.water),services:v.services.map(purpose)}))
  // Permutation controls reverse entity enumeration. Resource rows have no
  // chronology, unlike the actual event stream and options, whose order we keep.
  stations.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)
  const water=new Map(stations.map(s=>[s.id,s.water]))
  const seats=new Map(),decisions=new Map(),events=[]
  let clock=0,observations=0
  for(const row of t.events){
    const at=time(row.at),op=one(row.action.op,['flow','window','release'])
    eq(row.seq,events.length+2)
    assert.ok(clock<=at)
    clock=at
    const leases=row.changes.filter(([k])=>k.startsWith('r:uses:'))
    observations+=row.changes.filter(([k])=>k.startsWith('o:')).length
    if(op==='flow'){
      eq(row.action.subject,'channel')
      const changes=row.changes.filter(([k])=>k.startsWith('e:'))
      eq(changes.length,2)
      const source=changes.find(([,old,next])=>old.v.water>next.v.water)
      const [,b,a]=changes.find(([,old,next])=>old.v.water<next.v.water)
      const dest=one(a.id,['s1','basin'])
      eq(source[2].id,'cistern')
      eq(source[1].v.water-source[2].v.water,a.v.water-b.v.water)
      eq(row.result.amount,a.v.water-b.v.water)
      if(water.has(dest)){eq(water.get(dest),b.v.water);water.set(dest,a.v.water)}
      events.push({at,op,dest,before:int(b.v.water),after:int(a.v.water),
        from:int(source[1].v.water),remaining:int(source[2].v.water)})
    }else if(op==='release'){
      eq(leases.length,1)
      const [,prior,now]=leases[0]
      eq(now,null)
      const who=actor(row.action.subject)
      const active=seats.get(who)
      eq([prior.from,prior.to,prior.since,at],[who,active.attempt,active.at,active.end])
      seats.delete(who)
      events.push({at,op,who,site:active.attempt})
    }else{
      const wins=row.audit.windows.map(w=>{
        const who=actor(w.subject),need=purpose(w.input.self.need)
        const id=key(w),options=w.available.map(station)
        const {low,high}=w.input.self
        const applicable=stations.filter(s=>place(s.id)===place(who))
        const expected=applicable.filter(s=>{
          const site=entities.get(s.id)
          const free=s.capacity-[...seats.values()].filter(d=>d.attempt===s.id).length
          const n=water.get(s.id)
          const record=w.input.perceived.find(p=>p.slot===site.v.ticket)
          eq([record.water,record.free],[n,free])
          const can=site.v.active&&s.services.includes(need)&&low<=n&&n<=high&&free>0
          eq(record.eligible,can)
          return can
        })
        sameItems(options,expected.map(s=>s.id))
        assert.ok(!decisions.has(id)&&!seats.has(who))
        const attempt=w.attempt===null?null:station(w.attempt)
        const outcome=one(w.outcome,edition.outcomes)
        if(attempt===null)eq(outcome,'wait')
        else eq(!options.includes(attempt),outcome==='blocked')
        const d={id,at,who,need,options,attempt,outcome}
        if(outcome==='used'){
          const grant=leases.find(([,before,a])=>a?.from===who&&!before)
          eq([grant[2].to,grant[2].since],[attempt,at])
          const end=row.changes.find(([k])=>k==='p:release:'+who)[2].due
          eq(end,at+entities.get(who).v.duration)
          d.end=time(end)
        }
        decisions.set(id,{d,mode:w.mode,interest:w.input.self.interest})
        return d
      })
      const successful=wins.filter(d=>d.outcome==='used')
      eq(leases.length,successful.length)
      for(const d of successful)seats.set(d.who,d)
      for(const s of stations)assert.ok([...seats.values()].filter(d=>d.attempt===s.id).length<=s.capacity)
      for(const d of wins.filter(x=>x.outcome==='contested'))
        assert.ok(successful.some(x=>x.attempt===d.attempt))
      events.push({at,op,wins})
    }
  }
  eq(seats.size,0)
  return {page:{stations,events},decisions,observations}
}

function observation({d,interest}) {
  return {available:sorted(d.options),interest,attempt:d.attempt,use:d.outcome==='used'?d.attempt:null,outcome:d.outcome}
}
function projectProof(p,ordinary,control,edges){
  const removed=trigger(p.subject),{free,fixed,solo}=control
  eq(typeof p.prescribed,'boolean')
  const change=new Map()
  for (const [mode,other] of [['free',free],['fixed',fixed]]) {
    const common=[...ordinary.decisions.keys()].filter(id=>ordinary.decisions.get(id).d.who!==removed)
    sameItems(common,other.decisions.keys())
    for (const id of common) {
      const left=ordinary.decisions.get(id),right=other.decisions.get(id)
      eq(left.mode,'free')
      eq(right.mode,mode)
      eq(left.d.at,right.d.at)
      if(mode==='fixed')eq(left.d.attempt,right.d.attempt)
      const delta=p.differences.find(z=>z.variant===mode&&key(z)===id)
      if(!delta)eq(observation(left),observation(right))
      else{
        eq(delta.at,left.d.at)
        eq(delta.ordinary,observation(left))
        eq(delta.alternative,observation(right))
        if(!change.has(id))change.set(id,{id})
        change.get(id)[mode]=delta.evidence.map(x=>({
          via:one(x.via,['occupied','water','contest','interest']),
          target:x.target===null?null:station(x.target),
          source:x.source===null?null:actor(x.source.split('#')[0])}))
      }
    }
  }
  eq([...change.values()].reduce((n,x)=>n+Number(!!x.free)+Number(!!x.fixed),0),p.differences.length)
  eq(p.firstDifference,['free','fixed'].map(mode=>p.differences.find(d=>d.variant===mode)).filter(Boolean))
  const results=p.interactions.map((i,n)=>{
    eq(i.id,edges[n].id)
    eq(i.verified,i.independent&&i.changed.some(k=>i.held.includes(k)))
    const consequence=p.aftereffects.find(x=>x.id===i.id)
    const excluded=p.excluded.find(x=>x.id===i.id)
    assert.notEqual(!!consequence,!!excluded)
    if(!consequence)return {verified:i.verified,exception:one(excluded.reason,edition.reasons)}
    eq(i.verified,true)
    const follow=(list,other)=>list.map(x=>{
      const id=key(x)
      assert.ok(x.at>i.at)
      const now=ordinary.decisions.get(id)
      eq(now.d.at,x.at)
      eq(x.ordinary,observation(now))
      eq(x.alternative,observation(other.decisions.get(id)))
      assert.ok(change.has(id))
      return {id,via:x.via.map(c=>({target:c.target===null?null:station(c.target),
        source:actor(c.source.split('#')[0]),how:one(c.via,['occupied','contest','interest'])}))}
    })
    const later=follow(consequence.later,free),again=follow(consequence.fixed,fixed)
    assert.ok(later.length)
    const both=later.some(x=>again.some(y=>y.id===x.id))
    eq(both,consequence.fixedAlso)
    return {verified:true,later,again,both}
  })
  eq(results.length,edges.length)
  eq(results.filter(x=>x.later).length,p.aftereffects.length)
  return {removed,primary:p.prescribed,free:free.index,fixed:fixed.index,solo:solo.index,
    results,changes:[...change.values()]}
}

function totals(rows) {
  const sum=fn=>rows.reduce((s,r)=>s+Number(fn(r)),0)
  const values={runs:rows.length,registeredEffects:sum(r=>r.prespecified),alsoFixed:sum(r=>r.fixedLater>0),
    intersections:sum(r=>r.interactions),verified:sum(r=>r.verified),withLaterChange:sum(r=>r.later),
    witnessedAgain:sum(r=>r.fixedLater),narrated:sum(r=>r.displays.narrated),pictures:sum(r=>r.displays.pictures)}
  for(const key of ['effect','interaction','quiet','failed','timeout','pending','budget'])
    values[key]=sum(r=>r.label===key)
  for(const key of ['opportunities','attempts','used','observations','wait','contested','blocked'])
    values[key]=sum(r=>r.counts[key])
  return values
}
function compile({summary,rows,raw,index}){
  const traceCache=new Map(),pages=[],projected=new Map(),reviews=[],reviewId=new Map()
  const known=new Set()
  const take=id=>{
    if (!traceCache.has(id)){
      const view=simplifyTrace(raw[id])
      const value=JSON.stringify(view.page)
      if(!projected.has(value)){
        projected.set(value,pages.length)
        pages.push(view.page)
      }
      traceCache.set(id,{...view,index:projected.get(value)})
    }
    known.add(id)
    return traceCache.get(id)
  }
  const planned=Object.keys(edition.domains).flatMap(d=>edition.seeds.flatMap(s=>edition.changes.flatMap(c=>
    edition.initial.map(k=>[d,s,c,k].join('-')))))
  eq(rows.map(r=>r.id),planned)
  const rowsById=new Map(rows.map(r=>[r.id,r]))
  eq(rows.reduce((n,r)=>n+r.runs.length,0),index.runs)
  const items=rows.map(r=>{
    const {id,domain,kind,seed,change,removed,trace,review,counts}=r
    eq(id,[domain,seed,change,kind].join('-'))
    eq(removed,edition.domains[domain])
    eq(r.displays.external,0)
    for(const run of r.runs){
      const view=take(run.id)
      eq([run.events,run.opportunities],[view.page.events.length,view.decisions.size])
      eq(run.bytes,Buffer.byteLength(JSON.stringify(raw[run.id])))
    }
    const page=take(trace),v=raw[review]
    const controls=[]
    for(const run of r.runs.filter(x=>['replay','restart','permutation'].includes(x.name))){
      eq(take(run.id).page,page.page,'public replay disagreement: '+run.name)
      controls.push(run.name)
    }
    known.add(review)
    eq(trace,r.runs[0].id)
    eq(sha(JSON.stringify(raw[trace].book)),r.input)
    eq(v.consensus,r.comparison)
    eq(v.counts,counts)
    for(const [k,x] of Object.entries(v.verdict))eq(r[k],x)
    const choices=[...page.decisions.values()]
    assert.ok(choices.every(x=>x.mode==='free'))
    eq(counts.observations,page.observations)
    eq(counts.opportunities,choices.length)
    eq(counts.attempts,choices.filter(x=>x.d.attempt).length)
    for(const result of edition.outcomes)eq(counts[result],choices.filter(x=>x.d.outcome===result).length)
    if(!reviewId.has(review)){
      const edges=v.interactions.map(i=>{
        eq([i.sources.length,i.affected.length],[1,1])
        const recipient=page.decisions.get(key(i.affected[0])).d
        eq(recipient.at,i.at)
        const src=i.sources[0]
        return {type:one(i.kind,['entry','release','competition','flow']),source:trigger(src.subject),
          start:time(src.at),site:station(i.target),at:time(i.at),recipient:recipient.id}
      })
      const excluded=v.excluded.map(x=>[one(x.reason,edition.reasons),time(x.at),station(x.target),
        actor(x.subject??x.affected?.[0].subject??x.claimants[0].subject),
        x.sources?trigger(x.sources[0].subject):x.claimants?actor(x.claimants[1].subject):null])
      const proofs=v.proofs.map(p=>projectProof(p,page,
        {free:take(p.deleted),fixed:take(p.fixed),solo:take(p.alone)},v.interactions))
      reviewId.set(review,reviews.length)
      reviews.push({edges,proofs,excluded})
    }
    const reviewIndex=reviewId.get(review),info=reviews[reviewIndex]
    const typical=kind==='ordinary'||kind==='restore'
    eq(info.proofs.filter(p=>p.primary).length,Number(typical))
    if (typical) {
      const proof=v.proofs.find(p=>p.prescribed)
      eq(proof.subject,removed)
      eq(proof.deleted,rowsById.get(r.group+'-delete').trace)
      eq(trace,rowsById.get(r.group+'-ordinary').trace)
    }
    const count=fn=>info.edges.filter((_,i)=>info.proofs.some(p=>fn(p.results[i],p))).length
    eq(r.interactions,info.edges.length)
    eq(r.verified,count(x=>x.verified))
    eq(r.later,count(x=>!!x.later))
    eq(r.fixedLater,count(x=>x.both))
    eq(r.prespecified,!!count((x,p)=>p.primary&&x.later))
    eq(r.label,r.later?'effect':r.interactions?'interaction':'quiet')
    return {id,domain,kind,seed,change,removed,controls,trace:page.index,review:reviewIndex,
      label:r.label,registered:r.prespecified,verified:r.verified,later:r.later,fixedLater:r.fixedLater,
      attempts:counts.attempts,used:counts.used,observations:counts.observations,narrated:int(r.displays.narrated),
      pictures:int(r.displays.pictures)}
  })
  sameItems(known,index.vaultKeys)
  const base=rows.filter(r=>r.change==='none')
  const unique=xs=>xs.filter((x,i)=>xs.findIndex(y=>y.input===x.input)===i)
  const stats={}
  for(const [k,list] of Object.entries({all:rows,primary:base,distinctBooks:unique(rows),distinctBase:unique(base)})){
    eq(totals(list),summary[k])
    stats[k]=Object.fromEntries(trackKeys.map(field=>[field,int(summary[k][field])]))
  }
  for(const [k,field] of [['byFamily','domain'],['byInitial','kind'],['byChannel','change']])
    for(const [key,expected] of Object.entries(summary[k]))
      eq(totals((k==='byChannel'?rows:base).filter(r=>r[field]===key)),expected)
  for(const domain of Object.keys(edition.domains))for(const kind of edition.initial)
    eq(totals(base.filter(r=>r.domain===domain&&r.kind===kind)),summary.byCell[domain][kind])
  return {version:edition.version,stats,items,pages,reviews}
}
module.exports={readSource,compile,simplifyTrace,projectProof,sha,root,folder}
