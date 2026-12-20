'use strict'
// Read completed open/1 evidence. No imports from prototype, no execution of the world.
const fs=require('node:fs')
const z=require('node:zlib')
const crypto=require('node:crypto')
const path=require('node:path')
const assert=require('node:assert/strict')
const {execFileSync}=require('node:child_process')
const {values}=require('node:util').parseArgs({options:{
  dir:{type:'string',default:'evidence/e22/open-1'},
  source:{type:'string',default:'.'},
  archived:{type:'boolean',default:false}
}})
const raw=name=>fs.readFileSync(path.resolve(values.dir,name))
const json=name=>JSON.parse(raw(name+'.json'))
const v=JSON.parse(z.gunzipSync(raw('evidence.json.gz')))
const d=json('deterministic'),{summary,rows}=json('cases'),lock=json('lock'),runtime=json('runtime')
const hex=b=>crypto.createHash('sha256').update(b).digest('hex')
const hash=x=>hex(JSON.stringify(x))
const eq=assert.deepStrictEqual
const origin=path.resolve(values.source)
function sealed(name,digest){
  assert(/^(prototype\/e2|tools)\/[a-z0-9\-_.\/]+$/i.test(name)&&!name.includes('..'))
  const file=path.resolve(origin,name)
  if(!values.archived&&fs.existsSync(file)){
    const current=fs.readFileSync(file)
    if(hex(current)===digest)return current
  }
  // A subsequent revision can change the active checkout. Only consult the
  // manifest's local Git object. Never check it out, fetch it or run its code.
  assert(/^[a-f0-9]{40}$/.test(lock.revision))
  const bytes=execFileSync('git',['--no-lazy-fetch','show',lock.revision+':'+name],{cwd:origin,windowsHide:true})
  eq(hex(bytes),digest,name)
  return bytes
}
eq(hex(raw('cases.json')),d.result);eq(hex(raw('lock.json')),d.lock);eq(hex(raw('reading.md')),d.reading)
eq(d.vaultKeys,Object.keys(v).sort());eq(json('metrics'),summary)
eq(d.runs,runtime.timings.length);eq(runtime.runs,d.runs)
for(const [k,t] of Object.entries(v))eq(hash(t),k)
const sealedBytes=Object.fromEntries(Object.entries(lock.files).map(([name,digest])=>[name,sealed(name,digest)]))
const plan=JSON.parse(sealedBytes['prototype/e2/growth/registry/plan.json'])
eq(plan.version,'open/1')
eq(runtime.lock,d.lock);eq(json('started').lock,d.lock)
eq(runtime.objects,d.vaultKeys.length);eq(runtime.noModelCalls,true)
eq(plan.limits.modelCalls,0);eq(plan.limits.retries,0)
const active=e=>e.caps.some(c=>['market','routine'].includes(c))
const cut=(b,remove)=>({...b,entities:b.entities.filter(e=>!remove.has(e.id)),
  links:b.links.filter(l=>!remove.has(l.from)&&!remove.has(l.to))})
