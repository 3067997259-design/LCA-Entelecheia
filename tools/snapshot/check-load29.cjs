'use strict'
// Public-only upper-branch calibration. Verify cold reruns separately from
// per-process telemetry. A result about sampled rows is not a full-domain claim.
const fs=require('node:fs'),p=require('node:path'),a=require('node:assert/strict')
const {sha,verify}=require('./recover.cjs')
const root=p.resolve(__dirname,'../..')
const read=file=>fs.readFileSync(p.join(root,file))
const json=file=>JSON.parse(read(file))
const data='evidence/e22-extension/F/limits/'
function verifyLoad(stage,capsule){
  const key=stage==='final'?'e23-2':'e23-pre2.3'
  a.ok(['pre2-3','final'].includes(stage))
  const part=data+stage+'/'
  const receipt=json(part+'registration.json'),plan=json(part+'plan.json')
  const raw=read(part+'observed.json'),obs=JSON.parse(raw),pass=json(part+'pass.json')
  a.deepEqual(pass,{ok:true,pin:obs.pin,scorePin:obs.score,index:obs.indexSha256,observed:sha(raw)})
  a.equal(receipt.edition,key)
  a.equal(receipt.mode,'public')
  a.equal(receipt.calibration,'hydro-wide')
  a.equal(receipt.pin,capsule.pin)
  a.equal(receipt.source,capsule.manifest.source.sha256)
  a.equal(receipt.script,sha(read('tools/snapshot/load29.cjs')))
  a.equal(receipt.material,sha(capsule.files.get('prototype/e2/before/public/hydro.txt')))
  const earlier=json(data+'pre2-2/observed.json')
  a.equal(receipt.wide,earlier.wide)
  for(const [k,v] of Object.entries(receipt))a.deepEqual(obs[k],v)
  a.equal(plan.world,obs.world)
  a.equal(plan.executionDigest,obs.executionDigest)
  a.equal(plan.variants.length,12)
  a.equal(plan.rounds.length,5)
  a.equal(plan.coverage.exhaustive,false)
  a.equal(plan.coverage.allocation.uncoveredSet.length,6)
  a.equal(plan.coverage.uncovered,6)
  a.deepEqual(plan.cost,obs.limits)
  a.deepEqual(plan.cost,JSON.parse(capsule.files.get('prototype/e2/before/frozen.json')).maximum.language)
  a.equal(plan.cost.reservedBytes,1722*1024*1024)
  a.ok(obs.storageBytes>0&&obs.storageBytes<plan.cost.reservedBytes)
  a.ok(plan.cost.reservedBytes<plan.cost.dataRootLimit)
  a.equal(obs.revisions.length,8)
  a.equal(new Set(obs.revisions).size,8)
  a.equal(obs.qualification,'practice-only')
  a.equal(obs.scope,'repeatability-only')
  a.equal(obs.kernelTransfer,'unproved')
  a.equal(obs.transfer,'unproved')
  a.equal(obs.index.length,72)
  a.equal(obs.indexSha256,sha(Buffer.from(JSON.stringify(obs.index)+'\n')))
  a.equal(obs.omitted,6)
  a.equal(obs.counts.verified,72)
  a.equal(obs.slotsKnown,72)
  a.equal(obs.checks,3456)
  a.equal(obs.firstDifference,null)
  a.ok(obs.gates.integrity&&obs.gates.noErrors&&!obs.gates.failed&&!obs.gates.readyForAuthor)
  a.equal(obs.gates.notIndexed,0)
  for(const [i,r] of obs.index.entries()){
    a.equal(r.slot,i+1)
    a.equal(r.seed,[17,43,107][i%3])
    a.equal(r.trace,r.replay)
    for(const k of ['trace','input','observation'])a.match(r[k],/^[0-9a-f]{64}$/)
  }
  const omitObservation=({observation,...r})=>r
  a.deepEqual(obs.index.map(omitObservation),earlier.index.map(omitObservation))
  a.equal(obs.executionDigest,earlier.executionDigest)
  a.deepEqual(obs.dependence,earlier.dependence)
  a.deepEqual(obs.counts,earlier.counts)
  const measured={}
  for(const [k,n] of [['transcription',15],['first',72],['replay',72]]){
    const c=obs.resources[k]
    a.equal(c.measuredWorkers,n)
    a.equal(c.complete,n)
    a.equal(c.registered,n)
    a.equal(c.launched,n)
    a.equal(c.unknown+c.errors+c.gaps+c.unstarted+c.ineligible+c.external,0)
    a.ok(c.measuredElapsedMs>0&&c.measuredElapsedMs<=15000*n)
    if(k!=='transcription'){
      a.equal(c.returnedEvents,obs.counts.events)
      a.equal(c.returnedOpportunities,obs.counts.opportunities)
    }
    measured[k]={count:n,ms:c.measuredElapsedMs,cpuMicros:c.systemMicros+c.userMicros,peakKiB:c.peakKiB}
  }
  const classification=rows=>{
    a.equal(rows.length,1)
    const row=rows[0],seen={}
    a.deepEqual(row.undetermined,row.checks)
    a.equal(row.results.length,row.checks.length)
    for(const [name,status,result] of row.results){
      a.ok(row.checks.includes(name))
      a.equal(status,'undetermined')
      seen[result]=(seen[result]??0)+1
    }
    return seen
  }
  const projection={primary:classification(obs.dependence),deleted:classification(obs.deleted)}
  a.deepEqual(projection,{primary:{stable:83,conditional:14},deleted:{stable:45,conditional:2}})
  // The first high-branch trial completed both executions before the
  // external reference-identity assertion failed. Preserve every reading.
  const stopped=json(data+'pre2-3-first/observed.json')
  const failure=json(data+'pre2-3-first/failure.json')
  a.equal(failure.step,'expectations')
  a.match(failure.message,/same structure but are not reference-equal/)
  a.equal(failure.pin,stopped.pin)
  a.equal(failure.source,obs.source)
  for(const k of ['source','material','wide','executionDigest','checks','index','counts','gates','limits','coverage',
    'omitted','dependence','deleted','qualification','scope','firstDifference'])a.deepEqual(obs[k],stopped[k],k)
  if(stage==='final'){
    const prior=json(data+'pre2-3/observed.json')
    for(const k of ['source','material','wide','executionDigest','checks','index','counts','gates','limits','coverage',
      'omitted','dependence','deleted','qualification','scope','firstDifference'])a.deepEqual(obs[k],prior[k],k)
  }
  const proofs={}
  for(const sub of ['pre2-2','pre2-3-first',stage]){
    for(const file of ['registration','plan','observed',sub==='pre2-3-first'?'failure':'pass']){
      const rel=sub+'/'+file+'.json'
      proofs[rel]=sha(read(data+rel))
    }
  }
  return {stage,pin:obs.pin,observed:pass.observed,index:pass.index,measured,bytes:obs.storageBytes,projection,proofs,
    omitted:obs.omitted,events:obs.counts.events,opportunities:obs.counts.opportunities,external:0}
}
if(require.main===module){
  const [name,pin]=process.argv.slice(2)
  a.ok(['e23-2','e23-pre2.3'].includes(name))
  const checked=verify(p.join(root,'sealed/history',name),pin,name)
  console.log(JSON.stringify(verifyLoad(name==='e23-2'?'final':'pre2-3',checked),null,2))
}
module.exports={verifyLoad}
