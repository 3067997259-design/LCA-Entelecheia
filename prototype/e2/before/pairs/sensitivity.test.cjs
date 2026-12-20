'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {sensitivity}=require('./sensitivity.cjs')
const eq=assert.deepEqual
// Abstract truth table for the estimator only. No world, claims or selection script.
const design=[17,43].flatMap(seed=>[0,1].flatMap(a=>[0,1].map(b=>({
  seed,fields:{a,b},status:'ok',checks:{both:!!(a&&b),constant:false,
    first:!!a,draw:seed===43,mixed:seed===43&&!!a}
}))))
test('B sensitivity · distinguish global single swaps and the two edits needed from the declared baseline',()=>{
  const options={fields:['a','b'],baseline:{a:0,b:0}}
  const result=sensitivity(design,options)
  eq(sensitivity([...design].reverse(),options),result)
  const p=result.results
  eq(result.total,8)
  eq(p.both.classification,'conditional')
  eq(p.both.within,{different:6,comparable:12,unknown:0,total:12})
  eq(p.both.between,{different:0,comparable:4,unknown:0,total:4})
  eq(p.both.minimal.map(x=>x.fields),[['a'],['b']])
  eq(p.both.fromBaseline.map(x=>x.fields),[['a','b']])
  eq(p.both.joint.map(x=>x.fields),[['a','b']])
  eq(p.first.joint,[])
  eq(p.first.fromBaseline.map(x=>x.fields),[['a']])
  eq(p.constant.classification,'stable')
  eq(p.draw.classification,'seed')
  eq(p.mixed.classification,'mixed')
  eq(result.affectedChecks,['both','first','mixed'])
})
test('B sensitivity · a missing corner prevents a claim of joint necessity',()=>{
  const subset=design.filter(x=>x.fields.a===x.fields.b)
  const opts={fields:['a','b'],baseline:{a:0,b:0}}
  const p=sensitivity(subset,opts).results.both
  eq(p.fromBaseline.map(x=>x.fields),[['a','b']])
  eq(p.joint,[])
})
test('B sensitivity · retain failures, no legal domain, budget and interrupted trials',()=>{
  const rows=structuredClone(design)
  for(const [i,status] of ['pending','budget','error','interrupted','uncovered'].entries()){
    rows[i].status=status
    delete rows[i].checks
  }
  rows[5].checks.both=null
  const out=sensitivity(rows,{fields:['a','b'],checks:['both']})
  eq(out.total,8)
  eq(out.results.both.tested,2)
  eq(out.results.both.unknown,6)
  eq(out.results.both.classification,'undetermined')
  eq(out.results.both.within.total,12)
  eq(out.results.both.within.unknown,11)
  eq(out.results.both.between.unknown,4)
  for(const label of ['pending','budget','error','interrupted','uncovered'])eq(out.statuses[label],1)
  assert.throws(()=>sensitivity([{seed:1,fields:{a:0},status:'ok',checks:{x:'true'}}]))
})
test('B sensitivity · a duplicate transcript cannot double the denominator or hide inconsistency',()=>{
  const a=design[0],b=design[1]
  const copy=structuredClone(a)
  const same=sensitivity([a,copy,b]).results.both
  eq(same.within.total,1)
  copy.checks.both=true
  const bad=sensitivity([a,copy,b]).results.both
  eq(bad.classification,'undetermined')
  eq(bad.conflicts,1)
  eq(bad.within.unknown,1)
})

test('B sensitivity · deterministic ordering even for numeric labels',()=>{
  const src=design.map(x=>({...x,fields:{2:x.fields.a,10:x.fields.b}}))
  eq(sensitivity(src,{baseline:{2:0,10:0}}).results.both.joint[0].fields,['10','2'])
})

test('B sensitivity · a preregistered missing slot cannot masquerade as stability',()=>{
  const register=design.map(({seed,fields})=>({seed,fields}))
  const partial=sensitivity(design.slice(1),{expected:register,checks:['constant']})
  eq(partial.total,8)
  eq(partial.statuses.uncovered,1)
  eq(partial.results.constant.unknown,1)
  eq(partial.results.constant.classification,'undetermined')
  assert.throws(()=>sensitivity(design,{expected:register.slice(1)}),/unregistered/)
})
