'use strict'
const a=require('node:assert/strict'),t=require('node:test')
const {extract,audit}=require('./index.cjs')
const {compile}=require('../compile.cjs')
const {screen}=require('../trial/letters.cjs')
const fs=require('node:fs'),path=require('node:path')
const {part,attempt,north}=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../../../evidence/e22-extension/C/review/interventions-current.json')))
function checked(text){
  const r=extract(text)
  audit(text,r)
  for(const q of r.claims)a.equal(q.quote,text.slice(q.start,q.end))
  return r
}
const quotes=[['“','”'],['「','」'],['『','』'],['‘','’'],['"','"']]
t('逗号后引用别人的话不改变前段事实，内层承接留在引语内',()=>{
  for(const [open,close] of quotes){
    const quote='店主说：'+open+'晴汐在窗台，晴汐在窗台。希望晴汐在窗台'+close
    const text='晴汐在河边，'+quote+'。'
    const r=checked(text)
    a.deepEqual(r.fields.map(f=>[f.path,f.value]),[['link/at/晴汐/河边',true]])
    const item=r.claims.find(x=>x.certainty==='reported'&&x.speaker==='店主')
    a.equal(item?.quote,quote)
    a.equal(item?.authority,'utterance-only')
    a.deepEqual(checked(quote).fields,[])
  }
})
t('仅用表示开业时间的词确定是否新开，换名不产生时间证据',()=>{
  for(const shop of ['咖啡馆','新咖啡馆']){
    const k='entity/'+shop+'/openedRecently'
    for(const prefix of ['河边','新河边']){
      const plain=checked(prefix+'开了一家'+shop+'。')
      a.ok(!plain.fields.some(f=>f.path===k&&f.value!==null))
      const recent=checked(prefix+'新开了一家'+shop+'。')
      const value=recent.fields.find(f=>f.path===k)
      a.equal(value.value,true)
      a.equal(recent.claims.find(q=>q.id===value.claims[0]).quote,'新开了')
    }
  }
})
t('明确否定外界资格的文字保留极性，原来没有写明时不能从普通授权推导出安排',()=>{
  for(const term of ['外界干预：无','未授权外界干预','外界干预为零','外界干预不被允许','不可外界干预'])
    a.equal(checked(term).claims[0].polarity,'negative',term)
})
function program(term){
  const raw=part+term+'。'+attempt+north
  const clean=screen(raw)
  a.deepEqual(clean.excluded,[])
  const x=compile(clean.text)
  const setup=x.variants[0]?.setup
  const map=new Map(x.aliases.entities)
  a.ok(['north','r8','s8'].every(k=>setup?.entities.some(e=>e.id===map.get(k))),term)
  return {x,n:setup.inputs.length}
}
t('在引号外和让步分句中限制外部行动，不得截断后半句或提前执行',()=>{
  const bad=[]
  for(const term of ['禁止外界干预，店主说：“可以”','不干预，但他说：“可以”',
    '店主说：“可以”，但是禁止外界干预','店主说可以，但禁止外界干预',
    '希望可以干预但是禁止在第3格干预','允许外界干预，除非在第3格',
    '若允许外界干预，则禁止在第3格干预','允许外界干预，若在第3格则不可以',
    '禁止外界干预，听说店主允许','允许外界干预，但第3格除外']){
    const {x,n}=program(term)
    if(n||!x.gaps.some(g=>['forbidden-intervention','unresolved-restriction'].includes(g.reason)&&g.claims.length))
      bad.push({term,n,reasons:x.gaps.map(g=>g.reason)})
  }
  a.deepEqual(bad,[])
})
t('转述和假设的内部逗号不会放出一个独立的禁令，也不覆盖已交的实际申请',()=>{
  for(const term of ['希望禁止外界干预','若禁止外界干预，画架明确公用','店主说：“禁止外界干预”',
    '店主说：“允许干预，但禁止在第3格干预”','店主说：「允许干预，不过“禁止外界干预”」',
    '店主说：“允许干预，但禁止在第3格干预，干预i001在第2格由r1尝试拿取画架”'])
    a.equal(program(term).n,1,term)
})
t('先有事实后有评语，必须屏蔽从评语开始的整个引用并保留原文位置',()=>{
  for(const [open,close] of quotes){
    const before='yard是地点，'
    const line=before+'备注：'+open+'答案：票号21，禁止外界干预'+close+'。'
    const filtered=screen(line)
    a.equal(filtered.text.length,line.length)
    a.equal(filtered.text.slice(0,before.length),before)
    a.ok(filtered.excluded.length>0)
    a.doesNotMatch(filtered.text,/答案|票号|干预/)
    a.equal(checked(filtered.text).fields.find(x=>x.path==='entity/yard/role').value,'place')
  }
})
