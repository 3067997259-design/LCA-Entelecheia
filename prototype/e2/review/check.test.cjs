'use strict'
const assert=require('node:assert/strict')
const test=require('node:test')
const {assess,reconstruct,auditFacts}=require('./check.cjs')
const {mechanism,without,hand,example}=require('./hand.cjs')
const clone=x=>JSON.parse(JSON.stringify(x))
const mutate=(record,fn)=>{const x=clone(record);fn(x);return x}

for(const market of [false,true]){
  test('manual · an actual route change limits a third party later · '+(market?'lease':'water'),()=>{
    const input=example({market}),original=clone(input)
    const review=assess(input)
    assert.deepEqual(input,original)
    assert.deepEqual(clone(review),review)
    assert.deepEqual(review.firstDifference.map(d=>[d.variant,d.at,d.subject]),[['free',2,'a'],['fixed',2,'a']])
    assert.equal(review.interactions.length,2)
    assert.equal(review.aftereffects.length,1)
    const crossing=review.interactions.find(i=>i.verified)
    assert.deepEqual([crossing.sources[0].subject,crossing.kind,crossing.target],['u',market?'entry':'flow','x'])
    assert.equal(crossing.evidence.version,2)
    const effect=review.aftereffects[0]
    assert.equal(effect.id,crossing.id)
    assert.deepEqual(effect.later.map(d=>[d.at,d.subject,d.via[0].target,d.ordinary.available,d.alternative.available]),
      [[3,'b','y',[],['y']]])
    assert.deepEqual(effect.fixed,[])
    assert.equal(effect.fixedAlso,false)
    assert.deepEqual(auditFacts(input.ordinary).knownStocks,{water:1,units:Number(market),solute:0})
  })
  test('manual · rereading a primary cause supplies no mediated consequence · '+(market?'lease':'water'),()=>{
    const review=assess(example({market,direct:true}))
    assert.ok(review.interactions.length)
    assert.deepEqual(review.aftereffects,[])
  })
}
test('manual · repeated narration, watcher metadata and display changes supply no additional interactions',()=>{
  const t=example().ordinary
  const r=reconstruct(t)
  const rendered=mutate(t,x=>{
    x.book.entities.forEach(e=>e.label='same label')
    x.events.forEach(e=>e.changes.forEach(([,b,a])=>{
      for(const v of [b,a])if(v?.caps)v.label='same label'
    }))
    x.pages=[...r.interactions,...r.interactions,...r.interactions]
    x.events.at(-1).audit.suggestion='do not count'
  })
  assert.deepEqual(reconstruct(rendered),r)
})
test('manual · reject forged evidence, future reads, drifted inquiry, wrong observer and missing work',()=>{
  const t=example().ordinary
  for(const [code,change] of [
    ['before',x=>x.events[0].changes[0][1].v.water++],
    ['balance-water',x=>x.events[0].changes[1][2].v.water++],
    ['read-version',x=>x.events[1].audit.windows[0].reads[1][1]--],
    ['private-read',x=>{
      x.events[1].audit.windows[0].reads.push(['e:b',1])
      x.events[1].reads.push(['e:b',1])
    }],
    ['flow-result',x=>x.events[0].result.amount=0],
    ['window-result',x=>x.events[1].result.code='technical'],
    ['decision-source',x=>x.events[1].actor='b'],
    ['conflict-record',x=>x.events[1].audit.conflicts.push({target:'x'})],
    ['non-matrix-write',x=>x.events[1].changes.push(['note:not-authorized',null,{hidden:true}])],
    ['before',x=>x.events[0].changes.find(([k])=>k==='p:flow:u')[1].remaining++],
    ['appointments',x=>x.events[1].changes=x.events[1].changes.filter(([k])=>k!=='p:window:a')],
    ['appointment-value',x=>x.events[1].changes.find(([k])=>k==='p:release:a')[2].due++],
    ['availability',x=>x.events[1].audit.windows[0].available.push('x')],
    ['visible-input',x=>x.events[1].audit.windows[0].input.unpermitted='marker'],
    ['free-proposal',x=>x.events[1].audit.windows[0].attempt='x'],
    ['ordinal',x=>x.events[1].audit.windows[0].ordinal++],
    ['write-set',x=>x.events[1].changes.shift()],
    ['observation',x=>x.events[1].changes.at(-1)[2].who='b'],
    ['observations',x=>x.events[1].changes.pop()],
    ['decision',x=>x.events[2].id=x.events[0].id],
    ['order',x=>x.events[2].at=1],
    ['missed-process',x=>x.events.pop()],
    ['next-boundary',x=>x.next=null],
    ['window-schedule',x=>x.events[1].audit.windows.push(clone(x.events[1].audit.windows[0]))]
  ])assert.throws(()=>reconstruct(mutate(t,change)),e=>e.code===code,code)
})
test('manual · a co-occupant and unconstrained sharing do not by themselves prove a consequence',()=>{
  const b=mechanism({market:true,abundant:true})
  const t=hand(b,[[1,'u',['x'],'x','used'],[2,'a',['x','y'],'x','used'],[3,'b',['y'],'y','used']],{next:6})
  const {interactions,excluded}=reconstruct(t)
  assert.deepEqual(interactions,[])
  assert.ok(excluded.some(c=>c.reason==='no-constraint-change'))
  assert.ok(excluded.some(c=>c.reason==='co-location-only'))
})
test('manual · reject a second intervention, substituted alone book and altered fixed intention',()=>{
  const t=example()
  assert.throws(()=>assess(mutate(t,x=>x.deleted.book.seed++)),/counterfactual-book/)
  assert.throws(()=>assess(mutate(t,x=>x.alone=x.ordinary)),/solo-book/)
  assert.throws(()=>assess(mutate(t,x=>x.fixed.now++)),/unequal-horizon/)
  assert.throws(()=>assess(mutate(t,x=>x.fixed=x.deleted)),/fixed-control/)
  const drift=hand(t.fixed.book,[[2,'a',['x','y'],'x','used'],[3,'b',['y'],null,'wait']],{fixed:true,next:7})
  assert.throws(()=>assess({...t,fixed:drift}),/fixed-intent/)
  const falseStory=hand(without(t.ordinary.book,['u']),[[2,'a',['x','y'],'y','used'],[3,'b',[],null,'wait']],{next:7})
  assert.throws(()=>assess({...t,deleted:falseStory}),/free-proposal/)
})
