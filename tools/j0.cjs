'use strict'
const {TrialHost}=require('../prototype/e13/host.cjs')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {createHash}=require('node:crypto')
const hash=path=>createHash('sha256').update(fs.readFileSync(path)).digest('hex')
const dir='contracts/v1/'
const files=['README.md','request.schema.json','result.schema.json','synthetic.json','vectors.json']
const vectors=require('../contracts/v1/vectors.json')
assert.deepEqual(vectors,require('./public-vectors.cjs')())
const rows=vectors.map(v=>{
  const h=new TrialHost(v.initial)
  for(const x of v.setup)assert.ok(['ok','pending'].includes(h.issue(x.grant,x.request).status))
  const before=h.snapshot(),actual=h.issue(v.grant,v.request),after=h.snapshot()
  assert.deepEqual(actual,v.expected,v.id)
  const delta=Object.fromEntries(['events','observations','used','mail'].map(k=>[k,after[k].length-before[k].length]))
  if(['rejected','unavailable'].includes(actual.status)||['context','page'].includes(actual.op)||v.id.endsWith('-repeat'))assert.deepEqual(after,before)
  return {id:v.id,actual,delta}
})
const manifest={contract:'entelecheia',version:'1.0.0',status:'released',date:'2026-12-20',
  compatibility:'exact',operations:['advance','input','context','attempt','delivery','page'],
  vectors:vectors.length,base:18,algorithm:'SHA-256',
  files:Object.fromEntries(files.map(k=>[k,hash(dir+k)]))}
if(process.argv[2]==='publish'){
  assert.deepEqual(fs.readdirSync(dir).sort(),files.slice().sort())
  fs.writeFileSync(dir+'manifest.json',JSON.stringify(manifest,null,2)+'\n',{flag:'wx'})
}else assert.deepEqual(require('../contracts/v1/manifest.json'),manifest)
console.error('J0',rows.length,hash(dir+'manifest.json'))
console.log(JSON.stringify(rows,null,2))
