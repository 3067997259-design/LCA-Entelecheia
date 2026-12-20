'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fixture=require('./fixture.json')
const {audit}=require('./check.cjs')
const {run,advanceVisit,open,restore,attempt}=require('./run.cjs')
const {Pages,Desk,identity,lookup,physical}=require('./projection.cjs')

let result,comparisons
for(const id of ['E01','E02','E03','E05','E06','E09']){
  test('E2.1 · library · '+id+' compared with the frozen W1 semantic fields',()=>{
    result??=run()
    comparisons??=audit(result)
    const checks=comparisons.filter(row=>row.case===id)
    assert.ok(checks.length)
    assert.deepEqual(checks.filter(c=>!c.match),[])
  })
}

test('W1 · membership, indexing and old history stay local to the book',()=>{
  const w=open()
  const saved=structuredClone(w.save())
  assert.equal(lookup(w,'slot-1').id,'copy-a')
  assert.throws(()=>lookup(w,'slot-1',{at:1}))
  assert.throws(()=>lookup(w,'slot-2',{indexed:1}))
  assert.throws(()=>lookup(w,'slot-2',{sources:['fiction']}))
  assert.equal(identity(w,{id:'copy-a',scope:w.scope},{id:'copy-b',scope:{...w.scope,book:'wrong'}}),'unknown')
  assert.deepEqual(w.save(),saved)
})

test('W1 · no witness without attention, no later knowledge through an early view',()=>{
  const w=open({inattentive:'t'})
  const pages=new Pages(w)
  advanceVisit(w,1)
  assert.throws(()=>pages.packet(1,'t'),/witness/)
  assert.throws(()=>pages.packet(2,'public'))
  assert.throws(()=>pages.packet(1,'reader'))
  const view=pages.packet(1,'q')
  assert.equal(view.snapshot.copy.holder,null)
  assert.equal(view.snapshot.visible.includes('q'),false)
  assert.ok(!JSON.stringify(view).includes('receive'))
  assert.equal(view.exportPreview.enabled,false)
  assert.throws(()=>{view.snapshot.copy.crease=true})
  assert.deepEqual(pages.personal('t',1).observations,[])
})

test('W1 · presentation edits never become observations or precede their source',()=>{
  const w=open()
  advanceVisit(w,4)
  const p=new Pages(w)
  const fix=fixture.correction
  assert.throws(()=>p.correct('editor',fix))
  w.advance(5)
  attempt(w,5)
  w.advance(6)
  const before=structuredClone(w.save())
  const first=p.personal('q',6)
  assert.throws(()=>p.correct('q',fix))
  assert.throws(()=>p.correct('editor',{...fix,item:'copy-b'}))
  assert.throws(()=>p.correct('editor',{...fix,at:2}))
  assert.throws(()=>p.correct('editor',{...fix,value:'outside'}))
  p.correct('editor',fix)
  p.correct('editor',fix)
  assert.throws(()=>p.correct('editor',{...fix,value:'浅棕'}))
  assert.equal(p.packet(3,'public',{asOf:5}).snapshot.color.status,'unknown')
  assert.equal(p.packet(3,'public',{asOf:6}).snapshot.revision,2)
  assert.throws(()=>p.packet(3,'public',{asOf:2}))
  assert.throws(()=>p.packet(3,'public',{asOf:7}))
  assert.deepEqual(p.personal('q',6),first)
  assert.deepEqual(w.save(),before)
})

test('W1 · receipt ledger rejects wrong source, order or branch, retains original page after restart',()=>{
  const w=open()
  advanceVisit(w,4)
  const pages=new Pages(w)
  const packet=pages.packet(2,'q')
  const next=pages.packet(3,'q')
  const log=new Desk(pages)
  const saved=structuredClone(w.save())
  assert.throws(()=>log.submit('one',structuredClone(packet)))
  assert.throws(()=>log.submit('bad',pages.personal('q',2)))
  log.submit('one',packet)
  log.submit('one',packet)
  assert.throws(()=>log.submit('one',next))
  log.submit('two',next)
  assert.throws(()=>log.finish('one',next.snapshot.id))
  assert.throws(()=>log.finish('missing',packet.snapshot.id))
  const records=log.save()
  const forged=structuredClone(records)
  forged[0].id='rewritten'
  assert.throws(()=>Desk.restore(pages,forged))
  const alien=open({branch:'alternate'})
  advanceVisit(alien,4)
  const other=new Pages(alien)
  assert.throws(()=>Desk.restore(other,records))
  assert.throws(()=>log.submit('elsewhere',other.packet(2,'q')))
  const resumed=Desk.restore(pages,JSON.parse(JSON.stringify(records)))
  assert.equal(resumed.finish('two',next.snapshot.id),'candidate')
  assert.equal(resumed.finish('one',packet.snapshot.id),'candidate')
  assert.equal(resumed.finish('one',packet.snapshot.id),'candidate')
  assert.equal(resumed.save().length,4)
  assert.deepEqual(w.save(),saved)
})

