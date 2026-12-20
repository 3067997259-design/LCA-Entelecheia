'use strict'
// Current reviewer of two immutable historical archives. Both modes are
// read-only. --print emits a manifest to stdout, --verify also requires the
// already published manifest. Never treats new sources as historical ones.
const {readFileSync,readdirSync}=require('node:fs')
const path=require('node:path')
const {gunzipSync}=require('node:zlib')
const assert=require('node:assert/strict')
const {isDeepStrictEqual:equal}=require('node:util')
const {sha}=require('./pre.cjs')
const {execute}=require('./capture.cjs')
const {run}=require('./runtime.cjs')
const {verify}=require('./verify.cjs')
const {followup,cuts,plan,lock}=require('./review-cases.cjs')
const root=path.resolve(__dirname,'../../../..')
const read=file=>readFileSync(path.join(root,file))
const json=object=>Buffer.from(JSON.stringify(object,null,2)+'\n')
const life='prototype/e2/before/life/'
const folder=b=>'evidence/e22-extension/'+b+'/'
const revised={
  'senses.cjs':'208362b284ab74bb8a01c67fb3a92d9462b7e164a0cb0b010cd4ad3b88edff98',
  'audit-views.cjs':'27e58c83c27d4b9199e179627a90d3112d75a2643cba7289eb6e58ac2b268385',
  'verify.cjs':'b102d8730ab4d7fde6130627294950b9800d6c65e490a8f7e9bcf0d70393b938',
  'lifecycle-e.cjs':'fb0711c2cd5bade090f3412d8ebe686cd5054183267e3838500644f805594396'
}
function inventory(base){
  const files=readdirSync(path.join(root,base)).filter(x=>x!=='manifest.json').sort()
  return Object.fromEntries(files.map(name=>[name,sha(read(base+name))]))
}
function historical(batch) {
  const base=folder(batch)+'1/'
  const spec=plan.originals[batch]
  const file=read(base+'manifest.json')
  assert.equal(sha(file),spec.manifest)
  const prior=JSON.parse(file)
  assert.equal(prior.node,process.version)
  assert.equal(prior.plan,plan.plan)
  assert.equal(prior.checked,spec.rows)
  const exceptions=Object.keys(revised).filter(k=>batch==='E'||k!=='lifecycle-e.cjs').sort()
  const diff=[]
  for(const [name,before] of Object.entries(prior.sources)){
    const after=sha(read(name))
    if(before!==after){
      assert.ok(name.startsWith(life))
      assert.equal(after,revised[name.slice(life.length)],'source drift '+name)
      diff.push({name,before,after})
    }
  }
  assert.deepEqual(diff.map(x=>x.name),exceptions.map(k=>life+k))
  assert.deepEqual(inventory(base),prior.artifacts)
  const raw=gunzipSync(read(base+'records.jsonl.gz'),{maxOutputLength:536870912})
  assert.equal(sha(raw),prior.fullRecordsSha256)
  const results=JSON.parse(read(base+'results.json'))
  const records=raw.toString('utf8').trimEnd().split('\n')
  assert.equal(records.length,spec.rows)
  const rows=[]
  for(const [i,line] of records.entries()){
    const {seed,setup,options,trace,proof,key}=JSON.parse(line)
    const row=results.slots[i]
    assert.equal(key,row.key)
    assert.equal(sha(line+'\n'),row.recordSha256)
    assert.deepEqual(verify(setup,seed,trace,options),proof)
    // Restart after every tick, retaining each opportunity and every kind
    // of personal evidence. Exclude only the added restart receipts.
    const controls={...options,restart:cuts(setup)}
    const dense=run(setup,seed,controls)
    const confirmation=verify(setup,seed,dense,controls)
    const pass=equal({...trace,checkpoints:[]},{...dense,checkpoints:[]})
    assert.ok(pass,'dense cut '+key)
    rows.push({key,pass,checkpoints:confirmation.checkpoints})
  }
  const total=rows.length,count=rows.reduce((n,x)=>n+x.checkpoints,0)
  assert.equal(count,spec.allCuts)
  assert.deepEqual({rows,total,cuts:count,failures:[]},JSON.parse(read(folder(batch)+'review/all-cuts-before.json')))
  return {raw,receipt:{...spec,sources:Object.keys(prior.sources).length,
    artifacts:Object.keys(prior.artifacts).length,diff,records:sha(raw),denseRestartEqual:true}}
}
function diagnostics(batch) {
  const base=folder(batch)+'review/'
  const before=JSON.parse(read(base+'before.json')),after=JSON.parse(read(base+'after.json'))
  const current=followup(batch)
  assert.deepEqual(current,after)
  assert.equal(before.lock,lock)
  assert.equal(after.lock,lock)
  assert.equal(before.rows.length,plan[batch].slots)
  assert.equal(before.stats.failed,batch==='D'?6:30)
  assert.equal(after.stats.failed,0)
  assert.equal(after.stats.failPairs,0)
  assert.equal(before.hashes['review-cases.cjs'],after.hashes['review-cases.cjs'])
  const oldSources=JSON.parse(read(folder('E')+'1/manifest.json')).sources
  for(const [k,v] of Object.entries(before.hashes))
    if(k!=='review-cases.cjs')assert.equal(oldSources[life+k],v,'pre-fix source '+k)
  const revisedTraces=[]
  for(const [i,a] of after.rows.entries()){
    const b=before.rows[i]
    for(const k of ['name','seed','initial','period','input','requests','windows','events','technical','cuts'])
      assert.equal(a[k],b[k],k)
    const containsPartial=batch==='D'&&['two-partially-cleared','two-empty'].includes(a.name)
    assert.equal(a.trace!==b.trace,containsPartial,'unexpected changed case')
    if(containsPartial)revisedTraces.push([a.seed,a.name])
    assert.equal(a.pass,true)
  }
  assert.deepEqual(before.pairs,after.pairs)
  return {before:before.stats,after:after.stats,revisedTraces,applicationDigestsUnchanged:true,
    both:after.pairs.filter(p=>p.actual.both).length}
}
async function review(batch) {
  assert.ok(['D','E'].includes(batch))
  const {raw,receipt}=historical(batch)
  const current=await execute(batch)
  assert.ok(raw.equals(current.raw),'historical raw bytes')
  assert.ok(read(folder(batch)+'1/results.json').equals(json(current.data)),'historical results bytes')
  const observation=diagnostics(batch)
  const scripts=['review-plan.json','review-cases.cjs','review-de.cjs','review.test.cjs']
  return {edition:'public-followup/1',batch,node:process.version,offline:true,plan:lock,
    command:'node --permission --allow-fs-read=. --max-old-space-size=192 '+life+'review-de.cjs --verify '+batch,
    history:{...receipt,currentRecords:sha(current.raw),sameRawBytes:true,sameResultsBytes:true},
    observation,
    scripts:Object.fromEntries(scripts.map(file=>[life+file,sha(read(life+file))])),
    artifacts:inventory(folder(batch)+'review/')}
}
async function main(method='--verify',which){
  assert.ok(['--verify','--print'].includes(method))
  for(const batch of (which?[which]:['D','E'])){
    const receipt=await review(batch)
    if(method==='--verify'){
      const saved=JSON.parse(read(folder(batch)+'review/manifest.json'))
      assert.deepEqual(receipt,saved)
      console.log(JSON.stringify({batch,review:receipt.edition,rows:receipt.history.rows,cuts:receipt.history.allCuts,
        raw:receipt.history.currentRecords,extra:receipt.observation.after}))
    }else console.log(JSON.stringify(receipt,null,2))
  }
}
if(require.main===module)main(...process.argv.slice(2)).catch(e=>{console.error(e);process.exitCode=1})
module.exports={review}
