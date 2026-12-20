// Public mechanisms only. No authored session, no intake file access, no question creation.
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

for(const flip of [false,true])collect('S3-batch-order-'+flip,()=>{
  const b=P.catchment({bypass:true,capacity:4})
  if(flip)b.entities.reverse()
  const query={kind:'action',id:'@batch:1:p:flow:a',at:1}
  const publicItem={id:'S3',setup:setup(b,1),newEffects:[],checks:[exact('batch',query,'simultaneous')]}
  const {first,score}=one(publicItem)
  const direct=launch(compile(publicItem.setup,17))
  return {direct:direct.data.trace.events.map(r=>[r.id,r.result.code]),
    anonymous:first.data.trace.events.map(r=>[r.id,r.result.code]),graded:score.checks[0]}
})
for(const label of ['other','single'])collect('H01-same-label-'+label,()=>{
  const b=known()[2]
  const c=L.crossing().cells[0]
  c.source='west';c.unit=label;c.variants[0].to='bridge'
  b.setup.cells.push(c)
  b.checks.push(exact('picked',{kind:'saw',who:'q',mode:'seen',topic:'collected',subject:'single',at:794},true))
  const {score,first,world}=one(b)
  const q=world.setup.inputs[0].actor
  return {real:first.data.trace.views[q].observations.find(r=>r.topic==='collected'),graded:score.checks.at(-1)}
})
collect('S1-inactive-support',()=>{
  const b=known()[0],ids=['dry-second','wet-second']
  b.checks.push(exact('dry',{kind:'state',entity:'first',field:'water',at:1},1))
  b.newEffects=[{claim:'dry',components:ids.map(id=>'entity/'+b.setup.entities.findIndex(e=>e.id===id))}]
  const {first,world,score}=one(b)
  const report=all(b)
  const batch=first.data.trace.events.find(r=>r.action.op==='resolve')
  const negative=structuredClone(b)
  negative.setup.entities=negative.setup.entities.filter(e=>!ids.includes(e.id))
  negative.setup.links=negative.setup.links.filter(r=>!ids.includes(r.from)&&!ids.includes(r.to))
  negative.newEffects=[]
  const deleted=all(negative)
  return {index:world.setup.entities.map(x=>x.id),claims:b.newEffects,
    flows:batch.audit.streams.map(s=>[s.subject,s.changes]),first:score.checks.at(-1),
    candidate:score.candidates[0],gates:report.gates,preAuthor:report.awaitingAuthorReview,
    afterRemovingBoth:deleted.slots.map(s=>s.checks.at(-1).actual)}
})
collect('H01-receipt-order',()=>{
  const b=known()[2]
  b.setup.inputs=b.setup.inputs.filter(x=>x.stage!=='sent')
  const {first,score}=one(b)
  return {admitted:true,first:first.code,receipts:first.data.receipts,stats:score.counts}
})
collect('S5-duplicate-check',()=>{
  const b=known()[1]
  const c=structuredClone(b.checks[0])
  c.id='phaseAgain'
  b.checks.push(c)
  b.newEffects=[b.checks[0],b.checks[2]].map(x=>({claim:x.id,components:['entity/2','entity/3']}))
  const result=all(b)
  return {gates:result.gates,case:result.cases[0]}
})
collect('S3-budget',()=>{
  const r=all({id:'S3',setup:setup(P.catchment({cycles:240}),240),
    checks:[exact('inside',{kind:'state',entity:'inside',field:'water',at:240},10)],newEffects:[]})
  return {counts:r.counts,problems:r.slots.map(s=>s.problem)}
})
console.log(JSON.stringify(out,null,2))
