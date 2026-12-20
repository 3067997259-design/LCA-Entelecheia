'use strict'
const test=require('node:test'),a=require('node:assert/strict')
const {compile,parseProgram,limits}=require('./program.cjs')
const {strict}=require('./bytes.cjs')
const {launch,dependencies}=require('./launch.cjs')
const {crossing,flowers,fishing}=require('../content/local.cjs')
const {support,spring,steep,catchment,melt}=require('../content/paper.cjs')
function setup(b,delta=6,inputs=[]){
  return {start:b.start,until:b.start+delta,entities:b.entities.map(({label,...e})=>e),links:b.links,cells:b.cells??[],inputs}
}
const rejects=(b,mutate)=>{mutate(b);a.throws(()=>compile(b,17))}
test('逐项锁词表和时间，拒绝隐藏叙事、模型、动态规则、坏单位及重键',()=>{
  for(const fn of [s=>s.answer='yes',s=>s.models=[],s=>s.entities[0].label='note',
    s=>s.entities[0].v.water=2,s=>s.entities[0].v.distance=1,s=>s.entities[0].caps.push('unknown'),
    s=>s.cells[0].variants[0].callback='load',s=>s.cells[0].variants[0].v.distance=0,s=>s.until+=257,
    s=>s.start=-1,s=>s.entities[1].id=s.entities[0].id,s=>s.inputs.push({at:0,kind:'adopt-effort',id:'x',edition:2}),
    s=>s.inputs.push({at:0,kind:'attempt',id:'x',actor:'walker',action:{op:'reach',item:'seat'}}),
    s=>s.inputs.push({at:0,kind:'receipt',id:'x',stage:'read',message:'m',to:'visitor'})])rejects(setup(crossing()),fn)
  for(const raw of ['{"a":0,"a":0}','{"a":-0}','{"a":1e999}','{"a":1e-3000}','{"a":1,}'])a.throws(()=>strict(Buffer.from(raw)))
  a.throws(()=>compile(setup(crossing()),0))
})
test('仅给可执行语义，拒绝把已登记但不匹配的字段写入实例',()=>{
  rejects(setup(crossing()),s=>s.entities[0].v.crease=true)
  rejects(setup(melt()),s=>s.entities[0].v.opened=true)
  rejects(setup(spring()),s=>s.entities.find(e=>e.id==='bag').v.units=1)
  rejects(setup(catchment()),s=>s.entities.find(e=>e.id==='a').v.phase='ended')
  rejects(setup(crossing()),s=>s.inputs.push({at:1,kind:'install',unit:'span',id:'none',trigger:'any'}))
})
test('原机制公开初态与种子通过同一入口，编译不改变源，不读文件名和额外参数',()=>{
  for(const make of [crossing,flowers,fishing,support,spring,steep,catchment,melt]){
    const s=setup(make()),before=structuredClone(s)
    for(const seed of limits.seeds){
      const p=compile(s,seed)
      a.deepEqual(p,parseProgram(p))
      a.deepEqual(s,before)
      for(const bad of [{notes:'x'},{book:{...p.book,book:'other'}},{book:{...p.book,seed:1}}])
        a.throws(()=>parseProgram({...p,...bad}))
    }
  }
})
test('封闭子进程仅装载执行依赖，没有提问、评分、内容包或历史证据',()=>{
  a.equal(dependencies.some(p=>/reader|content|evidence|criteria|grading|validation|measure|protocol|growth/.test(p)),false)
  const trio=[{at:1,kind:'install',unit:'span',id:'build'}]
  const p=compile(setup(crossing(),6,trio),17)
  const r=launch(p)
  a.equal(r.status,'complete',JSON.stringify(r.stats))
  a.equal(r.data.trace.book.book,'anonymous')
  a.deepEqual(r.data.receipts.map(x=>x.id),['build'])
  a.equal(r.data.trace.now,6)
  a.equal(r.data.trace.events.filter(x=>x.action.op==='window').length,2)
})
test('公开机制故障保留首段，超事件上限不会补跑或当作平静',()=>{
  const b=catchment({cycles:240})
  const r=launch(compile(setup(b,240),43))
  a.equal(r.status,'error')
  a.equal(r.code,'event-budget')
  a.equal(r.data.trace.events.length,limits.events)
  a.equal(r.data.trace.views,null)
  a.ok(r.data.trace.next<=240)
})
