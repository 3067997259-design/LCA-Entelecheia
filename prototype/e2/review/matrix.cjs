'use strict'
const {replay,must,equal,nat,edge,sorted,hash}=require('./ledger.cjs')
const active=e=>e.caps.includes('routine')||e.caps.includes('market')
const keyOf=(subject,ordinal)=>subject+'#'+ordinal
const useKey=id=>'g:uses:*:'+id
const order=(a,b)=>a.at-b.at||a.seq-b.seq||a.subject.localeCompare(b.subject)
const rank=(seed,at,ticket)=>hash([seed,at,ticket])
const point=w=>({subject:w.subject,ordinal:w.ordinal,at:w.at,seq:w.seq})
const feasible=(w,s,water=s.water,n=s.leases.length)=>s.compatible&&w.low<=water&&water<=w.high&&n<s.capacity
function winnerOrder(claims){return [...claims].sort((a,b)=>a.rank<b.rank?-1:a.rank>b.rank?1:0)}
function sameList(a,b,row,reason){
  must(Array.isArray(a)&&equal(sorted(a),sorted(b)),reason,row)
}
function eqWrites(row,expected){
  const material=row.changes.filter(([k])=>k.startsWith('e:')||k.startsWith('r:'))
  sameList(material.map(([k])=>k),expected.keys(),row,'write-set')
  for(const [k,,a] of material)must(equal(a,expected.get(k)),'write-value',row)
}
function appointments(t,row,reads){
  const plans=new Map()
  function step(subject,kind){
    const k='p:'+kind+':'+subject
    const prev=t.rows.get(k),period=t.entity(subject).v.period
    must(reads.has(k)&&prev?.due===row.at,'appointment',row)
    const due=row.at+period
    plans.set(k,prev.remaining>1?{...prev,remaining:prev.remaining-1,due,
      ...(kind==='window'?{ordinal:prev.ordinal+1,earliest:due}:{})}:null)
  }
  switch(row.action.op){
    case 'flow':step(row.action.subject,'flow');break
    case 'resolve':for(const x of row.audit.streams)step(x.subject,'flow');break
    case 'release':{
      const k='p:release:'+row.action.subject
      const prev=t.rows.get(k)
      must(reads.has(k)&&prev?.due===row.at&&reads.has(edge('uses',prev.subject,prev.target)),'release-proof',row)
      plans.set(k,null)
      break
    }
    case 'window':for(const {subject,outcome,attempt} of row.audit.windows){
      step(subject,'window')
      if(outcome==='used'){
        const k='p:release:'+subject
        must(reads.has(k)&&!t.rows.has(k),'release-slot',row)
        plans.set(k,{kind:'release',subject,target:attempt,via:row.id,due:row.at+t.entity(subject).v.duration,watch:[]})
      }
    }
  }
  const tasks=row.changes.filter(([k])=>k.startsWith('p:'))
  sameList(tasks.map(([k])=>k),plans.keys(),row,'appointments')
  for(const [k,,a] of tasks)must(equal(plans.get(k),a),'appointment-value',row)
}
function checkProjection(t,row,w,p,seed){
  const v=t.entity(w.subject).v
  const self={need:v.need,interest:v.interest,low:v.low,high:v.high}
  const local=w.sites.map(site=>{
    const s=t.entity(site.target).v
    return {slot:s.ticket,services:sorted(s.services),quality:s.quality,water:s.water,
      free:s.capacity-site.leases.length,distance:0,open:s.active,eligible:feasible(w,site)}
  }).sort((a,b)=>a.slot-b.slot)
  const menu=local.filter(x=>x.open&&x.free>0).slice(0,2).map(x=>x.slot)
  const entropy=hash([seed,v.ticket,w.ordinal])
  must(equal(p.input,{self,perceived:local,entropy,public:menu}),'visible-input',row)
  const ref=slot=>w.sites.find(s=>t.entity(s.target).v.ticket===slot).target
  must(equal(p.public,menu.map(ref)),'public-options',row)
  const postings=local.map(({slot,open,free,services})=>({slot,open,free,services}))
  must(equal(p.postings,postings),'postings',row)
  must(['free','fixed'].includes(p.mode)&&!!p.failure===(p.outcome==='technical'),'decision-mode',row)
  if(p.mode==='free'&&!p.failure){
    // Same-place public trial only. Any additional input, such as another
    // actor's holdings or future schedule, fails the exact comparison above.
    const candidates=local.filter(x=>x.eligible&&v.interest>0&&v.interest+x.quality>1)
      .map(x=>({quality:x.quality,target:ref(x.slot),tie:hash([entropy,x.slot])}))
    candidates.sort((a,b)=>b.quality-a.quality||(a.tie<b.tie?-1:1))
    must(w.attempt===(candidates[0]?.target??null),'free-proposal',row)
  }
}
function schedule(book,now){
  const due=new Map(),flows=new Map(),later=[],tickets=new Set()
  for(const e of book.entities){
    const {v,id}=e
    const flow=e.caps.includes('flow')
    if(!active(e)&&!flow)continue
    must(nat(v.period)&&v.period>0&&nat(v.cycles)&&v.cycles>0,'schedule')
    const delay=flow?v.period:v.delay
    must(nat(delay)&&delay>0,'delay')
    if(active(e)){
      must(nat(v.ticket)&&!tickets.has(v.ticket)&&nat(v.duration)&&v.duration>0&&
        nat(v.interest)&&nat(v.low)&&nat(v.high)&&v.low<=v.high,'participant')
      tickets.add(v.ticket)
      if(v.cycles>1)must(v.period>=v.duration,'overlapping-actor')
      if(e.caps.includes('routine'))must(v.attention===true&&nat(v.fatigue),'attention')
      else must(v.consent===true&&v.units>0,'consent')
    }
    for(let i=0;i<v.cycles;i++){
      const at=book.start+delay+v.period*i
      must(nat(at),'deadline')
      if(at>now){later.push(at);break}
      if(flow)flows.set(keyOf(id,at),{id,at})
      else{
        if(!due.has(at))due.set(at,new Map())
        due.get(at).set(id,i+1)
      }
    }
  }
  return {due,flows,later}
}

