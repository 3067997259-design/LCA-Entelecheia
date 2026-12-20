'use strict'
// A recorded entity read is not evidence that every field was used.
// Project only semantics with an observable input, deadline or stock step.
// Versions and keys refer to the *actual* rows in each branch.
const {requireValue:ok,address,stable,asc,equal}=require('./stable.cjs')
const {keyOf}=require('./ledger.cjs')
const stamp=row=>({at:row.at,seq:row.seq,id:row.id})
function byPath(trace,plans,addr){
  const {id,field,part,area}=addr
  let owner
  if(area==='entity')owner=trace.book.entities.find(e=>e.id===id)?.[part]
  if(area==='cell')owner=trace.book.cells?.find(c=>c.unit===id)
  if(area==='input')owner=trace.events.find(e=>e.id===id)
  if(area==='life')owner=[...plans.values()].find(w=>w.subject===id&&w.input.local?.self)?.input.local?.self
  return owner&&Object.hasOwn(owner,field)?{present:true,value:owner[field]}:{present:false}
}
function stockWitness(trace,row,addr,record,entities,note){
  const {part,field,id}=addr
  const streams=row.action.op==='resolve'?row.audit.streams:
    row.action.op==='flow'?[{subject:row.action.subject,result:row.result}]:[]
  for(const {subject,result} of streams){
    const stream=entities.get(subject)
    const link=kind=>trace.book.links.find(l=>l.from===subject&&l.kind===kind)?.to
    const source=link('inlet'),sink=link('outlet'),other=link('bypass')
    const medium=stream.v.medium
    if(result.status!=='ok')continue
    const stock=medium===field&&(
      part==='v'&&id===source||[sink,other].includes(id))
    const own=part==='v'&&subject===id&&['open','rate','condition'].includes(field)
    if(!stock&&!own)continue
    // A gate check may read an object for its support, not its water.
    // Do not claim a blocked inlet was consumed merely from that row.
    if(stock&&stream.v.condition!=='always'&&!result.amount&&!result.alternate)continue
    if(stock&&(!stream.v.open&&!other||id===other&&result.amount===stream.v.rate))continue
    const writes=[source,sink,other].filter(Boolean).map(k=>'e:'+k)
    note(record,'flow:'+subject+':'+row.at,'flow-amount',
      {amount:result.amount,alternate:result.alternate},writes)
  }
}

