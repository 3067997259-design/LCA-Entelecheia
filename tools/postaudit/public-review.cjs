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
collect('S1-S5-revised-mapping',()=>{
  const pair=known().slice(0,2),whole=exportKnown(pair),pruned=exportKnown(pair.slice(0,1))
  const root=path.join(__dirname,'../../runs/e23-dev')
  fs.mkdirSync(root,{recursive:true})
  const base=fs.mkdtempSync(path.join(root,'mapping-'))
  const edition='0'.repeat(64),s=new Session({base,mode:'public',edition,guard:()=>edition})
  s.intake(whole.raw.original,whole.raw.notes)
  const first=s.preview(pruned.parts),latest=s.preview(whole.parts)
  const locked=s.lock(first.digest)
  return {base:path.basename(base),first:first.cases,latest:latest.cases,locked:locked.cases,changed:first.digest!==latest.digest}
})
collect('S5-same-run-twice',()=>{
  const b=known()[1],same=structuredClone(b)
  same.id='S5repeat'
  const p=plan([b,same])
  return p.pin.programs.map(x=>({case:x.id,keys:x.programs.map(k=>k.sha256)}))
})
collect('S1-silent-observer',()=>{
  const b=known()[0]
  const atOwner=b.setup.links.findIndex(l=>l.kind==='at'&&l.from==='owner')
  const attention=b.setup.entities.findIndex(e=>e.id==='owner')
  b.newEffects=[{claim:'seat',components:['entity/'+attention,'link/'+atOwner]}]
  const original=one(b)
  const q=original.score.checks.find(x=>x.id==='seat')
  const m=structuredClone(b)
  m.newEffects=[]
  m.setup.links.splice(atOwner,1)
  const absent=one(m)
  return {components:b.newEffects[0].components,person:b.setup.entities[attention],presence:b.setup.links[atOwner],
    original:q,candidate:original.score.candidates[0],absent:absent.score.checks.find(x=>x.id==='seat')}
})
collect('S5-with-outside',()=>{
  const b=known()[1]
  b.newEffects=[{claim:'phase',components:['entity/2','entity/3']}]
  b.checks.push({id:'out',type:'outside',reason:'unsupported'})
  const s=all(b)
  return {counts:s.counts,preAuthor:s.awaitingAuthorReview,gates:s.gates}
})
collect('S5-gap-error-propagation',()=>{
  const b=known()[1]
  b.checks=[{id:'short',type:'gap',reason:'missing-law'}]
  const p=plan([b]),w=p.worlds[0],c=p.criteria[0]
  const first=launch(compile(w.setup,17))
  const g=gradeSlot(w,c,0,first,null)
  return {first:first.status,case:g.category,problem:g.problem,checks:g.counts}
})
console.log(JSON.stringify(out,null,2))