// Recompute the registered stock rule, including a *single* omitted write.
// Later saturation can erase the marginal contribution of an earlier supply.
function transfer(state,plans,omit){
  const stock=new Map(state)
  const list=plans.map(({source,destination,rate,subject,open})=>{
    const src=state.get(source),dst=state.get(destination)
    const amount=!open||subject===omit?0:Math.min(src.n,dst.max-dst.n,rate)
    return {subject,amount,source,destination}
  })
  const used=new Map(),added=new Map()
  for(const x of list){
    used.set(x.source,(used.get(x.source)??0)+x.amount)
    added.set(x.destination,(added.get(x.destination)??0)+x.amount)
  }
  for(const [key,{n,max}] of state){
    const minus=used.get(key)??0,plus=added.get(key)??0
    if(n<minus||max-n<plus)return null
    stock.set(key,{n:n-minus+plus,max})
  }
  return {stock,list}
}

class Matrix{
  interactions=[]
  excluded=[]
  opportunities=[]
  writes=[]
  water=[]
  leases=new Map()
  openings=new Map()
  counts={opportunities:0,attempts:0,used:0,blocked:0,contested:0,technical:0,wait:0,releases:0,flows:0}
  constructor(trace){
    this.trace=trace
    this.times=schedule(trace.book,trace.now)
    this.seed=trace.book.seed??17
    this.actors=trace.book.entities.filter(active)
    this.stations=trace.book.entities.filter(e=>e.caps.includes('station'))
    this.stock=new Map()
    for(const e of trace.book.entities)if(Object.hasOwn(e.v,'water')){
      must(nat(e.v.water),'known-water')
      this.stock.set(e.id,{n:e.v.water,max:e.limits.water})
    }
  }
  start(t){
    t.strictTasks=true
    for(const {id:subject,caps,v} of this.trace.book.entities){
      if(caps.includes('flow'))t.put('p:flow:'+subject,null,{kind:'flow',subject,remaining:v.cycles,
        due:this.trace.book.start+v.period,watch:[]},1)
      if(caps.includes('routine')||caps.includes('market'))t.put('p:window:'+subject,null,
        {kind:'window',subject,ordinal:1,remaining:v.cycles,due:this.trace.book.start+v.delay,watch:[]},1)
    }
    must(!t.links('uses').length,'initial-use')
    for(const e of [...this.stations,...this.actors]){
      const at=t.links('at',e.id)
      must(at.length===1&&t.entity(at[0].to).caps.includes('place'),'location')
    }
    for(const {v,id} of this.stations){
      must(nat(v.capacity)&&v.capacity>0&&v.capacity<=8&&Array.isArray(v.services)&&
        nat(v.ticket)&&typeof v.active==='boolean'&&this.stock.has(id),'station')
      this.openings.set(id,[])
    }
  }
  flow(t,row,reads){
    const joint=row.action.op==='resolve'
    const streams=joint?row.audit?.streams:[{subject:row.action.subject}]
    must(Array.isArray(streams)&&streams.length>0,'streams',row)
    if(joint){
      must(equal(row.result,{status:'ok',code:'simultaneous'}),'group-result',row)
      sameList(row.action.subjects,streams.map(s=>'p:flow:'+s.subject),row,'flow-group')
      for(const s of streams)must(s.key==='p:flow:'+s.subject,'flow-id',row)
    }
    const plans=streams.map(({subject})=>{
      const e=t.entity(subject)
      must(e?.caps.includes('flow')&&this.times.flows.delete(keyOf(subject,row.at)),'flow-schedule',row)
      const v=e.v
      const source=t.first('inlet',subject),destination=t.first('outlet',subject)
      must(source!==destination&&this.stock.has(source)&&this.stock.has(destination)&&
        !t.first('bypass',subject)&&v.medium==='water'&&v.condition==='always'&&nat(v.rate)&&v.rate>0&&
        typeof v.open==='boolean','flow-contract',row)
      must(reads.has('e:'+subject)&&(!v.open||reads.has('e:'+source)&&reads.has('e:'+destination)),'flow-reads',row)
      return {subject,source,destination,rate:v.rate,open:v.open}
    })
    const actual=transfer(this.stock,plans)
    must(actual,'unresolved-flow',row)
    const expected=new Map()
    for(const [id,{n}] of actual.stock){
      if(n===this.stock.get(id).n)continue
      const before=t.entity(id)
      expected.set('e:'+id,{...before,v:{...before.v,water:n}})
    }
    eqWrites(row,expected)
    for(const x of this.water)if(x.shadow)x.shadow=transfer(x.shadow,plans)?.stock??null
    for(const [i,p] of actual.list.entries()){
      const {subject,amount,source,destination}=p
      must(equal(joint?streams[i].result:row.result,{status:'ok',code:'flow',amount,alternate:0,medium:'water'}),
        'flow-result',row)
      const edits=amount?[[source,'water',-amount],[destination,'water',amount]]:[]
      if(joint){
        const diffs=streams[i].changes
        must(Array.isArray(diffs)&&equal([...diffs].sort(),[...edits].sort()),'stream-delta',row)
      }
      const write={kind:'flow',subject,at:row.at,seq:row.seq,source,destination,amount}
      this.writes.push(write)
      if(amount){
        const shadow=transfer(this.stock,plans,subject)?.stock
        this.water.push({write,shadow})
      }else this.excluded.push({...write,reason:'zero-flow'})
      this.counts.flows++
    }
    this.stock=actual.stock
  }
  release(t,row){
    must(equal(row.result,{status:'ok',code:'released'}),'release-result',row)
    const id=row.action.subject,prior=this.leases.get(id)
    must(prior?.until===row.at,'release',row)
    const {target,ordinal}=prior
    eqWrites(row,new Map([[edge('uses',id,target),null]]))
    this.leases.delete(id)
    const opened={kind:'release',subject:id,ordinal,target,seq:row.seq,at:row.at,entry:prior.seq}
    this.openings.get(target).push(opened)
    this.writes.push(opened)
    this.counts.releases++
  }
  local(t,row,w,reads){
    const {subject}=w, v=t.entity(subject).v
    const where=t.first('at',subject)
    const sites=[]
    for(const station of this.stations){
      const target=station.id
      if(t.first('at',target)!==where)continue
      const resource='e:'+target,occupancy=useKey(target)
      must(reads.has(resource)&&reads.has(occupancy),'local-reads',row)
      const leases=t.links('uses',null,target).map(r=>this.leases.get(r.from))
      must(leases.every(l=>l?.target===target&&l.until>row.at),'live-lease',row)
      const live=t.entity(target).v
      sites.push({target,water:live.water,capacity:live.capacity,quality:live.quality,compatible:live.active&&live.services.includes(v.need),
        waterVersion:reads.get(resource),useVersion:reads.get(occupancy),leases})
    }
    return sites
  }
  causes(w){
    for(const site of w.sites){
      const {target,leases,water,waterVersion,useVersion}=site
      const consider=(cause,without,property)=>{
        const present=feasible(w,site)
        const changed=property==='water'?feasible(w,site,without):feasible(w,site,water,without)
        const basis={kind:cause.kind,target,seq:w.seq,at:w.at,sources:[cause],affected:[point(w)]}
        const reason=cause.subject===w.subject?'same-process':w.outcome==='technical'?'technical':
          without===null?'unknown-counterfactual':present===changed?'no-constraint-change':null
        if(reason)this.excluded.push({...basis,reason})
        else{
          const key=property==='water'?'e:'+target:useKey(target)
          const version=property==='water'?waterVersion:useVersion
          this.interactions.push({...basis,id:[cause.kind,cause.seq,cause.subject,w.subject,w.ordinal,target].join(':'),
            evidence:{key,version,property,actual:property==='water'?water:leases.length,without,available:present}})
        }
      }
      let candidates=0
      for(const x of this.water)if([x.write.source,x.write.destination].includes(target)){
        candidates++
        consider(x.write,x.shadow?.get(target)?.n??null,'water')
      }
      for(const x of leases){candidates++;consider(x,leases.length-1,'occupied')}
      for(const x of this.openings.get(target)){
        candidates++
        consider(x,leases.length+1,'occupied')
      }
      if(!candidates)this.excluded.push({reason:'co-location-only',target,...point(w)})
    }
  }
  window(t,row,rowReads){
    const due=this.times.due.get(row.at),proposals=row.audit?.windows
    must(due&&Array.isArray(proposals)&&proposals.length===due.size,'window-schedule',row)
    must(![...this.times.flows.values()].some(x=>x.at<=row.at)&&
      ![...this.leases.values()].some(x=>x.until<=row.at),'boundary-order',row)
    const batch=[]
    for(const p of proposals){
      const {subject,ordinal,available,attempt,outcome}=p
      must(due.has(subject)&&due.get(subject)===ordinal,'ordinal',row)
      due.delete(subject)
      const reads=t.checkReads(p.reads,row)
      for(const [k,v] of reads)must(rowReads.get(k)===v,'window-reads',row)
      must(reads.has('e:'+subject),'actor-read',row)
      const {ticket,interest,duration,fatigue=0,low,high}=t.entity(subject).v
      const w={subject,ordinal,at:row.at,seq:row.seq,available,attempt,outcome,reads:p.reads,low,high,mode:p.mode,
        interest,duration,fatigue,rank:rank(this.seed,row.at,ticket)}
      w.sites=this.local(t,row,w,reads)
      const visible=new Set(['e:'+subject,...w.sites.map(s=>'e:'+s.target)])
      must(reads.has('p:window:'+subject)&&[...reads.keys()].every(k=>
        (!k.startsWith('e:')||visible.has(k))&&(!k.startsWith('p:')||k==='p:window:'+subject)),
      'private-read',row)
      const usable=w.sites.filter(s=>feasible(w,s)).map(s=>s.target)
      sameList(available,usable,row,'availability')
      checkProjection(t,row,w,p,this.seed)
      must(attempt===null||typeof attempt==='string','attempt',row)
      if(attempt===null)must(['wait','technical'].includes(outcome),'null-attempt',row)
      else if(!available.includes(attempt))must(outcome==='blocked','stale-attempt',row)
      else must(['used','contested'].includes(outcome),'outcome',row)
      this.causes(w)
      batch.push(w)
      this.counts[outcome]++
      if(attempt!==null)this.counts.attempts++
      this.counts.opportunities++
    }
    this.times.due.delete(row.at)
    const expected=new Map(),conflicts=[]
    const technical=batch.some(w=>w.outcome==='technical')
    must(equal(row.result,technical?{status:'pending',code:'technical'}:{status:'ok',code:'adjudicated'}),
      'window-result',row)
    for(const {id:target,v} of this.stations){
      const claims=winnerOrder(batch.filter(w=>w.attempt===target&&w.available.includes(target)))
      if(!claims.length)continue
      const capacity=v.capacity-t.links('uses',null,target).length
      const winner=claims.slice(0,capacity),lost=claims.slice(capacity)
      must(winner.every(w=>w.outcome==='used')&&lost.every(w=>w.outcome==='contested'),'arbitration',row)
      if(lost.length){
        conflicts.push({target,count:capacity,claims:claims.map(w=>[w.subject,w.rank])})
        this.interactions.push({kind:'competition',id:'competition:'+row.seq+':'+target,
          target,seq:row.seq,at:row.at,sources:winner.map(point),affected:lost.map(point),
          evidence:{key:useKey(target),version:t.rev(useKey(target)),capacity,claimants:claims.map(point)}})
      }else if(claims.length>1){
        this.excluded.push({reason:'spare-capacity',target,seq:row.seq,at:row.at,claimants:claims.map(point)})
      }
      for(const w of winner){
        const subject=w.subject,actor=t.entity(subject)
        must(!this.leases.has(subject),'double-use',row)
        const lease={kind:'entry',target,...point(w),until:w.at+w.duration}
        this.leases.set(subject,lease)
        this.writes.push(lease)
        expected.set(edge('uses',subject,target),{kind:'uses',from:subject,to:target,since:row.at,via:row.id})
        const interest=Math.max(0,w.interest-w.fatigue)
        if(interest!==w.interest)expected.set('e:'+subject,{...actor,v:{...actor.v,interest}})
      }
      if(winner.length===capacity)this.openings.set(target,[])
    }
    must(row.audit.edition===1&&Array.isArray(row.audit.conflicts)&&row.audit.conflicts.length===conflicts.length&&
      conflicts.every(c=>row.audit.conflicts.some(x=>equal(x,c))),'conflict-record',row)
    eqWrites(row,expected)
    const seen=[]
    for(const w of batch)if(t.entity(w.subject).caps.includes('routine')){
      const mark=(topic,target)=>seen.push([w.subject,'seen',topic,target,row.id].join('|'))
      for(const s of w.sites)mark('station',s.target)
      if(w.outcome==='used')mark('using',w.attempt)
      if(w.outcome==='contested')mark('occupied',w.attempt)
    }
    const notices=row.changes.filter(([k])=>k.startsWith('o:')).map(([,b,a])=>{
      must(!b&&a,'observation-write',row)
      return [a.who,a.mode,a.topic,a.subject,a.ref].join('|')
    })
    sameList(notices,seen,row,'observations')
    this.opportunities.push(...batch)
  }
  before(t,row,reads){
    const op=row.action.op
    must(row.actor===(op==='window'?'@community':'@nature'),'decision-source',row)
    must(row.changes.every(([k])=>/^(e|r|p|o):/.test(k)),'non-matrix-write',row)
    if(op!=='window')must(!row.changes.some(([k])=>k.startsWith('o:')),'natural-observation',row)
    if(op==='window')this.window(t,row,reads)
    else if(op==='release')this.release(t,row)
    else if(op==='flow'||op==='resolve')this.flow(t,row,reads)
    else must(false,'matrix-operation',row)
    appointments(t,row,reads)
  }
  end(){
    must(!this.times.due.size&&!this.times.flows.size,'missed-process')
    const remaining=[...this.leases.values()].map(x=>x.until)
    must(remaining.every(at=>at>this.trace.now),'missed-release')
    const next=Math.min(...this.times.later,...remaining)
    must(this.trace.next===(Number.isFinite(next)?next:null),'next-boundary')
    must(new Set(this.interactions.map(i=>i.id)).size===this.interactions.length,'duplicate-interaction')
  }
}
function reconstruct(trace){
  const m=new Matrix(trace)
  const t=replay(trace,{start:t=>m.start(t),before:(...x)=>m.before(...x),end:()=>m.end()})
  return {interactions:m.interactions,excluded:m.excluded,opportunities:m.opportunities.sort(order),writes:m.writes,
    counts:{...t.counts,...m.counts,interactions:m.interactions.length,excluded:m.excluded.length}}
}
module.exports={reconstruct,active,feasible,keyOf,point,winnerOrder}
