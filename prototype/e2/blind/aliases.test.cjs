'use strict'
const test=require('node:test'),a=require('node:assert/strict')
const {exportKnown,known,setup,exact,act}=require('./known.cjs')
const {prepare}=require('./transcript.cjs')
const {compile}=require('./program.cjs')
const {launch}=require('./launch.cjs')
const {gradeSlot}=require('./grading.cjs')
const {support}=require('../content/paper.cjs')
const {identity}=require('../rules/expansion.cjs')
function ready(s){const {raw,parts}=exportKnown(s);return prepare(raw,parts)}
test('同构改名和题号变化不影响可执行字节，自动身份、窗口预期与来源映射一致',()=>{
  const one=known().at(-1),q={kind:'exists',entity:identity(one.setup.cells[0]),at:3}
  one.checks.push(exact('built',q,true),
    exact('intent',{kind:'window',subject:'walker',ordinal:1,field:'attempt',at:2},{perSeed:['seat','seat','seat']}))
  const original=ready([one]),before=original.worlds[0]
  const other=structuredClone(one)
  other.id='changed'
  const old=other.setup.cells[0]
  old.unit='newName'
  other.setup.inputs[0].unit=old.unit
  other.checks[2].query.entity=identity(old)
  const after=ready([other])
  a.deepEqual(original.worlds[0].setup,after.worlds[0].setup)
  a.notEqual(original.digest,after.digest)
  const p=compile(before.setup,17)
  a.doesNotMatch(JSON.stringify(p),/walker|islet|build|seat|crossing|span|newName|expected|notes/)
  const g=gradeSlot(before,original.criteria[0],0,launch(p),launch(p))
  a.equal(g.problem,null)
  a.equal(g.counts.simulated,4)
  a.equal(g.checks[3].actual,'e007')
})
test('S1 同刻外界取用一次共同裁决，不能拆成两次先后取用或让一人重复申请',()=>{
  for(const reverse of [false,true])for(const licensed of [true,false]){
    const parties=['artist','owner'].map(actor=>({actor,id:'try-'+actor}))
    if(reverse)parties.reverse()
    const inputs=[{id:'together',kind:'joint',at:0,item:'board',parties}]
    const item={id:'S1',setup:setup(support({licensed}),0,inputs),
      checks:[exact('contact',{kind:'action',id:'together',at:0},licensed?'shared-contact':'taken')],newEffects:[]}
    const {worlds:[w],criteria:[c]}=ready([item]),p=compile(w.setup,17)
    const first=launch(p),g=gradeSlot(w,c,0,first,launch(p))
    a.equal(g.problem,null)
    a.equal(g.counts.simulated,1)
    a.equal(first.data.trace.events.length,1)
    a.equal(first.data.trace.events[0].changes.some(([k])=>k.startsWith('r:held:')),!licensed)
    parties[0].actor=parties[1].actor
    a.throws(()=>ready([item]))
    item.setup.inputs=['artist','owner'].map(actor=>act(0,'try-'+actor,actor,'take','board'))
    a.throws(()=>ready([item]),/use-simultaneous/)
  }
})