const sig=w=>w.subject+'#'+w.ordinal
const count=(items,p)=>items.filter(p).length
const sum=(items,f)=>items.reduce((n,x)=>n+f(x),0)
const take=w=>w.outcome==='used'?w.attempt:null
const ordered=(xs)=>[...xs].sort()
const checks={}
function factual(t){
  const {book,events,now,next,views}=t
  eq(now,plan.horizon);eq(next,null);eq(t.tasks,[])
  const actors=book.entities.filter(active),sites=book.entities.filter(e=>e.caps.includes('station'))
  const lookup=id=>book.entities.find(e=>e.id===id)
  const where=id=>book.links.find(e=>e.kind==='at'&&e.from===id)?.to
  const schedule=new Map()
  for(const {id,v:x} of actors)for(let j=0;j<x.cycles;j++){
    const at=book.start+x.delay+j*x.period
    if(at<=now)schedule.set(id+'#'+(1+j),at)
  }
  const water={},leases=[],seen={},windows=new Map(),flows=[],interactions=[]
  for(const {id,v:x,caps} of book.entities){
    if(Object.hasOwn(x,'water'))water[id]=x.water
    if(caps.includes('person'))seen[id]=[]
  }
  // Different computation from the sealed scorer: derive availability directly
  // from previously successful time intervals, without any relation-group index.
  for(let i=0;i<events.length;i++){
    const row=events[i],op=row.action.op,at=row.at
    eq(row.seq,i+2);assert(i===0||events[i-1].at<=at)
    if(op==='flow'){
      const id=row.action.subject,x=lookup(id).v
      const other=kind=>book.links.find(e=>e.kind===kind&&e.from===id).to
      const from=other('inlet'),to=other('outlet')
      const amount=Math.min(water[from],lookup(to).limits.water-water[to],x.rate)
      eq(row.result.amount,amount)
      water[from]-=amount;water[to]+=amount
      for(const [k,,a] of row.changes)if(k.startsWith('e:'))eq(a.v.water,water[a.id])
      flows.push({id,seq:row.seq,amount,from,to});assert(flows.length<=1,'Only the single-flow profile of open/1 is supported')
      continue
    }
    if(op==='release'){
      const l=leases.find(x=>x.subject===row.action.subject&&x.until===at&&!x.ended)
      assert(l);l.ended=row.seq
      eq(row.changes.find(([k])=>k.startsWith('r:'))[0],['r','uses',l.subject,l.target].join(':'))
      continue
    }
    eq(op,'window')
    const batch=row.audit.windows,live=leases.filter(l=>l.until>at)
    assert(leases.every(l=>l.until>at||l.ended))
    for(const w of batch){
      const id=w.subject,key=sig(w),x=lookup(id).v
      eq(schedule.get(key),at);schedule.delete(key)
      const local=sites.filter(s=>where(s.id)===where(id)).sort((a,b)=>a.v.ticket-b.v.ticket)
      const prior=leases.filter(l=>l.subject===id).length
      const interest=Math.max(0,x.interest-prior*(x.fatigue??0))
      eq(interest,w.input.self.interest)
      const available=[]
      const record={...w,key,at,seq:row.seq,live}
      windows.set(key,record)
      for(const {id:target,v:s} of local){
        const used=live.filter(l=>l.target===target)
        const ready=(wet,load)=>s.active&&s.services.includes(x.need)&&wet>=x.low&&wet<=x.high&&load<s.capacity
        const good=ready(water[target],used.length)
        if(good)available.push(target)
        const entry=(kind,src,prev)=>{
          if(src.id===id||prev===good)return
          interactions.push([kind,src.seq,src.id,id,w.ordinal,target].join(':'))
        }
        for(const f of flows){
          const initial=water[target]+(f.from===target?f.amount:f.to===target?-f.amount:0)
          entry('flow',f,ready(initial,used.length))
        }
        for(const l of used)entry('entry',{id:l.subject,seq:l.seq},ready(water[target],used.length-1))
        // A past opening ceases to be marginal once all slots have been refilled.
        for(const l of leases.filter(l=>l.target===target&&l.ended)){
          const full=leases.some(h=>h.target===target&&h.seq>l.ended&&
            leases.filter(g=>g.target===target&&g.at<=h.at&&g.until>h.at).length>=s.capacity)
          if(!full)entry('release',{id:l.subject,seq:l.ended},ready(water[target],used.length+1))
        }
      }
      eq(available,w.available)
      const ticket=hash([book.seed,x.ticket,w.ordinal])
      if(w.mode==='free'){
        const rank=id=>hash([ticket,lookup(id).v.ticket])
        const best=available.filter(s=>interest>0&&interest+lookup(s).v.quality>1).sort((a,b)=>
          lookup(b).v.quality-lookup(a).v.quality||rank(a).localeCompare(rank(b)))[0]??null
        eq(w.attempt,best)
      }
      if(w.attempt===null)eq(w.outcome,'wait')
      else if(!available.includes(w.attempt))eq(w.outcome,'blocked')
      if(seen[id]){
        const note=(topic,subject)=>seen[id].push({at,mode:'seen',topic,subject,ref:row.id})
        for(const s of local)note('station',s.id)
        if(take(w))note('using',take(w))
        if(w.outcome==='contested')note('occupied',w.attempt)
      }
    }
    for(const {id:target,v:s} of sites){
      const space=s.capacity-count(live,l=>l.target===target)
      const rank=w=>hash([book.seed,at,lookup(w.subject).v.ticket])
      const claims=batch.filter(w=>w.attempt===target&&w.available.includes(target))
        .sort((a,b)=>rank(a).localeCompare(rank(b)))
      for(const [n,w] of claims.entries()){
        eq(w.outcome,n<space?'used':'contested')
        if(n<space)leases.push({subject:w.subject,key:sig(w),target,at,seq:row.seq,until:at+lookup(w.subject).v.duration})
      }
      if(claims.length>space)interactions.push(['competition',row.seq,target].join(':'))
    }
  }
  assert(!schedule.size&&leases.every(l=>l.ended))
  // Within one window, the public view has deterministic observation-key
  // order. Sorting by emission order here would misplace a contested result.
  for(const [id,list] of Object.entries(seen)){
    const key=o=>o.topic+':'+o.subject
    eq(views[id].observations,list.sort((a,b)=>a.at-b.at||(key(a)<key(b)?-1:key(a)>key(b)?1:0)))
  }
  eq(Object.keys(seen).sort(),Object.keys(views).sort())
  return {windows,leases,interactions:ordered(interactions),flows}
}
for(const [k,t] of Object.entries(v))if(t.events)checks[k]=factual(t)

