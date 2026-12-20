'use strict'
const t=require('node:test'),a=require('node:assert/strict'),{gunzipSync}=require('node:zlib')
const fs=require('node:fs'),p=require('node:path')
const {control}=require('./reference.cjs')
const {admit}=require('../trial/input.cjs')
const {known,publicPaths}=require('../review.cjs')
const {identity}=require('../../rules/expansion.cjs')
const home=p.resolve(__dirname,'../../../../evidence/e22-extension')
t('B、D、E 实际归档的对照分支均永久排除',()=>{
  for(const setup of Object.values(require(p.join(home,'B/v1/registration.json')).setups))a.ok(known(setup),'B')
  for(const arm of ['D','E']){
    const text=gunzipSync(fs.readFileSync(p.join(home,arm+'/1/records.jsonl.gz'))).toString()
    const cases=text.trim().split('\n').map(s=>JSON.parse(s)).filter(x=>x.seed===17)
    for(const {key,setup} of cases)a.ok(known(setup),key)
  }
})
t('活动册添上独立位置仍可定位公开成分及其展开身份，不能靠调整未连通内容抹去历史',()=>{
  const s=structuredClone(control('activity'))
  const all=new Set([...s.entities.map(e=>e.id),...s.cells.map(identity)])
  const spare={id:'e989',caps:['place'],v:{}}
  s.entities.push(spare)
  a.ok(admit(s))
  a.equal(known(s),false)
  const seen=publicPaths(s)
  for(const id of all)a.ok(seen.has(id),id)
  const other=structuredClone(s)
  other.entities.reverse()
  other.links.reverse()
  other.until++
  for(const e of other.entities)if(e.caps.includes('routine'))e.v.interest=1
  a.deepEqual(new Set(publicPaths(other)),seen)
})
t('同册两块都公开且各自独立时，初始键和匿名次序均无权掩盖旧组合',()=>{
  const x=control('hydro')
  for(const id of x.entities.map(e=>e.id))a.ok(publicPaths(x).has(id),id)
})
