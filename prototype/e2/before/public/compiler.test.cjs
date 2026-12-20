'use strict'
const {raw,control}=require('./reference.cjs')
const {compile,compareTranscripts,validateTranscription}=require('../compile.cjs')
const {admit}=require('../trial/input.cjs')
const t=require('node:test'),a=require('node:assert/strict')
const hydro=raw('hydro'),cafe=raw('cafe'),duration='entity/r2/v/duration'
const get=(d,k)=>d.fields.find(f=>f.path===k)
const inScope=(d,key)=>d.aliases.entities.some(([id,anonymous])=>id===key&&d.variants[0].setup?.entities.some(e=>e.id===anonymous))
t('C 原文与既有结构逐项独立对齐，控制组身份不漂移',()=>{
  for(const [name,removed] of [['hydro','channel'],['scarcity'],['trading'],['activity','n3']]){
    const text=raw(name),d=compile(text)
    a.equal(d.format,'transcription/2')
    a.equal(d.mode,'program')
    a.equal(d.omitted,0)
    a.deepEqual(d.gaps,[],name)
    a.equal(d.variants.length,name==='hydro'?3:1)
    a.equal(d.coverage.unhandledClaims,0)
    a.ok(d.coverage.terminals>=100&&d.coverage.terminals===d.coverage.supportedTerminals)
    a.ok(validateTranscription(text,JSON.parse(JSON.stringify(d))))
    for(const v of d.variants){
      a.deepEqual(v.setup,control(name,v.values))
      a.ok(admit(v.setup))
      if(removed){
        a.deepEqual(v.deleted,control(name,v.values,removed))
        a.ok(admit(v.deleted))
      }
    }
  }
})
t('C 操作人只可标记域内分支，不得删除其他候选或静默补值',()=>{
  const d=compile(hydro),one=compile(hydro,{choices:{[duration]:1}}),two=compile(hydro,{choices:{[duration]:2}})
  a.equal(one.mode,'assisted')
  a.deepEqual(d.variants,one.variants)
  a.equal(one.selected.length,1)
  a.equal(compareTranscripts(one,two).differing,1)
  a.ok(compareTranscripts(one,two).comparable>100)
  a.throws(()=>compile(hydro,{choices:{[duration]:10}}),/choice/)
  a.throws(()=>compile(hydro,{choices:{'entity/r2/v/interest':3}}),/choice/)
  for(const k of ['check','expected','seed','actor','review','notes','instructions','profile','model','plan'])
    a.throws(()=>compile(hydro,{[k]:null}))
  const resolved=compile(hydro,{clarifications:['r2的时长为3格。']})
  a.equal(resolved.variants.length,1)
  a.deepEqual(resolved.variants[0].setup,control('hydro'))
  a.throws(()=>compile(hydro,{choices:{[duration]:1},clarifications:['r2的时长为3格。']}),/choice/)
})
t('C 相反愿望、改名与不相干描述不进入候选、排序或执行输入',()=>{
  const base=compile(hydro)
  for(const s of [raw('restated')+'r1又名晴汐。',hydro+'她肯定成功了吧？',hydro+'她肯定失败了吧？',hydro+'备注：r2的时长为1格。']){
    const other=compile(s)
    a.deepEqual(base.variants,other.variants)
    a.equal(compareTranscripts(base,other).differing,0)
  }
  a.ok(!JSON.stringify(base.variants.map(v=>v.setup)).match(/yard|channel|r2|答案|备注|question|claims|sources/))
})
t('C 数量、营业、支承、动物活动都允许留白，规则不全时继续独立部分',()=>{
  const d=compile(cafe)
  a.equal(d.variants[0].setup,null)
  a.ok(d.gaps.some(g=>g.path==='entity/咖啡馆/v/capacity'))
  a.ok(d.gaps.some(g=>g.path.includes('猫')&&g.reason==='missing-law'))
  a.ok(d.gaps.some(g=>g.path.includes('窗台')&&g.blocks.includes('access')))
  a.ok(d.gaps.some(g=>g.path.includes('窗台')&&g.blocks.includes('support')))
  a.ok(!d.fields.some(f=>/v\/(need|active|capacity)/.test(f.path)&&f.value!==null))
  const mixed=compile(hydro+cafe)
  a.deepEqual(mixed.variants,compile(hydro).variants)
  a.ok(mixed.gaps.length>0)
})
t('C 未知时长不转成零，也不能悄悄略过这个竞争者使同地点别人得益',()=>{
  const d=compile(hydro.replace(/^试验假设.+$/m,''))
  a.equal(get(d,duration).source,'unknown')
  a.ok(d.gaps.some(g=>g.path===duration))
  for(const id of ['r2','r3','s2'])a.equal(inScope(d,id),false)
  a.ok(inScope(d,'r8'))
  const conflict=compile(hydro+'s2不开放。')
  a.ok(conflict.gaps.some(g=>g.reason==='conflict'))
  a.ok(!inScope(conflict,'r2'))
})
t('C 干预时点、所有权、许可与可达必须独立成立，不能用希望或未知所有者代替许可',()=>{
  const part='从第0格到第4格。yard是地点。r1是外控人，在yard，注意四周。画架是便携物，在yard，面积1方，质量1重。'
  const attempt='干预i001在第3格由r1尝试拿取画架。'
  const withOwner=part+'画架明确公用。'
  a.equal(compile(withOwner+'希望'+attempt).variants[0].setup.inputs.length,0)
  const d=compile(withOwner+attempt)
  a.equal(d.variants[0].setup.inputs[0].at,3)
  a.ok(admit(d.variants[0].setup))
  const missing=compile(part+attempt)
  a.ok(missing.gaps.some(g=>g.reason==='unknown-ownership'))
  a.ok(!missing.variants[0].setup?.inputs.length)
  for(const bad of [withOwner+'禁止外界干预。'+attempt,withOwner+'店主许可r1使用画架。'+attempt,withOwner+attempt.replace('3格','5格')]){
    const x=compile(bad)
    a.ok(x.gaps.length>0)
    a.ok(!x.variants[0].setup?.inputs.length)
  }
})
t('C 执行叶证据不能缺页、循环，也不能给授权补字',()=>{
  for(const mutate of [
    d=>d.bindings.pop(),d=>d.variants[0].setup.entities[0].label='答案',
    d=>d.variants[0].setup.links.pop(),d=>d.variants[0].deleted.entities.pop(),
    d=>get(d,duration).source='explicit',d=>d.coverage.terminals++,d=>d.claims.shift()
  ]){
    const d=compile(hydro)
    mutate(d)
    a.throws(()=>validateTranscription(hydro,d))
  }
})
