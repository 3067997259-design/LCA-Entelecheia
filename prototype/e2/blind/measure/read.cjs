'use strict'
const {replay,must,edge,equal,nat}=require('../../review/ledger.cjs')
const {validate,record,tick}=require('./query.cjs')
const {initialTasks,writes,finish}=require('./timeline.cjs')
const {distance,adjudication}=require('./window.cjs')

// A missing field and an explicit unknown are different. All query-local
// storage dies at the end of this call. Never amend a trace, view or query.
function physical(f,q){
  switch(q.kind){
    case 'state':{
      const e=f.entity(q.entity)
      if(!e||!Object.hasOwn(e.v,q.field))return undefined
      const value=e.v[q.field]
      must(value===null||nat(value)||typeof value==='string'||typeof value==='boolean','non-scalar')
      return value
    }
    case 'exists':return !!f.entity(q.entity)
    case 'link':return f.rows.has(edge(q.relation,q.from,q.to))
    case 'distance':return distance(f,q.from,q.to)
  }
}
function relevant(q,row){
  switch(q.kind){
    case 'exists':
    case 'state':return row.changes.some(([k])=>k==='e:'+q.entity)
    case 'link':return row.changes.some(([k])=>k===edge(q.relation,q.from,q.to))
    case 'distance':return row.changes.some(([k,,e])=>k.startsWith('r:endA:')||k.startsWith('r:endB:')||
      k.startsWith('e:')&&e.caps.includes('connector'))
  }
}
function collect(f,row,windows,reading){
  const {q,seq}=reading
  if(q.at<row.at||q.kind==='saw')return
  if(q.kind==='action'){
    // An aggregate journal row takes the first sorted ID as its label.
    // A query is about membership, independent of renaming that first ID.
    const batch=q.id.startsWith('@batch:')
    const match=batch ? row.action.op==='resolve'&&row.action.subjects.some(key=>
      q.id==='@batch:'+row.at+':'+key) : q.id===row.id
    if(match){reading.value=row.result.code;seq.push(row.seq)}
  }else if(q.kind==='window'){
    for(const x of windows)if(x.subject===q.subject&&x.ordinal===q.ordinal){
      const v=x[q.field]
      reading.value=Array.isArray(v)?[...v]:v
      seq.push(row.seq)
    }
  }else if(relevant(q,row)){
    const value=physical(f,q)
    if(!equal(reading.value,value))seq.push(row.seq)
    reading.value=value
  }
}
function answer(f,observers,{q,seq,value,initial}){
  if(q.kind==='saw'){
    const observations=observers.get(q.who),proof=new Set()
    must(observations,'missing-observer')
    value=false
    for(const x of observations){
      const o=x.o
      if(o.at>q.at||o.subject!==q.subject||o.topic!==q.topic||o.mode!==q.mode)continue
      proof.add(x.seq)
      if(x.withdrawn)proof.add(x.withdrawn)
      else value=true
    }
    return {value,seq:[...proof].sort((a,b)=>a-b),effect:false}
  }
  if(q.kind==='window'||q.kind==='action'){
    must(seq.length===1&&value!==undefined,'missing-'+q.kind)
    return {value,seq,effect:false}
  }
  if(q.kind==='link'){
    const known=id=>f.entity(id)||f.rows.has('reserved:'+id)
    must(known(q.from)&&known(q.to),'missing-endpoint')
  }
  must(value!==undefined,'missing-state')
  const effect=seq.length>0&&initial!==undefined&&!equal(value,initial)&&
    !(q.kind==='state'&&(initial===null||value===null))&&!(q.kind==='link'&&q.relation==='requested')
  return {value,seq,effect}
}
function measureAll(trace,queries){
  must(Array.isArray(queries)&&queries.length>0,'queries')
  must(record(trace)&&record(trace.views)&&tick(trace.now)&&(trace.next===null||tick(trace.next)),'measure-trace')
  const readings=Array.from(queries,q=>{
    validate(q)
    must(q.at>=trace.book.start&&q.at<=trace.now&&q.at!==trace.next,'measure-time')
    return {q,seq:[]}
  })
  let observers
  const f=replay(trace,{
    start(f){
      initialTasks(f,trace.book)
      for(const r of readings)r.value=r.initial=physical(f,r.q)
    },
    before(f,row,reads){
      writes(f,row,reads)
      if(row.action.op==='window')adjudication(f,row,trace.book.seed??17)
    },
    after(f,row){
      const windows=row.action.op==='window'?row.audit.windows:[]
      for(const r of readings)collect(f,row,windows,r)
    },
    end(f){observers=finish(f,trace)}
  })
  return readings.map(r=>answer(f,observers,r))
}
function measure(trace,query){return measureAll(trace,[query])[0]}
module.exports={validate,measure,measureAll}
