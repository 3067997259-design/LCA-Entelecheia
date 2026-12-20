'use strict'
// Current cross-check, explicitly distinct from D's byte-locked historical
// source verification. Only the audited initial-window encoder may differ.
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const path=require('node:path')
const {gunzipSync}=require('node:zlib')
const {sha}=require('./pre.cjs')
const {execute}=require('./capture.cjs')
const {verify}=require('./verify.cjs')
const read=file=>readFileSync(path.resolve(__dirname,'../../../..',file))
const D='evidence/e22-extension/D/1/'
const pinned='439dd5002e80a05a8026e59b6688c7e7507efd4dcc1d2517696ef32159089f30'
const revised='bbd6b2403392741584d0a740d4c25994924e3639c460bee11c874510f6bb891e'
async function review(){
  const file=read(D+'manifest.json')
  assert.equal(sha(file),pinned)
  const original=JSON.parse(file)
  const changed=[]
  for(const [filename,before] of Object.entries(original.sources)){
    const after=sha(read(filename))
    if(before!==after)changed.push({filename,before,after})
  }
  assert.deepEqual(changed.map(x=>[x.filename,x.after]),[['prototype/e2/before/life/verify.cjs',revised]])
  for(const [filename,digest] of Object.entries(original.artifacts))assert.equal(sha(read(D+filename)),digest)
  const receipt=JSON.parse(read(D+'results.json'))
  const raw=gunzipSync(read(D+'records.jsonl.gz'),{maxOutputLength:8*1024*1024})
  assert.equal(sha(raw),original.fullRecordsSha256)
  const lines=raw.toString().trimEnd().split('\n')
  assert.equal(lines.length,36)
  for(const [i,line] of lines.entries()){
    assert.equal(sha(line+'\n'),receipt.slots[i].recordSha256)
    const {setup,seed,options,trace,proof}=JSON.parse(line)
    assert.deepEqual(verify(setup,seed,trace,options),proof)
  }
  const now=await execute('D')
  assert.ok(raw.equals(now.raw))
  assert.deepEqual(receipt,now.data)
  return {historical:'27fcb5302fdbb9b752088c8c1258df6f84b1b7c1',manifest:pinned,
    checkedSources:Object.keys(original.sources).length,changed,
    artifacts:Object.keys(original.artifacts).length,records:lines.length,
    archivedDigest:sha(raw),currentDigest:sha(now.raw),sameBytes:true,
    assessment:'Only first-window task field order in the independent reviewer changed. World and policy bytes are unchanged.'}
}
if(require.main===module)review().then(x=>console.log(JSON.stringify(x,null,2)))
  .catch(e=>{console.error(e);process.exitCode=1})
module.exports={review}
