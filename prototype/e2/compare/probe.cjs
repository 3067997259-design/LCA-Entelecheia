'use strict'
// Test fixtures only. No published outcomes or paper expected values feed either run.
const assert = require('node:assert/strict')
const E0 = require('../../engine.js')
const { World } = require('../engine.cjs')
const P = require('../content/paper.cjs')
const { suite } = require('../reference/run.cjs')
const plan = require('./criteria.json')

function start(book) {
  const world = new World(book)
  const advance = at => { assert.equal(world.advance(at).settled, at) }
  const act = (who, op, item, extra={}, id='fixed-'+world.head) =>
    world.do(who, {op, item, ...extra}, id)
  const trace = () => ({book, events: world.events(), now: world.now})
  return {world, advance, act, trace}
}

function supplement() {
  // The paper uses a two-object cycle, not a self-loop rejected by edge syntax.
  const flat = id => P.entity(id,'portable surface',{area:1, mass:1, limit:2})
  const cycle = P.book([flat('leaf'),flat('base')],
    [P.link('on','leaf','base'),P.link('on','base','leaf')])
  const illegal = P.catchment()
  illegal.entities.find(e=>e.id==='a').v.condition = 'wish'
  const rejected = book => {
    try { new World(book); return null } catch (e) { return e.message }
  }
  // Same finite water stocks as book_water. Restrict the supply, not the output.
  function water(wet) {
    const b=P.support()
    const supply=b.entities.find(e=>e.id==='cloud')
    supply.v.water=2
    supply.limits.water=2
    b.entities.find(e=>e.id==='out').limits.water=4
    const x=start(b)
    x.act('artist','take','board')
    x.act('artist','place','board',{on:'stand'})
    x.act('artist','place','first',{on:'board'})
    x.advance(1)
    if (wet) {
      x.act('owner','toggle','dry-first',{value:false})
      x.act('owner','toggle','wet-first',{value:true})
    }
    x.advance(2)
    return x.trace()
  }
  function drain(early,bypass,split=false) {
    const b=P.catchment({cycles:1,bypass})
    if (split) {
      b.entities.push(P.water('drain-b',0,1))
      b.links.find(l=>l.kind==='bypass' && l.from==='b').to='drain-b'
    }
    const x=start(b)
    const seal=()=>x.act('mender','toggle','a',{value:false})
    if (early) seal()
    x.advance(1)
    if (!early) seal()
    return x.trace()
  }
  const scarf=start(P.melt({tied:false,scarf:'scarf-2'}))
  scarf.advance(1)
  return {
    errors:{cycle:rejected(cycle),wish:rejected(illegal)},
    cycle, illegal, dry:water(false), rain:water(true),
    early:drain(true,false),last:drain(false,false), alternative:scarf.trace(),
    separate:[false,true].flatMap(early=>[false,true].map(bypass=>
      ({early,bypass,trace:drain(early,bypass,true)})))
  }
}

function paper() {
  // Ignore suite.actual and suite.expected. Python will reconstruct all
  // observations independently from the recorded deltas and public commands.
  const traces=suite().traces
  assert.equal(traces.length,plan.traceNames.length)
  return {traces:Object.fromEntries(traces.map((t,i)=>[plan.traceNames[i],t])),extra:supplement()}
}

function *configs(entries, patch={}) {
  if (!entries.length) { yield patch; return }
  const [[key,values],...rest]=entries
  for (const value of values) yield* configs(rest,{...patch,[key]:value})
}

// External scenarios prescribe visit intent. Do not use E0 simulation outputs
// to construct E2 inputs, or claim that this tests a resident decision policy.
const visits = cfg => ({
  q:cfg.qPlan==='visit',
  t:cfg.tPlan==='visit'||(cfg.tPlan==='free' && cfg.address==='invite')
})

