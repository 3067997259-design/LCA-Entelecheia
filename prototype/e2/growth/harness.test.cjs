'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {inspect}=require('./assessment.cjs')
const {simulate,channels}=require('./experiment.cjs')
const {mechanism,without}=require('../review/hand.cjs')
const {hash}=require('../kernel/store.cjs')
const {readme}=require('../../../tools/run22.cjs')
test('Exercise the grader with independent hand calibration, never a registered run',()=>{
  for(const market of [false,true])for(const direct of [false,true]){
    const book=mechanism({market,direct})
    const vault=new Map()
    const look=k=>vault.get(k)
    function trial(b,key,options){
      const {trace}=simulate(b,options)
      const k=hash(trace)
      vault.set(k,trace)
      return k
    }
    const trialRow=(kind,change,b)=>({id:kind+change,removed:'u',kind,change,domain:'manual',group:change,
      overlay:channels(change),trace:trial(b,'origin',{overlay:channels(change)})})
    const rows=[]
    for(const change of ['none','presentation','reader','wish','focus']){
      rows.push(trialRow('ordinary',change,book),trialRow('delete',change,without(book,['u'])))
    }
    for(const row of rows){
      const result=inspect(rows,row,look,trial)
      assert.equal(result.verdict.prespecified,!direct&&row.kind==='ordinary')
      assert.equal(result.verdict.label==='effect',!direct&&row.kind==='ordinary')
    }
    const sheet=readme(rows,look)
    assert.doesNotMatch(sheet,/ordinary|delete|manual|private|#u|postings|audit/)
    assert.equal(sheet.split('## ').length,3)
  }
})
test('Trace with an unauthorized replacement or lost opportunity cannot pass',()=>{
  const book=mechanism({market:true})
  const normal=simulate(book).trace
  const r={kind:'ordinary',change:'none',removed:'u',trace:'a',overlay:channels('none')}
  normal.events.splice(1,1)
  assert.throws(()=>inspect([r],r,()=>normal,()=>null))
})