test('W1 · two display edits recorded on the same day survive a cold restoration with separate origins',()=>{
  const w=open()
  advanceVisit(w,5)
  w.advance(6)
  const p=new Pages(w,'isolated-no-replay')
  const desk=new Desk(p)
  p.correct('editor',frozenCorrection())
  const first=p.packet(3,'q',{asOf:6})
  desk.submit('first',first)
  p.correct('editor',{...frozenCorrection(),source:'second-source',value:'浅棕'})
  const second=p.packet(3,'q',{asOf:6})
  desk.submit('second',second)
  assert.throws(()=>desk.submit('too-old',first))
  assert.throws(()=>p.packet(3,'q',{asOf:5,revision:2}))
  assert.throws(()=>p.packet(3,'q',{asOf:6,revision:4}))
  const checkpoint=JSON.parse(JSON.stringify({edits:p.saveCorrections(),orders:desk.save()}))
  assert.ok(!JSON.stringify(checkpoint).includes('isolated-no-replay'))
  const restored=Pages.restoreCorrections(restore(w),checkpoint.edits)
  assert.deepEqual(restored.packet(3,'q',{asOf:6,revision:2}),first)
  assert.deepEqual(restored.packet(3,'q',{asOf:6,revision:3}),second)
  assert.equal(Object.hasOwn(restored.personal('q',6),'privateNote'),false)
  const resumed=Desk.restore(restored,checkpoint.orders)
  assert.equal(resumed.finish('second',second.snapshot.id),'candidate')
  assert.equal(resumed.finish('first',first.snapshot.id),'archived')
  function frozenCorrection(){return structuredClone(fixture.correction)}
})

test('W1 · same attributes do not permit the other copy to be received; receipt idempotence after every serialization',()=>{
  let w=open()
  for(let step=1;step<=4;step++){
    w.advance(step)
    const accepted=attempt(w,step)
    const events=w.events()
    const observed=['q','t'].map(who=>w.view(who,step).observations)
    const current=physical(w,'copy-a',step)
    w=restore(w)
    assert.deepEqual(attempt(w,step),accepted)
    assert.deepEqual(w.events(),events)
    assert.deepEqual(['q','t'].map(who=>w.view(who,step).observations),observed)
    assert.deepEqual(physical(w,'copy-a',step),current)
    assert.equal(physical(w,'copy-b',step).location,'slot-2')
  }
})

test('W1 · catalog ownership alone does not establish a person who can receive a return',()=>{
  const w=open()
  advanceVisit(w,2)
  const before=physical(w,'copy-a')
  const outcome=w.do('q',{op:'giveBack',item:'copy-a'},'no-clerk')
  assert.ok(['blocked','rejected','pending'].includes(outcome.status))
  assert.deepEqual(physical(w,'copy-a'),before)
  assert.equal(w.links('held','copy-a','hall',w.now).length,0)
})

test('W1 checker · replay acceptance is not taken from the producer',()=>{
  result??=run()
  for(const [id,perturb] of Object.entries({
    E01:r=>{r.cases.E01.after['copy-a'].folded=false},
    E02:r=>{r.cases.E02.states[2].holder='t'},
    E03:r=>{r.cases.E03.old.copy.crease=true},
    E05:r=>{r.cases.E05.outcomes[3].status='absent'},
    E06:r=>{r.cases.E06.cuts[0].recipientHashes[0]='leak'},
    E09:r=>{r.cases.E09.late.world=[]}
  })){
    const r=structuredClone(result)
    perturb(r)
    assert.ok(audit(r).some(c=>c.case===id&&!c.match),id)
  }
})
