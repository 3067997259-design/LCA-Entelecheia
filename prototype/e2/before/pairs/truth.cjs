'use strict'
// Review only. No simulation, generation, selector, variants or comparison
// implementation. Check actual materialized state independently of the
// engine and of the proposed difference summary.
const assert=require('node:assert/strict')
const {createHash}=require('node:crypto')
const {isDeepStrictEqual:equal}=require('node:util')
const {certify}=require('../../blind/validation/facts.cjs')
const eq=assert.deepEqual
const rank=vector=>createHash('sha256').update(JSON.stringify(vector)).digest('hex')
function legacy(text){
  const rows=new Map()
  for(const line of text.trim().split(/\r?\n/)){
    const match=/^(true|false) ([123]) (17|43|107) \[ \[ '(s[123])' \], \[ '(s[123])' \] \]$/.exec(line.trim())
    assert.ok(match,'legacy-row')
    const key=match.slice(1,4).join('/')
    assert.ok(!rows.has(key),'legacy-repeat')
    rows.set(key,match.slice(4))
  }
  eq(rows.size,18,'legacy-size')
  return rows
}
function uses(t,actor,at){
  // Interpret each relation replacement in ledger order including releases
  // and allocations on the very same tick. Do not read outcome or attempt.
  const occupied=new Set(t.book.links.filter(l=>l.kind==='uses'&&l.from===actor).map(l=>l.to))
  for(const e of t.events){
    if(e.at>at)break
    for(const [,b,a] of e.changes){
      if(b?.kind==='uses'&&b.from===actor)assert.ok(occupied.delete(b.to),'release')
      if(a?.kind==='uses'&&a.from===actor)occupied.add(a.to)
    }
    assert.ok(occupied.size<=1,'overlap')
  }
  return occupied.size?[...occupied][0]:null
}
function job(t,actor,at){
  const a=t.events.filter(e=>e.at===at).flatMap(e=>(e.audit?.windows??[])
    .filter(w=>w.subject===actor).map(w=>({event:e,w})))
  eq(a.length,1,actor+'-window-at-'+at)
  return a[0]
}
function role(t,actor){return t.book.entities.find(e=>e.id===actor)}
function mark(t,who,mode,topic,subject,at){
  const emitted=t.events.some(e=>e.at===at&&e.changes.some(([key,,p])=>key.startsWith('o:')&&
    p?.who===who&&p.mode===mode&&p.topic===topic&&p.subject===subject&&p.at===at))
  const final=t.views[who].observations.some(x=>x.mode===mode&&x.topic===topic&&x.subject===subject&&x.at===at)
  eq(emitted,final,'notice-retained')
  return emitted
}
function material(t){
  // Only a material or relation change can count. Neither receipt stage nor
  // visual attention nor an unchanged attribute in a write counts here.
  const steps=[]
  for(const e of t.events)for(const [k,b,a] of e.changes){
    if(k.startsWith('r:'))steps.push([e.at,k,!!b,!!a])
    if(!k.startsWith('e:'))continue
    if(!a||!b){steps.push([e.at,k,!!b,!!a]);continue}
    for(const f of Object.keys(a.v).sort())if(!equal(a.v[f],b.v[f]))
      steps.push([e.at,k,f,b.v[f],a.v[f]])
  }
  return steps
}
function trace(t,setup,seed,forced){
  const {start,until,entities,links,cells,inputs}=setup
  eq(Object.keys(t).sort(),['book','events','next','now','receipts','requests','tasks','views'])
  eq(t.book,{format:'book/1',book:'anonymous',branch:'main',start,entities,links,cells,policy:'daily-2',seed},'origin')
  eq(t.now,until,'until')
  eq(t.events.filter(e=>!e.id.startsWith('@')).map(e=>e.id),inputs.map(i=>i.id),'input-order')
  eq(t.receipts.length,inputs.length,'receipt-count')
  for(const [i,d] of inputs.entries()){
    const e=t.events.find(e=>e.id===d.id)
    eq(e.at,d.at,'at')
    eq(t.receipts[i],{at:d.at,id:d.id,result:e.result},'receipt')
    if(d.kind==='attempt'){
      eq(e.actor,d.actor,'actor')
      eq(e.action,d.action,'action')
    }else if(d.kind==='receipt'){
      eq(e.action,{op:'receipt',message:d.message,to:d.to,stage:d.stage},'receipt-action')
    }else assert.fail('unregistered external operation')
  }
  const validated=certify(t)
  const windows=t.events.flatMap(e=>e.audit?.windows??[])
  const expected=windows.map(({subject,ordinal,attempt})=>({subject,ordinal,attempt}))
  eq(t.requests,expected,'requests')
  for(const w of windows){
    eq(w.mode,forced?'fixed':'free','mode')
    eq(w.failure,null,'failure')
    assert.ok(!['technical','unresolved'].includes(w.outcome),'pending')
    if(forced){
      const matches=forced.filter(x=>x.subject===w.subject&&x.ordinal===w.ordinal)
      eq(matches.length,1,'unpaired')
      eq(w.attempt,matches[0].attempt,'request-preservation')
      if(w.attempt!==null&&!w.available.includes(w.attempt))eq(w.outcome,'blocked','invalid-proposal-awarded')
    }
  }
  if(forced){
    const surviving=forced.filter(x=>role(t,x.subject))
    eq(t.requests.length,surviving.length,'missing-opportunity')
  }
  return validated
}
function leaseRead(t,actor,start,reader,at){
  const {w,event}=job(t,actor,start)
  const site=uses(t,actor,start)
  const key='p:release:'+actor
  const task=event.changes.find(([k])=>k===key)?.[2]
  const duration=role(t,actor).v.duration
  const eRead=w.reads.find(([k])=>k==='e:'+actor)
  eq(eRead,['e:'+actor,1],'first-record-version')
  eq(task?.due,start+duration,'release-time')
  eq(task?.target,site,'release-site')
  const {event:later,w:r}=job(t,reader,at)
  const index='g:uses:*:'+site
  const active='r:uses:'+actor+':'+site
  const group=r.reads.find(([k])=>k===index)
  const held=r.reads.find(([k])=>k===active)
  const release=t.events.find(e=>e.at===task.due&&e.changes.some(([k,b,a])=>k===key&&b&&!a))
  assert.ok(release?.reads.some(([k,v])=>k===key&&v===event.seq),'lease-version')
  const kept=task.due>at
  eq(group,[index,kept?event.seq:release.seq],'later-version')
  if(kept)eq(held,[active,event.seq],'active-use-version')
  else eq(held,undefined,'already-released')
  if(task.due===at)assert.ok(release.seq<later.seq,'release-order')
  return {actor,start,reader,at,site,duration,entityRead:eRead,leaseVersion:event.seq,
    due:task.due,releaseVersion:release.seq,laterVersion:later.seq,membershipRead:group,useRead:held??null}
}
function heldEquivalent(base,held){
  const copy=structuredClone(held)
  for(const event of copy.events)for(const w of event.audit?.windows??[])w.mode='free'
  eq(copy,base,'self-replay-changed')
}
function features({base,cut,held,fixed},type){
  heldEquivalent(base,held)
  if(type==='witness'){
    const heard=t=>mark(t,'t','heard','gathered','bend',796)
    const dispersed=t=>mark(t,'t','seen','dispersed','bend',805)
    eq(heard(base),true,'report')
    eq(heard(cut),false,'draft')
    eq(dispersed(base),dispersed(cut),'later')
    eq(base,held,'no-proposals')
    eq(cut,fixed,'nothing-to-replay')
    return {tHeardDifference:heard(base)!==heard(cut),tSawDispersal:dispersed(base),
      materialDifference:!equal(material(base),material(cut)),tSawGathering:mark(base,'t','seen','gathered','bend',805)}
  }
  const differentUse=(name,at)=>uses(base,name,at)!==uses(cut,name,at)
  const menu=t=>job(t,'r3',4).w
  const shared={r2Use:differentUse('r2',type==='contest'?2:3),
    r3Options:!equal([...menu(base).available].sort(),[...menu(cut).available].sort()),
    r3Request:menu(base).attempt!==menu(cut).attempt,r3Use:differentUse('r3',4),
    r3FixedUse:uses(base,'r3',4)!==uses(fixed,'r3',4)}
  if(type==='contest')return {...shared,r1Won:uses(base,'r1',2)==='s1'}
  const water=t=>t.events.flatMap(e=>e.changes).some(([k,b,a])=>k==='e:s1'&&a.v.water>b.v.water)
  return {...shared,r1Blocked:job(fixed,'r1',2).w.outcome==='blocked'&&uses(fixed,'r1',2)===null,
    waterMoved:water(base)&&!water(cut),basinRead:[base,cut,held,fixed]
      .some(t=>t.events.some(e=>e.reads.some(([k])=>k==='e:basin')))}
}
function expect(family,fields,seed){
  const name=family.id
  if(name==='witness')return {tHeardDifference:true,tSawDispersal:fields['entity/t/v/attention'],
    materialDifference:false,tSawGathering:false}
  const duration=fields['entity/r2/v/duration']??(name==='contest'?1:3)
  const winner=rank([seed,2,72])<rank([seed,2,43])
  // Public closed-form availability reference. R3 arrives at 4. In the
  // competition calibration R1 normally occupies S1 over [2,6); in the cut
  // R2 has sole claim and may instead already have released it.
  const occupied=name==='contest'?winner&&2+duration<=4:
    (fields['entity/s2/v/capacity']??1)===1&&3+duration>4
  return {r2Use:name==='contest'?winner:true,r3Options:occupied,r3Request:occupied,
    r3Use:occupied,r3FixedUse:false,r1Blocked:true,waterMoved:true,basinRead:false,r1Won:winner}
}
function measure(family,trial,traces,old){
  const {base,cut}=traces
  const facts=features(traces,family.id),truth=expect(family,trial.fields,trial.seed)
  const pick=from=>Object.fromEntries(family.checks.map(k=>[k,from[k]]))
  const checks=pick(facts),expected=pick(truth)
  const legacyRows=[],dependency=[]
  if(family.id==='duration'){
    for(const [on,t] of [[true,base],[false,cut]]){
      const name=[on,trial.fields['entity/r2/v/duration'],trial.seed].join('/')
      const actual=[uses(t,'r2',3),uses(t,'r3',4)]
      legacyRows.push({name,expected:old.get(name),actual})
    }
  }
  if(['duration','joint'].includes(family.id))
    for(const [arm,t] of [['base',base],['cut',cut]])dependency.push({arm,...leaseRead(t,'r2',3,'r3',4)})
  return {checks,expected,legacyRows,dependency}
}
module.exports={legacy,uses,job,material,trace,measure,expect,leaseRead}
