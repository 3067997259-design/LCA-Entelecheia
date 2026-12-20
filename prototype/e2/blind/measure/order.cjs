'use strict'
const {must,edge}=require('../../review/ledger.cjs')

// All movements in one window commit together. A change to the place of a
// single party can end an offer. Neither ownership nor custody follows it.
function handoffs(f,row){
  const moved=new Map(),cancelled=new Set()
  for(const [key,,next] of row.changes){
    if(key.startsWith('r:at:')&&next)moved.set(next.from,next.to)
    if(key.startsWith('r:offered:')){
      must(next===null,'invented-offer',row)
      cancelled.add(key)
    }
  }
  const position=id=>moved.get(id)??f.first('at',id)
  for(const {from,to} of f.links('offered')){
    const holder=f.first('held',from)
    if((moved.has(holder)||moved.has(to))&&position(holder)!==position(to))
      must(cancelled.delete(edge('offered',from,to)),'separated-offer',row)
  }
  must(!cancelled.size,'premature-cancellation',row)
}
function threshold(f,row){
  for(const [key,p] of f.rows)if(key.startsWith('p:')&&p.due===row.at)
    must(p.kind==='emerge'||p.kind==='window','early-emergence',row)
  const unit=row.action.subject,cell=f.rows.get('x:'+unit)
  must(cell?.trigger==='nature','natural-source',row)
  const water=f.entity(cell.depends)?.v.water
  if(water===null||water<cell.minimum){
    const task=row.changes.find(([k])=>k==='p:emerge:'+unit)?.[2]
    must(task?.due===null&&row.result.code===(water===null?'unknown-stock':'threshold')&&
      !row.changes.some(([k])=>/^(r|e|x):/.test(k)),'unearned-emergence',row)
  }else must(row.result.status==='ok','missing-emergence',row)
}
function exits(f,row){
  const ended=new Set(),tasks=new Map()
  if(row.action.op==='resolve'){
    must(Array.isArray(row.audit?.streams)&&row.audit.streams.every(s=>s.result?.code!=='phase-ended'),
      'premature-stream-exit',row)
  }
  for(const [k,b,a] of row.changes){
    if(k.startsWith('p:flow:'))tasks.set(k,a)
    if(k.startsWith('e:')&&a.v.phase==='ended'){
      must(b.v.phase==='ice'&&a.v.water===0,'invalid-exit',row)
      ended.add(a.id)
    }
  }
  for(const id of ended)for(const kind of ['inlet','outlet','bypass']){
    for(const {from} of f.links(kind,null,id)){
      const key='p:flow:'+from
      must(!f.rows.has(key)&&!tasks.has(key)||tasks.get(key)===null,'retired-flow',row)
    }
  }
}
function chronology(f,row){
  f.revision??=row.rule
  must(row.rule===f.revision&&['offline/2.1','offline/2.2'].includes(row.rule),'mixed-rule',row)
  if(row.rule!=='offline/2.2')return
  switch(row.action.op){
    case 'window':handoffs(f,row);break
    case 'emerge':threshold(f,row);break
    case 'flow':
    case 'resolve':exits(f,row);break
  }
}
module.exports={chronology}
