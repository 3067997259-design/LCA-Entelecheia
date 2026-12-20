'use strict'
// Repository-side verification, independent of the standalone restorer.
// Recompute every member from the Git source commit and check historical
// roots. No contents of the private submission tree are ever inspected.
const fs=require('node:fs'),p=require('node:path'),a=require('node:assert/strict')
const {sha,fileBytes,verify,describe,bounds}=require('./recover.cjs')
const {indexFor,choose}=require('./release.cjs')
const {plan,specification,workers}=require('../plan29.cjs')
const root=p.resolve(__dirname,'../..')
const approved='1cd2ed264ac1577bc8b657ee215bf0dd80104b64'
const draft='e23-pre2.2'
const candidatePin='db86e3e2a98057c471707b70f25ccc4f12582fd4cac2ab0d2e5d31baf6cbdc5f'
const edition='e23-2',oldEdition='e23-1'
const oldPin='de5a86536e22c94e98c56d7303082362ecd9bf85eda9806c2f3a41e0cf76f04c'
const read=name=>fs.readFileSync(p.join(root,name))
const json=name=>JSON.parse(read(name))
const base='prototype/e2/before/'
const folder='evidence/e23-2/'
const packed=(name,pin)=>verify(p.join(root,'sealed/history',name),pin,name)
function history(){
  const path='backups/before-29-20261220T1820Z/'
  const pin=sha(read(path+'before.json'))
  a.equal(pin,'cd08ff7a96b536b1730c5d40aa8ea713452c2d1468ce1a89f9545e78603c18c0')
  const backup=json(path+'before.json'),changed=[]
  a.equal(backup.ref,'0e689548e934ee82ca163e2051d5ac8dedd7fc00')
  a.equal(backup.release.manifestSha256,oldPin)
  a.equal(Object.keys(backup.list).length,520)
  let bytes=0
  for(const [file,entry] of Object.entries(backup.list)){
    a.ok(file.split(/[\\/]/).every(k=>k&&k!=='.'&&k!=='..'&&!k.includes(':')))
    const b=read(path+file)
    a.equal(b.length,entry.size)
    a.equal(sha(b),entry.hash,file)
    bytes+=b.length
    if(!b.equals(read(file)))changed.push(file.replaceAll('\\','/'))
  }
  a.equal(bytes,6813398)
  a.ok(changed.every(f=>['README.md','docs/handoff/engine-status.md'].includes(f)))
  a.equal(sha(read('docs/29-before-blind-trial.md')),'4517ad799d12aee3bc33b991c987e801a8f8e17ae14a2431e3074092c8f42a99')
  const old=packed(oldEdition,oldPin)
  for(const [k,b] of old.files)a.ok(b.equals(read(k)),k)
  const contract='contracts/v1/',contractSha=sha(read(contract+'manifest.json'))
  a.equal(contractSha,'8a9f1a8fe08ad915a1c44fba95ac3e88077df4cb9e20d3b60168cc90117e02fb')
  const c=json(contract+'manifest.json')
  for(const [file,digest] of Object.entries(c.files))a.equal(sha(read(contract+file)),digest)
  return {pin,files:520,bytes,changed,contract:{sha256:contractSha,version:c.version},
    historical:{name:oldEdition,manifest:oldPin,files:old.files.size}}
}
function cold(proof,version){
  const x=json(proof+'receipt.json')
  a.deepEqual(x.edition,describe(version))
  a.deepEqual(x.files,['manifest.json','node.exe','recover.cjs','source.pack'])
  a.equal(x.emptyAtStart,true)
  a.equal(x.unchanged,true)
  a.equal(x.authorRootCreated,false)
  a.equal(x.external,0)
  a.equal(x.tests.tests,3)
  a.equal(x.tests.pass,x.tests.tests)
  a.equal(x.tests.skipped,0)
  a.equal(x.identicalReplays,39)
  a.equal(x.observed.length,x.identicalReplays)
  a.equal(x.public.matchedTraces,18)
  a.equal(x.public.transfer,'unproved')
  a.equal(x.public.external,0)
  a.equal(x.public.independentTranscription,'unverified')
  a.equal(x.public.mode,'known-public-only')
  a.equal(x.public.positive.executionDigest,x.public.negative.executionDigest)
  a.notEqual(x.public.positive.question,x.public.negative.question)
  a.equal(x.public.positive.counts.verified,18)
  a.equal(x.public.negative.counts.verified,18)
  a.equal(x.public.kernel.counts.verified,3)
  return {receipt:sha(read(proof+'receipt.json')),index:x.public.traceIndex,
    matchedOpposites:18,replayed:39,tests:x.tests}
}
function gate(mode,pin){
  a.equal(process.cwd(),root)
  a.ok(['candidate','sealed','published'].includes(mode))
  const baseline=history(),isCandidate=mode==='candidate'
  a.equal(isCandidate,pin===undefined)
  const candidate=packed(draft,candidatePin)
  const chosen=isCandidate?candidate:packed(edition,pin)
  const manifest=chosen.manifest
  a.deepEqual({...manifest,name:draft},candidate.manifest)
  a.equal(manifest.commit,approved)
  a.equal(manifest.allow,'tools/snapshot/e23-2.json')
  const idx=indexFor(approved),expected=choose(idx,manifest.allow)
  a.equal(idx.tree,manifest.tree)
  a.equal(sha(expected.source),manifest.source.sha256)
  a.deepEqual(manifest.files,expected.files)
  for(const [k,b] of chosen.files)a.ok(fileBytes(k,bounds.member).equals(b),k)
  a.equal(sha(fs.readFileSync(process.execPath)),manifest.node.file.sha256)
  const graph=plan(),allow=graph.allow,fromSpec=specification(),map=workers()
  a.deepEqual(allow,json(manifest.allow))
  a.deepEqual([...chosen.files.keys()],[...allow.files,manifest.allow].sort())
  a.deepEqual(json(base+'worker-files.json'),map)
  a.deepEqual(json(base+'frozen.json'),fromSpec)
  const pre=cold(folder+'pre2-2/',candidate)
  let issued=null
  if(!isCandidate){
    issued=cold(folder+'final/',chosen)
    a.equal(pre.index,issued.index)
    a.deepEqual(json(folder+'pre2-2/receipt.json').observed,json(folder+'final/receipt.json').observed)
    a.ok(read(folder+'manifest.json').equals(read('sealed/history/'+edition+'/manifest.json')))
  }
  if(mode==='published'){
    const r=json(folder+'release.json')
    a.equal(r.state,'published')
    for(const [key,val] of Object.entries(describe(chosen)))a.deepEqual(r[key],val)
    for(const [file,hash] of Object.entries(r.proofs))a.equal(sha(read(folder+file)),hash,file)
  }else{
    a.ok(!fs.existsSync(folder+'release.json'))
    if(isCandidate)a.ok(!fs.existsSync('sealed/history/'+edition))
    a.ok(!fs.existsSync('submissions/'+edition))
  }
  return {mode,baseline,package:describe(chosen),candidatePin,source:manifest.source.sha256,tree:manifest.tree,
    approval:'same Git members and byte-identical project inputs',publicOnly:true,
    frozenDependenciesFromOld:Object.keys(graph.baseline).length,workers:graph.workerCounts,
    seeds:fromSpec.limits.seeds,maximum:fromSpec.maximum,pre,issued}
}
if(require.main===module){
  a.ok([3,4].includes(process.argv.length))
  console.log(JSON.stringify(gate(...process.argv.slice(2)),null,2))
}
module.exports={gate,history}
