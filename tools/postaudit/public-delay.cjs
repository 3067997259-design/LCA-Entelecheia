'use strict'
const {known,exportKnown,setup,exact,act}=require('../../prototype/e2/blind/known.cjs')
const {prepare}=require('../../prototype/e2/blind/transcript.cjs')
const {compile,limits}=require('../../prototype/e2/blind/program.cjs')
const {launch}=require('../../prototype/e2/blind/launch.cjs')
const {gradeSlot,summary}=require('../../prototype/e2/blind/grading.cjs')
const P=require('../../prototype/e2/content/paper.cjs')
const L=require('../../prototype/e2/content/local.cjs')
const out={}
function collect(name,run){
  try{out[name]=run()}catch(e){out[name]={error:e.message}}
}
function plan(items){
  const {raw,parts}=exportKnown(items)
  return prepare(raw,parts)
}
function one(item){
  const p=plan([item]),world=p.worlds[0],criterion=p.criteria[0]
  const program=compile(world.setup,17),first=launch(program)
  const audit=first.status==='complete'?launch(program):null
  const score=gradeSlot(world,criterion,0,first,audit)
  return {p,world,criterion,program,first,audit,score}
}
function all(item){
  const p=plan([item]),w=p.worlds[0],c=p.criteria[0]
  const slots=limits.seeds.map((seed,i)=>{
    const frozen=compile(w.setup,seed)
    const first=launch(frozen)
    const audit=first.status==='complete'?launch(frozen):null
    return gradeSlot(w,c,i,first,audit)
  })
  return summary(p,slots)
}

collect('S1-delay',()=>{
  const b=known()[0]
  b.setup.entities=b.setup.entities.filter(x=>!x.caps.includes('flow'))
  b.setup.links=b.setup.links.filter(l=>b.setup.entities.some(e=>e.id===l.from)&&b.setup.entities.some(e=>e.id===l.to)&&!(l.from==='board'&&l.kind==='at'))
  b.setup.links.push(P.link('on','board','stand'));b.setup.inputs=[]
  b.checks=b.checks.slice(-1)
  b.newEffects=[{claim:'delayed',components:['entity/8','link/'+b.setup.links.findIndex(l=>l.kind==='requires')]}]
  const x=one(b),r=all(b)
  return {events:x.first.data.trace.events.map(e=>[e.id,e.result,e.changes.map(c=>c[0])]),gates:r.gates,ready:r.awaitingAuthorReview}
})
console.log(JSON.stringify(out,null,2))
