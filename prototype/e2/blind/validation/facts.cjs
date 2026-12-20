'use strict'
// Independent verifier over a materialized action/event log, never a generator.
const {replay,must,equal,sorted}=require('../../review/ledger.cjs')
const {schema,validLink,initial}=require('./vocabulary.cjs')
const {Proof,tasks,startTasks,finalViews,position}=require('./state.cjs')
const {physical}=require('./physical.cjs')
const {opportunities,expansion}=require('./choices.cjs')
const {ordinary,receipt,competition}=require('./actions.cjs')
const automated=['work','arrive','release','flow','resolve','cooling','emerge']
function rowProof(p){
  const op=p.x.op
  const role=automated.includes(op)?'@nature':op==='window'?'@community':op==='compete'?'@joint':
    ['adopt-effort','install','receipt'].includes(op)?'@host':null
  if(role)p.require(role===p.actor,'source')
  if(role==='@community')p.require(p.r.id==='@window:'+p.now,'window-origin')
  if(role==='@nature'){
    const key=op==='resolve'?'@batch:'+p.now+':'+p.x.subjects[0]:'@'+p.now+':p:'+op+':'+p.x.subject
    p.require(p.r.id===key,'natural-origin')
    if(op==='emerge'){
      const ready=sorted(p.due).filter(k=>!k.startsWith('p:window:'))
      p.require(ready.every(k=>k.startsWith('p:emerge:'))&&ready[0]==='p:emerge:'+p.x.subject,'threshold-order')
    }
  }
  if(!automated.includes(op)&&op!=='window')p.require(!p.due.size,'unsettled')
  if(op==='window')opportunities(p)
  else if(['emerge','install','survey','adopt-effort'].includes(op))expansion(p)
  else if(automated.includes(op))physical(p)
  else if(op==='receipt')receipt(p)
  else if(op==='compete')competition(p)
  else ordinary(p)
  p.finish()
}
function certify(trace){
  must(trace&&trace.book&&Array.isArray(trace.tasks)&&trace.views&&typeof trace.views==='object'&&
    !Array.isArray(trace.views)&&trace.now<=1e9,'complete-trace')
  const {book}=trace
  const windows=[]
  const t=replay(trace,{
    start(t){
      initial(t,book)
      for(const e of book.entities){
        const places=new Set()
        must(['held','inside','at','on'].filter(k=>t.first(k,e.id)).length<=1,'multiple-location')
        for(const kind of ['held','at','inside','on','fixed','landing'])for(const {to} of t.links(kind,e.id)){
          const where=position(t,to)
          if(where)places.add(where)
        }
        must(places.size<=1,'inconsistent-location')
      }
      startTasks(t,book)
    },
    before(t,row,reads){
      const p=new Proof(t,row,reads,book.seed??17)
      rowProof(p)
      if(row.action.op==='window')windows.push(...row.audit.windows)
    },
    after(t,row){
      for(const [k,,a] of row.changes){
        if(a&&k.startsWith('e:'))schema(a,row)
        if(a&&k.startsWith('r:'))validLink(t,a,row)
      }
    }
  })
  const jobs=tasks(t)
  must(equal(jobs,trace.tasks),'terminal-tasks')
  const deadlines=jobs.map(([,j])=>j.due).filter(n=>n!==null)
  const earliest=deadlines.length?Math.min(...deadlines):null
  must(earliest===trace.next&&(earliest===null||earliest>trace.now),'terminal-next')
  const personal=finalViews(t)
  must(equal(personal,trace.views),'terminal-views')
  return {scope:'facts/2.2',through:trace.now,...t.counts,people:Object.keys(personal).length,
    opportunities:windows.length,uses:windows.filter(w=>w.outcome==='used').length,
    tasks:jobs.length,next:earliest,unknown:sorted(t.unknown)}
}
module.exports={certify}
