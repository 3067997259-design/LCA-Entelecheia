'use strict'
// Enumerate only inputs already executed or transcribed in public development.
// Rebuild the five distinct admitted programs from the stored independent scan.
const fs=require('node:fs'),p=require('node:path'),a=require('node:assert/strict')
const {compile}=require('../compile.cjs')
const {digest}=require('../source/index.cjs')
const {raw}=require('./reference.cjs')
const {known,publicPaths}=require('../review.cjs')
const {signature}=require('../review/novelty.cjs')
const read=n=>JSON.parse(fs.readFileSync(p.resolve(__dirname,'../../../../evidence/e22-extension',n+'.json')))
function disclosed(){
  const {part,attempt,north}=read('C/review/interventions-current')
  const missing=part.replace('画架明确公用。','')
  const activity=raw('activity'),grant='r2许可r1使用f2。'
  const setups=[part+north,part+attempt+north,part+attempt,part,'从第0格到第4格。'+north,
    activity+grant,activity+grant+north,activity,missing+attempt+north]
    .map(t=>compile(t).variants[0].setup)
  const registered=read('A/authority/after').rows.map(r=>r.observed.setup)
  a.equal(registered.length,66)
  a.equal(registered.filter(s=>s===null).length,3)
  const required=new Set(registered.filter(s=>s!==null))
  a.equal(required.size,5)
  for(const s of setups)required.delete(digest(JSON.stringify(s)))
  a.deepEqual([...required],[])
  const variants=compile(raw('hydro').replace('s2在yard，可供工作、阅读，开放，可容纳1人','s2在yard，可供工作、阅读，开放，容量未明')+
    '试验假设s2的容量取1、2、3、4、5、6人。').variants
  const wide=variants.flatMap(v=>[v.setup,v.deleted])
  a.equal(wide.length,24)
  a.ok(wide.every(Boolean))
  return {authority:setups,wide}
}
function audit(){
  const registry=readFile()
  const rows=[]
  for(const [group,setups] of Object.entries(disclosed())){
    for(const [i,s] of setups.entries()){
      const paths=publicPaths(s)
      rows.push({group,i,signature:signature(s),exact:registry.programs.includes(signature(s)),
        excluded:known(s),missing:s.entities.filter(e=>!paths.has(e.id)).map(e=>e.id)})
    }
  }
  return {rows,missed:rows.filter(r=>!r.excluded).length,untagged:rows.filter(r=>r.missing.length).length,
    unlisted:rows.filter(r=>!r.exact).length}
}
function readFile(){return JSON.parse(fs.readFileSync(p.resolve(__dirname,'../public-seen.json')))}
module.exports={disclosed,audit}
if(require.main===module){
  const r=audit()
  console.log(JSON.stringify(r,null,2))
  if(r.missed||r.untagged||r.unlisted)process.exitCode=1
}
