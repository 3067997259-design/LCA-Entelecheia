'use strict'
// Extra public diagnostics. Fixed controls are always genuine applications
// from the corresponding joint run. Nothing here is read by the live actor.
const fs=require('node:fs')
const assert=require('node:assert/strict')
const {isDeepStrictEqual:equal}=require('node:util')
const {sha,source}=require('./pre.cjs')
const {run}=require('./runtime.cjs')
const {verify}=require('./verify.cjs')
const {variant:originalD}=require('./variants-d.cjs')
const {variant:originalE}=require('./variants-e.cjs')
const {observe}=require('./lifecycle-e.cjs')
const {replay}=require('../../review/ledger.cjs')
const read=file=>fs.readFileSync(require.resolve('./'+file))
const plan=require('./review-plan.json')
const lock=sha(read('review-plan.json'))
assert.equal(lock,'c1c8d92b6ba5a72b0b6b49b55d0275b9e01a2257f28518ac73aba9529779b46f')
const digest=x=>sha(JSON.stringify(x))
const cuts=s=>Array.from({length:s.until-s.start+1},(_,i)=>s.start+i)
function multiple(s) {
  function twin(id,to) {
    const obj=structuredClone(s.entities.find(e=>e.id===id))
    obj.id=to
    s.entities.push(obj)
    return obj
  }
  twin('i1','i7').v.water=2
  twin('n2','n7')
  s.links.push({kind:'owner',from:'i7',to:'r1'},{kind:'on',from:'i7',to:'f1'},
    {kind:'inlet',from:'n7',to:'i7'},{kind:'outlet',from:'n7',to:'m2'})
}
function makeD(name) {
  const {setup:s,options}=originalD(({'unseen':'withheld','masked-limit':'hidden-limit',
    'private-owner':'decline','answer-fault':'answer-fault'})[name]??'active')
  if(name.startsWith('two-')){
    multiple(s)
    s.until=({'two-in-use':8,'two-partially-cleared':10,'two-empty':11})[name]
  }
  for(const [word,kind] of [['standing','permit'],['requested','requested']])
    if(name.includes(word))s.links.push({kind,from:'f2',to:'r1'})
  if(name==='hidden-contents'){
    s.links=s.links.filter(x=>x.kind!=='on')
    s.entities.push({id:'cover',caps:['material'],v:{opened:false}})
    s.links.push({kind:'at',from:'cover',to:'p1'},{kind:'inside',from:'i1',to:'cover'})
  }
  return {setup:s,options:{...options,restart:cuts(s)}}
}
function makeE({period,initial},arm,requests) {
  const {setup,options}=originalE(arm,requests)
  for(const e of setup.entities){
    if(e.id==='n3')e.v.period=period
    if(e.id==='m2')e.v.water=initial
  }
  return {setup,options}
}
function checks(result){
  const checks=result.checks=[]
  return (id,expected,actual)=>checks.push({id,expected,actual,pass:equal(expected,actual)})
}
function dEvidence(t,r,anchor) {
  const check=checks(r)
  const ledger=replay(t)
  const name=r.name
  const occupied=ledger.links('on',null,'f2').map(x=>x.from).sort()
  const permitted=ledger.first('permit','f2')
  const grant=t.obligations.filter(o=>o.item==='f2')
  const phase=grant[0]?.phase??null
  const responses=t.events.filter(e=>e.action.op==='answer')
  r.actual={occupied,permitted,phase,grants:grant,responses:responses.map(e=>[e.at,e.result.code]),
    last:t.checkpoints.at(-1).after.obligations}
  check('restarts',t.now+1,t.checkpoints.length)
  check('round-trip',true,t.checkpoints.every(x=>equal(x.before,x.after)))
  check('no replacement or new window',true,t.choices.every(c=>c.mode==='free')&&
    new Set(t.choices.map(c=>c.subject+'#'+c.ordinal)).size===t.choices.length)
  if(name.startsWith('two-')){
    check('actual count',({'two-in-use':2,'two-partially-cleared':1,'two-empty':0})[name],occupied.length)
    check('unique grant',1,grant.length)
    check('permission remains until a real return','r1',permitted)
    check('both placements are actual',2,grant[0]?.occupied.length)
    check('balanced releases',2-occupied.length,grant[0]?.released.length)
    check('observed phase',occupied.length?'in-use':'clear',phase)
    check('not returned yet',null,grant[0]?.returned)
    check('root still owes the owner',['f2'],t.goals.find(g=>g.who==='r1'&&g.kind==='routine').responsibilities)
  }
  if(name.includes('standing')){
    check('no new debt',0,grant.length)
    check('standing permission kept','r1',permitted)
  }
  if(name.includes('requested')){
    check('existing request is answered only once',['lent'],responses.map(x=>x.result.code))
    check('request resolved',null,ledger.first('requested','f2'))
    if(!name.includes('standing'))check('genuine grant creates a debt',1,grant.length)
  }
  const reader=t.choices.filter(c=>c.subject==='r1')
  if(name==='unseen'||name==='hidden-contents'){
    check('no moisture leak',false,reader.some(c=>c.observations.some(o=>o.topic==='moisture')))
    check('no offscreen goal',0,t.goals.filter(g=>g.kind==='care').length)
    check('no offscreen physical response',0,reader.filter(c=>c.kind==='physical').length)
  }
  if(name==='masked-limit'||name==='private-owner'){
    const barrier=name==='masked-limit'?t.events.find(e=>e.result.code==='overload'):responses[0]
    const early=a=>a.choices.filter(c=>c.subject==='r1'&&c.seq<barrier.seq).map(c=>
      ({at:c.at,ordinal:c.ordinal,input:c.input,candidates:c.candidates,attempt:c.attempt,action:c.action}))
    check('identical prior personal decisions',digest(early(anchor)),digest(early(t)))
    check('barrier',name==='masked-limit'?'overload':'refused',barrier.result.code)
    check('single request',1,t.events.filter(e=>e.action.op==='borrow').length)
  }
  if(name==='answer-fault'){
    check('fault retained',1,t.technical)
    check('neither refusal nor approval',0,responses.length)
    check('request remains','r1',ledger.first('requested','f2'))
    check('no debt',0,grant.length)
  }
}
// Evaluate actual later writes, independently of lifecycle-e's classification.
// A single trace can show eligibility. An attribution always needs both cuts.
function usedRows(t) {
  const settled=replay(t)
  const stations=t.events.filter(e=>e.action.op==='emerge'&&e.result.code==='found')
  assert.ok(stations.length<=1)
  const birth=stations[0]
  const id=birth?.result.instance
  const end=t.events.findLast(e=>e.action.op==='release'&&e.action.subject==='r1')
  assert.ok(end)
  const rows=t.choices.filter(x=>x.subject==='r3').map(c=>{
    const evt=t.events.find(e=>e.seq===c.seq)
    const gained=evt.changes.filter(([k,b,v])=>k.startsWith('r:uses:r3:')&&!b&&v)
    assert.equal(gained.length,c.outcome==='used'?1:0)
    return {ordinal:c.ordinal,at:c.at,held:gained[0]?.[2].to??null,attempt:c.attempt,outcome:c.outcome}
  })
  const legacy=rows.filter(x=>x.at>end.at&&x.held&&x.held===id).map(c=>c.at)
  return {birth:birth?.at??null,exit:end.at,water:settled.entity('m2').v.water,legacy,rows}
}
function contrast(byArm) {
  const full=byArm.get('joint').ledger
  const changes={}
  for(const cause of ['a','b']){
    const free=byArm.get('without-'+cause).ledger
    const fixed=byArm.get('fixed-without-'+cause).ledger
    const changed=[],blocked=[]
    for(const actual of full.rows.filter(x=>full.legacy.includes(x.at))){
      const sibling=c=>c.at===actual.at&&c.ordinal===actual.ordinal
      const a=free.rows.find(sibling)
      const b=fixed.rows.find(sibling)
      if(a&&a.at>free.exit&&a.held&&a.held!==actual.held)changed.push(a.at)
      if(b&&b.at>fixed.exit&&b.attempt===actual.attempt&&b.held===null&&b.outcome==='blocked')blocked.push(b.at)
    }
    changes[cause]={changed,blocked,necessary:changed.length>0&&equal(changed,blocked)&&equal(changed,full.legacy)}
  }
  return {changes,both:changes.a.necessary&&changes.b.necessary}
}
function eEvidence(t,r,full,point){
  const check=checks(r)
  const {initial,period}=point
  r.ledger=usedRows(t)
  if(r.name.startsWith('fixed-'))check('unchanged original requests',full.requests,digest(t.requests))
  const newSpace=observe(t)
  const {contact,classification,siteUses,legacyUses}=newSpace
  r.diagnostic={contact:contact?.at??null,classification,siteUses,legacyUses}
  const joint=r.name==='joint'
  check('actual stock balance',initial+(r.name.endsWith('-a')?0:2)+(r.name.endsWith('-b')?0:1),r.ledger.water)
  check('first physical contact',joint?Math.max(7,period):null,r.diagnostic.contact)
  check('appeared at a real write',r.ledger.birth,newSpace.space.birth?.at??null)
  check('separate later use count',r.ledger.legacy,legacyUses)
  check('real ending',12,newSpace.lifecycle.end.at)
  check('retired',0,newSpace.lifecycle.laterAttempts+newSpace.lifecycle.subscriptions)
  if(joint){
    check('eligible only after a real contact',initial<=1,classification==='post-exit-effect')
    check('post-exit independent uses',[14,17],r.ledger.legacy)
    check('source A physically present',2,newSpace.contribution.reduce((n,q)=>n+q.amount,0))
    check('source B physically present',1,newSpace.independent.reduce((n,q)=>n+q.amount,0))
  }
}
function followup(batch){
  assert.ok(['D','E'].includes(batch))
  assert.equal(source(batch).lock,plan.plan)
  const rows=[],pairs=[]
  const hashes=Object.fromEntries(['senses.cjs','audit-views.cjs','verify.cjs','lifecycle-e.cjs','review-cases.cjs']
    .map(f=>[f,sha(read(f))]))
  const anchors=new Map()
  if(batch==='D'){
    const {gunzipSync}=require('node:zlib')
    const raw=gunzipSync(read('../../../../evidence/e22-extension/D/1/records.jsonl.gz'))
    for(const line of raw.toString().trimEnd().split('\n')){
      const entry=JSON.parse(line)
      if(entry.name==='active')anchors.set(entry.seed,entry.trace)
    }
  }
  for(const seed of plan.seeds){
    for(const point of (batch==='D'?[{}]:plan.E.points)){
      const byArm=new Map()
      let requests
      for(const name of (batch==='D'?plan.D.variants:plan.E.arms)){
        const r={batch,seed,...point,name}
        rows.push(r)
        byArm.set(name,r)
        try{
          const {setup,options}=batch==='D'?makeD(name):makeE(point,name,requests)
          r.input=digest({setup,seed,options})
          const t=run(setup,seed,options)
          r.trace=digest(t)
          r.requests=digest(t.requests)
          if(name==='joint')requests=t.requests
          r.events=t.events.length
          r.windows=t.choices.length
          r.cuts=t.checkpoints.length
          r.technical=t.technical
          if(batch==='D')dEvidence(t,r,anchors.get(seed))
          r.proof=verify(setup,seed,t,options)
          if(batch==='E')eEvidence(t,r,byArm.get('joint'),point)
        }catch(e){r.error=String(e.message)}
        r.pass=!r.error&&!!r.checks?.length&&r.checks.every(c=>c.pass)
      }
      if(batch==='E'){
        const pair={seed,...point}
        pairs.push(pair)
        try{
          pair.actual=contrast(byArm)
          const check=checks(pair)
          check('A needed for later use',point.initial<=1,pair.actual.changes.a.necessary)
          check('B needed for later use',point.initial===0,pair.actual.changes.b.necessary)
          check('combined effect',point.initial===0,pair.actual.both)
          pair.pass=pair.checks.every(c=>c.pass)
        }catch(e){pair.error=String(e.message);pair.pass=false}
      }
    }
  }
  assert.equal(rows.length,plan[batch].slots)
  const count=k=>rows.reduce((n,r)=>n+(r[k]??0),0)
  const failed=rows.filter(r=>!r.pass).map(r=>({seed:r.seed,name:r.name,period:r.period,initial:r.initial,
    error:r.error,failed:r.checks?.filter(x=>!x.pass).map(x=>x.id)}))
  const failPairs=pairs.filter(x=>!x.pass).length
  return {batch,lock,hashes,stats:{total:rows.length,failed:failed.length,pairs:pairs.length,failPairs,
    windows:count('windows'),events:count('events'),cuts:count('cuts'),technical:count('technical')},failed,pairs,rows}
}
if(require.main===module){
  const result=followup(process.argv[2])
  console.log(JSON.stringify(result,null,2))
  process.exitCode=result.stats.failed||result.stats.failPairs?1:0
}
module.exports={followup,makeD,makeE,contrast,usedRows,cuts,lock,plan}
