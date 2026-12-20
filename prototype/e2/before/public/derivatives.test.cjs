'use strict'
const t=require('node:test'),a=require('node:assert/strict')
const {known,publicPaths}=require('../review.cjs')
const {known:legacy}=require('../../blind/known.cjs')
const {makeD,makeE,plan}=require('../life/review-cases.cjs')
const {compile}=require('../compile.cjs')
const {raw}=require('./reference.cjs')
t('所有公开授权与抽样对照均有精确登记及整册、分区排除，拒绝不能冒充程序',()=>{
  const r=require('./derivative-check.cjs').audit()
  a.equal(r.rows.length,33)
  a.deepEqual(r.rows.filter(x=>!x.exact||!x.excluded||x.missing.length),[])
})
function indexed(s,label){
  a.ok(known(s),label)
  const nodes=publicPaths(s)
  for(const {id} of s.entities)a.ok(nodes.has(id),label+' '+id)
}
t('后补的多物件、既有许可与部分可执行公开样本均在排除域内',()=>{
  const results=plan.D.variants.map(name=>[name,known(makeD(name).setup)])
  a.deepEqual(results.filter(([,k])=>!k),[])
  for(const name of plan.D.variants)indexed(makeD(name).setup,name)
  for(const point of plan.E.points)for(const arm of ['joint','without-a','without-b'])indexed(makeE(point,arm).setup,arm)
  const local=compile(raw('trading').replace('，票号81','').replace('到第12格','到第3格'))
  indexed(local.variants[0].setup,'deferred-component')
})
t('旧版已知的截断、既有投递的撤回与公开全拒绝前缀也不能作为新组合',()=>{
  const base=legacy().find(x=>x.id==='S1').setup
  for(const n of [0,1])indexed({...base,until:0,inputs:base.inputs.slice(0,n)},'prefix-'+n)
  const story=legacy().find(x=>x.id==='H01').setup
  const later={at:809,id:'withdraw',kind:'receipt',message:'d1',to:'t',stage:'withdrawn'}
  indexed({...story,inputs:[...story.inputs,later]},'existing-withdrawal')
})