const after=[],rechecks=[]
function proof(r,p){
  const logged=v[r.review],base=checks[r.trace]
  const book=v[r.trace].book
  const without=cut(book,new Set([p.subject]))
  eq(v[p.deleted].book,without);eq(v[p.fixed].book,without)
  eq(v[p.alone].book,cut(book,new Set(book.entities.filter(active).map(e=>e.id).filter(x=>x!==p.subject))))
  const free=checks[p.deleted],fixed=checks[p.fixed],solo=checks[p.alone]
  for(const [k,w] of base.windows){
    if(w.subject===p.subject)continue
    const a=free.windows.get(k),b=fixed.windows.get(k)
    eq(w.at,a.at);eq(w.at,b.at);eq(a.mode,'free');eq(b.mode,'fixed');eq(w.attempt,b.attempt)
  }
  // Verify each claim of a later effect with interval-set differences.
  // These published effects all involve a change to an active lease.
  for(const i of logged.interactions){
    const candidate=p.interactions.find(x=>x.id===i.id)
    const independent=i.sources.some(s=>s.subject===p.subject&&
      (i.kind==='flow'?solo.flows.some(f=>f.id===p.subject&&f.amount>0):take(solo.windows.get(sig(s)))===i.target))
    const altered=(key,control)=>{
      const orig=base.windows.get(key),alt=control.windows.get(key)
      if(!alt)return false
      return i.kind==='competition'?orig.outcome==='contested'&&take(alt)===i.target:
        orig.available.includes(i.target)!==alt.available.includes(i.target)
    }
    const roots=i.affected.map(sig).filter(k=>altered(k,free)&&altered(k,fixed))
    eq(candidate.verified,independent&&roots.length>0)
    if(!candidate.verified)continue
    function follow(alt){
      const reached=new Set(roots),down=[]
      for(const [key,w] of base.windows){
        if(w.at<=i.at||w.subject===p.subject)continue
        const other=alt.windows.get(key)
        const removed=w.available.filter(x=>!other.available.includes(x))
        const added=other.available.filter(x=>!w.available.includes(x))
        let cause=false
        for(const [targets,more,less] of [[removed,other,w],[added,w,other]]){
          for(const target of targets){
            const occupied=more.live.filter(l=>l.target===target)
            const fewer=less.live.filter(l=>l.target===target)
            const cap=book.entities.find(e=>e.id===target).v.capacity
            if(occupied.length!==cap||fewer.length>=cap)continue
            for(const l of occupied){
              if(!reached.has(l.key)||fewer.some(m=>m.key===l.key))continue
              assert(take(base.windows.get(l.key))!==take(alt.windows.get(l.key)))
              cause=true
            }
          }
        }
        if(cause){reached.add(key);down.push(key)}
      }
      return down
    }
    const downstream=follow(free),repeat=follow(fixed)
    const rec=p.aftereffects.find(a=>a.id===i.id)
    eq(!!rec,downstream.length>0)
    if(rec){
      eq(rec.later.map(sig),downstream)
      eq(rec.fixed.map(sig),repeat)
      eq(rec.fixedAlso,downstream.some(k=>repeat.includes(k)))
      after.push({id:r.id,kind:r.kind,change:r.change,domain:r.domain,subject:p.subject,
        primary:p.prescribed,root:i.id,downstream,repeat})
    }
  }
  rechecks.push(p.subject)
}
eq(runtime.outcomes,summary.all)
eq(rows.map(({id,input,overlay})=>({id,input,overlay})),lock.trials)
eq(rows.length,plan.freeruns)
eq(ordered(rows.flatMap(r=>r.runs.map(x=>r.id+'/'+x.name))),ordered(runtime.timings.map(([id,name])=>id+'/'+name)))
for(const [id,name,time] of runtime.timings)assert(time>=0&&time<plan.limits.ms)
for(const r of rows){
  const t=v[r.trace],note=v[r.review],f=checks[r.trace]
  eq(hash(t.book),r.input)
  eq(r.displays.external,0)
  eq(r.comparison,note.consensus)
  const sources=new Set(note.interactions.flatMap(i=>i.sources.map(s=>s.subject)))
  const direct=r.kind==='ordinary'||r.kind==='restore'
  if(direct)sources.add(r.removed)
  eq(ordered(note.proofs.map(p=>p.subject)),ordered(sources))
  for(const p of note.proofs)eq(p.prescribed,direct&&p.subject===r.removed)
  eq(ordered(note.interactions.map(x=>x.id)),f.interactions)
  for(const {name,id,bytes,events,opportunities} of r.runs){
    const a=v[id]
    eq(Buffer.byteLength(JSON.stringify(a)),bytes);eq(events,a.events.length);eq(opportunities,checks[id].windows.size)
    assert(events<=plan.limits.events&&bytes<=plan.limits.bytes&&opportunities<=plan.limits.opportunities)
    if(name==='restart')eq(id,r.trace)
  }
  for(const w of f.windows.values())eq(w.mode,'free')
  for(const p of note.proofs)proof(r,p)
  const verified=new Set(note.proofs.flatMap(p=>p.interactions.filter(i=>i.verified).map(i=>i.id)))
  const later=after.filter(a=>a.id===r.id)
  eq(r.verified,verified.size);eq(r.later,new Set(later.map(a=>a.root)).size)
  eq(r.interactions,f.interactions.length)
  eq(r.fixedLater,new Set(later.filter(a=>a.repeat.some(k=>a.downstream.includes(k))).map(a=>a.root)).size)
  eq(r.prespecified,later.some(a=>a.primary))
  eq(r.label,later.length?'effect':f.interactions.length?'interaction':'quiet')
  if(r.kind==='quiet')eq(r.label,'quiet')
  const peer=rows.find(x=>x.domain===r.domain&&x.kind===r.kind&&x.change==='none'&&x.seed===r.seed)
  const primary=checks[peer.trace]
  for(const [k,ref] of primary.windows){
    const pick=w=>[w.at,w.input,w.outcome,w.attempt,w.available,w.postings,w.public]
    eq(pick(f.windows.get(k)),pick(ref))
  }
  for(const [id,view] of Object.entries(v[peer.trace].views))eq(t.views[id],view)
  eq(note.consensus,v[peer.review].consensus)
  const ordinary=rows.find(x=>x.group===r.group&&x.kind==='ordinary')
  if(r.kind==='restore')eq(r.trace,ordinary.trace)
  if(r.kind==='delete')eq(t.book,cut(v[ordinary.trace].book,new Set([r.removed])))
  eq(r.counts.opportunities,f.windows.size)
  eq(r.counts.used,f.leases.length)
}
const base=rows.filter(r=>r.change==='none')
const unique=xs=>xs.filter((x,i)=>i===xs.findIndex(y=>y.input===x.input))
function totals(xs,summary){
  const result={
    runs:xs.length,quiet:count(xs,x=>x.label==='quiet'),effect:count(xs,x=>x.label==='effect'),
    interaction:count(xs,x=>x.label==='interaction'),registeredEffects:count(xs,x=>x.prespecified),
    verified:sum(xs,x=>x.verified),withLaterChange:sum(xs,x=>x.later),intersections:sum(xs,x=>x.interactions),
    opportunities:sum(xs,x=>checks[x.trace].windows.size),used:sum(xs,x=>checks[x.trace].leases.length),
    witnessedAgain:sum(xs,x=>x.fixedLater),alsoFixed:count(xs,x=>x.fixedLater>0),
    attempts:sum(xs,x=>count([...checks[x.trace].windows.values()],w=>w.attempt!==null)),
    contested:sum(xs,x=>count([...checks[x.trace].windows.values()],w=>w.outcome==='contested')),
    wait:sum(xs,x=>count([...checks[x.trace].windows.values()],w=>w.outcome==='wait')),
    blocked:sum(xs,x=>count([...checks[x.trace].windows.values()],w=>w.outcome==='blocked')),
    observations:sum(xs,x=>sum(Object.values(v[x.trace].views),q=>q.observations.length))}
  for(const k of Object.keys(result))eq(summary[k],result[k])
  return result
}
const report={
  scope:'offline evidence only; independent interval replay and occupancy test',
  release:lock.version,manifest:d.lock,results:d.result,
  limits:'single flow per book; no unfinished tasks in this release; no free reruns',
  sealedFiles:Object.keys(lock.files).length,records:d.vaultKeys.length,trajectoryObjects:Object.keys(checks).length,
  comparisons:rechecks.length,measurements:runtime.timings.length,
  longestMS:Math.max(...runtime.timings.map(t=>t[2])),largestBytes:Math.max(...rows.flatMap(r=>r.runs.map(t=>t.bytes))),
  all:totals(rows,summary.all),base:totals(base,summary.primary),
  distinct:totals(unique(rows),summary.distinctBooks),distinctBase:totals(unique(base),summary.distinctBase),
  evidence:after.filter(x=>x.kind==='ordinary'&&x.change==='none'),
  predeclared:base.filter(r=>r.kind==='ordinary'&&r.prespecified).map(r=>r.id),
  supplemental:base.filter(r=>r.kind==='ordinary'&&!r.prespecified&&r.later).map(r=>r.id)
}
console.log(JSON.stringify(report,null,2))
