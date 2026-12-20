'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {execFileSync}=require('node:child_process')
const assert=require('node:assert/strict')
const {digest}=require('../prototype/e13/people/foundation.cjs')
const {capture}=require('../prototype/e13/people/capture-fixes.cjs')
const root=path.resolve(__dirname,'..')
const folder='evidence/e13-revocation/'
const read=p=>fs.readFileSync(path.resolve(root,p))
const json=p=>JSON.parse(read(p))
const stable=r=>JSON.parse(JSON.stringify(r,(k,v)=>k==='wallMs'?undefined:v))
const previous='evidence/e13-fixes/manifest.json'
function verifyFiles(){
  assert.equal(digest(read(previous)),'f2cbf1026d3261a403f806f3a856560b3cb6d5d9a9ee0cdf620184cf94a037c3')
  const before=json(folder+'before.json'),after=json(folder+'after.json')
  const files=json(previous).files,changed=[]
  for (const [file,was] of Object.entries(files)) {
    const now=digest(read(file))
    if (now===was) continue
    changed.push(file)
    const name=file.split('/').at(-1)
    assert.equal(was,before.hashes[name],file)
    assert.equal(now,after.hashes[name],file)
  }
  assert.deepEqual(changed.sort(),['prototype/e13/people/person.cjs','prototype/e13/people/study.cjs'])
  const current=JSON.parse(execFileSync(process.execPath,['tools/postaudit/retired.cjs'],{cwd:root,windowsHide:true,encoding:'utf8'}))
  const expected=r=>r.out.map(({id,expected})=>({id,expected}))
  assert.deepEqual(expected(before),expected(after))
  assert.deepEqual(current,after)
  assert.equal(before.out.filter(x=>!x.ok).length,4)
  for(const row of current.out)assert.deepEqual(row.actual,row.expected,row.id)
  return {verified:Object.keys(files).length,changed,expected:expected(current).length,
    failedBefore:4,failedNow:current.out.filter(x=>!x.ok).length}
}
async function verify(){
  const receipt=verifyFiles()
  const comparison=await capture()
  assert.deepEqual(stable(comparison),stable(json('evidence/e13-fixes/results.json')))
  assert.deepEqual(verifyFiles(),receipt)
  console.log(JSON.stringify({version:'E1.3-2..5/offline-3',externalCalls:0,runtime:process.version,...receipt,
    stages:stable(comparison.comparisons),stableDigest:digest(stable(comparison)),
    earlierRegressions:comparison.after.length,remaining:comparison.remaining},null,2))
}
verify().catch(e=>{console.error(e);process.exitCode=1})
