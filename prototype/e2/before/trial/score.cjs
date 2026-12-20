'use strict'
const {limits}=require('./limits.cjs')
const {json,digest,must,pin}=require('./data.cjs')
const {num,ensure,has,bytes,append,exact}=require('./archive.cjs')
const {transcriptRecord}=require('./letters.cjs')
const {gradeSlot,combine,tally}=require('./judgment.cjs')
const {pairReview}=require('./pairing.cjs')

function resources(batch){
  const a=batch.results
  const known=a.filter(r=>r.usage)
  return {registered:a.length,reserved:a.filter(r=>r.code!=='not-run').length,
    launched:a.filter(s=>s.launched).length,complete:a.filter(s=>s.status==='complete').length,
    errors:a.filter(s=>s.status==='error').length,gaps:a.filter(s=>s.status==='gap').length,
    unknown:a.filter(s=>s.code==='unknown-result').length,unstarted:a.filter(s=>s.code==='not-run').length,
    ineligible:a.filter(s=>s.status==='ineligible').length,
    inputBytes:a.reduce((n,s)=>n+(s.inputBytes??0),0),outputBytes:a.reduce((n,s)=>n+(s.outputBytes??0),0),
    returnedTraces:a.filter(s=>s.returnedEvents!=null).length,
    returnedEvents:a.reduce((n,s)=>n+(s.returnedEvents??0),0),
    returnedOpportunities:a.reduce((n,s)=>n+(s.returnedOpportunities??0),0),
    measuredWorkers:known.length,userMicros:known.reduce((n,s)=>n+s.usage.userMicros,0),
    systemMicros:known.reduce((n,s)=>n+s.usage.systemMicros,0),
    peakKiB:known.length?Math.max(...known.map(s=>s.usage.peakKiB)):null,
    measuredElapsedMs:+a.reduce((n,s)=>n+(s.elapsedMs??0),0).toFixed(3),external:0}
}
function transcriptionCost(session,world){
  const results=[],rounds=[]
  let firstFailure=null
  for(const [i,head] of (world.sources.rounds??[]).entries()){
    const number=i+1
    const cmp=transcriptRecord(session,'joint',number)
    pin(cmp.value.head,head,'comparison-source')
    const resourcesByLane={}
    for(const lane of ['A','B','joint']){
      const row=lane==='joint'?cmp:transcriptRecord(session,lane,number)
      if(lane!=='joint')pin(row.pin,cmp.value.seals[lane],'comparison-proposal')
      const receipt=lane==='joint'?row.value.joint:row.value.receipt
      const stats=receipt.stats??{}
      const summary={status:receipt.status,code:receipt.code,launched:stats.launched===true,
        inputBytes:stats.inputBytes??null,outputBytes:stats.outputBytes??null,
        elapsedMs:stats.elapsedMs??null,usage:receipt.reply?.usage??null}
      if(receipt.status!=='complete'&&!firstFailure)
        firstFailure={phase:'transcription',round:number,lane,reason:receipt.code}
      results.push(summary)
      resourcesByLane[lane]={pin:row.pin,...summary}
    }
    rounds.push({number,head,proposals:resourcesByLane})
  }
  return {...resources({results}),rounds,firstFailure}
}
function details(session,ctx,first,replay){
  const d=ensure(session.dir,'observations')
  const sealed=has(session.dir,'score.json'),slots=[],files=[]
  for(const i of ctx.world.tasks.keys()){
    const {slot,all}=gradeSlot(session.ports,ctx,first,replay,i)
    const f=num(i+1)+'.json'
    files.push(f)
    if(has(d,f))must(bytes(d,f,limits.detailBytes).equals(json(all)),'observations-changed')
    else{
      must(!sealed,'missing-observations')
      append(d,f,all,limits.detailBytes)
    }
    slots.push({...slot,detail:f,detailSha:digest(all)})
  }
  exact(d,files)
  return slots
}
function scorecard(session,ctx,first,replay){
  const slots=details(session,ctx,first,replay)
  const checks=slots.flatMap(x=>x.checks),required=checks.filter(x=>x.mandatory)
  const pairing=pairReview(session.ports,ctx,first,slots)
  const direct=ctx.world.route==='kernel'
  const transcription=transcriptionCost(session,ctx.world)
  const repeated=ctx.world.independence?.level==='repeatability-only'
  const qualification=session.mode==='author'&&!ctx.exposure?'eligible-for-review':'practice-only'
  const variants=ctx.world.variants.map(v=>{
    const rows=checks.filter(x=>x.key===v.key)
    const result=combine(rows)
    const included=slots.filter(x=>x.id===v.ordinary||x.id===v.deleted)
    return {...v,category:included.some(s=>s.problem)?'error':result,checks:tally(rows),
      slots:included.map(x=>x.slot),verified:included.every(s=>s.verified),
      selectedBy:direct?null:['A','B'].filter(k=>ctx.world.selected[k].includes(v.key))}
  })
  // Preserve the complete inventory even when the same calculation was
  // requested by both writers. A shared recording is a single measurement.
  const candidates=[]
  for(const s of slots)for(const x of s.candidates){
    const eligible=x.checks.filter(c=>{
      const v=variants.find(v=>v.key===c.variant)
      return v.verified&&v.category==='simulated'&&
        slots.filter(p=>p.id===s.id).every(p=>p.checks.some(r=>r.key===c.variant&&r.arm==='ordinary'&&r.id===c.check&&r.passed))
    })
    if(eligible.length)candidates.push({...x,checks:eligible})
  }
  const integrity=!transcription.firstFailure&&!transcription.unknown&&!first.interrupted&&!replay.interrupted&&!pairing.technical&&
    slots.every(x=>!x.problem&&(x.verified||x.first.status==='gap'&&x.replay.status==='gap'))
  const failed=required.filter(x=>!x.passed).length
  const noErrors=slots.every(x=>x.category!=='error')
  const notIndexed=candidates.filter(x=>!x.known)
  const kernelEvidence=qualification==='eligible-for-review'&&integrity&&noErrors&&required.length>0&&!failed&&notIndexed.length>0
  const gates={integrity,mandatory:required.length,failed,noErrors,
    measurableCandidates:candidates.length,notIndexed:notIndexed.length,independentTranscription:direct?null:false,
    kernelEvidence,readyForAuthor:qualification==='eligible-for-review'&&kernelEvidence}
  const divergence=slots.find(s=>s.firstDifference)
  const firstDifference=transcription.firstFailure??(divergence?
    {slot:divergence.slot,seed:divergence.seed,...divergence.firstDifference}:
    pairing.technical?{reason:'pair-review'}:!integrity?{reason:'interrupted'}:null)
  const original=resources(first),cold=resources(replay)
  const meta=ctx.world.provenance
  const methods=direct?{automation:'not-applicable',independence:null,scope:'kernel-only',
    sameDefaults:null,semanticAccuracy:'not-applicable',automaticUnderstanding:'not-applicable'}:{...ctx.world.paths,
    automation:!ctx.world.independence.history.assisted&&Object.values(ctx.world.paths).every(p=>p==='program')?'program':'assisted',
    independence:ctx.world.independence,scope:repeated?'repeatability-only':'not-independently-verified',
    sameDefaults:true,semanticAccuracy:'unreviewed',automaticUnderstanding:'unproved'}
  const sourceCounts={}
  for(const f of meta.fields??[]){
    const source=typeof f.source==='string'?f.source:'structured'
    sourceCounts[source]=(sourceCounts[source]??0)+1
  }
  const counts={variants:variants.length,programs:ctx.world.programs.length,slots:slots.length,
    verified:slots.filter(s=>s.verified).length,checks:tally(checks),bySlot:tally(slots),byVariant:tally(variants),
    sources:direct?null:sourceCounts,gaps:direct?null:meta.gaps.length,events:slots.reduce((n,s)=>n+(s.metrics?.events??0),0),
    opportunities:slots.reduce((n,s)=>n+(s.metrics?.opportunities??0),0)}
  return {format:'review/2',edition:session.edition,mode:session.mode,route:ctx.world.route,qualification,
    world:ctx.worldPin,executionDigest:ctx.world.executionDigest,question:ctx.questionPin,
    criteria:ctx.criteriaPin,run:first.pin,replay:replay.pin,exposure:ctx.exposure,
    limits:ctx.world.cost,counts,resources:{transcription,first:original,replay:cold},gates,firstDifference,
    methods,coverage:meta.coverage,omitted:meta.omitted,transcriptionDifference:ctx.world.difference,
    variants,selection:ctx.world.selected,pairing,candidates,slots,
    transfer:'unproved',kernelTransfer:'unproved',autonomousDiscovery:'unassessed',
    literaryQuality:'unassessed',independentTranscription:direct?'not-applicable':'unverified',external:0}
}
module.exports={scorecard}
