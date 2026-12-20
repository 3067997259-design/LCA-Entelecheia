'use strict'
// Local pre-release accounting. Bind all selected public evidence, including
// historical failures, to committed Git bytes. Never search an intake root.
const a=require('node:assert/strict'),fs=require('node:fs'),p=require('node:path')
const {execFileSync}=require('node:child_process'),{createHash}=require('node:crypto')
const root=p.resolve(__dirname,'..'),base='evidence/e22-extension/'
const sum=(b,alg='sha256')=>createHash(alg).update(b).digest('hex')
const read=k=>fs.readFileSync(p.join(root,k))
const raw=k=>read(base+k)
const parse=b=>JSON.parse(b.toString('utf8').replace(/^\ufeff/u,''))
const get=k=>parse(raw(k+'.json'))
const sha=k=>sum(raw(k))
const group='08'
function match(file,entry){
  const data=raw(file)
  a.equal(sum(data),entry.sha256,file)
  a.equal(data.length,entry.bytes,file)
}
function registered(commit){
  a.match(commit,/^[a-f0-9]{40}$/)
  const files=execFileSync('git',['--no-replace-objects','ls-tree','-r','-z',commit,'--',base],{cwd:root,windowsHide:true})
  const items=files.toString().split('\0').filter(Boolean),records={},families={}
  let total=0
  for(const item of items){
    const [,id,file]=/^100(?:644|755) blob ([0-9a-f]{40})\t([^\0\t]+)$/u.exec(item)
    a.ok(file.startsWith(base)&&file.split('/').every(x=>x&&!x.startsWith('.')&&!/[:\\]/.test(x)))
    const data=read(file)
    const hash=sum(Buffer.concat([Buffer.from('blob '+data.length+'\0'),data]),'sha1')
    a.equal(hash,id,file)
    const key=file.slice(base.length)
    records[key]=sum(data)
    total+=data.length
    const folder=key.split('/')[0]
    families[folder]=(families[folder]??0)+1
  }
  for(const folder of ['A','B','C','D','E','F','regression','historical'])a.ok(families[folder]>0)
  const directory='prototype/e2/before/'
  const pack=parse(read('tools/snapshot/e23-2.json'))
  const graph=parse(read(directory+'worker-files.json'))
  const graphSets={}
  for(const lane of ['transcription','execution']){
    for(const member of graph[lane])a.ok(pack.files.includes(member),member)
    graphSets[lane]=graph[lane].length
  }
  return {commit,tree:sum(files),files:items.length,total,families,records,workers:graphSets}
}
function batches(){
  const h=get('historical/recovered')
  a.equal(h.callsToModels,0)
  a.deepEqual(Object.keys(h.batches).sort(),['A','B','C','D','E'])
  const source=get('A/v1/index')
  a.equal(source.rejected,22)
  a.equal(source.claimsUnresolved,0)
  a.equal(source.externalCalls,0)
  a.equal(Object.keys(source.hashes).length,11)
  for(const [k,x] of Object.entries(source.hashes))a.equal(sha('A/v1/'+k),x)
  for(const r of Object.values(source.coverage)){
    a.equal(r.supported,r.fields)
    a.equal(r.unhandledClaims,0)
    a.equal(r.mapped+r.excluded+r.pending,r.claims)
  }
  const lock=sha('B/v1/lock.json'),study=get('B/v1/summary'),manifest=get('B/v1/manifest')
  a.equal(lock,study.lock)
  a.equal(lock,manifest.lock)
  a.equal(lock,h.batches.B.result.lock)
  a.equal(sha('B/v1/manifest.json'),'608f5d7b5a7c38125f212a5736d83d5b5133a1b3f7f7daa973c88dec8d9aa3c2')
  for(const [k,x] of Object.entries(manifest.files))match('B/v1/'+k,x)
  const r=study.summary
  a.ok(r.accepted&&!r.issues.length)
  a.deepEqual([r.slots.ok,r.pairs.ok,r.comparisons.ok,r.legacyMatches,study.cold.checked,
    study.cold.different,study.external],[234,45,267,18,234,0,0])
  a.equal(study.cold.expected,study.cold.actual)
  a.equal(h.batches.B.result.actual,study.cold.actual)
  const index=get('C/v3/index'),c=get('C/v3/revision')
  a.equal(index.externalCalls,0)
  for(const [k,x] of Object.entries(index.files))a.equal(sha('C/v3/'+k),x,k)
  for(const row of Object.values(index.coverage)){
    a.equal(row.unhandledClaims,0)
    a.equal(row.terminals,row.supportedTerminals)
  }
  a.deepEqual(c.changes.map(x=>[x.before,x.after,x.unchanged.length,x.deltas.length]),
    [['v1','v2',8,15],['v2','v3',8,12]])
  a.deepEqual([c.original.rows,c.original.eligible,c.original.unavailable,c.original.ref,c.original.noRef,
    c.original.currentTrace,c.original.known],[141,135,6,102,3,33,135])
  const life={}
  for(const [key,n,extra] of [['D',36,33],['E',75,120]]){
    const m=get(key+'/1/manifest'),t=get(key+'/1/results'),review=get(key+'/review/after')
    a.equal(h.batches[key].result.checked,n)
    a.equal(m.checked,n)
    for(const [name,hash] of Object.entries(m.artifacts))a.equal(sha(key+'/1/'+name),hash)
    a.deepEqual(t.stats.counts,{complete:n-3,technical:3,error:0,timeout:0,mismatch:0})
    a.equal(t.slots.length,n)
    a.equal(review.stats.total,extra)
    a.equal(review.stats.failed+review.stats.failPairs,0)
    a.equal(review.rows.length,extra)
    life[key]={registered:n,counts:t.stats.counts,events:t.stats.events,windows:t.stats.windows,review:review.stats}
    if(key==='E'){
      a.deepEqual(t.counts.free,{total:33,byClass:{'no-contact':21,'post-exit-effect':6,'autonomous-calm':3,'contact-without-later-use':3}})
      life[key].free=t.counts.free
    }
  }
  return {A:{sources:source.coverage,rejected:source.rejected},B:{primary:r.slots.ok,replayed:study.cold.checked,
    comparisons:r.comparisons.ok,legacy:r.legacyMatches,events:r.events,windows:r.opportunities},
    C:{...c.original,tracks:index.tracks},...life}
}
function trials(){
  const dir='F/'+group+'/',run=get(dir+'results'),plan=get(dir+'plan'),proof=get(dir+'independent-1')
  const cross=get(dir+'comparison-1')
  a.equal(cross.status,'pass')
  a.equal(cross.external,0)
  a.deepEqual(run.drift,[])
  a.equal(run.external,0)
  a.equal(run.pass,true)
  a.equal(run.firstDifference,null)
  match(dir+'plan.json',run.inventory)
  a.equal(run.inventory.sha256,proof.manifest)
  a.equal(run.results.length,12)
  a.deepEqual(run.results.map(v=>v.id),plan.commands.map(v=>v.id))
  for(const r of run.results){
    a.ok(r.pass&&!r.diagnostics&&!r.reason&&!r.signal&&r.exit===0)
    match(dir+r.output.file,r.output)
  }
  for(const [file,info] of Object.entries(plan.files)){
    const b=read(file)
    a.equal(b.length,info.bytes,file)
    a.equal(sum(b),info.sha256,file)
  }
  a.equal(proof.sessions,21)
  a.equal(proof.external,0)
  a.equal(proof.rows.length,21)
  const expected={programs:41,slots:123,first:118,replay:113,transcription:27,verified:113,events:1121,opportunities:623}
  for(const [key,amount] of Object.entries(expected)){
    a.equal(proof.totals[key],amount,key)
    a.equal(proof.rows.reduce((n,r)=>n+r[key],0),amount,key)
  }
  a.deepEqual(proof.rows.filter(v=>v.verified!==v.slots).map(v=>[v.title,v.slots,v.first,v.replay,v.verified]),[
    ['Cafe-unresolved',3,0,0,0],['interruption-run',3,1,1,1],
    ['interruption-replay',3,3,1,1],['interruption-budget',9,9,6,6]
  ])
  const effect=get('F/effect/ledger'),controls=get('F/effect/controls-after'),auth=get('F/lineage/checked')
  a.ok(controls.ok)
  a.deepEqual(effect.classified,{effects:1578,counteracting:63,controlled:54})
  a.equal(effect.cuts,2869)
  a.equal(effect.programs,207)
  a.deepEqual([auth.checks,auth.before,auth.after],[14,10,0])
  const seen=get('F/disclosures/after')
  a.equal(seen.rows.length,33)
  a.equal(seen.missed+seen.untagged+seen.unlisted,0)
  return {round:group,files:Object.keys(plan.files).length,steps:run.results.length,
    sessions:proof.sessions,...proof.totals,cuts:effect.cuts,classified:effect.classified,
    crossRound:auth.checks,version:plan.runtime}
}
function regressions(){
  const output={}
  const selections=[
    ['original-b','original','original',381],
    ['added-c','added','added',190],
    ['history-b','legacy','python fixed e13-current e21 e21-independent contracts open-2 cross ledger strict reader paired j0 peer-j1 peer-j2 peer-j2-time peer-open-2 known graph previous-controls baseline frozen public-only'],
    ['extension-d','extension','source-closure published A B-lock B-campaign B-audit C cross-C perception restrictions permissions authority admission known-variants cuts fixed-origin net-ledger C-versions receipt-history receipt-current cross-round first-dispatch paired-archive paired-load DE']
  ]
  for(const [folder,mode,expected,count] of selections){
    const dir='regression/'+folder+'/',data=get(dir+'receipt')
    a.equal(data.mode,mode)
    a.equal(data.externalCalls,0)
    a.equal(data.completed,true)
    a.equal(data.executable,sum(fs.readFileSync(process.execPath)))
    a.deepEqual(data.steps.map(step=>step.key),expected.split(' '))
    for(const step of data.steps){
      a.ok(step.status===0&&!step.signal)
      match(dir+step.key+'.txt',{sha256:step.log,bytes:step.bytes})
      if(step.diagnostics)a.equal(sha(dir+step.key+'-stderr.txt'),step.diagnostics)
      if(count)a.deepEqual(step.tests,{tests:count,pass:count,fail:0,cancelled:0,skipped:0,todo:0})
    }
    output[mode]={folder,receipt:sha(dir+'receipt.json'),steps:data.steps.length,...(count?{tests:count}:{})}
  }
  return output
}
function full(commit){
  const inventory=registered(commit)
  const cases=batches(),F=trials(),checks=regressions()
  const held=['A/legacy/coarse.json','A/v1/before.txt','B/legacy/observed.txt','C/permissions/before.json',
    'C/admission/before.json','C/admission/intermediate.json','C/admission/detachment.json',
    'D/1/test-before.txt','D/review/before.json','E/review/before.json','F/effect/before.json',
    'F/effect/controls-before.json','F/lineage/before.json','F/lineage/first-check.txt','F/disclosures/before.json',
    'regression/extension-b/receipt.json','historical/attempt-1.json']
  for(const file of held)a.equal(inventory.records[file],sha(file))
  for(const n of Object.values(checks))a.equal(n.receipt,inventory.records['regression/'+n.folder+'/receipt.json'])
  a.equal(inventory.records['F/'+group+'/results.json'],sha('F/'+group+'/results.json'))
  return {format:'acceptance/2',publicOnly:true,unknownTransfer:'unproved',independentTranscription:'unverified',
    ...cases,F,checks,inventory}
}
module.exports={batches,trials,regressions,full}
if(require.main===module){
  a.equal(process.argv.length,3)
  console.log(JSON.stringify(full(process.argv[2]),null,2))
}
