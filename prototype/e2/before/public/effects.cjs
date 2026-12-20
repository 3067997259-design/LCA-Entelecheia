'use strict'
// Run at the project root. Only existing public inputs and their literal
// committed prefixes. No formal submission, trial, scoring or network.
const {readFileSync:read}=require('node:fs')
const {gunzipSync}=require('node:zlib')
const {isDeepStrictEqual:eq}=require('node:util')
const base='../'
const {verify,observe,known,publicPaths}=require(base+'review.cjs')
const {run}=require(base+'execute.cjs')
const {plan,makeD,makeE}=require(base+'life/review-cases.cjs')
const {source}=require(base+'life/pre.cjs')
const {known:old}=require('../../blind/known.cjs')
const {hash}=require('../../review/ledger.cjs')
const {createHash}=require('node:crypto')
const sha=x=>createHash('sha256').update(x).digest('hex')
const canon=x=>Array.isArray(x)?x.map(canon):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canon(x[k])])):x
const digest=x=>sha(JSON.stringify(canon(x)))
const sources=['review/witness.cjs','review/open.cjs','trial/judgment.cjs','public/effects.cjs']
const version=Object.fromEntries(sources.map(k=>[k,sha(read('prototype/e2/before/'+k))]))
const baseline=JSON.parse(read('evidence/e22-extension/C/v2/reports.json','utf8'))
const report={version,archives:{},count:0,examinedCuts:0,prefixEqual:0,faults:[],unknown:[],nonPublic:[],reasons:{},late:[],technical:[],internal:[],incomplete:{},opposite:{},sameRow:{},missing:{},misattributed:{},counteracting:0,sample:[],summary:[],C:{complete:0,pending:0,viewDiff:[],certificateDiff:[],mismatch:[]}}
const seen=new Set()
function count(obj,k){obj[k]=(obj[k]??0)+1}
function scan(id,setup,t,independent=false){
  if(seen.has(hash(t)))return
  seen.add(hash(t))
  report.count++
  const isKnown=known(setup),publicIds=publicPaths(setup)
  if(!isKnown)report.unknown.push(id)
  const times=[...new Set([setup.start,...t.events.map(e=>e.at),t.now])]
  for(const at of times){
    report.examinedCuts++
    const full=observe(t,null,at)
    if(independent){
      const shorter={...setup,until:at,inputs:setup.inputs.filter(x=>x.at<=at)}
      const trace=run(shorter,t.book.seed)
      verify(shorter,t.book.seed,trace)
      const short=observe(trace)
      if(!eq(short,full))report.late.push({id,at,fields:Object.keys(full).filter(k=>!eq(short[k],full[k]))})
      else report.prefixEqual++
    }
    const last=t.events.findLast(x=>x.at<=at)?.seq??1
    for(const group of ['changes','net','returned','effects','observations','decisions','administrative','transfers','failures']){
      for(const x of full[group]){
        const indices=[x.seq,x.retiredSeq,x.actual,x.netSeq,x.local?.seq].flat().filter(Number.isInteger)
        if(x.at>at||x.retiredAt>at||indices.some(n=>n>last))report.late.push({id,at,group,x})
      }
    }
    for(const right of full.outstanding){
      if(right.asOf>at||right.grant>last||right.returned!==undefined||
        [...right.occupied,...right.released].some(x=>x.seq>last))
        report.late.push({id,at,right})
    }
    for(const item of [...full.effects,...(full.counteracting??[])]){
      const counter=(full.counteracting??[]).includes(item)
      if(counter)report.counteracting++
      const {path,reason,seq}=item
      count(report.reasons,reason)
      if(/\/(interest|quality|ticket|period|duration|attention|care|share|reserve|fatigue|cycles)$/.test(path))
        report.internal.push({id,at,path})
      const net=full.net.find(z=>z.path===path)
      const fields=path.split('/')
      const actors=fields[0]==='entity'?[fields[1]]:fields.slice(2)
      if(!isKnown&&!actors.some(k=>publicIds.has(k)))report.nonPublic.push({id,at,path})
      if(!net||net.before!==item.before||net.after!==item.after||new Set(seq).size<2||
        new Set(item.sources).size<2||!seq.includes(net.seq.at(-1)))report.faults.push({id,at,path,reason:'net-or-support'})
      for(const n of seq){
        const e=t.events.find(x=>x.seq===n)
        if(!e||e.result.status!=='ok')report.technical.push({id,at,path,via:n,result:e?.result})
      }
      const row=full.changes.find(c=>c.path===path&&c.seq[0]===net.seq.at(-1))
      if(!row||!eq(item.netSeq,net.seq)||item.local?.seq!==row.seq[0]||
        item.local?.before!==row.before||item.local?.after!==row.after)count(report.missing,reason)
      if(!path.endsWith('/v/water'))continue
      const idOf=fields[1],delta=row.after-row.before,actual=item.after-item.before
      const streams=full.transfers.filter(x=>x.seq===row.seq[0]&&x.field==='water'&&
        (x.from===idOf||x.to===idOf))
      const sign=x=>x.from===idOf?-x.amount:x.amount
      const source=streams.find(x=>item.sources.includes(x.source))
      if(!source||streams.reduce((a,x)=>a+sign(x),0)!==delta)report.faults.push({id,at,path,reason:'stream'})
      const contribution=sign(source)
      const opposes=Math.sign(contribution)!==Math.sign(actual)||Math.sign(delta)!==Math.sign(contribution)
      if(actual!==delta)count(report.incomplete,reason)
      if(delta!==contribution)count(report.sameRow,reason)
      if(opposes)count(report.opposite,reason)
      if(opposes!==counter||item.local?.delta!==delta||item.local?.contribution!==contribution)
        count(report.misattributed,reason)
      if((['anchor/E','anchor/D'].includes(id)&&[7,8].includes(at))||
        (id==='additional-E/{"period":8,"initial":0}/joint'&&at===8))
        report.sample.push({id,at,item,net,row,actual,delta,contribution,counter})
    }
  }
}
function anchor(name,s){
  try{
    const t=run(s,17)
    verify(s,17,t)
    scan('anchor/'+name,s,t,true)
  }catch(e){report.faults.push({id:name,reason:e.message})}
}
for(const batch of ['D','E'])anchor(batch,source(batch).setup)
for(const {id,setup} of old())anchor(id,setup)
for(const part of ['D/1/records','E/1/records','C/v2/trace']){
  const rows=gunzipSync(read('evidence/e22-extension/'+part+'.jsonl.gz')).toString().trimEnd().split('\n')
  report.archives[part]=rows.length
  for(const line of rows){
    const {key,ordinal,setup,trace}=JSON.parse(line)
    if(part==='C/v2/trace'){
      const old=baseline[ordinal-1]
      if(!trace){report.C.pending++;continue}
      const all=observe(trace),view=digest(all),certificates=all.effects.map(({path,reason})=>({path,reason}))
      report.C.complete++
      if(digest(trace)!==old.trace||digest(setup)!==old.initial||all.changes.length!==old.changes||all.net.length!==old.net)
        report.C.mismatch.push(ordinal)
      if(view!==old.view)report.C.viewDiff.push({ordinal,previous:old.view,current:view})
      if(!eq(certificates,old.certificates))report.C.certificateDiff.push({ordinal,previous:old.certificates,current:certificates})
    }
    if(!setup||!trace)continue
    try{scan(part+'/'+(key??ordinal),setup,trace)}catch(e){report.faults.push({id:key??ordinal,reason:e.message})}
  }
}
for(const point of plan.E.points){
  const result={...point}
  for(const name of ['joint','without-a','without-b']){
    const {setup}=makeE(point,name)
    const t=run(setup,17)
    verify(setup,17,t)
    scan('additional-E/'+JSON.stringify(point)+'/'+name,setup,t)
    const at=observe(t,null,14)
    const birth=at.changes.find(x=>x.path.startsWith('entity/x-')&&x.after===true)
    const effects=at.effects.map(e=>e.reason)
    result[name]={born:birth?.at??null,dual:effects.includes('multiple-pivotal-inflows'),
      actualUse:effects.includes('use-after-natural-appearance'),known:known(setup)}
  }
  report.summary.push(result)
}
for(const name of plan.D.variants){
  const {setup,options}=makeD(name)
  const t=run(setup,17,options)
  scan('additional-D/'+name,setup,t)
}
const errors=['faults','late','technical','internal','unknown','nonPublic'].some(k=>report[k].length)||
  report.C.mismatch.length||report.C.certificateDiff.length||
  Object.keys(report.missing).length||Object.keys(report.misattributed).length
report.ok=!errors
console.log(JSON.stringify(report,null,2))
if(errors)process.exitCode=1
