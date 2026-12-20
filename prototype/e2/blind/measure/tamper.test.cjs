'use strict'
// These are deliberate corruptions of existing evidence, never new books.
const assert=require('node:assert/strict'),test=require('node:test')
const {World}=require('../../engine.cjs'),{crossing}=require('../../content/local.cjs')
const {runSpring}=require('../../reference/run.cjs')
const {open,advanceVisit}=require('../../library/run.cjs')
const {measure}=require('./read.cjs')

function mutate(label,factory,query,edit){
  test(label,t=>{
    const w=factory(),{book,events,now}=w.save()
    const views=Object.fromEntries(book.entities.filter(e=>e.caps.includes('person')).map(e=>[e.id,w.view(e.id)]))
    const trace={book,events,now,next:w.next,tasks:w.tasks(),views}
    const q=typeof query==='function'?query(trace):query
    assert.doesNotThrow(()=>measure(trace,q))
    edit(trace)
    let failure=null
    try{
      const found=measure(trace,q)
      assert.fail('accepted '+JSON.stringify(found))
    }catch(error){failure=error}
    t.diagnostic(failure.message)
    assert.match(failure.message,/review\//)
  })
}
function visit(){
  const w=open()
  advanceVisit(w,5)
  return w
}
function topic(trace,who,row,topic){
  const change=row.changes.find(([, ,o])=>o?.who===who)
  const old=change[0],o=change[2]
  const current=trace.views[who].observations.find(v=>v.ref===o.ref)
  o.topic=current.topic=topic
  change[0]=['o',who,o.ref,o.mode,o.topic,o.subject].join(':')
  row.reads.find(([key])=>key===old)[0]=change[0]
}
mutate('P1 coherent false witness in both library ledger and final view',visit,
  {kind:'saw',at:1,who:'q',mode:'seen',topic:'take',subject:'copy-a'},
  t=>topic(t,'q',t.events[0],'take'))
mutate('P2 coherent false aggregate observation in H01 after dispersal',()=>runSpring().x.w,
  {kind:'saw',at:805,who:'t',mode:'seen',topic:'gathered',subject:'bend'},
  t=>topic(t,'t',t.events.at(-1),'gathered'))
mutate('P3 impossible type for a scored library change',visit,
  {kind:'state',at:5,entity:'copy-a',field:'crease'},
  t=>{t.events.at(-1).changes.find(([k])=>k==='e:copy-a')[2].v.crease='true'})
mutate('P4 A10 derived endpoint conflicts with the committed variant',()=>{
  const w=new World(crossing())
  w.advance(1)
  w.applyGrant(w.grant({op:'install',unit:'span'},'live'))
  return w
},{kind:'distance',at:1,from:'bank',to:'slope'},t=>{
  const r=t.events[0],c=r.changes.find(([k])=>k.startsWith('r:endB:'))
  const key=c[0]
  c[2].to='slope'
  c[0]='r:endB:'+c[2].from+':slope'
  r.reads.find(x=>x[0]===key)[0]=c[0]
})
mutate('P5 a positive delivery receipt cannot stand in for a lost handoff',visit,
  {kind:'link',at:4,relation:'held',from:'copy-a',to:'t'},
  t=>{t.events[3].changes=t.events[3].changes.filter(([k])=>!k.startsWith('r:'))})
mutate('P6 time advanced without its scheduled event',()=>runSpring().x.w,
  {kind:'state',at:790,entity:'bend',field:'units'},
  t=>{t.events=[];t.tasks=[];t.next=null;t.views=Object.fromEntries(Object.keys(t.views).map(k=>[k,{observations:[]}]))})