function witness(trace,plans,path){
  const addr=address(path)
  const {area,id,part,field}=addr
  const value=byPath(trace,plans,addr)
  const entities=new Map(trace.book.entities.map(e=>[e.id,e]))
  const recordKey=area==='entity'?'e:'+id:area==='cell'?'x:'+id:path
  const logged=[],evidence=[]
  for(const row of trace.events){
    const info=stamp(row)
    const find=list=>list?.find(([k])=>k===recordKey)
    const entry=area==='input'&&row.id===id?[recordKey,null]:find(row.reads)
    const event=entry?{...info,key:entry[0],version:entry[1]}:null
    if(event)logged.push(event)
    const note=(record,identity,via,amount,writes=[])=>{
      if(!record||amount===undefined)return
      evidence.push({...record,identity,via,value:amount,writes:writes.filter(k=>row.changes.some(([key])=>key===k))})
    }
    if(area==='input'&&event)note(event,'input:'+id,'scheduled-input',row.at)
    if(area==='entity'&&event){
      stockWitness(trace,row,addr,event,entities,note)
      if(part==='v'&&field==='attention'&&row.actor===id&&['observe','survey'].includes(row.action.op))
        note(event,'attention:'+row.id,'attention-result',row.result.code)
    }
    if(area==='cell'&&event&&row.action.op==='emerge'&&row.action.subject===id)
      note(event,'emerge:'+id+':'+row.at,'threshold-result',row.result.code)
    for(const w of row.audit?.windows??[]){
      const actor=keyOf(w),job=plans.get(actor)
      const pre=find(w.reads)??find(job.reads)
      if(!pre)continue
      const record={...info,key:pre[0],version:pre[1],opportunity:actor}
      if(!event)logged.push(record)
      if(area==='life'&&w.subject===id)note(record,actor,'profile',job.input.local?.self?.[field])
      if(area!=='entity')continue
      if(w.subject===id&&part==='v'){
        const release='p:release:'+id
        if(field==='duration'&&w.outcome==='used'){
          const due=row.changes.find(([key])=>key===release)?.[2]?.due
          ok(due===row.at+entities.get(id).v.duration,'duration-witness')
          note(record,actor,'release-deadline',due,[release])
        }
        if(field==='delay'&&w.ordinal===1){
          const due=row.changes.find(([key])=>key==='p:window:'+id)?.[1]?.due
          ok(due===row.at,'delay-witness')
          note(record,actor,'first-opportunity',due)
        }
        if(field==='period'){
          const next=row.changes.find(([key])=>key==='p:window:'+id)?.[2]
          if(next)note(record,actor,'next-opportunity',next.earliest,['p:window:'+id])
        }
        if(['interest','low','high','need'].includes(field))
          note(record,actor,'actor-input',w.input.self[field])
        if(field==='attention'||field==='consent'||field==='walk')
          note(record,actor,'visible-options',w.input.perceived)
        if(field==='ticket')note(record,actor,'selection-entropy',w.input.entropy)
      }
      const e=entities.get(id)
      if(e?.caps.includes('station')&&part==='v'){
        const seen=w.input.perceived.find(s=>s.slot===e.v.ticket)
        const name={ticket:'slot',services:'services',capacity:'free',quality:'quality',water:'water',active:'open'}[field]
        if(seen&&name){
          const post=['r:uses:'+w.subject+':'+id,'p:release:'+w.subject]
          note(record,actor,'station-'+name,seen[name],post)
        }
      }
      const direct=job.input.local?.goods?.find(g=>g.id===id)
      if(part==='v'&&direct&&Object.hasOwn(direct,field))note(record,actor,'local-item',direct[field])
    }
    for(const [k,,a] of row.changes)if(k.startsWith('e:')){
      if(a)entities.set(k.slice(2),a)
      else entities.delete(k.slice(2))
    }
  }
  return {value,firstRecord:logged[0]??null,firstRead:evidence[0]??null,evidence}
}
function membership(k,change){
  const keys=[k]
  if(k.startsWith('r:')){
    const {kind,from,to}=change[2]??change[1]
    keys.push('g:'+kind+':*:'+to,'g:'+kind+':'+from+':*')
  }
  return keys
}
// A downstream path is only a versioned dependency witness. A complementary
// intervention and an independently measured predicate are required for a
// causal conclusion. Never follow another actor's reads in a shared window.
function follow(trace,plans,root,changed){
  const active=new Map(),seen=[]
  const register=(row,keys,path)=>{
    for(const change of row.changes){
      const [key]=change
      if(!keys.includes(key))continue
      for(const k of membership(key,change))active.set(row.seq+'|'+k,path)
    }
  }
  const first=trace.events.find(x=>x.seq===root.seq)
  register(first,root.writes,[{...stamp(first),read:root.key,version:root.version}])
  const incoming=(row,reads)=>{
    const candidates=[]
    for(const [k,ver] of reads){
      const prior=active.get(ver+'|'+k)
      if(prior)candidates.push([...prior,{...stamp(row),read:k,version:ver}])
    }
    return candidates.sort((a,b)=>a.length-b.length||asc(stable(a),stable(b)))[0]
  }
  for(const row of trace.events){
    if(row.seq<=root.seq)continue
    if(row.action.op==='window'){
      for(const w of row.audit.windows){
        const key=keyOf(w),job=plans.get(key)
        const via=incoming(row,[...w.reads,...job.reads])
        if(!via||!changed.has(key))continue
        seen.push({key,at:row.at,via})
        register(row,['r:uses:'+w.subject+':'+w.attempt,'p:release:'+w.subject,'e:'+w.subject],via)
      }
    }else{
      // A wake-up identifies an earlier threshold crossing, but only the
      // actual current stock read can establish why a cell materialized.
      // A later write may have changed it before the same tick settled.
      const emergence=row.action.op==='emerge'
      const condition=emergence?trace.book.cells?.find(c=>c.unit===row.action.subject)?.depends:null
      const relevant=emergence?row.reads.filter(([k])=>k==='e:'+condition):row.reads
      const via=incoming(row,relevant)
      if(!via)continue
      const keys=row.changes.map(([k])=>k)
      if(row.action.op==='release')register(row,keys.filter(k=>k.startsWith('r:uses:')),via)
      else if(row.action.op==='emerge')register(row,keys.filter(k=>k.startsWith('e:')),via)
      else if(row.action.op==='flow'||row.action.op==='resolve'){
        // Multiple streams share one atomic commit. Follow each stock's
        // own version rather than assign every write to the first stream.
        for(const k of keys.filter(k=>k.startsWith('e:'))){
          const same=incoming(row,row.reads.filter(([key])=>key===k))
          if(same)register(row,[k],same)
          else if(row.action.op==='flow')register(row,[k],via)
        }
      }
    }
  }
  return seen
}
function assessRead(left,right,path,comparison){
  const a=witness(left,comparison.left,path),b=witness(right,comparison.right,path)
  const changed=!equal(a.value,b.value)
  const differences=[]
  const byId=new Map(b.evidence.map(r=>[r.identity+'|'+r.via,r]))
  if(changed)for(const x of a.evidence){
    const y=byId.get(x.identity+'|'+x.via)
    if(!y||equal(x.value,y.value))continue
    differences.push({at:Math.min(x.at,y.at),left:x,right:y})
  }
  differences.sort((i,j)=>i.at-j.at||i.left.seq-j.left.seq)
  const first= differences[0]??null
  const compact=({value,firstRecord,firstRead})=>({value,firstRecord,firstRead})
  const status=!a.firstRecord&&!b.firstRecord?'unread':!a.firstRead&&!b.firstRead?'record-only':
    !a.firstRead||!b.firstRead?'one-sided':first?'influential':'consumed'
  const jobs=new Set(comparison.differences.decision.map(x=>x.key))
  const downstream=first?{
    left:follow(left,comparison.left,first.left,jobs),right:follow(right,comparison.right,first.right,jobs)
  }:{left:[],right:[]}
  return {path,changed,status,left:compact(a),right:compact(b),first,downstream}
}
module.exports={assessRead}
