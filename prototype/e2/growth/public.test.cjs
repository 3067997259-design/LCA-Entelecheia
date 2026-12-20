'use strict'
const {World}=require('../engine.cjs')
const {station,resident,flowers,fishing,crossing}=require('../content/local.cjs')
const P=require('../content/paper.cjs')
const assert=require('node:assert/strict'),test=require('node:test')
const windows=w=>w.events().flatMap(r=>r.audit?.windows??[])
const add=(w,unit='span',id='ink',until=w.now)=>w.grant({op:'install',unit},id,until)
test('A10 · the same suggestion, a real grant, a stale scope and expired approval',()=>{
  const w=new World(crossing()),fork=w.fork('other')
  assert.equal(w.distance('bank','islet'),7)
  const original=w.save()
  const text={op:'install',unit:'span'}
  assert.equal(w.do('builder',text,'suggest').status,'rejected')
  assert.equal(w.applyGrant({...text,id:'ink'}).status,'rejected')
  assert.deepEqual(w.save(),original)
  const g=add(w),stale=World.restore(w.save())
  assert.equal(fork.applyGrant(g).status,'rejected')
  assert.equal(stale.applyGrant(g).status,'rejected')
  w.advance(1)
  assert.equal(w.applyGrant(g).code,'expired')
  const granted=add(w,'span','live')
  const result=w.applyGrant(granted)
  assert.equal(result.code,'installed')
  assert.deepEqual(w.applyGrant(granted),result)
  assert.equal(w.distance('bank','islet'),2)
  assert.equal(w.distance('bank','islet',0),7)
  const restored=World.restore(w.save())
  assert.deepEqual(restored.applyGrant(add(restored,'span','live')),result)
  assert.equal(restored.head,w.head)
  for(const x of [w,fork,restored]){
    x.advance(2)
    const win=windows(x)[0]
    assert.equal(win.outcome,x===fork?'wait':'used')
    assert.equal(x.links('at','walker')[0].to,x===fork?'bank':'islet')
  }
  const detached=new World(crossing({route:false}))
  detached.applyGrant(add(detached))
  assert.equal(detached.distance('bank','islet'),7)
  detached.advance(2)
  assert.equal(windows(detached)[0].outcome,'wait')
})
test('A02, A04, A16 · visit after a real search, one objective expansion with no search purpose',()=>{
  const b=crossing()
  b.cells[0].trigger='action'
  const x=new World(b),y=new World(b)
  const before=x.save()
  for(let i=0;i<10;i++){
    x.view('builder')
    x.distance('bank','islet')
    assert.equal(x.do('builder',{op:'guess',item:'span'},'guess').status,'rejected')
  }
  assert.deepEqual(x.save(),before)
  for(const [w,who,other] of [[x,'builder','visitor'],[y,'visitor','builder']]){
    assert.equal(w.search(who,'span','open').code,'found')
    assert.equal(w.view(other).observations.length,0)
    assert.equal(w.search(other,'span','look').code,'found')
    assert.equal(w.view(other).observations.length,1)
    const generated=w.events().flatMap(r=>r.changes).filter(([k])=>k.startsWith('e:'))
    assert.equal(generated.length,1)
    assert.equal(w.distance('bank','islet'),2)
    assert.equal(w.events()[0].audit.input.unit,'span')
    assert.doesNotMatch(JSON.stringify(w.events()[0].audit.input),/visitor|builder|purpose|wish|role|interest/)
  }
  assert.deepEqual(x.events()[0].audit,y.events()[0].audit)
  assert.equal(x.events()[0].result.instance,y.events()[0].result.instance)
  const empty=crossing()
  Object.assign(empty.cells[0],{trigger:'action',variants:[null]})
  const no=new World(empty),yes=new World(b)
  assert.deepEqual(no.view('builder'),yes.view('builder'))
  assert.equal(no.search('builder','span','open').code,'checked-empty')
  assert.equal(no.search('builder','elsewhere','other').code,'unavailable')
  assert.equal(no.distance('bank','islet'),7)
})
test('A05 · a public business can open to an empty yard, subject to consent and supply',()=>{
  for(const input of [{consent:true},{consent:false},{units:0}]){
    const w=new World(flowers(input))
    const b=flowers(input)
    b.entities=b.entities.filter(e=>e.id!=='worker')
    b.links=b.links.filter(e=>e.from!=='worker')
    const other=new World(b)
    w.advance(2);other.advance(2)
    assert.deepEqual(windows(w)[0],windows(other)[0])
    const allowed=input.consent!==false&&input.units!==0
    assert.equal(w.links('uses','vendor').length,Number(allowed))
    assert.equal(w.links('uses','worker').length,Number(!allowed))
    w.advance(12)
    assert.equal(w.next,null)
    assert.equal(w.entity('vendor').v.units,input.units??3)
  }
})
test('Physical dependence opens a place, fatigue changes the decision to return, history survives',()=>{
  for(const fatigue of [0,5]){
    const w=new World(fishing({fatigue}))
    assert.equal(w.next,1)
    w.advance(1)
    assert.equal(w.next,2)
    w.advance(2)
    assert.equal(w.events().filter(r=>r.action.op==='emerge').length,1)
    const x=World.restore(w.save())
    x.advance(12)
    assert.deepEqual(windows(x).map(a=>a.outcome),['used',fatigue?'wait':'used'])
    assert.equal(x.next,null)
    assert.equal(x.links('uses').length,0)
    assert.equal(x.links('uses','angler',null,3).length,1)
    assert.equal(x.view('other').observations.length,0)
  }
  const w=new World(fishing({wet:false}))
  w.advance(12)
  assert.equal(w.events().some(r=>r.action.op==='emerge'),false)
  assert.deepEqual(windows(w).map(x=>x.outcome),['wait','wait'])
  assert.equal(w.next,null)
})
test('Reject malformed or unlicensed change, including private objective and zero-length loops',()=>{
  for(const mutate of [
    b=>b.entities.find(e=>e.id==='angler').v.duration=0,
    b=>b.entities.find(e=>e.id==='angler').v.period=1,
    b=>b.cells[0].variants[0].v.services=['outside'],
    b=>b.cells[0].variants[0].v.services=['angling','angling'],
    b=>b.cells[0].variants[0].v.capacity='many',
    b=>b.cells[0].source='angler',
    b=>b.cells[0].depends='angler',
    b=>b.cells[0].when='wants',
    b=>b.cells[0].variants[0].children=[b.cells[0]],
    b=>b.cells[0].variants[0].whenLabel='angler',
    b=>b.cells[0].variants[0].run='script',
    b=>b.policy='all',
    b=>b.rules={endpoint:'outside'},
    b=>b.entities[0].v.file='untrusted',
    b=>b.entities.find(e=>e.id==='current').v.condition='private',
    b=>b.links.push(P.link('uses','angler','inlet'))
  ]){
    const b=fishing();mutate(b)
    assert.throws(()=>new World(b))
  }
})
test('A06 · the public filter is bounded and a legal personal choice can go beyond it',()=>{
  const b=P.book([P.entity('yard','place'),resident('a',99,'work',{cycles:1}),...
    [1,2,3,4].map(i=>station('p'+i,i,['work'],{quality:i}))],P.at('yard','a','p1','p2','p3','p4'))
  const w=new World(b)
  w.advance(1)
  const win=windows(w)[0]
  assert.equal(win.public.length,2)
  assert.ok(!win.public.includes(win.attempt))
  assert.equal(win.attempt,'p4')
  assert.equal(w.links('uses','a')[0].to,'p4')
})
