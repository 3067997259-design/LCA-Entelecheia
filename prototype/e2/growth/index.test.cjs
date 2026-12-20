'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {World}=require('../engine.cjs')
const P=require('../content/paper.cjs'),L=require('../content/local.cjs')
const {publicOptions,choose}=require('../policy/local.cjs')
const {study}=require('../rules/catalog.cjs')
const wins=w=>w.events().flatMap(r=>r.audit?.windows??[])
const check=(w,unit,id)=>w.applyGrant(w.grant({op:'install',unit},id))
function campus(){
  const b=L.crossing()
  const r=b.entities.find(e=>e.id==='walker')
  Object.assign(r.v,{onChange:true,delay:1,cycles:3,period:2})
  b.cells.push({unit:'furnishing',revision:1,source:'bank',trigger:'authorized',variants:[L.variant(L.station('new',24,['display']))]})
  return b
}
test('A04 · a public crossing alone does not grant a live view into private destinations',()=>{
  const b=campus()
  b.entities.find(e=>e.id==='seat').v.advertised=false
  const c=structuredClone(b)
  c.links=c.links.filter(e=>e.from!=='seat')
  c.entities=c.entities.filter(e=>e.id!=='seat')
  const inspect=b=>{
    const w=new World(b)
    assert.equal(check(w,'span','sign').code,'installed')
    w.advance(1)
    const r=wins(w)[0]
    return {observations:w.view('walker'),input:r.input,outcome:r.outcome}
  }
  assert.deepEqual(inspect(b),inspect(c))
  assert.equal(inspect(b).outcome,'wait')
})
test('T · a sleeping need responds to the right route, never to unrelated furniture or reading',()=>{
  const w=new World(campus())
  w.advance(1)
  assert.equal(w.next,null)
  const before=w.save()
  for(let i=0;i<20;i++)w.view('walker')
  assert.deepEqual(w.save(),before)
  assert.equal(check(w,'furnishing','extra').code,'installed')
  assert.equal(w.next,null)
  assert.equal(check(w,'span','span').code,'installed')
  assert.equal(w.next,3)
  w.advance(3)
  assert.deepEqual(wins(w).map(x=>x.outcome),['wait','used'])
  const x=World.restore(w.save())
  w.advance(11)
  x.advance(20,{limit:1})
  x.advance(20)
  assert.deepEqual(x.events(),w.events())
  assert.equal(w.next,null)
})
test('A08 · a technical failure has no made-up refusal or extra opportunity',()=>{
  const w=new World(L.flowers()),b=World.restore(w.save())
  const control=new Map([['worker:1',{failure:'timeout'}]])
  w.advance(12,{control});b.advance(12)
  const project=x=>wins(x).filter(w=>w.subject==='vendor').map(({reads,...r})=>r)
  assert.deepEqual(project(b),project(w))
  assert.equal(wins(w).filter(x=>x.failure==='timeout'&&x.outcome==='technical').length,1)
  assert.equal(wins(w).filter(x=>x.subject==='worker').length,1)
  assert.equal(wins(w).length,wins(b).length)
  assert.equal(w.links('uses','worker').length,0)
  assert.equal(w.next,null)
})
test('A06 · twenty labels give no extra chance; hidden outcomes never enter selection',()=>{
  const rows=[{slot:8,quality:2,distance:1,eligible:true,free:1,open:true},
    {slot:20,quality:4,distance:3,eligible:true,free:2,open:true},
    {slot:2,quality:6,distance:1,eligible:false,free:0,open:true}]
  const extended=rows.slice().reverse().concat(Array.from({length:20},(_,i)=>({...rows[0],title:'wording'+i})))
  const pick=perceived=>choose({self:{interest:1},perceived,entropy:'known'})
  assert.deepEqual(publicOptions(rows),publicOptions(extended))
  assert.deepEqual(pick(extended),pick(rows))
  assert.equal(pick(rows).kind,'use')
  assert.equal(pick([]).kind,'wait')
})
test('A12 · adopting a different effort rule is forward only; unsupported proposals stay out',()=>{
  const setup=L.fishing({interest:6,fatigue:2})
  const x=new World(setup)
  x.advance(3)
  const prefix=x.events()
  const y=World.restore(x.save())
  assert.throws(()=>x.grant({op:'adopt-effort',edition:3},'other'))
  const q=study({cause:'unregistered',quantity:'taste'})
  assert.deepEqual([q.state,q.adopted],['research-only',false])
  assert.deepEqual(prefix,x.events())
  const a=x.grant({op:'adopt-effort',edition:2},'active')
  const b=x.grant({op:'adopt-effort',edition:2},'too-late')
  assert.equal(x.applyGrant(a).code,'adopted')
  assert.equal(x.applyGrant(b).code,'stale')
  x.advance(10)
  y.advance(10)
  assert.equal(x.entity('angler',3).v.interest,4)
  assert.equal(x.entity('angler').v.interest,0)
  assert.equal(y.entity('angler').v.interest,2)
  assert.deepEqual(x.events().slice(0,prefix.length),y.events().slice(0,prefix.length))
  assert.deepEqual(x.events().filter(r=>r.action.op==='window').map(r=>r.audit.edition),[1,2])
})
test('No fake execution for unknown stock, unsupported unit or an unapproved expansion',()=>{
  const b=L.fishing()
  b.entities.find(e=>e.id==='inlet').v.water=null
  const w=new World(b)
  w.advance(12)
  assert.equal(w.entity('inlet').v.water,null)
  assert.equal(w.events().filter(r=>r.result.status==='pending').length>0,true)
  assert.ok(wins(w).every(x=>x.available.length===0))
  const c=L.crossing()
  c.cells[0].variants.push(structuredClone(c.cells[0].variants[0]))
  assert.throws(()=>new World(c))
  c.cells[0].variants=[null]
  assert.throws(()=>new World(c))
  assert.throws(()=>new World({...b,opportunity:'private'}))
})
test('A01 · stable competition and no global effect from renaming or permuting identities',()=>{
  function build(rename){
    const ids=rename?['second','first']:['a','b']
    const b=P.book([P.entity('yard','place'),L.station('s',3,['work']),
      ...ids.map((id,i)=>L.resident(id,i+1,'work',{cycles:1}))],P.at('yard','s',...ids))
    if(rename){b.links.reverse();b.entities.reverse();for(const e of b.entities)e.label='同名'}
    const w=new World(b)
    w.advance(1)
    const choice=w.links('uses')
    assert.equal(choice.length,1)
    return ids.indexOf(choice[0].from)
  }
  assert.equal(build(true),build(false))
})
