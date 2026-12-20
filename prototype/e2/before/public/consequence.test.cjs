'use strict'
const t=require('node:test'),a=require('node:assert/strict')
const {raw}=require('./reference.cjs')
const {compile,validateTranscription}=require('../compile.cjs')
const {run}=require('../execute.cjs')
const {compare,observe}=require('../review.cjs')
function trace(text,seed){
  const x=compile(text)
  a.ok(validateTranscription(text,x))
  return run(x.variants[0].setup,seed)
}
t('公开受控句中，标记的一部分不能成为停算其他区域的理由',()=>{
  for(const [id,clause] of [['r10','在north停留'],['r1_a','在north停留'],['r1-a','在north停留'],['rr1','在north停留']]){
    const s=raw('hydro').replaceAll('r8',id)+id+clause+'。'
    const d=compile(s)
    a.ok(validateTranscription(s,d))
    a.ok(d.plan.find(x=>x.path==='entity/'+id).errors.length>0)
    a.equal(d.plan.find(x=>x.path==='entity/r1').status,'eligible',id)
    for(const v of d.variants)a.equal(v.setup.entities.length,11)
  }
})
t('只改本人投入或优先数值，原观察、提议、净变化一致时，保留内部差异但不记为后效',()=>{
  for(const [source,word,change] of [['hydro','兴趣3点','兴趣4点'],['activity','护物意愿9点','护物意愿8点'],
    ['activity','兴趣4点','兴趣5点']]){
    for(const seed of [17,43,107]){
      const base=raw(source),other=base.replace(word,change)
      a.notEqual(base,other)
      const x=trace(base,seed),y=trace(other,seed)
      a.deepEqual(observe(x),observe(y))
      const d=compare(x,y)
      a.ok(d.layers.input&&(d.layers.priorities||d.layers.decision))
      a.equal(d.changed,false,source+word)
      a.equal(d.internalOnly,true)
      a.equal(d.firstDifference,null)
    }
  }
})
t('居民确实看到不同的当地条件时，保留见闻差异，即使没有改变占用',()=>{
  const s=raw('hydro')
  const x=trace(s,17),y=trace(s.replace('质量档2','质量档1'),17)
  a.notDeepEqual(observe(x).observations,observe(y).observations)
  const d=compare(x,y)
  a.equal(d.counts.uses,0)
  a.ok(d.changed&&d.layers.perceived)
  a.equal(d.firstDifference.kind,'perceived')
})
t('未到期的日程差异、观察者以后的决定及已经发生的效果分开判',()=>{
  const cut=raw('hydro').replace('到第12格','到第4格')
  const [short,middle,long]=compile(cut).variants.map(v=>run(v.setup,17))
  const one=compare(middle,long),two=compare(short,middle)
  a.ok(one.schedulingOnly&&!one.changed&&!one.internalOnly)
  a.ok(two.changed&&!two.schedulingOnly&&two.counts.uses>0)
})
