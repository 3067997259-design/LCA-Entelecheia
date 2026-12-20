'use strict'
// Retrospective only. Do not load this from the worker. Bind the registered
// denominator before analyzing, and keep every failure alongside its slot.
const {isDeepStrictEqual:equal}=require('node:util')
const {compare}=require('./difference.cjs')
const {sensitivity}=require('./sensitivity.cjs')
const {plan,digest,sha}=require('./design.cjs')
const {payload}=require('./runner.cjs')
const truth=require('./truth.cjs')
const {requireValue:ok,stable}=require('./stable.cjs')
const bytes=x=>Buffer.byteLength(JSON.stringify(x))
const states=['ok','error','budget','interrupted','pending','uncovered']
const errorText=e=>String(e.message).split(/\r?\n/)[0].slice(0,180)
const counts=xs=>xs.reduce((s,k)=>{s[k]=(s[k]??0)+1;return s},{})
function authenticate(register,archive){
  const receipts={},sources={},issues=[]
  const ids=new Set(register.slots.map(s=>s.slot))
  const outputs=new Set()
  for(const [slot,record] of Object.entries(archive.slots)){
    ok(ids.has(slot),'unexpected-slot')
    if(record.output)outputs.add(record.output)
  }
  for(const id of Object.keys(archive.traces))ok(outputs.has(id),'unexpected-trace')
  for(const s of register.slots){
    const {slot,setup,seed,forced}=s
    const entry=archive.slots[slot]??{status:'interrupted',reason:'missing'}
    if(entry.status!=='ok'){
      ok(states.includes(entry.status)&&entry.reason,'unknown-terminal')
      receipts[slot]={status:entry.status,reason:entry.reason}
      issues.push({slot,error:entry.reason})
      continue
    }
    try{
      const t=archive.traces[entry.output]
      const parent=forced?sources[forced]:null
      ok(!forced||parent,'missing-parent')
      const input=payload(register.setups[setup],seed,parent?.requests)
      ok(sha(input)===entry.input,'input-digest')
      ok(sha(JSON.stringify(t))===entry.output,'output-digest')
      ok(Buffer.byteLength(input)<=plan.execution.inputBytes&&bytes(t)<=plan.execution.outputBytes,'worker-bytes')
      const proof=truth.trace(t,register.setups[setup],seed,parent?.requests)
      ok(!proof.pending&&proof.events<=plan.execution.maxEvents&&
        proof.opportunities<=plan.execution.maxOpportunities,'unexpected-pending')
      sources[slot]=t
      receipts[slot]={status:'ok',proof}
    }catch(e){
      issues.push({slot,error:errorText(e)})
      const reason=errorText(e)
      receipts[slot]={status:['pending','unexpected-pending'].includes(reason)?'pending':'error',reason}
    }
  }
  return {receipts,sources,issues}
}
function pairAssertions(family,trial,traces,facts,free,replay){
  const has=(cmp,layer,which)=>cmp.differences[layer].some(d=>d.key===which)
  const active=(cmp,id,t)=>cmp.differences.uses.some(d=>d.key===id&&d.at<=t&&(d.until===null||d.until>t))
  const checks=facts.checks
  ok(equal(checks,facts.expected),'unexpected-predicate')
  for(const row of facts.legacyRows)ok(equal(row.actual,row.expected),'legacy-disagreement')
  ok(!replay.first.attempt,'new-intention-on-replay')
  if(family.id==='witness'){
    ok(free.first.observations?.at===796&&has(free,'observations','t'),'missing-hearsay')
    ok(!free.first.transfer&&!free.first.physical&&!free.first.uses&&
      !free.net.physical.length&&!free.net.uses.length,'report-changed-material')
    return
  }
  const at=family.id==='contest'?2:3
  ok(active(free,'r2',at)===checks.r2Use&&active(free,'r3',4)===checks.r3Use,'use-delta')
  ok(active(replay,'r3',4)===checks.r3FixedUse,'fixed-delta')
  if('r3Options' in checks)ok(has(free,'feasible','r3#1')===checks.r3Options&&
    has(free,'attempt','r3#1')===checks.r3Request,'decision-delta')
  if(family.id==='contest'){
    ok(free.excluded.length===1&&free.excluded[0]==='r1#1','removed-actor')
    ok(!free.first.transfer,'spurious-transfer')
  }else{
    ok(free.first.transfer?.at===1&&free.first.input?.at===2,'channel-timing')
    ok(truth.job(traces.fixed,'r1',2).w.outcome==='blocked','missing-block')
    ok(free.net.physical.some(x=>x.key==='e:s1:water'&&x.left===2&&x.right===null),'water-not-retained')
  }
}
function acrossAssertions(family,arm,a,b,diff){
  const read=path=>diff.reads.find(x=>x.path===path)
  if(family.id==='rename'){
    ok(equal(a,b),'label-changed-trace')
    ok(Object.values(diff.first).every(x=>x===null),'label-changed-outcome')
    return
  }
  if(family.id==='unused'){
    ok(read('entity/basin/v/water')?.status==='unread','unread-stock')
    ok(equal(a.events,b.events)&&equal(a.views,b.views)&&Object.values(diff.first).every(x=>x===null),
      'stock-entered-decision')
    return
  }
  if(family.id==='witness'){
    ok(read('entity/t/v/attention')?.first?.at===805,'attention-source')
    ok(diff.first.observations?.at===805&&!diff.first.transfer&&!diff.first.physical&&
      equal(truth.material(a),truth.material(b)),'notice-only')
    return
  }
  const duration=read('entity/r2/v/duration')
  if(!duration)return
  if(family.id==='contest'){
    const occupied=!!truth.uses(a,'r2',2)
    ok(occupied?duration.first?.at===2:duration.status==='record-only','contested-duration-read')
    return
  }
  ok(duration.first?.at===3&&duration.first.left.via==='release-deadline'&&
    duration.first.right.via==='release-deadline','deadline-witness')
  const r3Changes=truth.uses(a,'r3',4)!==truth.uses(b,'r3',4)
  if(r3Changes&&arm==='base'&&diff.reads.length===1){
    const via=[...duration.downstream.left,...duration.downstream.right].find(x=>x.key==='r3#1')
    ok(via&&via.via.some(v=>v.read==='p:release:r2')&&via.via.some(v=>v.read==='g:uses:*:s2'),
      'unbound-downstream')
  }
}
function review(register,archive,oldText){
  const old=truth.legacy(oldText)
  const {receipts,sources,issues}=authenticate(register,archive)
  const studies=[],contrasts=[],rows=[],deltas={}
  const pathKeys=fields=>Object.keys(fields).filter(k=>!k.startsWith('display/')).sort()
  const byKey=new Map(register.trials.map(t=>[t.key,t]))
  const contrast=(kind,left,right,paths=[])=>{
    const slot={kind,left,right,paths}
    contrasts.push(slot)
    if(!sources[left]||!sources[right]){slot.status='pending';return null}
    try{
      const patch=compare(sources[left],sources[right],{paths})
      ok(equal(patch,JSON.parse(JSON.stringify(patch))),'non-json')
      ok(bytes(patch)<=plan.execution.reportBytes,'comparison-size')
      const id=digest(patch)
      if(!deltas[id])deltas[id]=patch
      const first=Object.fromEntries(Object.entries(patch.first).map(([k,r])=>[k,r?.at??null]))
      const reads=patch.reads.map(({path,changed,status,first})=>({path,changed,status,at:first?.at??null}))
      Object.assign(slot,{status:'ok',id,first,reads})
      return patch
    }catch(e){
      Object.assign(slot,{status:'error',error:errorText(e)})
      issues.push({left,right,error:errorText(e)})
      return null
    }
  }
  for(const family of plan.families){
    const trials=register.trials.filter(t=>t.family===family.id)
    const points=[]
    for(const trial of trials){
      const {key,fields,seed,slots}=trial
      const anchor=byKey.get(trial.anchor)
      const t=Object.fromEntries(Object.entries(slots).map(([k,slot])=>[k,sources[slot]]))
      const statuses=Object.values(slots).map(k=>receipts[k].status)
      const row={key,family:family.id,fields,seed,status:states.slice(1).find(s=>statuses.includes(s))??'ok'}
      points.push(row);rows.push(row)
      const free=contrast('free',slots.base,slots.cut)
      const replay=contrast('fixed',slots.held,slots.fixed)
      const rechoose=contrast('rechoose',slots.cut,slots.fixed)
      let across=true
      if(anchor.key!==key){
        const changed=pathKeys(fields).filter(p=>!equal(fields[p],anchor.fields[p]))
        const x=contrast('anchorBase',anchor.slots.base,slots.anchorBase,changed)
        const y=contrast('anchorCut',anchor.slots.cut,slots.anchorCut,changed)
        across=!!(x&&y&&!x.first.attempt&&!y.first.attempt)
      }
      if(row.status!=='ok')continue
      try{
        const facts=truth.measure(family,trial,t,old)
        Object.assign(row,facts)
        ok(free&&replay&&rechoose&&across,'missing-comparison')
        pairAssertions(family,trial,t,facts,free,replay)
      }catch(e){
        Object.assign(row,{status:'error',reason:errorText(e)})
        issues.push({key,error:errorText(e)})
      }
    }
    // All same-seed transcript pairs, not just the default vs alternatives.
    for(const [i,p] of trials.entries())for(const q of trials.slice(i+1)){
      if(p.seed!==q.seed)continue
      const changed=pathKeys(p.fields).filter(k=>!equal(p.fields[k],q.fields[k]))
      for(const arm of ['base','cut']){
        const l=p.slots[arm],r=q.slots[arm]
        const delta=contrast('values/'+arm,l,r,changed)
        if(!delta)continue
        try{acrossAssertions(family,arm,sources[l],sources[r],delta)}
        catch(e){issues.push({left:l,right:r,error:errorText(e)})}
      }
    }
    const result=sensitivity(points,{baseline:family.baseline,checks:family.checks,
      expected:trials.map(({seed,fields})=>({seed,fields}))})
    studies.push({family:family.id,...result})
    if(result.undetermined.length)issues.push({family:family.id,error:'incomplete-checks',names:result.undetermined})
    if(family.id==='joint'&&!result.results.r3Use.joint.some(j=>j.fields.length===2&&j.corners.length===2))
      issues.push({family:family.id,error:'interaction'})
    if(family.id==='contest'&&result.results.r3Use.classification!=='mixed')
      issues.push({family:family.id,error:'missing-cross'})
    if(family.id==='duration'&&result.results.r3Use.classification!=='conditional')
      issues.push({family:family.id,error:'missing-duration'})
    if(['unused','rename'].includes(family.id)&&result.affectedChecks.length)
      issues.push({family:family.id,error:'spurious-sensitivity'})
  }
  const legacyRows=rows.flatMap(r=>r.legacyRows??[])
  const legacyMatches=legacyRows.filter(x=>equal(x.actual,x.expected)).map(x=>x.name)
  if(new Set(legacyMatches).size!==old.size)issues.push({error:'legacy-coverage'})
  const successful=Object.values(receipts).filter(r=>r.status==='ok')
  const sum=key=>successful.reduce((n,r)=>n+r.proof[key],0)
  const countsByArm=register.slots.map(s=>({arm:s.arm,trace:sources[s.slot]})).filter(x=>x.trace)
  const blocked=counts(countsByArm.flatMap(({arm,trace})=>trace.events.flatMap(e=>
    (e.audit?.windows??[]).filter(w=>w.outcome==='blocked').map(()=>arm))))
  const summary={accepted:!issues.length,issues,slots:counts(Object.values(receipts).map(x=>x.status)),
    pairs:counts(rows.map(r=>r.status)),comparisons:counts(contrasts.map(c=>c.status)),
    comparisonsByKind:counts(contrasts.map(c=>c.kind)),legacyMatches:legacyMatches.length,
    events:sum('events'),opportunities:sum('opportunities'),observations:sum('observations'),uses:sum('uses'),
    uniqueInputs:new Set(Object.values(archive.slots).map(x=>x.input).filter(Boolean)).size,
    uniqueTraces:Object.keys(archive.traces).length,uniqueDeltas:Object.keys(deltas).length,blocked,
    results:studies.map(x=>({family:x.family,n:x.total,checks:x.checks.length,
      assumptions:x.affectedChecks,seed:x.seedChecks,unknown:x.undetermined}))}
  return {summary,receipts,rows,studies,contrasts,deltas}
}
module.exports={review,authenticate}
