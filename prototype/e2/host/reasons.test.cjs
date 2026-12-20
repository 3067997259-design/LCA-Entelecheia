'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {reading,introductions}=require('./reasons.cjs')
const {depart,stimuli,travel}=require('../../e13/people/day-fixture.cjs')
const {Study}=require('../../e13/people/study.cjs')
const {Mail}=require('../../e13/people/mail.cjs')
const {input}=require('../../e13/people/fixture.cjs')
const topic='reading',scope={book:'daily',branch:'main'}
const binding={...scope,who:'keeper',at:100,topic}
function statement(from,id){return {...scope,id,topic,from,to:'keeper',at:1,read:2,
  stage:'read',access:'direct',kind:'interest',basis:'message'}}
test('A03 · a hundred days, guesses and repeated compression do not raise the basis, rank or public count',()=>{
  const notices=[1,2,3,4,5].map(n=>({...scope,id:'public-'+n,topic,from:'board',access:'public',basis:'notice',kind:'opening',at:n}))
  const guesses=Array.from({length:10},(_,i)=>({...statement('visitor','guess-'+i),kind:'guess',at:10+i,read:11+i}))
  const expected=reading(notices,{...binding,publicOnly:true})
  const rows=JSON.parse(JSON.stringify(notices.concat(guesses,guesses)))
  for(const data of [rows,rows.reverse(),rows.slice(0,20).concat(notices)]) {
    assert.deepEqual(reading(data,{...binding,publicOnly:true}),expected)
    const person=reading(data,{...binding,who:'bystander'})
    assert.deepEqual(person,reading(notices,{...binding,who:'bystander'}))
    const own=reading(data,binding)
    assert.ok(own.materials.every(x=>x.basis==='statement'&&x.kind==='guess'))
    assert.deepEqual(introductions(own,{motivated:true}),[])
  }
  assert.equal(expected.materials.length,4)
})
test('A07 · independent statements may justify considering introductions but cannot make anyone go',()=>{
  const a=statement('a','one'),b=statement('b','two')
  const propose=(rows,options={})=>introductions(reading(rows,binding),{motivated:true,...options})
  const [idea]=propose([a,b])
  assert.deepEqual(idea.to,['a','b'])
  assert.deepEqual(propose([a,b],{motivated:false}),[])
  for(const patch of [{retired:true},{to:'other'},{read:101},{stage:'delivered'},{branch:'different'},{kind:'decline'}]){
    assert.deepEqual(propose([a,{...b,...patch}]),[])
  }
  assert.deepEqual(propose([a,a,{...a,id:'repeat'}]),[])
  const mail=new Mail(scope)
  mail.meet('q','t','friendship')
  input(mail,'q','t','interest-offer','invite')
  input(mail,'t','q','reply','decline',{reply:'interest-offer'})
  assert.deepEqual(mail.truth(),[])
  assert.deepEqual(propose([a,b],{answered:['b']}),[])
  assert.deepEqual(Mail.restore(mail.snapshot()).truth(),[])
})
test('A15 · two actual arrivals, a missed visit and lost evidence leave three different findings',async()=>{
  const {origin}=await depart('returned','11',{appointment:true})
  const run=(book,arrivals)=>travel(book,stimuli('answered',{arrivals}),100,'restart').review()
  const met=run(origin,['q','t']),missed=run(origin,['t'])
  const s=Study.restore(origin)
  const proof=s.mail.history().find(e=>e.data?.act==='accept')
  s.mail.prove(proof.address,'withdrawn',2)
  const no=run(s.snapshot(),[])
  assert.deepEqual([met,missed,no].map(x=>x.appointments),['met','not-met','none'])
  for(const x of [met,missed,no])assert.deepEqual(x.reunions,[])
})
