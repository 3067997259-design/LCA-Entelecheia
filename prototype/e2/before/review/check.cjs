'use strict'
const {certify}=require('../../blind/validation/facts.cjs')
const {must,equal,sorted}=require('../../review/ledger.cjs')
const life=require('../life/verify.cjs')
function align(d,r){
  must(d&&d.id===r.id&&d.at===r.at,'unscheduled',r)
  const actor=d.actor??(d.kind==='joint'?'@joint':'@host')
  must(r.actor===actor,'principal',r)
  const {message,to,stage,unit}=d
  if(d.kind==='joint'){
    const choices=[...d.parties].sort((a,b)=>a.actor<b.actor?-1:1)
    must(r.action.op==='compete'&&r.action.attempts.length===choices.length&&r.action.attempts.every((x,i)=>
      x.actor===choices[i].actor&&x.id===choices[i].id&&x.from===d.at&&x.until===d.at&&
      equal(x.action,{op:'take',item:d.item})),'intervention',r)
  }else{
    const action=d.kind==='attempt'?d.action:d.kind==='receipt'?{op:'receipt',message,to,stage}:
      ['survey','install'].includes(d.kind)?{op:d.kind,unit}:null
    must(equal(action,r.action),'intervention',r)
  }
}
function verify(setup,seed,trace){
  must([17,43,107].includes(seed)&&trace.now===setup.until&&trace.events.length<=192&&
    Buffer.byteLength(JSON.stringify(trace))<=4194304,'run-limit')
  if(setup.life){
    const result=life.verify(setup,seed,trace)
    must(result.technical===0,'technical')
    return {...result,opportunities:result.facts.opportunities,external:0}
  }
  const {start,entities,links,cells,inputs}=setup
  must(equal(sorted(Object.keys(setup)),['cells','entities','inputs','links','start','until']),'shape')
  must(equal(sorted(Object.keys(trace)),['book','events','next','now','receipts','requests','tasks','views']),'output-fields')
  const book={format:'book/1',book:'anonymous',branch:'main',start,entities,links,cells,policy:'daily-2',seed}
  must(equal(book,trace.book),'episode')
  const result=certify(trace)
  const requests=[],receipts=[]
  for(const r of trace.events){
    if(!['@nature','@community'].includes(r.actor)){
      align(inputs[receipts.length],r)
      receipts.push({id:r.id,at:r.at,result:r.result})
    }
    for(const w of r.audit?.windows??[]){
      must(w.mode==='free'&&!w.failure&&w.outcome!=='technical','policy',r)
      requests.push({subject:w.subject,ordinal:w.ordinal,attempt:w.attempt})
    }
  }
  must(equal(requests,trace.requests)&&requests.length===result.opportunities&&requests.length<=128,'requests')
  must(equal(receipts,trace.receipts)&&receipts.length===inputs.length,'commands')
  return {...result,interventions:receipts.length,external:0}
}
module.exports={verify}
