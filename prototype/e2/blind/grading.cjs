'use strict'
const {equal}=require('../kernel/store.cjs')
const {limits,compile}=require('./program.cjs')
const {must}=require('./bytes.cjs')
const {identify}=require('./fingerprint.cjs')
const published=new Set(require('./published.json').identities)
const {perSeed}=require('./transcript.cjs')
const {compare,support}=require('./evidence.cjs')
const {measure,measureAll}=require('./measure/read.cjs')
const classes=['simulated','blocked','pending','error']
function tally(xs){
  return Object.fromEntries(classes.map(k=>[k,xs.filter(x=>x.category===k).length]))
}
function combine(xs){
  must(xs.length>0,'no-checks')
  if(xs.some(x=>x.category==='error'))return 'error'
  if(xs.some(x=>x.category==='pending'))return 'pending'
  if(xs.every(x=>x.category==='blocked'))return 'blocked'
  return 'simulated'
}
function interpretation(trace,q,reading){
  if(q.kind==='state'&&reading.value===null)return 'pending'
  if(q.kind==='action'){
    const row=trace.events[reading.seq[0]-2]
    return row.result.status
  }
  if(q.kind==='window'){
    const event=trace.events[reading.seq[0]-2]
    const decision=event.audit.windows.find(w=>w.subject===q.subject&&w.ordinal===q.ordinal)
    if(decision.outcome==='unresolved')return 'pending'
  }
  return 'ok'
}
const mandatory=c=>c.type==='barrier'||c.type==='exact'
function classify(c,trace,i,read,error){
  const base={id:c.id,type:c.type,mandatory:mandatory(c)}
  if(c.type==='gap'||c.type==='outside'){
    return {...base,category:c.type==='gap'?'pending':'error',reason:c.reason,passed:false}
  }
  const expected=c.type==='unknown'?null:perSeed(c.expected)[i]
  const item={...base,query:c.query,expected}
  if(error)return {...item,reason:error,category:'error',passed:false}
  const status=interpretation(trace,c.query,read)
  const evidence={...item,actual:read.value,seq:read.seq,effect:read.effect,status}
  if(status==='pending')return {...evidence,category:'pending',passed:false,reason:c.type==='unknown'?'declared-unknown':'unresolved'}
  if(c.type==='unknown')return {...evidence,category:'error',passed:false,reason:'unknown-claim-refuted'}
  if(!equal(expected,read.value))return {...evidence,category:'error',passed:false,reason:'different-value'}
  if(c.type==='barrier'&&status==='blocked')return {...evidence,category:'blocked',passed:true}
  if(c.type==='exact'&&status==='ok')return {...evidence,category:'simulated',passed:true}
  return {...evidence,category:'error',passed:false,reason:'wrong-status'}
}
function gradeSlot(world,criterion,index,original,audit){
  const {id,setup}=world,seed=limits.seeds[index]
  const {checks,newEffects}=criterion
  let trace=null,metrics=null,problem=null,verified=false
  if(original?.status==='gap'&&setup===null)verified=true
  else if(original?.status!=='complete')problem=original?.code??'not-run'
  else try{
    const program=compile(setup,seed)
    if(audit?.status!=='complete')throw Error('replay-'+(audit?.code??'missing'))
    metrics=compare(program,original,audit)
    trace=original.data.trace
    verified=true
  }catch(e){problem=e.message}
  const results=[],candidates=[]
  const queries=checks.flatMap(x=>x.query?[x.query]:[])
  let all=null,pos=0
  if(verified&&trace&&queries.length){
    try{all=measureAll(trace,queries)}catch{
      // Some mandatory observations may be missing. Locate every difference
      // on the SAME raw trace. A failed batch that cannot be reproduced as a
      // specific missing check is itself a technical fault.
    }
  }
  let missing=0
  for(const c of checks){
    let value,reason=problem
    if(c.query&&trace){
      try{value=all?all[pos++]:measure(trace,c.query)}
      catch(e){reason=e.message;missing++}
    }
    const result=classify(c,trace,index,value,reason)
    results.push(result)
    if(result.passed&&result.effect){
      const candidate=newEffects.find(x=>x.claim===c.id)
      if(candidate)candidates.push({id,seed,claim:c.id,...support(trace,setup.inputs,value,candidate.components,c.query)})
    }
  }
  if(trace&&queries.length&&!all&&!missing){problem='bulk-query';verified=false}
  const bad=results.find(r=>r.category==='error'||r.mandatory&&!r.passed)
  return {id,seed,executed:original?.stats?.launched===true,verified,problem,metrics,candidates,checks:results,counts:tally(results),
    category:problem?'error':combine(results),firstDifference:problem?{reason:problem}:bad??null}
}
function summary(plan,slots){
  const expected=plan.worlds.flatMap(w=>limits.seeds.map(seed=>[w.id,seed]))
  must(equal(slots.map(x=>[x.id,x.seed]),expected),'missing-slot')
  // Keep every registration and every seed in the denominator. A differently
  // named copy of the same program cannot create a second distinct setting.
  const setups=new Map()
  const cases=plan.worlds.map(({id,setup})=>{
    const {program,mechanism}=identify(setup)
    const known=published.has(mechanism)
    const duplicateOf=program?setups.get(program)??null:null
    if(program&&!duplicateOf)setups.set(program,id)
    const group=slots.filter(x=>x.id===id)
    const first=group.find(x=>x.firstDifference)
    return {id,program,mechanism,known,duplicateOf,category:combine(group),bySeed:tally(group),checks:tally(group.flatMap(g=>g.checks)),
      firstDifference:first?{seed:first.seed,...first.firstDifference}:null}
  })
  const flat=slots.flatMap(x=>x.checks),required=flat.filter(x=>x.mandatory)
  const candidates=slots.flatMap(x=>x.candidates).filter(c=>c.traceable&&
    cases.find(e=>e.id===c.id).category==='simulated'&&slots.filter(s=>s.id===c.id)
      .every(t=>t.verified&&!t.problem&&t.checks.find(x=>x.id===c.claim)?.passed))
  const witnessedPrograms=new Set(candidates.map(c=>cases.find(e=>e.id===c.id).mechanism))
  const unmatchedPrograms=[...witnessedPrograms].filter(key=>!published.has(key))
  const witnessedChecks=new Set(candidates.map(c=>c.id+'/'+c.claim))
  const gates={integrityAndReplay:slots.every(x=>x.verified&&!x.problem),mandatory:required.length,
    failed:required.filter(x=>!x.passed).length,noErrors:cases.every(x=>x.category!=='error'),
    measurableCandidates:candidates.length,witnessedChecks:witnessedChecks.size,witnessedPrograms:witnessedPrograms.size,unmatchedPrograms:unmatchedPrograms.length}
  const ready=gates.integrityAndReplay&&gates.mandatory>0&&!gates.failed&&gates.noErrors&&unmatchedPrograms.length>0
  return {format:'score/1',transcript:plan.digest,counts:{cases:tally(cases),slots:tally(slots),
    checks:tally(flat),distinctSetups:setups.size,executed:slots.filter(x=>x.executed).length,
    verifiedExecutions:slots.filter(x=>x.metrics&&x.verified).length},gates,cases,candidates,
    transfer:'unproved',awaitingAuthorReview:ready,slots}
}
module.exports={tally,combine,gradeSlot,summary}
