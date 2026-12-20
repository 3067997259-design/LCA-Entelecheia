'use strict'
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),p=require('node:path')
const {extract,audit}=require('./index.cjs')
const original=key=>fs.readFileSync(p.join(__dirname,'../public/'+key+'.txt'),'utf8')
const hydro=original('hydro'),cafe=original('cafe')
const field=(d,path)=>d.fields.find(x=>x.path===path)
const duration='entity/r2/v/duration'
const fix=(d,path,value)=>Object.assign(field(d,path),{source:'explicit',value})
function rejected(text,mutator,part){
  const draft=extract(text)
  mutator(draft)
  a.throws(()=>audit(text,draft),e=>e.message.includes(part),part)
}
test('A 旧结构释放的歧义只可作候选，不能写成第2格事实',()=>{
  const m=extract(hydro)
  a.equal(field(m,duration).source,'candidate')
  a.deepEqual(field(m,duration).domain,[1,2,3])
  a.equal(field(m,duration).value,null)
  const h=hydro.replace(/^试验假设.+$/m,'')
  a.equal(field(extract(h),duration).source,'unknown')
  rejected(hydro,d=>fix(d,duration,2),duration)
  rejected(h,d=>fix(d,duration,2),duration)
})
test('A 有引文也不能随意加座、换兴趣的主体、增添用途或用错单位',()=>{
  rejected(hydro,d=>fix(d,'entity/s2/v/capacity',6),'entity/s2/v/capacity')
  rejected(hydro,d=>{field(d,'entity/r2/v/interest').claims=field(d,'entity/r1/v/interest').claims},'entity/r2/v/interest')
  rejected(hydro,d=>fix(d,'entity/s1/v/services',['wash','trade']),'entity/s1/v/services')
  rejected(hydro,d=>{field(d,'entity/s2/v/capacity').unit='ticks'},'entity/s2/v/capacity')
})
test('A 逐字定位否定、意愿、可能性、时间和未获授权的转述',()=>{
  const s='r2不注意四周。s1可能开放。希望店主许可晴汐使用画架。画架可能在店里。晴汐说：“店主已经同意了”。允许第3格拿取。'
  const r=extract(s)
  a.equal(field(r,'entity/r2/v/attention').value,false)
  a.equal(r.claims.filter(x=>x.polarity==='negative').length,1)
  for(const k of ['possible','wish','reported','allowed'])a.ok(r.claims.some(x=>x.certainty===k),k)
  rejected(s,d=>fix(d,'entity/r2/v/attention',true),'entity/r2/v/attention')
  for(const [certainty,path,value] of [['possible','entity/s1/v/active',true],['wish','link/permit/画架/晴汐',true],
    ['reported','link/permit/画架/晴汐',true],['allowed','input/i001/at',3],['possible','link/at/画架/店里',true]]){
    rejected(s,d=>{
      const source=d.claims.find(x=>x.certainty===certainty)
      d.fields.push({...d.fields[0],path,value,source:'explicit',claims:[source.id]})
    },path)
  }
  a.equal(r.fields.some(f=>f.path.startsWith('input/')),false)
})
test('A 不忽略请求以外的原文、不覆盖矛盾，未列数量不变成零',()=>{
  const text=cafe+'这里没有写明有多少把椅子。老板愿不愿意借？'
  const m=extract(text)
  a.equal(m.coverage.unhandledClaims,0)
  a.ok(m.claims.some(c=>c.quote.includes('猫')))
  a.ok(m.claims.some(c=>c.certainty==='question'))
  a.ok(!m.fields.some(f=>f.path.endsWith('/capacity')&&typeof f.value==='number'))
  rejected(text,x=>x.claims.pop(),'claim')
  rejected(text,x=>{x.claims[0].start++},'claim')
  a.throws(()=>audit(text+'。',m),/document/)
  const both=extract('r2注意四周。r2不注意四周。')
  a.equal(field(both,'entity/r2/v/attention').source,'unknown')
  a.ok(both.gaps.some(g=>g.reason==='conflict'))
})
test('A 依赖有向无环，原文片段可还原，时间单位错误不采信',()=>{
  const m=extract(hydro)
  for(const q of m.claims)a.equal(q.quote,hydro.slice(q.start,q.end))
  a.ok(m.fields.length>90)
  a.equal(m.coverage.unhandledClaims,0)
  a.ok(audit(hydro,m))
  rejected(hydro,d=>{const f=field(d,'time/until');f.parents=[f.path]},'cycle')
  rejected(hydro,d=>{d.fields.splice(d.fields.findIndex(f=>f.path==='link/at/s1/yard'),1)},'link/at/s1/yard')
  const misuse=extract('r1兴趣4格。')
  a.ok(!misuse.fields.some(f=>f.path.endsWith('/interest')&&f.value===4))
  a.ok(misuse.gaps.length)
})
test('A 原话保留绝对位置，时间换算重算，补充不静默覆盖已确认数值',()=>{
  const text='\uFEFF每格10分钟。\r\n从第0格到第12格。\n读者甲的时长为20分钟。'
  const d=extract(text)
  const f=field(d,'entity/读者甲/v/duration')
  a.equal(f.source,'derived')
  a.equal(f.value,2)
  a.ok(f.parents.length===2&&f.rule)
  rejected(text,d=>field(d,f.path).value=4,f.path)
  a.ok(extract(text,['读者甲的时长为3格。']).gaps.some(g=>g.reason==='conflict'))
  a.equal(field(extract(hydro,['r2的时长为3格。']),duration).value,3)
})
