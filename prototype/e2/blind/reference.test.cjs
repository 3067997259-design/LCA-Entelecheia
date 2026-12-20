'use strict'
const test=require('node:test'),a=require('node:assert/strict')
const {known,setup,exportKnown,exact}=require('./known.cjs')
const {prepare}=require('./transcript.cjs')
const {crossing}=require('../content/local.cjs')
const {catchment}=require('../content/paper.cjs')
const {identity}=require('../rules/expansion.cjs')
const {compile}=require('./program.cjs')
const {launch}=require('./launch.cjs')
const {gradeSlot}=require('./grading.cjs')
function plan(item){
  const x=exportKnown([item])
  return prepare(x.raw,x.parts)
}
function check(item){
  const {worlds:[w],criteria:[c]}=plan(item),p=compile(w.setup,17)
  const first=launch(p)
  return {result:gradeSlot(w,c,0,first,launch(p)),trace:first.data.trace}
}
test('H01 · 同名的未展开单元不能偷换收起的那一瓣，正向和反向断言都拦下',()=>{
  for(const label of ['single','other']){
    const b=known()[2],cell=crossing().cells[0]
    cell.unit=label;cell.source='west';cell.variants[0].to='bridge'
    b.setup.cells.push(cell)
    const query={kind:'saw',subject:'single',topic:'collected',mode:'seen',who:'q',at:794}
    b.checks.push(exact('collected',query,true))
    if(label==='single'){
      a.throws(()=>plan(b),/taken-id/)
      b.checks.at(-1).expected=false
      a.throws(()=>plan(b),/taken-id/)
    }else{
      const {result,trace}=check(b)
      const heard=result.checks.at(-1)
      a.ok(heard.passed&&heard.actual)
      a.equal(heard.query.subject,Object.values(trace.views).flatMap(v=>v.observations).find(o=>o.topic==='collected').subject)
      const other={...cell,unit:identity(cell)}
      b.setup.cells.push(other)
      a.throws(()=>plan(b),/reserved-id/)
    }
  }
})
test('S3 · 并流两员都能查到同一裁决，倒排与匿名化不改变结果，路人不能冒充成员',()=>{
  for(const flip of [false,true]){
    const b=catchment({bypass:true,capacity:4})
    if(flip)b.entities.reverse()
    const item={id:'S3',setup:setup(b,1),newEffects:[],checks:['a','b'].map(id=>
      exact(id,{kind:'action',id:'@batch:1:p:flow:'+id,at:1},'simultaneous'))}
    const {result,trace}=check(item)
    a.equal(result.counts.simulated,2)
    for(const r of result.checks)a.deepEqual(r.seq,[trace.events[0].seq])
    item.checks[0].query.id='@batch:1:p:flow:inside'
    a.throws(()=>plan(item),/check-process/)
    item.checks[0].query.id='@batch:2:p:flow:a'
    a.throws(()=>plan(item),/decision-at/)
  }
})
test('H01 · 投递证明不能跳级或在撤下后复活，重复送达与未知后补证照旧',()=>{
  function change(...stages){
    const b=known()[2],inputs=b.setup.inputs
    inputs.splice(3,3,...stages.map((stage,i)=>({...inputs[3],id:'proof-'+i,stage})))
    return b
  }
  for(const xs of [['read'],['delivered','read'],['sent','read'],['sent','withdrawn','delivered'],
    ['read','withdrawn'],['sent','delivered','read','sent']])a.throws(()=>plan(change(...xs)),/receipt-order/)
  for(const xs of [['sent','delivered','delivered','read'],['unknown','sent','delivered','read']]){
    const {result}=check(change(...xs))
    a.equal(result.counts.simulated,5)
    a.ok(result.checks.find(r=>r.id==='report').actual)
  }
})
test('S1 与木桥 · 错类型的否定题、错观察、未授权字段和换序重复检查都不能拿分',()=>{
  const b=known()[0]
  for(const q of [
    {kind:'state',entity:'artist',field:'water'},
    {kind:'link',relation:'held',from:'artist',to:'first'},
    {kind:'link',relation:'uses',from:'artist',to:'first'},
    {kind:'saw',mode:'seen',topic:'lent',subject:'first',who:'artist'},
    {kind:'saw',mode:'seen',topic:'gathered',subject:'first',who:'artist'}
  ]){
    b.checks=[exact('check',{...q,at:0},q.kind==='state'?0:false)]
    a.throws(()=>plan(b),/check-|heard-/)
  }
  const copy=known()[1],first=copy.checks[0]
  copy.checks.push(exact('repeat',Object.fromEntries(Object.entries(first.query).reverse()),first.expected))
  a.throws(()=>plan(copy),/duplicate-query/)
  const c=known().at(-1)
  c.checks[1].query.field='attempt'
  c.checks[1].expected='walker'
  a.throws(()=>plan(c),/check-target/)
})
