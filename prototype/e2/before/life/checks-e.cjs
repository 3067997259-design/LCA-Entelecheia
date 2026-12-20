'use strict'
// Public, post-execution checks only. Synthetic interventions, thresholds and
// scoring data do not cross the actor boundary.
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const {isDeepStrictEqual:equal}=require('node:util')
const {compare,sensitivity}=require('../pairs/index.cjs')
const {source,sha}=require('./pre.cjs')
const {variant,grid}=require('./variants-e.cjs')
const {run}=require('./runtime.cjs')
const {verify}=require('./verify.cjs')
const {observe}=require('./lifecycle-e.cjs')
const digest=x=>sha(JSON.stringify(x))
const mode=name=>name.startsWith('fixed-')?'fixed':name==='restart'?'restart':name==='old'?'old':
  name==='fault'?'fault':name.startsWith('supply-')?'isolated':'free'
const firsts=d=>Object.fromEntries(Object.entries(d.first).map(([k,r])=>[k,r?.at??null]))
const ordinary=note=>note.usage.map(x=>[x.at,x.held,x.outcome])
const effect=note=>note.legacyUses.length>0&&note.classification==='post-exit-effect'
const stripFlights=transfers=>transfers.map(x=>[x.at,x.amount])
function actualLoss(full,cut){
  return full.usage.filter(x=>x.afterExit&&x.held===full.ids.site&&cut.usage.some(y=>
    x.ordinal===y.ordinal&&x.at===y.at&&y.afterExit&&y.held&&x.held!==y.held)).map(x=>x.at)
}
function proveReadPath(entry,t) {
  return entry.via.every((v,i)=>{
    const event=t.events[v.seq-2]
    if(!event||event.at!==v.at||event.id!==v.id||!event.reads.some(([k,n])=>k===v.read&&n===v.version))return false
    if(!i)return v.version===1
    const before=t.events[entry.via[i-1].seq-2]
    return v.version===before.seq&&before.changes.some(([k])=>k===v.read)
  })
}
function check(name,value,seed,trace,note,isolates,base,prior) {
  const evidence=[]
  const compareTo=(id,expected,actual)=>evidence.push({id,expected,actual,pass:equal(expected,actual)})
  const yes=(id,actual)=>compareTo(id,true,!!actual)
  const reduced=name==='supply-a-only'||name==='supply-b-only'
  const linked=['joint','restart','fixed-self','unused'].includes(name)&&value>0
  const aSurvives=!['supply-b-only','without-a','fixed-without-a','old','fault','calm'].includes(name)
  const bSurvives=!['supply-a-only','without-b','fixed-without-b'].includes(name)
  const ordinaryUses=trace.choices.filter(x=>x.subject===note.ids.visitor)
  const classification=name==='fault'?'technical':name==='calm'?'autonomous-calm':
    name==='unused'?'contact-without-later-use':linked?'post-exit-effect':'no-contact'
  compareTo('classification',classification,note.classification)
  compareTo('complete denominator',reduced?(name==='supply-a-only'?20:6):26,trace.choices.length)
  compareTo('technical window retained',name==='fault'?1:0,trace.technical)
  compareTo('closed household activity',0,note.lifecycle.subscriptions)
  compareTo('post-exit new attempts by old actor',0,note.lifecycle.laterAttempts)
  compareTo('quantity conserved',note.amountBefore,note.amountAfter)
  compareTo('independent contribution',(bSurvives?value:0),note.independent.reduce((s,x)=>s+x.amount,0))
  compareTo('contribution through protected article',aSurvives?2:0,note.contribution.reduce((s,x)=>s+x.amount,0))
  compareTo('actual combined quantity',(bSurvives?value:0)+(aSurvives?2:0),note.basin)
  compareTo('single station identity',linked,note.space.stillPresent)
  compareTo('no final venue occupancy',0,note.space.usageAtEnd)
  compareTo('only unexpanded units may remain dormant',linked?[]:
    [{key:'p:emerge:'+note.ids.cell.unit,due:null,watch:['v:'+note.ids.basin+':water']}],note.lifecycle.remaining)
  if(note.ids.caregiver){
    yes('retired actor schedule',note.lifecycle.lastWindow&&note.lifecycle.release&&note.lifecycle.end)
  }
  if(reduced){
    const original=isolates.find(r=>r.kind===name&&r.seed===seed)
    compareTo('independent trial reproduced before integration',original.digest,digest(trace))
    compareTo('no joint discovery in isolation',null,note.space.birth)
  }else{
    compareTo('no intervention or writer',[],trace.receipts)
    compareTo('later resident opportunities preserved',6,ordinaryUses.length)
  }
  if(linked){
    const ids=note.ids
    const {loan}=note.item
    yes('two independent inlets',ids.stock.id!==ids.feed.id&&ids.stock.from!==ids.feed.from&&
      ids.stock.from!==ids.basin&&ids.stock.to===ids.article&&ids.feed.to===ids.basin)
    yes('independent flow precedes positive joint stock',note.independent[0].at<note.contact?.at&&
      note.independent[0].seq===note.versions[2]?.previous)
    yes('custody, opening and grant precede the transfer',loan?.grant<note.item.placement?.seq&&
      note.item.placement.seq<note.contact.seq&&note.item.attempts[0]?.seq<note.item.placement.seq&&
      trace.events.some(e=>e.action.op==='open'&&e.action.value===true&&e.result.code==='changed'&&e.seq<note.item.placement.seq))
    yes('only actual release clears the grant',loan?.occupied[0]?.seq===note.item.placement.seq&&
      loan.released[0]?.seq===note.item.attempts.at(-1)?.seq&&loan.returned>loan.released[0].seq&&trace.openObligations.length===0)
    yes('item retained, not consumed by care',note.item.holder===ids.caregiver&&
      note.item.resting===null&&note.item.finalWater===0)
    yes('identity materializes only after a positive contact',note.contact.seq<note.space.birth?.seq&&
      note.space.birth.seq>note.contribution.at(-1).seq&&note.space.attempts.filter(r=>r.result==='found').length===1)
    yes('no prior knowledge of the new identity',Object.values(note.observed).every(y=>y.station===note.space.birth.at))
    yes('material sight private to the holder',note.observed[ids.caregiver].moisture===note.item.decision-1&&
      note.observed[ids.keeper].moisture===null&&note.observed[ids.visitor].moisture===null)
    yes('flow schedule independent of display interest',equal(stripFlights(note.contribution),
      isolates.find(r=>r.kind==='supply-a-only'&&r.seed===seed).influx.map(([at,,amount])=>[at,amount])))
    if(value===1)compareTo('same independent input as isolated source B',
      isolates.find(r=>r.kind==='supply-b-only'&&r.seed===seed).influx.map(([at,,amount])=>[at,amount]),
      stripFlights(note.independent))
    if(name!=='unused'){
      yes('later independent chosen and committed use',note.siteUses.some(at=>at>note.contact.at))
      yes('post-exit use while previous actor absent from schedule',note.legacyUses.length>0&&
        note.legacyUses.every(at=>at>note.lifecycle.end.at&&at>note.lifecycle.release.at))
    }
  }
  if(name==='old'){
    const {book,events,now,next,tasks,views}=trace
    compareTo('same prior engine',prior.find(x=>x.seed===seed).worldDigest,digest({book,events,now,next,tasks,views}))
  }
  if(name==='calm'){
    yes('free maintenance of original activity',trace.choices.every(c=>c.outcome==='used'&&c.mode==='free')&&
      note.item.decision!==null&&note.item.finalWater===2&&note.independent.length===1)
  }
  if(name==='unused'){
    yes('contact without actual later use',note.space.birth&&note.usage.some(c=>c.available.includes(note.ids.site))&&
      note.usage.every(c=>c.held===null))
  }
  if(name==='fault'){
    yes('no false consent, refusal or completed task',trace.technical===1&&!trace.obligations.length&&
      !trace.events.some(e=>e.action.op==='answer'))
  }
  if(name==='restart'){
    const {checkpoints,...rest}=trace
    const {checkpoints:ignored,...saved}=base.trace
    compareTo('complete recovery independent of cuts',digest(saved),digest(rest))
    yes('one before contact and one after exit',checkpoints.some(c=>c.before.at<note.contact.at)&&
      checkpoints.some(c=>c.before.at>=note.lifecycle.end.at)&&checkpoints.every(c=>equal(c.before,c.after)))
  }
  let paired=null
  if(name.startsWith('fixed-')||name.startsWith('without-')){
    const d=compare(base.trace,trace)
    const fixed=name.startsWith('fixed-')
    const same=name==='fixed-self'
    const removed=actualLoss(base.note,note)
    paired={first:firsts(d),changedAfterExit:removed,blockedAfterExit:note.usage.filter(y=>y.afterExit&&y.outcome==='blocked').map(x=>x.at)}
    if(fixed){
      compareTo('fixed requests exactly retained',digest(base.trace.requests),digest(trace.requests))
      if(same){
        compareTo('same fixed factual writes',digest(base.trace.events.map(e=>e.changes)),digest(trace.events.map(e=>e.changes)))
      }else{
        compareTo('missing site prevents forced application',
          base.note.siteUses,note.usage.filter(x=>x.outcome==='blocked'&&!x.held).map(x=>x.at))
        compareTo('no fallback while applications fixed',[],trace.unavailable)
      }
    }else{
      compareTo('independent selection changes only when effect exists',base.note.legacyUses,removed)
      yes('both choices were actual uses',note.usage.every(x=>x.outcome==='used'&&x.held))
    }
  }
  return {evidence,kind:mode(name),value,classification:note.classification,study:note,paired}
}

