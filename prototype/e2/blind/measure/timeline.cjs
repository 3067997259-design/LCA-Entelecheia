'use strict'
const {must,equal,edge}=require('../../review/ledger.cjs')
const {decision,token,tick,sight}=require('./query.cjs')
const {types,provenance}=require('./source.cjs')
const {chronology}=require('./order.cjs')

// Only the book establishes version 1. In particular a supplied "before"
// value for an absent task cannot create it retroactively.
function initialTasks(f,book){
  f.strictTasks=true
  for(const e of book.entities)types(e)
  function seed(kind,subject,due,data={},watch=[]){
    const key='p:'+kind+':'+subject
    must(!f.rows.has(key)&&(due===null||tick(due)&&due>book.start),'initial-task')
    f.put(key,null,{kind,subject,due,watch,...data},1)
  }
  for(const {id,v,caps} of book.entities){
    if(f.first('enroute',id))seed('arrive',id,book.start+v.arrival)
    if(caps.includes('routine')||caps.includes('market'))
      seed('window',id,book.start+v.delay,{ordinal:1,remaining:v.cycles})
    if(v.phase==='ended')continue
    for(const kind of ['flow','cooling','work']){
      if(!caps.includes(kind)||kind==='cooling'&&v.warmth===0||kind==='work'&&v.work==='finished')continue
      seed(kind,id,book.start+(kind==='flow'?v.period:1),{remaining:v.cycles??null})
    }
  }
  for(const c of book.cells??[])if(c.trigger==='nature'){
    const due=f.entity(c.depends).v.water>=c.minimum?book.start+1:null
    seed('emerge',c.unit,due,{depends:c.depends},['v:'+c.depends+':water'])
  }
}
function nextTask(f){
  let due=null
  for(const [key,p] of f.rows)if(key.startsWith('p:')&&p.due!==null&&(due===null||p.due<due))due=p.due
  return due
}
const relationWrites={
  take:['on','at','held'],offer:['offered'],receive:['held','offered'],place:['held','on'],
  borrow:['requested'],answer:['requested','permit'],giveBack:['held','permit'],remove:['on'],
  compete:['on','at','held'],collect:['inside'],separate:['contact'],
  survey:['at','endA','endB'],emerge:['at','endA','endB'],install:['at','endA','endB'],
  flow:['fixed','on'],resolve:['fixed','on'],arrive:['enroute','at'],window:['at','uses'],release:['uses']
}
const stateWrites={
  open:['opened'],toggle:['open'],crease:['crease'],divide:['water','solute','warmth'],
  disperse:['units'],collect:['units'],flow:['water','solute','units','phase'],
  resolve:['water','solute','units','phase'],cooling:['warmth'],work:['work'],window:['interest']
}
function binding(f,row){
  const {id,at,actor,action:a,result}=row
  const due=nextTask(f)
  must(decision(id)&&token(result?.code)&&['ok','blocked','pending'].includes(result.status),'event-result',row)
  if(actor==='@nature'||actor==='@community'){
    must(at===due,'event-deadline',row)
    if(actor==='@community')return must(a.op==='window','community',row)
    const batch=a.op==='resolve'
    const keys=batch?a.subjects:['p:'+a.op+':'+a.subject]
    must(Array.isArray(keys)&&keys.length&&keys.every(k=>f.rows.get(k)?.due===at&&
      row.changes.some(([changed])=>changed===k))&&id===(batch?'@batch:':'@')+at+':'+keys[0],'scheduled-source',row)
  }else must(!id.startsWith('@')&&(due===null||at<due),'unfinished-time',row)
}
function writes(f,row,reads){
  binding(f,row)
  chronology(f,row)
  provenance(f,row)
  const {op}=row.action
  for(const [key,old,value] of row.changes){
    must(reads.has(key),'unread-write',row)
    if(key.startsWith('r:')){
      if(op==='window'&&row.rule==='offline/2.2'&&old?.kind==='offered'&&value===null)continue
      must(Object.hasOwn(relationWrites,op)&&relationWrites[op].includes((value??old).kind),'relation-source',row)
    }else if(key.startsWith('e:')){
      if(old){
        const changed=new Set([...Object.keys(value.v),...Object.keys(old.v)])
        for(const k of changed)if(!equal(value.v[k],old.v[k])){
          must(Object.hasOwn(stateWrites,op)&&stateWrites[op].includes(k),'state-source',row)
        }
      }else{
        must(value.id===row.result.instance&&['install','survey','emerge'].includes(op)&&value.origin?.unit||
          op==='collect'&&value.id===row.action.instance&&value.origin.from===row.action.item&&
          row.changes.some(([k,,v])=>k===edge('inside',value.id,row.action.to)&&v),'birth-source',row)
      }
    }else if(key.startsWith('o:')){
      must(value&&!old&&sight(value.mode,value.topic)&&f.entity(value.who)?.caps.includes('person')&&
        value.ref===(op==='receipt'?'mail-'+row.action.message:row.id),'observation-source',row)
    }else if(key.startsWith('retired:')){
      must(op==='receipt'&&row.action.stage==='withdrawn'&&key==='retired:mail-'+row.action.message&&
        value===true&&!old&&row.changes.some(([k,,v])=>k==='mail:'+row.action.message&&v?.stage==='withdrawn'),
        'retirement-source',row)
    }else if(key.startsWith('p:')&&value){
      must(key==='p:'+value.kind+':'+value.subject&&Array.isArray(value.watch)&&
        (value.due===null||tick(value.due)),'task-shape',row)
    }
  }
}
function finish(f,trace){
  const expected=new Map([...f.rows].filter(([k])=>k.startsWith('p:')))
  must(Array.isArray(trace.tasks)&&trace.tasks.length===expected.size&&
    trace.tasks.every(x=>Array.isArray(x)&&x.length===2)&&equal(new Map(trace.tasks),expected)&&
    nextTask(f)===trace.next,'final-tasks')
  const observers=new Map()
  for(const who of Object.keys(trace.views)){
    must(f.entity(who)?.caps.includes('person'),'observer')
    observers.set(who,[])
  }
  // The secondary key agrees with canonical eye-record order even if two
  // observations on the same tick share a committing event.
  for(const key of [...f.rows.keys()].sort())if(key.startsWith('o:')){
    const {who,...o}=f.rows.get(key),ref='retired:'+o.ref
    if(observers.has(who))observers.get(who).push({o,seq:f.rev(key),withdrawn:f.rows.has(ref)?f.rev(ref):null})
  }
  for(const [who,list] of observers){
    list.sort((a,b)=>a.o.at-b.o.at||a.seq-b.seq)
    const observations=list.filter(x=>!x.withdrawn).map(x=>x.o)
    must(equal(trace.views[who],{observations}),'final-observations')
  }
  return observers
}
module.exports={initialTasks,writes,finish}
