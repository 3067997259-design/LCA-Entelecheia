'use strict'
// Old public hydro, original clarification and questions only. This program
// never opens author mode and never signs an assessment.
const a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {fixture,proposal,worldText,note,criteria}=require('../trial/development/fixture.cjs')
const {json,strict,digest,sha}=require('../trial/data.cjs')
const {Trial}=require('../trial/session.cjs')
const dev=path.resolve(__dirname,'../../../../runs/29-trial')
const id=digest('public-cross-round')
function participant(name,session=name,assisted=true,v=1){
  const p=strict(proposal(v,name))
  return json({...p,session,...(assisted?{}:{method:'program',choices:{}})})
}
const actor=(name,session)=>participant(name,session)
const auto=name=>participant(name,name,false)
const pair=(x,y)=>[actor(x),actor(y)]
const start=pair('alpha','beta')
const cases=[
  ['distinct',start,start,'separate'],
  ['replacement',start,pair('newA','newB'),'separate'],
  ['cross-writer',start,[actor('newA'),actor('alpha','newB')],'shared'],
  ['cross-session',start,[actor('newA','beta'),actor('newB')],'shared'],
  ['shared-first',pair('shared','shared'),start,'shared'],
  ['cross-both',start,pair('beta','alpha'),'shared'],
  ['auto-last',start,[auto('alpha'),auto('beta')],'assisted'],
  ['automatic',[auto('alpha'),auto('beta')],[auto('alpha'),auto('beta')],'program'],
  ...['A','B','joint'].map(l=>['budget-'+l,start,start,'error',l]),
  ['rejected',[participant('alpha','alpha',true,4),actor('beta')],start,'invalid']
]
function inspect(item,live=false){
  const [test,initial,latest,requirement,budget]=item
  a.ok(requirement!=='invalid'||live)
  a.ok(!live||!budget)
  let t,spy
  if(live){
    fs.mkdirSync(dev,{recursive:true})
    t=new Trial({base:fs.mkdtempSync(path.join(dev,'public-round-')),guard:()=>id,edition:id,mode:'public'})
  }else{
    const f=fixture()
    t=f.trial
    spy=f.spy
    const transcribe=f.ports.transcribe
    let n=0
    f.ports.transcribe=req=>{
      const answer=transcribe(req)
      if(['A','B','joint'][n++]!==budget||!budget)return answer
      const reply={status:'error',code:'output-budget',usage:answer.reply.usage,input:answer.reply.input}
      const stats={...answer.stats,outputSha:digest(reply),outputBytes:json(reply).length}
      return {status:reply.status,code:reply.code,reply,stats}
    }
  }
  const round=(head,pairs)=>{
    const A=t.transcribe(head,'A',pairs[0])
    const B=t.transcribe(head,'B',pairs[1])
    a.throws(()=>t.transcribe(head,'A',pairs[0]),/already-transcribed/)
    return t.compare(head,A.seal,B.seal)
  }
  const s=t.firstLetter(worldText()),r=round(s.head,initial)
  if(requirement==='error'||requirement==='invalid'){
    a.equal(r.complete,false)
    a.throws(()=>t.lockWorld(r.comparison),/incomplete-transcriptions/)
  }else a.ok(r.complete)
  const second=t.clarify(r.comparison,Buffer.from('短暂工作，时长未明'))
  const c=round(second.head,latest)
  a.ok(c.complete)
  const m=t.lockWorld(c.comparison)
  a.equal(m.slots,18)
  if(spy)a.equal(spy.calls,0)
  const plan=t.world(m.worldPin)
  const row={test,live,requirement,r1:r.independence.level,issues:r.issues,r2:c.independence.level,
    fingerprint:m.executionDigest,level:plan.independence.level,qualified:plan.independence.qualified,
    summary:plan.independence.history??null,actual:null,warnings:[]}
  const fail=x=>row.warnings.push(x)
  const expect=requirement==='separate'?'distinct-proposals-unverified':'repeatability-only'
  if(row.qualified||row.level!==expect||row.r2!==expect)fail('source-classification')
  if(requirement==='error'||requirement==='assisted'||requirement==='program'||requirement==='invalid'){
    const q=t.secondLetter(m.worldPin,note())
    const gate=t.lockCriteria(t.criteria(q.questionPin,criteria()).digest)
    const first=t.run(gate.criteriaPin),cold=t.replay(gate.criteriaPin,first.pin)
    const report=t.score(gate.criteriaPin,first.pin,cold.pin).report
    a.equal(report.qualification,'practice-only')
    a.equal(report.transfer,'unproved')
    a.equal(report.resources.transcription.registered,6)
    a.equal(report.counts.verified,18)
    const {integrity}=report.gates
    row.actual={integrity,automation:report.methods.automation,scope:report.methods.scope,
      errors:report.resources.transcription.errors,
      first:report.firstDifference,registered:report.resources.transcription.registered,
      verified:report.counts.verified,events:report.counts.events,opportunities:report.counts.opportunities,
      traces:digest(first.results.map(r=>r.trace)),replays:digest(cold.results.map(r=>r.trace))}
    a.equal(row.actual.traces,row.actual.replays)
    if(requirement==='error'||requirement==='invalid'){
      const lane=budget??'A'
      if(row.actual.errors!==1||row.actual.first?.phase!=='transcription'||row.actual.first.round!==1||
        row.actual.first.lane!==lane||row.actual.first.reason!==r.issues[lane])fail('unreported-prior-failure')
      if(requirement==='error'&&integrity)fail('earlier-fault-discarded')
    }else{
      if(!integrity||row.actual.errors)fail('clean-control')
      if(row.actual.automation!==requirement)fail('earlier-assistance-discarded')
    }
  }
  return row
}
function run(){
  const rows=cases.filter(x=>x[3]!=='invalid').map(item=>inspect(item))
  for(const c of cases.filter(x=>['distinct','cross-writer','rejected'].includes(x[0])))rows.push(inspect(c,true))
  for(const group of [true,false]){
    a.equal(new Set(rows.filter(r=>r.live===group).map(r=>r.fingerprint)).size,1)
    a.equal(new Set(rows.filter(r=>r.live===group&&r.actual).map(r=>r.actual.traces)).size,1)
  }
  const names=['trial/letters.cjs','trial/world.cjs','trial/score.cjs','trial/development/fixture.cjs','public/round-scope.cjs']
  return {scope:'public only, two rounds, no author attestation',external:0,
    source:Object.fromEntries(names.map(n=>[n,sha(fs.readFileSync(path.join(__dirname,'..',n)))])),
    rows,failed:rows.filter(r=>r.warnings.length).length}
}
module.exports={inspect,cases}
if(require.main===module){
  const r=run()
  console.log(JSON.stringify(r,null,2))
  if(r.failed)process.exitCode=1
}
