'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {suite,trial,mount,load,runSpring}=require('./run.cjs')
const {audit}=require('./check.cjs')
const {World}=require('../engine.cjs')
const P=require('../content/paper.cjs')
for(const mode of ['base','rename','renumber','permute','restart','split']){
  test('paper comparison · '+mode,()=>{
    const {expected,actual,traces}=suite(mode)
    assert.deepEqual(actual,expected)
    for(const trace of traces)audit(trace)
    const corrupt=structuredClone(traces.find(t=>t.events.some(e=>e.action.op==='collect')))
    corrupt.events.find(e=>e.action.op==='collect').changes.find(x=>x[0].startsWith('e:')&&x[2].v.units===1)[2].v.units++
    assert.throws(()=>audit(corrupt))
  })
}
function observe({identity,linked,count,permeable,early}){
  const s=new World(P.melt({scarf:identity,tied:linked}))
  s.advance(1)
  const m=trial(P.support())
  mount(m);let code
  for(const key of ['first','second'].slice(0,count))code=load(m,key)
  const p=new World(P.steep({sealed:!permeable}))
  p.advance(2)
  const r=new World(P.catchment({cycles:1}))
  if(!early)r.advance(1)
  r.do('mender',{op:'toggle',item:'a',value:false},'fix')
  r.advance(1)
  return [[...s.links('on'),...s.links('fixed')].map(x=>[x.from,x.to]),code,p.entity('cup').v.solute,r.entity('inside').v.water]
}
test('five information-loss witnesses, no hidden duplicate variable',()=>{
  const base={identity:'s1',linked:false,count:1,permeable:true,early:true}
  const alt={identity:'s2',linked:true,count:2,permeable:false,early:false}
  for(const k of Object.keys(alt)){
    const changed={...base,[k]:alt[k]}
    const remove=x=>Object.fromEntries(Object.entries(x).filter(([key])=>key!==k))
    assert.deepEqual(remove(changed),remove(base))
    assert.notDeepEqual(observe(changed),observe(base))
  }
})
test('causal deletion and restoration · the same actors cannot use nonexistent paths',()=>{
  const result=runSpring({},b=>{
    b.links=b.links.filter(l=>!(l.kind==='path'&&l.to==='bag'))
    return trial(b)
  })
  assert.equal(result.fields.petals,0)
  assert.equal(result.x.val('loose','units'),4)
  assert.equal(result.fields.taoziHeard,true)
  assert.equal(runSpring().fields.petals,1)
  for(const open of [true,false]){
    const b=P.catchment({capacity:2,initial:1,cycles:1})
    // A book no longer under the outlet must not be credited with the spill.
    b.entities.push(P.water('floor',0,2))
    if(!open)b.links.find(r=>r.kind==='outlet'&&r.from==='a').to='floor'
    const w=new World(b);w.advance(1)
    assert.equal(w.entity('inside').v.water,open?2:1)
    assert.equal(w.entity('floor').v.water,open?0:1)
  }
})
test('raw first and last state, rejection, withdrawn evidence and loading from an older cut',()=>{
  const {x}=runSpring()
  const w=x.w,before=w.save()
  assert.equal(w.entity('single',792),null)
  assert.equal(w.entity('single',794).origin.from,'bend')
  assert.deepEqual(w.save(),before)
  assert.equal(w.confirm(w.scope,{message:'d1',to:'t',stage:'withdrawn'},'withdraw').code,'withdrawn')
  assert.deepEqual(w.view('t',796).observations,[])
  assert.equal(w.view('t').observations.length,1)
  assert.equal(w.view('t').observations[0].mode,'seen')
  assert.equal(w.view('q').observations.length,2)
  before.events[0].at++
  assert.throws(()=>World.restore(before))
})
test('unsettled prerequisite remains local, no null-to-zero conversion',()=>{
  const b=P.steep()
  b.entities.find(x=>x.id==='extract').v.solute=null
  const w=new World(b)
  w.advance(2)
  assert.equal(w.entity('extract').v.solute,null)
  assert.equal(w.entity('cup').v.warmth,1)
  assert.ok(w.events().some(e=>e.result.status==='pending'))
  assert.ok(w.tasks().some(([,p])=>p.due===null&&p.watch.length))
})
test('A12 · empty fork and arbitrary historical queries do not reroll natural outcomes',()=>{
  const a=new World(P.spring()),b=a.fork('counterfactual')
  const before=b.save()
  b.view('t');b.view('q');b.links('path')
  assert.deepEqual(b.save(),before)
  a.advance(810);b.advance(810)
  assert.deepEqual(a.events(),b.events())
})
test('S1 alternative combination, independent working gap and delayed recovery',()=>{
  const x=trial(P.support({sill:4,licensed:false}))
  x.act('artist','borrow','board')
  assert.equal(x.act('owner','answer','board',{to:'artist',allow:true}).code,'lent')
  x.act('artist','take','board')
  assert.equal(x.act('artist','place','board',{on:'sill'}).code,'stable')
  load(x);load(x,'second');x.tick(2)
  assert.deepEqual(['first','second'].map(k=>x.val(k,'water')),[0,0])
  assert.equal(x.val('shift','work'),'finished')
  assert.equal(x.w.next,null)
})