function spring(cfg) {
  const people={...visits(cfg),pilot:cfg.boat==='cross'}
  const b=P.spring({slow:cfg.flow==='slow',picked:cfg.grab==='success'})
  b.links=b.links.filter(l=>l.kind!=='enroute'||people[l.from])
  const end=plan.spring.at(-1)
  P.flow(b,'close','units','bend','loose',{period:end-b.start,rate:4})
  const x=start(b)
  x.advance(790)
  x.advance(792)
  if (people.q) x.act('q','observe','bend',{},'look')
  const basis=x.world.view('q').observations.find(o=>o.mode==='seen'&&o.topic==='gathered'&&o.subject==='bend')
  x.advance(794)
  if (basis) x.act('q','collect','bend',{to:'bag',instance:'single'})
  x.advance(796)
  if (basis&&cfg.delivery!=='silent') {
    const message='letter',to='t'
    x.act('q',cfg.delivery==='draft'?'draft':'report','bend',{message,to,source:basis.ref})
    if (cfg.delivery==='sent') {
      for (const stage of ['sent','delivered','read']) {
        x.world.confirm(x.world.scope,{message,to,stage},'receipt-'+stage)
      }
    }
  }
  x.advance(800)
  if (people.pilot) x.act('pilot','disperse','bend',{to:'loose',tool:'hull'})
  x.advance(805)
  if (people.t) x.act('t','observe','bend')
  x.advance(810)
  x.advance(end)
  return x.trace()
}

function winter(cfg) {
  // External, already authorised starting state immediately AFTER the pen stroke.
  // No creation event, prehistory or biological model is inferred here.
  const b=P.book([P.entity('bank','place')],[])
  const [startAt,revisit,night,dawn,arrival,end]=plan.winter
  b.start=startAt
  if (cfg.ink!=='none') {
    b.entities.push(P.entity('canopy','aggregate',{units:cfg.ink==='open'?6:0,threshold:1},{units:6}),
      P.entity('soil','material',{units:0},{units:6}))
    b.links.push(P.link('at','canopy','bank'))
    for (const period of [night,dawn,end]) {
      const rate=period===end?6:cfg.weather==='mild'?1:3
      P.flow(b,'loss-'+period,'units','canopy','soil',{period,rate})
    }
  }
  const people=visits(cfg)
  for (const [who,at] of [['q',revisit],['t',arrival]]) {
    b.entities.push(P.entity(who,'person',{attention:true,arrival:at}))
    if (people[who]) b.links.push(P.link('enroute',who,'bank'))
  }
  const x=start(b)
  for (const [who,at] of [['q',revisit],['t',arrival]]) {
    x.advance(at)
    if (people[who]&&cfg.ink!=='none') x.act(who,'observe','canopy')
  }
  x.advance(end)
  return x.trace()
}

function original(season,input) {
  const b=new E0.Book(season,input)
  b.advance(b.last)
  // Return E0 observations and raw quantities only. Drop prose and private input text.
  const pages=E0.schedules[season].map((_,i)=>{
    const {nature,mail,visits,people}=b.read(i)
    const records=who=>people[who].map(({at,mode,claim})=>({at,mode,claim}))
    return {nature,mail,visits,q:records('q'),t:records('t')}
  })
  return {pages,...(season==='spring'?{fields:E0.outcome(b)}:{})}
}

function publicRuns() {
  const named=Object.fromEntries(Object.entries(E0.presets).map(([id,cfg])=>[id,original('spring',cfg)]))
  const rows=[]
  for (const [season,fields] of Object.entries(E0.choices)) {
    for (const config of configs(Object.entries(fields))) {
      // Both sides consume the public input enumeration and run separately.
      const e2=(season==='winter'?winter:spring)(config)
      const e0=original(season,config)
      rows.push({season,config,e0,e2})
    }
  }
  return {version:E0.VERSION,named,rows}
}

if (require.main===module) {
  const option=process.argv[2]
  assert.ok(['paper','public'].includes(option))
  console.log(JSON.stringify(option==='paper'?paper():publicRuns()))
}
