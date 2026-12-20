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

const fs=require('node:fs'),path=require('node:path')
const {Session}=require('../../prototype/e2/blind/session.cjs')
function publicSession(batch,mapping){
  const {raw}=exportKnown(batch),{parts}=exportKnown(mapping)
  const root=path.join(__dirname,'../../runs/e23-dev')
  fs.mkdirSync(root,{recursive:true})
  const base=fs.mkdtempSync(path.join(root,'coverage-'))
  const edition='0'.repeat(64), s=new Session({base,mode:'public',edition,guard:()=>edition})
  s.intake(raw.original,raw.notes)
  const preview=s.preview(parts)
  const message=fs.readFileSync(preview.preview,'utf8')
  const {lock}=s.lock(preview.digest)
  const first=s.first(lock),audit=s.audit(lock,first.pin)
  const {report}=s.score(lock,first.pin,audit.pin)
  return {base:path.basename(base),initialCases:batch.map(x=>x.id),visibleUnreferenced:(message.match(/【未引用】/g)??[]).length,
    previewCases:preview.cases,scheduled:first.results.length,first:report.firstOutcomes,audit:report.auditOutcomes,
    gates:report.gates,counts:report.counts}
}
collect('S1-S5-omission',()=>{
  const both=known().slice(0,2)
  return publicSession(both,both.slice(0,1))
})
collect('S5-all-cases-pending',()=>{
  const b=known()[1]
  b.newEffects=[{claim:'phase',components:['entity/2','entity/3']}]
  b.checks.push({id:'short',type:'gap',reason:'missing-law'})
  const r=all(b)
  return {counts:r.counts,case:r.cases[0],gates:r.gates,preAuthor:r.awaitingAuthorReview}
})
collect('S3-all-inputs-pending',()=>{
  const b={id:'S3',setup:setup(P.catchment({bypass:true,capacity:4}),1),newEffects:[],checks:[]}
  b.setup.entities.find(x=>x.id==='inside').v.water=null
  b.checks.push({id:'unknown',type:'unknown',query:{kind:'state',entity:'inside',field:'water',at:1}})
  const {score,first}=one(b)
  return {rows:first.data.trace.events.map(x=>[x.id,x.result]),score}
})
collect('H01-same-label-negative',()=>{
  const b=known()[2],c=L.crossing().cells[0]
  c.source='west';c.unit='single';c.variants[0].to='bridge'
  b.setup.cells.push(c)
  b.checks.push(exact('missed',{kind:'saw',who:'q',mode:'seen',topic:'collected',subject:'single',at:794},false))
  const {score,first,world}=one(b)
  const q=world.setup.inputs[0].actor
  return {real:first.data.trace.views[q].observations.find(x=>x.topic==='collected'),graded:score.checks.at(-1)}
})
collect('S1-unmeasured-assertion',()=>{
  const b=known()[0]
  b.checks=[exact('missing',{kind:'state',entity:'artist',field:'water',at:1},0)]
  const {first,score}=one(b)
  return {admitted:true,launched:first.status,checks:score.checks}
})
collect('S1-untyped-negatives',()=>{
  const b=known()[0]
  b.checks=[exact('wrong-direction',{kind:'link',relation:'held',from:'artist',to:'first',at:0},false)]
  const {score}=one(b)
  return {counts:score.counts,checks:score.checks}
})
console.log(JSON.stringify(out,null,2))
