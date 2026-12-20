'use strict'
const t=require('node:test'),a=require('node:assert/strict')
const {compile,validateTranscription}=require('../compile.cjs')
const {raw}=require('./reference.cjs')
const {admit}=require('../trial/input.cjs')
const hydro=raw('hydro'),activity=raw('activity')
const main=path=>path.split('/').at(-1)
const d='entity/r2/v/duration',count=r=>r.variants[0]?.setup?.entities.length??0
const root=hydro.replace(/^试验假设.+$/m,'')
t('冲突不能借未知换算、互斥值或把另一个单位删掉来解围',()=>{
  const x=root.replace('短暂工作，时长未明','持续2格')
  for(const text of [x+'r2的时长为10分钟。',x+'每格0分钟。r2的时长为10分钟。',x+'每格3分钟。r2的时长为10分钟。',
    x+'每格10分钟。r2的时长为10分钟。',x+'r2的时长为1格。']){
    const result=compile(text)
    a.ok(result.gaps.some(g=>g.path===d))
    a.equal(count(result),3)
  }
  const valid=compile(x+'每格10分钟。r2的时长为20分钟。')
  a.equal(count(valid),14)
  a.equal(valid.gaps.length,0)
})
t('多档域保留每条被约束排除的取值，限额前先登记所有能覆盖的值',()=>{
  const text=hydro.replace('3格。','3格。').replace('每6格一次','每2格一次')
  const restricted=compile(text)
  a.equal(restricted.variants.length,2)
  a.equal(restricted.coverage.allocation.excluded.length,1)
  a.equal(restricted.coverage.allocation.excluded[0].reason,'duration-exceeds-period')
  a.equal(restricted.coverage.allocation.excluded[0].values[d],3)
  const more=hydro.replace('s2在yard，可供工作、阅读，开放，可容纳1人','s2在yard，可供工作、阅读，开放，容量未明')+
    '试验假设s2的容量取1、2、3、4、5、6格。'
  const bad=compile(more)
  a.equal(count(bad),3)
  const wide=more.replace('5、6格','5、6人')
  const good=compile(wide)
  a.equal(good.variants.length,12)
  a.equal(good.coverage.uncovered,6)
  a.equal(good.coverage.exhaustive,false)
  a.equal(good.coverage.allocation.uncoveredSet.length,6)
  for(const dom of good.domains)
    a.deepEqual([...new Set(good.variants.map(v=>v.values[dom.path]))].sort(),dom.values)
  for(const v of good.variants){a.ok(admit(v.setup));a.ok(admit(v.deleted))}
  const proposed=compile(wide,{choices:{[d]:3}})
  a.deepEqual(proposed.variants,good.variants)
  a.deepEqual(proposed.coverage.allocation,good.coverage.allocation)
})
t('超预算不选择一份方便的转录，所有未执行组合可计数',()=>{
  let s=hydro
  for(const id of ['r1','r2','r3','r4']){
    s=s.replace(new RegExp(id+'是居民([^。]*?)兴趣3点'),id+'是居民$1兴趣未明')
    s+='试验假设'+id+'的兴趣取0、1、2、3、4、5、6、7点。'
  }
  const x=compile(s)
  a.equal(x.variants.length,0)
  a.equal(x.coverage.uncovered,12288)
  a.equal(x.coverage.allocation.uncoveredSet[0].reason,'enumeration-budget')
  a.ok(x.gaps.length)
})
t('同票冲突与物理支持失效均要指出具体端点，互不相连的部分照常运行',()=>{
  const r=compile(hydro.replace('票号21','票号22'))
  a.equal(count(r),3)
  for(const id of ['s1','s2'])a.ok(r.gaps.some(g=>g.path==='entity/'+id+'/v/ticket'&&g.reason==='duplicate-ticket'))
  const extra=hydro.slice(hydro.indexOf('s8在'),hydro.indexOf('channel从'))
  for(const v of [activity.replace('承重3重','承重0重'),activity.replace('i1放在f1上','i1放在f1上。i1在p1')]){
    const x=compile(v+'north是地点。'+extra)
    a.equal(count(x),3)
    a.ok(x.gaps.some(g=>g.reason.includes('support')||g.reason.includes('multiple-location')))
    a.ok(x.plan.filter(g=>g.status==='eligible').every(g=>['entity/s8','entity/r8','entity/north'].includes(g.path)))
  }
})
t('单独时间地点不生成能力。原文载明的否定与缺席的默认分开保存',()=>{
  const input='画架属于店主。店主未许可晴汐使用画架。'
  const d0=compile(input),d1=compile(input.split('。')[0]+'。')
  a.equal(d0.variants[0].setup,null)
  a.equal(d0.explicitRemovals.length,1)
  a.equal(d1.explicitRemovals.length,0)
  a.equal(d1.fields.some(x=>x.path.includes('permit')&&x.value===false),false)
})
t('阅读疑问、备注和听说不能叠加成授权，术语来自冻结词表',()=>{
  const original=compile(activity)
  for(const s of ['希望店主许可晴汐使用画架。','老板说：“r1出借意愿16点”。','备注：r1的时长为2格。',
    '谁要借用？','如果r1同意，r2在p1。','r1可能在p1。']){
    const x=compile(activity+s)
    a.deepEqual(x.variants,original.variants)
    a.deepEqual(x.domains,original.domains)
  }
  a.ok(original.plan.some(x=>x.status==='natural-trigger-required'))
  a.ok(!original.variants[0].setup.cells.some(c=>c.instance))
  for(const f of original.fields.filter(f=>f.source==='rule'))a.ok(f.rule&&f.condition&&f.revision,main(f.path))
  a.ok(validateTranscription(activity,original))
})
t('一格也不能靠没有依据的现实单位、默许或活动频率补齐',()=>{
  const invalid=compile(hydro.replace('最多走0步','最多走0米'))
  a.equal(count(invalid),3)
  const t=compile(hydro.replace('每6格一次','每6小时一次'))
  a.equal(count(t),3)
  const rights=compile(activity.replace('，明确公用',''))
  a.ok(rights.gaps.some(x=>x.reason==='unknown-ownership'))
  a.ok(!count(rights))
})
