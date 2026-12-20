'use strict'
const test=require('node:test'),a=require('node:assert/strict')
const {extract,audit}=require('./index.cjs')
function parse(s){
  const r=extract(s)
  audit(s,r)
  return Object.fromEntries(r.fields.map(f=>[f.path,f.value]))
}
test('A 不能把副词黏到人名上，不能把没有提到的人变成主体',()=>{
  a.deepEqual(parse('r2并不注意四周。'),{'entity/r2/v/attention':false})
  a.deepEqual(parse('s1不是开放，是关闭。'),{})
  a.deepEqual(parse('不许r2在yard。'),{})
  a.deepEqual(parse('s1尚未开放。'),{})
  a.deepEqual(parse('店主并没有许可晴汐使用画架。'),{})
})
test('A 偏好不是位置，否定的偏好不得变成另一只动物',()=>{
  a.deepEqual(parse('猫喜欢在窗台睡觉。'),{'preference/猫/restAt':'窗台'})
  const d=parse('老板养着一只不喜欢在窗台睡觉的猫。')
  a.ok(Object.keys(d).every(k=>!k.includes('喜欢')&&!k.startsWith('link/at/')&&!k.startsWith('preference/')))
})
test('A 后置可能性只限制所修饰命题，前置条件和引语覆盖整个分句组',()=>{
  a.deepEqual(parse('r2在yard，可能不注意四周。'),{'link/at/r2/yard':true})
  for(const s of [
    '若s1开放，r2在yard。','她说：“肯定的。s1开放”。','希望s1开放，r2在yard。','r2应该在yard。',
    '如果r2是居民，注意四周。','听说s1开放。','r2会在yard吗？','r2可能在yard，注意四周。','备注：r2在yard，注意四周。'
  ])a.deepEqual(parse(s),{},s)
})
test('A 不以时刻、地点或能行动代替实际干预',()=>{
  const good='干预i001在第3格由r2尝试拿取画架。'
  a.equal(parse(good)['input/i001/at'],3)
  for(const s of ['允许'+good,'如果'+good,'希望'+good,'r2说“'+good+'”','第3格允许r2拿取画架。'])a.deepEqual(parse(s),{},s)
  const d=extract(good)
  d.fields.find(f=>f.path==='input/i001/at').value=1
  a.throws(()=>audit(good,d),/input\/i001\/at/)
})
test('A 反向核查主体和否定的权限范围，不能用有权主体的别句话顶替',()=>{
  const s='店主未许可晴汐使用画架。画架属于店主。'
  const m=extract(s)
  const f=m.fields.find(f=>f.path==='link/permit/画架/晴汐')
  a.equal(f.value,false)
  a.equal(m.claims[0].polarity,'negative')
  f.value=true;f.claims=['q002']
  a.throws(()=>audit(s,m),/link\/permit/)
})
