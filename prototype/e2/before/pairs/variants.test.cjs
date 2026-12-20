'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {known,setup}=require('../../blind/known.cjs')
const {flowers}=require('../../content/local.cjs')
const {variants,applyFields}=require('./variants.cjs')
const eq=assert.deepEqual
const a='entity/vendor/v/duration',b='entity/covered/v/capacity'
const domains=[{path:a,values:[1,2]},{path:b,values:[2,1]}]
test('B variants · addresses refer to identity, never array offset',()=>{
  const s=setup(flowers(),12)
  const copy=structuredClone(s)
  const list=variants(s,domains)
  eq(s,copy)
  eq([list.total,list.cases.length,list.pending.length,list.excluded.length,list.uncovered.length],[4,4,0,0,0])
  const alt=variants({...s,entities:[...s.entities].reverse()},[...domains].reverse())
  eq(alt.cases.map(x=>[x.key,x.fields]),list.cases.map(x=>[x.key,x.fields]))
  for(const x of list.cases){
    eq(x.setup.entities.find(e=>e.id==='vendor').v.duration,x.fields[a])
    eq(x.setup.entities.find(e=>e.id==='covered').v.capacity,x.fields[b])
  }
  assert.notEqual(list.cases[0].setup.entities,list.cases[1].setup.entities)
  const y=applyFields(s,{'entity/vendor/limits/units':5})
  eq(y.entities.find(e=>e.id==='vendor').limits.units,5)
  const h=known().find(x=>x.id==='H01').setup
  eq(applyFields(h,{'input/later/at':806}).inputs.find(i=>i.id==='later').at,806)
  const l={...s,life:{version:'life/1',actors:[{id:'worker',care:1,reserve:2,share:3}]}}
  eq(applyFields(l,{'life/worker/care':2}).life.actors[0].care,2)
})
test('B variants · exclusions do not spend execution slots; unknown has no zero substitute',()=>{
  const s=setup(flowers(),12)
  const sample=variants(s,domains,{limit:2,exclusions:[{when:{[a]:1,[b]:1},reason:'registered demonstration'}]})
  eq([sample.total,sample.cases.length,sample.excluded.length,sample.uncovered.length],[4,2,1,1])
  const unknown=variants(s,[{path:a,values:[]}])
  eq([unknown.total,unknown.cases.length,unknown.pending.length],[1,0,1])
  eq(variants(s,domains,{limit:0}).uncovered.length,4)
  for(const path of ['entity/0/v/duration','entity/vendor/v/missing','entity/vendor/__proto__/x',
      'entity/vendor/id','entity/vendor/v/constructor','entity/vendor/v/duration/0','input/missing/at'])
    assert.throws(()=>applyFields(s,{[path]:1}))
  for(const bad of [[...domains,domains[0]],[{path:a,values:[1,1]}],[{path:a,values:[null]}]])
    assert.throws(()=>variants(s,bad))
})
test('B variants · threshold probes include endpoints and both neighbors before remainder',()=>{
  const s=setup(flowers(),12)
  const range={path:'entity/covered/v/quality',range:{min:0,max:16,step:1,thresholds:[8]}}
  const limited=variants(s,[range],{limit:5})
  eq(limited.cases.map(r=>r.fields[range.path]).sort((a,b)=>a-b),[0,7,8,9,16])
  eq([limited.total,limited.uncovered.length],[17,12])
  eq(variants(s,[range],{limit:17}).cases.length,17)
})

test('B variants · report the unsampled remainder without losing large-grid boundary probes',()=>{
  const s=setup(flowers(),12)
  const a='entity/covered/v/quality'
  const range={path:a,range:{min:0,max:1000000,step:2,thresholds:[20000]}}
  const sample=variants(s,[range],{limit:5})
  eq(sample.cases.map(x=>x.fields[a]).sort((a,b)=>a-b),[0,19998,20000,20002,1000000])
  eq(sample.exhaustive,false)
  eq(sample.uncovered.reduce((n,r)=>n+(r.count??1),0),499996)
  const c='entity/covered/v/capacity'
  const grid=variants(s,[range,{path:c,values:[2,1]}],{limit:10})
  eq(grid.cases.filter(x=>x.fields[c]===1).map(x=>x.fields[a]).sort((a,b)=>a-b),[0,19998,20000,20002,1000000])
})
