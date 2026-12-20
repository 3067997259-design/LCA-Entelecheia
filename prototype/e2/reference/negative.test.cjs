'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {World}=require('../engine.cjs')
const fixture=()=>({format:'book/1',book:'public',branch:'main',start:0,entities:[
  {id:'yard',caps:['place'],v:{}},
  {id:'a',caps:['person'],v:{attention:true}},
  {id:'b',caps:['person'],v:{attention:false}},
  {id:'s',caps:['anchor','surface'],v:{area:6,limit:10}},
  ...['x','y'].map(id=>({id,caps:['portable'],v:{mass:1,area:2}}))
],links:[...['s','a','b'].map(from=>({kind:'at',from,to:'yard'})),...['x','y'].map(from=>({kind:'on',from,to:'s'}))]})
test('No phantom offer, transfer or invented operation',()=>{
  const w=new World(fixture())
  assert.equal(w.do('b',{op:'receive',item:'x'},'absent').status,'blocked')
  const before=w.save()
  assert.equal(w.do('a',{op:'take',item:'x',owner:'a'},'fake').status,'rejected')
  assert.deepEqual(w.save(),before)
  assert.equal(w.do('a',{op:'wish',item:'x'},'magic').status,'rejected')
  assert.deepEqual(w.save(),before)
})
test('Independent premisses, stale local premises, reload, branch and retry',()=>{
  let w=new World(fixture())
  const first=w.bind('a',{op:'take',item:'x'},'first')
  const competitor=w.bind('b',{op:'take',item:'x'},'other')
  w.do('a',{op:'reach',item:'y'},'elsewhere')
  const r=w.dispatch(first)
  assert.equal(r.status,'ok')
  assert.equal(w.dispatch(competitor).code,'stale')
  assert.deepEqual(w.view('b').observations,[])
  assert.deepEqual(w.fork('fork').dispatch(first).status,'rejected')
  const snapshot=w.save()
  w=World.restore(snapshot)
  assert.equal(w.dispatch(first).code,'scope')
  assert.deepEqual(w.do('a',first.action,first.id),r)
  assert.equal(w.do('a',{op:'take',item:'y'},first.id).code,'id-conflict')
  assert.equal(w.links('held','x').length,1)
})
test('Compatibility cannot grant a new effect or fabricate a unit',()=>{
  for(const patch of [{caps:['outside']},{v:{mass:-1,area:1}},{v:{mass:'1g',area:1}},{v:{mass:1,area:2,wish:100}},{script:'open'},{v:{mass:Infinity,area:1}}]){
    const f=fixture()
    Object.assign(f.entities.at(-1),patch)
    assert.throws(()=>new World(f))
  }
})
test('Unknown support cannot be grounded by a floating cycle',()=>{
  const f=fixture()
  f.links=f.links.filter(x=>x.kind!=='on').concat([{kind:'on',from:'x',to:'y'},{kind:'on',from:'y',to:'x'}])
  assert.throws(()=>new World(f))
})
