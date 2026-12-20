'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {openRead}=require('./read.cjs')
const vectors=require('../../../contracts/v1/vectors.json')
test('J1 · H01 / H05 / delivered-unread single consumer and observer cutoffs',async()=>{
  for(const [variant,name] of Object.entries({H01:'context-ok',H05:'draft-unseen',unread:'delivery-unread'})){
    const h=await openRead({book:'spring',variant,subject:'t'})
    const before=h.position()
    assert.deepEqual(h.read(796),vectors.find(v=>v.id===name).expected.data)
    assert.deepEqual(h.read(794).observations,[])
    const late=h.read(805)
    assert.equal(late.observations.at(-1).topic,'dispersed')
    assert.equal(late.observations.at(-1).mode,'seen')
    assert.doesNotMatch(JSON.stringify(late),/bag|collected|boat|pilot|hull|single/)
    h.read(805).observations.splice(0)
    assert.deepEqual(late,h.read(805))
    assert.deepEqual(h.position(),before)
    const other=await openRead({book:'spring',variant,subject:'q'})
    assert.deepEqual(other.read(792).observations,vectors.find(v=>v.id==='page-ok').expected.data.facts)
    assert.equal(other.read(794).observations.at(-1).topic,'collected')
  }
})
test('J1 · current actor bound separately to each contact, C1–4 physical and epistemic differences',async()=>{
  for(const variant of ['lend','refuse']){
    const forPeer=peer=>openRead({book:'shop',variant,subject:'q',peer})
    const t=await forPeer('t'),w=await forPeer('w')
    const before=t.position()
    assert.deepEqual(t.read('C4').wet,variant==='lend'?[1,2]:[2,2])
    assert.equal(t.read('C1').actions.some(x=>x.result==='overload'),variant==='lend')
    assert.equal(t.read('C1').recent.reason,'checked')
    assert.equal(w.read('C2').incoming,null)
    assert.equal(t.read('C2').dialogue.some(m=>m.topic==='浅蓝色'),true)
    assert.equal(w.read('C3').incoming.confidence,'statement-only')
    assert.equal(t.read('C4').incoming.speaker,'t')
    for(const step of ['C1','C2','C3','C4']){
      assert.doesNotMatch(JSON.stringify(w.read(step)),/浅蓝色|贝壳|河边/)
      assert.doesNotMatch(JSON.stringify(t.read(step)),/店主应该|借物猜测/)
      assert.deepEqual(t.read(step).wet,w.read(step).wet)
    }
    assert.deepEqual(t.position(),before)
    assert.throws(()=>t.read('C5'))
    await assert.rejects(openRead({book:'shop',variant,subject:'t',peer:'w'}))
  }
})