function calibration(){
  const frozen=require('../../../../evidence/e22-extension/B/calibration/shared-v1.json')
  assert.equal(frozen.id,'e1639ff9ad58c8accbf4a9e4f0c127f2558404abfa9611c506503fbf1345aa54')
  for(const [file,expected] of Object.entries(frozen.files)){
    const current=sha(fs.readFileSync(path.resolve(__dirname,'../../../..',file)))
    assert.equal(current,expected,'changed B source: '+file)
  }
  return frozen.id
}
function sensitivityChecks(rows,path,seeds,values) {
  const comparisons=[],inputs=[]
  const expected=seeds.flatMap(seed=>values.map(value=>({fields:{[path]:value},seed})))
  for(const seed of seeds){
    const find=(v,name)=>rows.find(row=>row.seed===seed&&row.value===v&&row.name===name)
    for(const value of values){
      const record=n=>find(value,n)
      const rowsOK=['joint','without-a','without-b','fixed-without-a','fixed-without-b'].every(n=>record(n))
      const point={seed,fields:{[path]:value},status:rowsOK?'ok':'error'}
      if(rowsOK){
        const full=record('joint').note
        const verified=side=>{
          const removed=actualLoss(full,record('without-'+side).note)
          const blocked=record('fixed-without-'+side).note.usage.filter(u=>u.afterExit&&u.outcome==='blocked').map(u=>u.at)
          return removed.length>0&&equal(removed,full.legacyUses)&&equal(removed,blocked)
        }
        point.checks={postExit:effect(full)&&verified('a')&&verified('b'),emergence:!!full.space.birth,
          recovered:full.item.finalWater===0&&!!full.item.loan?.returned}
      }
      inputs.push(point)
    }
    for(let i=0;i<values.length;i++)for(const hi of values.slice(i+1)){
      const lo=values[i],l=find(lo,'joint'),r=find(hi,'joint')
      if(!l||!r){comparisons.push({seed,lo,hi,status:'unavailable'});continue}
      const d=compare(l.trace,r.trace,{paths:[path]})
      const read=d.reads[0]
      const downstream=read.downstream.right
      const later=downstream.filter(x=>x.at>r.note.lifecycle.end.at)
      const different=!equal(ordinary(l.note),ordinary(r.note))
      comparisons.push({seed,lo,hi,status:read.status,first:firsts(d),
        firstRecord:read.right.firstRecord,firstRead:read.first,
        useFirst:d.first.uses,changedUse:different,
        certifiedPath:different?later[0]??null:null,
        allLaterValidated:different?later.length>0&&later.every(x=>proveReadPath(x,r.trace)):null})
    }
  }
  const matrix=sensitivity(inputs,{fields:[path],expected,baseline:{[path]:1},
    checks:['emergence','postExit','recovered']})
  return {inputs,comparisons,matrix}
}
async function collect(log){
  const bSource=calibration()
  const {plan}=source('E')
  const {seeds,E}=plan
  const isolated=require('../../../../evidence/e22-extension/E/1/isolated-first.json')
  const prior=require('../../../../evidence/e22-extension/E/1/before.json').records
  const rows=[]
  function schedule(seed,name,value=1){
    const key=E.grid.includes(name)?name+'-'+value:name
    log('E',seed,key,()=>{
      const base=rows.find(r=>r.name==='joint'&&r.seed===seed&&r.value===value)
      const {setup,options}=variant(name,base?.trace.requests,value)
      const trace=run(setup,seed,options)
      const proof=verify(setup,seed,trace,options)
      const note=observe(trace)
      const summary=check(name,value,seed,trace,note,isolated,base,prior)
      rows.push({key,seed,name,value,trace,note,proof,summary})
      return {setup,options,trace,proof,summary}
    })
  }
  for(const name of E.isolatedFirst)for(const seed of seeds)schedule(seed,name)
  for(const seed of seeds){
    for(const value of E.values)for(const n of E.grid)schedule(seed,n,value)
    for(const n of E.other)schedule(seed,n)
  }
  const calibrated=sensitivityChecks(rows,E.path,seeds,E.values)
  const counts={}
  for(const row of rows){
    const group=mode(row.name)
    counts[group]??={total:0,byClass:{}}
    const code=row.note.classification
    counts[group].total++
    counts[group].byClass[code]=(counts[group].byClass[code]??0)+1
  }
  const enumeration=grid().map(x=>x.fields)
  return {bSource,enumeration,counts,calibrated}
}
module.exports={collect,check,actualLoss,proveReadPath,sensitivityChecks}
