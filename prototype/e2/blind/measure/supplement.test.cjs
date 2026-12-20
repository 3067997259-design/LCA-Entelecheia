'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {measure,measureAll}=require('./read.cjs')
const {World}=require('../../engine.cjs')
const P=require('../../content/paper.cjs'),L=require('../../content/local.cjs')
function capture(w){
  const {book,events,now}=w.save(),{next}=w
  const views=next===now?{}:Object.fromEntries(book.entities.filter(e=>e.caps.includes('person')).map(e=>[e.id,w.view(e.id)]))
  return JSON.parse(JSON.stringify({book,events,now,next,tasks:w.tasks(),views}))
}
const state=(at,entity,field)=>({kind:'state',at,entity,field})
const outcome=(at,subject,ordinal=1)=>({kind:'window',at,subject,ordinal,field:'outcome'})
test('Read module graph contains only the reader, its private helpers and pure ledger',()=>{
  const root=require.cache[require.resolve('./read.cjs')],used=new Set()
  function walk(mod){
    if(used.has(mod.filename))return
    used.add(mod.filename)
    mod.children.forEach(walk)
  }
  walk(root)
  for(const file of used)assert.ok(file===require.resolve('../../review/ledger.cjs')||
    file.startsWith(__dirname+require('node:path').sep)&&!file.endsWith('.test.cjs'),file)
})
test('A14 interrupted steeping rejects the incomplete slice and exactly recovers across stops',()=>{
  const ordinary=new World(P.steep());ordinary.advance(4)
  let x=new World(P.steep())
  x.advance(4,{limit:1})
  const stopped=capture(x)
  assert.deepEqual(measure(stopped,state(0,'cup','solute')),{value:0,seq:[],effect:false})
  assert.throws(()=>measure(stopped,state(1,'cup','solute')),/measure-time/)
  assert.throws(()=>measureAll(stopped,[state(0,'cup','solute'),state(1,'cup','solute')]),/measure-time/)
  while(x.next!==null){
    x=World.restore(x.save())
    x.advance(4,{limit:1})
  }
  assert.deepEqual(capture(x),capture(ordinary))
  const requests=[state(4,'cup','warmth'),state(1,'cup','solute'),state(2,'cup','solute'),state(4,'cup','warmth')]
  const a=measureAll(capture(x),requests)
  assert.deepEqual(a,measureAll(capture(ordinary),requests))
  assert.deepEqual(a.map(r=>r.value),[0,1,2,0])
  a[0].seq.pop()
  assert.deepEqual(a[3].seq,[2,4,6])
})
test('A08 original timeout is technical, with neither a decision of refusal nor another opportunity',()=>{
  const w=new World(L.flowers())
  w.advance(12,{control:new Map([['worker:1',{failure:'timeout'}]])})
  const t=capture(w)
  assert.deepEqual(measure(t,outcome(12,'worker')),{value:'technical',seq:[3],effect:false})
  assert.deepEqual(measure(t,{kind:'link',at:2,relation:'uses',from:'worker',to:'covered'}),
    {value:false,seq:[],effect:false})
  assert.throws(()=>measure(t,outcome(12,'worker',2)),/missing-window/)
})
test('A02/A04 public search reuses its fixed instance and a checked-empty cell has no birth',()=>{
  const book=L.crossing()
  book.cells[0].trigger='action'
  const yes=new World(book)
  const {instance}=yes.search('builder','span','open')
  yes.search('visitor','span','look')
  const saw={kind:'saw',at:0,who:'visitor',mode:'seen',topic:'found',subject:instance}
  const exists={kind:'exists',at:0,entity:instance}
  assert.deepEqual(measureAll(capture(yes),[exists,saw]),[
    {value:true,seq:[2],effect:true},{value:true,seq:[3],effect:false}])
  book.cells[0].variants=[null]
  const no=new World(book)
  no.search('builder','span','open')
  no.search('builder','elsewhere','other')
  assert.deepEqual(measureAll(capture(no),[exists,saw,
    {...saw,who:'builder',topic:'checked-empty',subject:'span'}]),[
    {value:false,seq:[],effect:false},{value:false,seq:[],effect:false},{value:true,seq:[2],effect:false}])
})
test('A12 post-adoption history and the public counterfactual retain the old prefix',()=>{
  const x=new World(L.fishing({interest:6,fatigue:2}))
  x.advance(3)
  const y=World.restore(x.save())
  x.applyGrant(x.grant({op:'adopt-effort',edition:2},'active'))
  x.advance(10);y.advance(10)
  const cut=state(3,'angler','interest')
  assert.deepEqual(measure(capture(x),cut),measure(capture(y),cut))
  const end=state(10,'angler','interest')
  assert.deepEqual([x,y].map(w=>measure(capture(w),end).value),[0,2])
  assert.deepEqual(measure(capture(x),{kind:'action',at:3,id:'active'}),{value:'adopted',seq:[5],effect:false})
})
