'use strict'
const t=require('node:test'),a=require('node:assert/strict')
const {compile,validateTranscription}=require('../compile.cjs')
const {extract}=require('../source/index.cjs')
const {raw}=require('./reference.cjs')
const {admit}=require('../trial/input.cjs')
const hydro=raw('hydro'), activity=raw('activity')
function checked(text){
  const d=compile(text)
  a.ok(validateTranscription(text,d))
  for(const v of d.variants)if(v.setup)a.ok(admit(v.setup))
  return d
}
t('展开单元的显式数量、未定量和位置约束不会提前写入同名实体',()=>{
  for(const [fragment,expected] of [['质量档为8档',8],['质量档未明',null]]){
    const text=activity.replace('质量档8',fragment)
    const x=checked(text)
    a.equal(x.fields.find(f=>f.path==='cell/u1/v/quality')?.value,expected)
    a.ok(!x.fields.some(f=>f.path.startsWith('entity/u1/')))
    if(expected)a.deepEqual(x.variants,checked(activity).variants)
  }
  const book=activity.trim().slice(0,-1)+'，在p1。'
  const x=checked(book)
  a.ok(!x.fields.some(f=>f.path.startsWith('link/at/u1/')))
  a.ok(x.gaps.length)
})
t('上下文继承的负关系绑定原主体，双重否定不能产生肯定授权',()=>{
  const s='r2是居民，注意四周，已不在yard。画架是便携物，已不属于店主。'
  const f=extract(s).fields
  for(const path of ['link/at/r2/yard','link/owner/画架/店主'])a.equal(f.find(q=>q.path===path)?.value,false)
  for(const v of ['并不再','还没','从未','并非没有','未曾','并没有','不再','压根没','不能','不曾']){
    const q=extract('店主'+v+'许可晴汐使用画架。')
    a.ok(!q.fields.some(f=>f.path.startsWith('authority/')&&f.value!=='店主'),v)
    a.ok(!q.fields.some(f=>f.path.startsWith('link/permit/')&&f.value),v)
  }
})
t('无法识别的附属描述会暂缓相关实体，有主体的独立区不受牵连',()=>{
  const last=checked(hydro.replace('票号21。','票号21，尚未开放。'))
  a.equal(last.variants[0].setup?.entities.length,3)
  for(const tail of ['尚未开放','不再启用','并未决定是否开放','并非没有开放']){
    const x=checked(hydro.replace('开放，可容纳1人','开放，'+tail+'，可容纳1人'))
    a.ok(x.gaps.length,tail)
    a.equal(x.variants[0].setup?.entities.length,3,tail)
  }
})
t('主句带有条件、过去时间或假定时不擅自拆出第二个联动事实',()=>{
  for(const prefix of ['假使s1开放','s1开放的话','本来','明天','以前','下雨时','当s1开放时','若是s1开放']){
    const d=extract(prefix+'，r2在yard。')
    a.ok(!d.fields.some(f=>f.path==='link/at/r2/yard'),prefix)
    a.ok(!d.coverage.unhandledClaims)
  }
})
t('同一个干预号跨确切时点、物件、主体、动作或种类冲突时，仅搁置全部可能受影响者',()=>{
  const part='从第0格到第4格。yard是地点。r1是外控人，在yard，注意四周。画架是便携物，在yard，面积1方，质量1重。画架明确公用。'
  const attempt='干预i001在第3格由r1尝试拿取画架。'
  const north='north是地点。'+hydro.split(/\r?\n/).filter(s=>/^(s8在|r8是)/u.test(s)).join('')
  for(const extra of [attempt.replace('3格','2格'),attempt.replace('r1','r2'),attempt.replace('拿取','借用'),
    attempt.replace('画架','i1'),attempt.replace('拿取画架','勘查u1')]){
    const x=checked(part+attempt+extra+north)
    a.equal(x.variants[0].setup?.entities.length,3)
    a.equal(x.variants[0].setup?.inputs.length,0)
    a.ok(x.gaps.some(g=>g.reason==='conflict'))
    a.equal(x.plan.find(r=>r.path==='input/i001').status,'conflict')
  }
  a.equal(checked(part+attempt+attempt+north).variants[0].setup.inputs.length,1)
})
