'use strict'
// Reproduce the two reviewer findings on public H01, D and E. Old reader
// remains frozen. Both readings are preserved even after the new one changes.
const {run}=require('../../execute.cjs')
const {verify,observe}=require('../../review.cjs')
const {known}=require('../../../blind/known.cjs')
const {measure:legacy}=require('../../../blind/measure/read.cjs')
const assert=require('node:assert/strict')
const {digest}=require('../data.cjs')
function read(setup){
  const trace=run(setup,17)
  verify(setup,17,trace)
  return trace
}
const existing=known().find(x=>x.id==='H01').setup
const later={...structuredClone(existing),inputs:[...existing.inputs,
  {at:809,id:'withdraw',kind:'receipt',message:'d1',to:'t',stage:'withdrawn'}]}
const base=read(existing),amended=read(later)
const query={kind:'saw',who:'t',mode:'heard',topic:'gathered',subject:'bend',at:796}
const direct=observe(base,query),revised=observe(amended,query)
const a=observe(base,undefined,query.at),b=observe(amended,undefined,query.at)
assert.deepEqual(base.events.filter(e=>e.at<=796),amended.events.filter(e=>e.at<=796))
assert.deepEqual(a,b)
const heard=x=>x.observations.filter(o=>o.who==='t'&&o.mode==='heard')
const history={source:'public H01 and legacy withdrawal at tick 809',prefix:digest(base.events.filter(e=>e.at<=796)),
  original:digest(base),changed:digest(amended),query,direct,revised,legacy:legacy(amended,query),
  prefixOpen:digest(a),hearing:heard(a),finalHearing:heard(observe(amended)),
  revisedEvidenceTimes:revised.seq.map(seq=>amended.events.find(e=>e.seq===seq).at),
  final:observe(amended,{...query,at:810})}
const view=[]
for(const [name,setup] of [['D',require('../../life/public/D.json')],['E',require('../../life/public/E.json')]]){
  const t=read(setup),scan=observe(t)
  const rows=[]
  for(const c of t.choices.filter(c=>c.kind==='physical')){
    const {subject,ordinal,at}=c
    const q={kind:'window',subject,ordinal,field:'outcome',at}
    const event=t.events.find(e=>e.seq===c.outcomeSeq)
    const record={query:q,expected:event.result,operation:c.action,
      legacy:legacy(t,q),answer:observe(t,q),attempt:observe(t,{...q,field:'attempt'}),
      decision:scan.decisions.find(x=>x.subject===subject&&x.ordinal===ordinal)}
    try{record.resolution=observe(t,{...q,field:'resolution'})}
    catch(e){record.resolution={missing:e.message}}
    record.pass=record.answer.value===event.result.status&&record.attempt.value===event.action.op&&
      record.resolution.value===event.result.code&&record.decision.outcome===event.result.status&&
      record.decision.stationOutcome==='wait'&&record.answer.seq.includes(event.seq)
    rows.push(record)
  }
  view.push({name,trace:digest(t),physical:rows.length,correct:rows.filter(x=>x.pass).length,rows})
}
const pass=history.revised.value===true&&history.final.value===false&&
  history.revisedEvidenceTimes.every(x=>x<=query.at)&&history.finalHearing.some(x=>x.present===false&&x.retiredAt===809)&&
  view.every(x=>x.physical===7&&x.correct===7)
console.log(JSON.stringify({format:'F-public-history/1',history,view,pass},null,2))
if(!pass)process.exitCode=1
