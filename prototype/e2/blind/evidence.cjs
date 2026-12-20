'use strict'
// Cross-check the receipt at the boundary between the isolated program and
// the sealed scorer before asking any question about the result.
const {equal}=require('../kernel/store.cjs')
const {limits}=require('./program.cjs')
const {must,sha,json}=require('./bytes.cjs')
const {certify}=require('./validation/facts.cjs')
function checkInput(d,row){
  let actor,action
  const {message,to,stage,unit}=d
  switch(d.kind){
    case 'joint':{
      must(row.actor==='@joint'&&row.at===d.at&&row.id===d.id&&row.action.op==='compete','joint')
      const attempts=[...d.parties].sort((a,b)=>a.actor<b.actor?-1:1)
      must(attempts.length===row.action.attempts.length,'joint-size')
      for(const [i,x] of row.action.attempts.entries()){
        must(x.actor===attempts[i].actor&&x.id===attempts[i].id&&equal(x.action,{op:'take',item:d.item})&&
          x.from===d.at&&x.until===d.at,'joint-attempt')
      }
      return
    }
    case 'attempt': actor=d.actor;action=d.action;break
    case 'survey': actor=d.actor;action={op:'survey',unit};break
    case 'install': actor='@host';action={op:'install',unit};break
    case 'receipt': actor='@host';action={op:'receipt',message,to,stage};break
    default:throw Error('unmapped-attempt')
  }
  must(row.actor===actor&&row.at===d.at&&row.id===d.id&&equal(action,row.action),'changed-attempt')
}
function verifyResult(program,r){
  const {stats,data}=r,planned=Buffer.from(JSON.stringify(program))
  must(r.status==='complete'&&r.code==='settled'&&data.status==='complete'&&data.code==='settled','not-complete')
  must(stats.exit===0&&stats.signal===null&&!stats.stderr&&stats.elapsedMs>=0&&
    stats.elapsedMs<=limits.timeoutMs,'resources')
  must(stats.inputBytes===planned.length&&planned.length<=limits.inputBytes&&stats.program===sha(planned)&&
    data.program===stats.program,'changed-program')
  const bytes=json(data)
  must(stats.outputBytes===bytes.length&&bytes.length<=limits.outputBytes&&stats.outputSha256===sha(bytes),'changed-output')
  const {trace,receipts}=data
  must(equal(trace.book,program.book)&&trace.now===program.until&&trace.events.length<=limits.events,'changed-state')
  const commands=trace.events.filter(e=>e.actor!=='@nature'&&e.actor!=='@community')
  must(commands.length===program.inputs.length&&commands.length===receipts.length,'intervention-count')
  for(const [i,row] of commands.entries()){
    checkInput(program.inputs[i],row)
    must(equal(receipts[i],{id:row.id,at:row.at,result:row.result}),'receipt-log')
  }
  const stats2=certify(trace)
  must(stats2.opportunities<=limits.opportunities,'opportunity-budget')
  const windows=trace.events.flatMap(e=>e.audit?.windows??[])
  must(windows.every(w=>w.mode==='free'&&!w.failure&&w.outcome!=='technical'),'offline-policy')
  return {...stats2,attempts:windows.filter(w=>w.attempt!==null).length,interventions:commands.length,
    claimed:commands.filter(r=>r.result.status==='ok').length,narrated:0,external:0,
    terminalPending:trace.tasks.filter(([,j])=>j.due===null).length,
    posted:trace.events.reduce((sum,r)=>sum+r.changes.filter(([k,,o])=>k.startsWith('o:')&&o?.mode==='posted').length,0)}
}
// Use versioned prior reads to give an inspectable chain back to the two or
// more declared components. This is a necessary witness of contact with the
// evidence. Co-reading and ordering alone do not prove a new causal law.
function support(trace,inputs,reading,components){
  const keys=new Set(),commands=new Set(),visited=new Set(),todo=[reading.seq.at(-1)]
  while(todo.length){
    const seq=todo.pop()
    if(visited.has(seq))continue
    visited.add(seq)
    const row=trace.events[seq-2]
    must(row?.seq===seq,'support')
    commands.add(row.id)
    for(const [key,rev] of row.reads){
      if(rev===1)keys.add(key)
      if(rev>1){
        must(rev<seq,'forward-read')
        todo.push(rev)
      }
    }
  }
  const book=trace.book
  const facts=components.map(ref=>{
    const [kind,i]=ref.split('/')
    if(kind==='input'){
      const id=inputs[i].id
      return {ref,key:id,read:commands.has(id)}
    }
    const key=kind==='entity'?'e:'+book.entities[i].id:
      kind==='cell'?'x:'+book.cells[i].unit:
        'r:'+['kind','from','to'].map(k=>book.links[i][k]).join(':')
    return {ref,key,read:keys.has(key)}
  })
  return {facts,events:[...visited].sort((a,b)=>a-b),traceable:facts.every(x=>x.read)}
}
function compare(program,one,two){
  const a=verifyResult(program,one),b=verifyResult(program,two)
  must(equal(one.data.trace,two.data.trace)&&equal(one.data.receipts,two.data.receipts)&&equal(a,b),'replay-mismatch')
  return a
}
module.exports={verifyResult,compare,support}
