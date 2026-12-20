'use strict'
// New-edition exact observations are as-of the requested tick. The historical
// reader is kept intact, but only sees the committed prefix and its own views.
const {replay,must,equal}=require('../../review/ledger.cjs')
const {startTasks,tasks,finalViews}=require('../../blind/validation/state.cjs')
const {validate:oldValidate,tick,record}=require('../../blind/measure/query.cjs')
const {measure:oldMeasure}=require('../../blind/measure/read.cjs')

function stationQuery(query){
  return query.kind==='window'&&query.field==='resolution'?{...query,field:'outcome'}:query
}
function validate(query){
  must(record(query),'query-kind')
  return oldValidate(stationQuery(query))
}
function cut(trace,at){
  must(tick(at)&&at>=trace.book.start&&at<=trace.now&&at!==trace.next,'measure-time')
  if(at===trace.now)return trace
  const past={book:trace.book,events:trace.events.filter(row=>row.at<=at),now:at,next:null}
  const t=replay(past,{start(f){startTasks(f,trace.book)}})
  past.tasks=tasks(t)
  past.views=finalViews(t)
  for(const [,job] of past.tasks)if(job.due!==null){
    must(job.due>at,'overdue-query')
    if(past.next===null||job.due<past.next)past.next=job.due
  }
  return past
}
function windowResult(trace,row,w){
  const choice=trace.choices?.find(c=>c.subject===w.subject&&c.ordinal===w.ordinal)
  if(Array.isArray(trace.choices))must(choice&&choice.seq===row.seq&&choice.at===row.at,'missing-life-choice',row)
  if(choice?.kind!=='physical')return {attempt:w.attempt,outcome:w.outcome,resolution:choice?.code??w.outcome,
    actual:row.seq,operation:null,kind:choice?.kind??'station',mode:choice?.mode??w.mode,source:choice?.selected??null}
  const actual=trace.events.find(e=>e.seq===choice.outcomeSeq)
  must(actual&&actual.at===row.at&&actual.seq>row.seq&&actual.actor===w.subject&&
    equal(actual.action,choice.action)&&actual.result.status===choice.outcome&&actual.result.code===choice.code&&
    w.attempt===null&&w.outcome==='wait','unbound-physical-choice',row)
  return {attempt:actual.action.op,outcome:actual.result.status,resolution:actual.result.code,
    actual:actual.seq,operation:actual.action,kind:choice.kind,mode:choice.mode,source:choice.selected??null,
    stationAttempt:w.attempt,stationOutcome:w.outcome}
}
function measure(trace,query){
  validate(query)
  const prefix=cut(trace,query.at)
  const answer=oldMeasure(prefix,stationQuery(query))
  must(answer.seq.every(n=>prefix.events.some(row=>row.seq===n)),'future-evidence')
  if(query.kind!=='window'||query.field==='available')return answer
  const row=prefix.events.find(e=>e.seq===answer.seq[0])
  const w=row?.audit?.windows?.find(x=>x.subject===query.subject&&x.ordinal===query.ordinal)
  must(w,'missing-window')
  const result=windowResult(trace,row,w)
  const seq=result.actual===row.seq?[row.seq]:[row.seq,result.actual]
  return {value:result[query.field],seq,effect:false}
}
module.exports={validate,measure,windowResult}
