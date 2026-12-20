'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const path=require('node:path')
const {gunzipSync}=require('node:zlib')
const {compare}=require('./difference.cjs')
const eq=assert.deepEqual
const read=file=>readFileSync(path.resolve(__dirname,'../../../../evidence/e22/open-2',file))
const raw=JSON.parse(gunzipSync(read('evidence.json.gz')))
const {rows}=JSON.parse(read('cases.json'))
function archived(name,removed){
  const row=rows.find(x=>x.id===name)
  const p=raw[row.review].proofs.find(q=>q.subject===removed)
  return [raw[row.trace],raw[p.deleted],raw[p.fixed]]
}
test('B comparison · input may change without decision or later use',()=>{
  const [x,y]=archived('hydrology-17-none-delete','r2')
  const {first}=compare(x,y)
  eq(first.physical.at,3)
  eq(first.input.at,4)
  eq(first.input.rows[0].key,'r3#1')
  eq(first.feasible,null)
  eq(first.decision,null)
  eq(first.attempt,null)
})
test('B comparison · a common pre-state can have different allocations before a later input changes',()=>{
  const [x,y,z]=archived('scarcity-107-none-ordinary','r2')
  const a=compare(x,y),b=compare(x,z)
  eq(a.first.input.at,4)
  eq(a.first.decision.at,2)
  eq(a.first.outcome.at,2)
  eq(a.first.attempt.at,4)
  eq(b.first.attempt,null)
  eq(b.first.feasible.at,4)
  eq(b.first.uses.at,2)
})
test('B comparison · unchanged trace, unread stock and run identity are different issues',()=>{
  const [x,y,z]=archived('hydrology-17-none-ordinary','channel')
  const same=compare(x,x)
  assert.ok(Object.values(same.first).every(x=>x===null))
  const clone=structuredClone(x)
  clone.book.entities.find(e=>e.id==='basin').v.water++
  const delta=compare(x,clone,{paths:['entity/basin/v/water']})
  eq(delta.reads[0].status,'unread')
  eq(delta.first.physical,null)
  eq(compare(x,y).first.transfer.at,1)
  eq(compare(x,z).first.attempt,null)
  const seed=structuredClone(x);seed.book.seed=43
  assert.throws(()=>compare(x,seed),/seed/)
  assert.throws(()=>compare(x,{...x,now:x.now-1}),/horizon/)
})

test('B layers · changing candidate priority alone cannot add an available action',()=>{
  // Projection unit test only. Both augmented views use the same archived decisions.
  const [origin]=archived('hydrology-17-none-ordinary','channel')
  const build=score=>{
    const run=structuredClone(origin)
    run.choices=run.events.flatMap(e=>(e.audit?.windows??[]).map(w=>({...w,
      at:e.at,seq:e.seq,outcomeSeq:e.seq,code:w.outcome,kind:'station',
      input:{station:w.input,local:null},observations:[],action:null,
      candidates:[{kind:'routine',item:null,action:null,score,reason:'ordinary-activity'}]})))
    return run
  }
  const a=build(1),b=build(2)
  eq(compare(a,b).first.priorities.at,2)
  eq(compare(a,b).first.feasible?.at??null,null)
  eq(compare(a,b).first.decision,null)
  eq(compare(a,origin).first.outcome?.at??null,null)
})

test('B detached audit · eight layers agree on previously archived observations',()=>{
  const {timeline,earliest}=require('./audit.cjs')
  for(const [name,removed] of [['hydrology-17-none-ordinary','channel'],
    ['scarcity-107-none-ordinary','r2'],['hydrology-17-none-delete','r2']]){
    const [a,b,c]=archived(name,removed)
    for(const [x,y] of [[a,b],[a,c],[b,c]]){
      const direct=earliest(timeline(x),timeline(y)),pair=compare(x,y)
      eq(Object.keys(direct).length,8)
      for(const k of Object.keys(direct))eq(direct[k],pair.first[k]?.at??null,name+'-'+removed+'-'+k)
    }
  }
})

test('B witness · the actual membership version must bind the later observation',()=>{
  const {leaseRead}=require('./truth.cjs')
  const [base]=archived('hydrology-17-none-ordinary','channel')
  const witness=leaseRead(base,'r2',3,'r3',4)
  eq(witness.duration,3)
  eq(witness.due,6)
  eq(witness.membershipRead,['g:uses:*:s2',witness.leaseVersion])
  const fake=structuredClone(base)
  const r3=fake.events.flatMap(e=>e.audit?.windows??[]).find(w=>w.subject==='r3')
  r3.reads.find(([k])=>k==='g:uses:*:s2')[1]=0
  assert.throws(()=>leaseRead(fake,'r2',3,'r3',4),/later-version/)
})
