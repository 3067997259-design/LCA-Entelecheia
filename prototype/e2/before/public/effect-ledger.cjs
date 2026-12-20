'use strict'
// Independent accounting of both selected and excluded records in the
// same published population as effects.cjs. The verifier is read-only.
const a=require('node:assert/strict')
const {readFileSync:read}=require('node:fs')
const {gunzipSync}=require('node:zlib')
const {createHash}=require('node:crypto')
const {known}=require('../../blind/known.cjs')
const {observe}=require('../review.cjs')
const {verifyEffects}=require('../trial/judgment.cjs')
const {run}=require('../execute.cjs')
const {source}=require('../life/pre.cjs')
const {makeD,makeE,plan}=require('../life/review-cases.cjs')
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const old=JSON.parse(read('evidence/e22-extension/F/effect/before.json','utf8'))
const seen=new Set()
const report={format:'effect-ledger/1',programs:0,cuts:0,candidates:0,classified:{},byReason:{},
  grossChecked:0,independentChecked:0,interventionChecked:0,decisionChecked:0}
const bump=(d,k)=>{d[k]=(d[k]??0)+1}
function account(e,group,t,at){
  bump(report.byReason,e.reason)
  bump(report.classified,group)
  const [section,name,from,to]=e.path.split('/')
  const key=section==='link'?['r',name,from,to].join(':'):'e:'+name
  const scalar=section==='entity'&&from==='v'
  const writes=[]
  for(const r of t.events){
    if(r.at>at)break
    for(const [k,b,a] of r.changes)if(k===key){
      const start=scalar?b?.v[to]:!!b,end=scalar?a?.v[to]:!!a
      if(start!==end)writes.push({start,end,n:r.seq,row:r})
    }
  }
  const last=writes.at(-1)
  a.deepEqual(e.netSeq,writes.map(x=>x.n))
  a.deepEqual([e.before,e.after,e.local.seq,e.local.before,e.local.after],
    [writes[0].start,last.end,last.n,last.start,last.end])
  a.ok(e.before!==e.after&&e.seq.includes(last.n))
  a.ok(e.seq.every(seq=>t.events.some(r=>r.seq===seq&&r.at<=at&&r.result.status==='ok')))
  if(group==='controlled')a.ok(e.controls.length>0)
  if(group==='effects')a.equal(e.controls.length,0)
  for(const c of e.controls){
    const r=t.events.find(r=>r.seq===c.seq)
    const decision=t.choices?.find(x=>x.outcomeSeq===r.seq&&x.subject===c.actor)
    a.ok(r.at<=at&&r.id===c.id)
    if(c.mode==='intervention')a.ok(t.receipts.some(x=>x.id===c.id&&x.at===r.at))
    else a.equal(decision.mode,c.mode)
    report.interventionChecked++
  }
  if(scalar){
    const r=last.row,flow=e.sources.find(x=>x.startsWith('flow/')).slice(5)
    let contribution
    if(r.action.op==='flow'){
      a.equal(r.action.subject,flow)
      a.equal(r.result.medium,to)
      const inlet=t.book.links.find(x=>x.kind==='inlet'&&x.from===flow)
      const outlet=t.book.links.find(x=>x.kind==='outlet'&&x.from===flow)
      a.ok([inlet.to,outlet.to].includes(name))
      contribution=(name===inlet.to?-1:1)*r.result.amount
    }else{
      const stream=r.audit.streams.find(x=>x.subject===flow)
      a.equal(stream.result.status,'ok')
      contribution=stream.changes.find(([id,k])=>id===name&&k===to)[2]
    }
    a.equal(e.local.contribution,contribution)
    a.equal(e.local.delta,last.end-last.start)
    a.equal(group==='counteracting',Math.sign(contribution)!==Math.sign(e.after-e.before)||
      Math.sign(contribution)!==Math.sign(e.local.delta))
    report.grossChecked++
  }
  if(e.reason==='multiple-pivotal-inflows'){
    const {contributions,independent,minimum,quantity}=e.checks
    const stocks=independent.flatMap(x=>x.stocks)
    a.ok(independent.length>=2&&stocks.length===new Set(stocks).size)
    for(const {flow} of independent)
      a.ok(quantity-contributions.filter(z=>z.source===flow).reduce((n,z)=>n+z.amount,0)<minimum)
    report.independentChecked++
  }
  if(e.reason==='action-after-seen-change'||e.reason==='borrower-uses-grant'){
    const c=t.choices.find(x=>x.outcomeSeq===last.n)
    const observed=e.reason==='action-after-seen-change'?e.checks.observation:
      c.observations.find(x=>x.topic==='permission'&&x.subject===e.checks.support)
    a.ok(c.mode==='free'&&c.at===last.row.at&&c.outcome==='ok')
    a.ok(c.reads.some(([k,n])=>k===observed.source[0]&&n===observed.source[1]&&n<c.seq))
    a.equal(t.events.findLast(r=>r.seq<c.seq&&r.changes.some(([k])=>k===observed.source[0])).seq,observed.source[1])
    report.decisionChecked++
  }
}
function inspect(t){
  const id=digest(t)
  if(seen.has(id))return
  seen.add(id)
  report.programs++
  const groups=['effects','counteracting','controlled']
  for(const at of new Set([t.book.start,...t.events.map(x=>x.at),t.now])){
    const all=observe(t,null,at)
    report.candidates+=verifyEffects(t,all,at).length
    const paths=new Set()
    for(const g of groups)for(const x of all[g]??[]){
      a.ok(!paths.has(x.path))
      paths.add(x.path)
      account(x,g,t,at)
    }
    report.cuts++
  }
  a.equal(digest(t),id)
}
for(const id of ['D','E'])inspect(run(source(id).setup,17))
for(const {setup} of known())inspect(run(setup,17))
for(const part of ['D/1/records','E/1/records','C/v2/trace']){
  const raw=gunzipSync(read('evidence/e22-extension/'+part+'.jsonl.gz')).toString().trimEnd()
  for(const line of raw.split('\n')){
    const {setup,trace}=JSON.parse(line)
    if(setup&&trace)inspect(trace)
  }
}
for(const point of plan.E.points)for(const arm of ['joint','without-a','without-b'])inspect(run(makeE(point,arm).setup,17))
for(const name of plan.D.variants){
  const {setup,options}=makeD(name)
  inspect(run(setup,17,options))
}
a.equal(report.programs,old.count)
a.equal(report.cuts,old.examinedCuts)
a.deepEqual(report.byReason,old.reasons)
a.equal(report.candidates,report.classified.effects)
a.equal(report.classified.counteracting,old.opposite['exposure-after-placement'])
console.log(JSON.stringify(report,null,2))
