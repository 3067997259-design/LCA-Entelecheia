'use strict'
const test=require('node:test'),a=require('node:assert/strict')
const {cases,inspect}=require('./round-scope.cjs')
const identities={
  'cross-writer':[[1,2,true,false]],
  'cross-session':[[2,1,false,true]],
  'shared-first':[[1,1,true,true]],
  'cross-both':[[1,2,true,true],[2,1,true,true]]
}
for(const item of cases.filter(x=>x[3]!=='invalid'))test('跨轮提议与披露 '+item[0],()=>{
  const r=inspect(item)
  a.deepEqual(r.warnings,[])
  a.equal(r.summary.rounds,2)
  a.deepEqual(r.summary.collisions.map(p=>[p.A,p.B,p.writer,p.session]),identities[r.test]??[])
  const error=r.requirement==='error'
  a.deepEqual(r.summary.incomplete,error?[{round:1,issues:{[item[4]]:'output-budget'}}]:[])
  a.equal(r.summary.assisted,r.test!=='automatic')
  if(error){
    a.equal(r.actual.scope,'repeatability-only')
    a.equal(r.actual.first.reason,'output-budget')
  }
})
