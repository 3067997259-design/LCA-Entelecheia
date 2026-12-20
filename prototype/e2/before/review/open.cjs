'use strict'
// One predeclared, complete scan across all successful programs. Never pick
// which fields to report by looking at the directions of the changes.
const {replay,must,equal}=require('../../review/ledger.cjs')
const {startTasks,tasks}=require('../../blind/validation/state.cjs')
const {prefix,review}=require('./witness.cjs')
const {windowResult}=require('./exact.cjs')
function open(trace,at=trace.now){
  must(Number.isSafeInteger(at)&&at>=trace.book.start&&at<=trace.now,'observation-cut')
  const changes=[],observations=[],decisions=[],administrative=[],failures=[]
  const table=new Map()
  function record(path,before,after,r){
    if(equal(before,after))return
    const x={path,before,after,seq:[r.seq],at:r.at,operation:r.action.op}
    if(!table.has(path))table.set(path,[])
    table.get(path).push(x)
    changes.push(x)
  }
  const cut=prefix(trace,at)
  const t=replay(cut,{
    start(f){startTasks(f,trace.book)},
    after(f,r){
      if(!['ok'].includes(r.result.status))failures.push({at:r.at,seq:r.seq,id:r.id,action:r.action.op,...r.result})
      if(r.action.op==='window'){
        for(const w of r.audit.windows){
          const user=cut.choices?.find(c=>c.subject===w.subject&&c.ordinal===w.ordinal)
          decisions.push({at:r.at,seq:r.seq,subject:w.subject,ordinal:w.ordinal,available:w.available,
            ...windowResult(cut,r,w)})
          for(const notice of user?.observations??[])observations.push({who:w.subject,seq:r.seq,...notice})
          for(const perceived of w.input.perceived??[])observations.push({who:w.subject,seq:r.seq,at:r.at,
            mode:'perceived',topic:'station',subject:perceived.slot,value:perceived})
        }
      }else if(!['@nature','@community'].includes(r.actor))decisions.push({at:r.at,seq:r.seq,subject:r.actor,
        id:r.id,operation:r.action,outcome:r.result.status,resolution:r.result.code,
        kind:cut.choices?.some(x=>x.kind==='physical'&&x.outcomeSeq===r.seq)?'actual-attempt':'intervention'})
      for(const [k,b,a] of r.changes){
        if(k.startsWith('e:')){
          const id=(a??b).id,prefix='entity/'+id
          if(!a||!b)record(prefix,!!b,!!a,r)
          for(const field of [...new Set([...Object.keys(b?.v??{}),...Object.keys(a?.v??{})])].sort())
            record(prefix+'/v/'+field,b?.v[field]??null,a?.v[field]??null,r)
        }else if(k.startsWith('r:')){
          const {kind,from,to}=a??b
          record('link/'+kind+'/'+from+'/'+to,!!b,!!a,r)
        }else if(k.startsWith('o:')){
          observations.push({seq:r.seq,...(a??b),present:!!a})
        }else if(k.startsWith('mail:'))record('delivery/'+k.slice(5),b?.stage??null,a?.stage??null,r)
        else if(k.startsWith('x:'))record('cell/'+k.slice(2),b?.instance??null,a?.instance??null,r)
        else if(k.startsWith('p:'))administrative.push({key:k,seq:r.seq,at:r.at,before:b?.due??null,after:a?.due??null,active:!!a})
      }
    }
  })
  // Preserve the fact that this notice once arrived. Its standing at this
  // cut is controlled by the first committed retirement in the same prefix.
  for(const item of observations)if(item.present&&item.ref){
    const key='retired:'+item.ref
    if(!t.rows.has(key))continue
    const seq=t.rev(key)
    const row=cut.events.find(e=>e.seq===seq)
    must(row&&row.at>=item.at&&row.action.stage==='withdrawn','retired-observation')
    item.present=false
    item.retiredAt=row.at
    item.retiredSeq=seq
  }
  const net=[],returned=[],effects=[],counteracting=[],controlled=[]
  const buckets={effects,counteracting,controlled}
  const {moves,certificate}=review(cut)
  for(const [path,entries] of table){
    const latest=entries.at(-1)
    const item={path,before:entries[0].before,after:latest.after,at:latest.at,seq:entries.map(x=>x.seq[0])}
    if(equal(item.before,item.after))returned.push(item)
    else{
      net.push(item)
      if(item.before===null||item.after===null)continue
      const e=certificate(item,latest)
      if(e)buckets[e.disposition].push(e.value)
    }
  }
  const unfinished=tasks(t).map(([key,r])=>({key,due:r.due,state:r.due===null?'sleeping':'scheduled'}))
  const through=cut.events.at(-1)?.seq??1
  const outstanding=trace.obligations?.filter(x=>x.grant<=through&&(!x.returned||x.returned>through)).map(x=>({
    item:x.item,by:x.by,to:x.to,grant:x.grant,asOf:x.asOf,
    occupied:x.occupied.filter(r=>r.seq<=through),released:x.released.filter(r=>r.seq<=through)}))??[]
  return structuredClone({format:'open-observation/2',at,changes,net,returned,effects,observations,decisions,unfinished,
    administrative,transfers:moves,failures,outstanding,
    ...(counteracting.length?{counteracting}:{}),...(controlled.length?{controlled}:{}),
    scope:'all committed deltas through the cut; local causal certificates are candidates requiring independent review'})
}
module.exports={open}
