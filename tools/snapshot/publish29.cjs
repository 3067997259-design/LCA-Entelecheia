'use strict'
// Issuance is a single create-only operation, after the two verified
// packages, independent receipts and public-only regressions have been bound.
const a=require('node:assert/strict'),fs=require('node:fs'),p=require('node:path')
const {gate}=require('./check29.cjs')
const {sha}=require('./recover.cjs')
const folder=p.resolve(__dirname,'../../evidence/e23-2')
const read=k=>fs.readFileSync(p.join(folder,k))
const json=k=>JSON.parse(read(k))
function publish(pin){
  a.match(pin,/^[0-9a-f]{64}$/)
  a.ok(!fs.existsSync(p.join(folder,'release.json')))
  const checked=gate('sealed',pin)
  a.deepEqual(checked,json('final/checked.json'))
  const previous=json('pre2-3/checked.json')
  a.equal(previous.mode,'candidate')
  a.equal(previous.source,checked.source)
  a.equal(previous.tree,checked.tree)
  a.equal(previous.package.manifestSha256,checked.candidatePin)
  a.equal(previous.package.commit,checked.package.commit)
  a.deepEqual(previous.pre,checked.pre)
  a.deepEqual(previous.tryLoad,checked.tryLoad)
  a.deepEqual(previous.acceptance,checked.acceptance)
  a.deepEqual(previous.workers,checked.workers)
  a.deepEqual(previous.maximum,checked.maximum)
  a.equal(checked.issueLoad.index,previous.tryLoad.index)
  a.ok(checked.publicOnly)
  const proofFiles=['manifest.json','acceptance.json',
    ...['pre2-3','final'].flatMap(k=>['receipt.json','cold-tests.txt','load.json','checked.json'].map(f=>k+'/'+f))]
  const proofs=Object.fromEntries(proofFiles.map(k=>[k,sha(read(k))]))
  a.equal(proofs['manifest.json'],pin)
  a.equal(proofs['acceptance.json'],checked.acceptance.receipt)
  const previousProof=json('pre2-2/receipt.json')
  a.ok(Date.parse(previousProof.finished)<Date.parse(json('pre2-3/receipt.json').started))
  a.ok(Date.parse(json('pre2-3/receipt.json').finished)<Date.parse(json('final/receipt.json').started))
  const publicRegression={
    mode:'public-only',source:checked.acceptance.checks,
    cases:checked.acceptance.cases,stages:checked.acceptance.F,
    baseline:checked.baseline.historical,contract:checked.baseline.contract,
    oppositeQuestions:checked.issued.matchedOpposites,verifiedCold:checked.issued.replayed,
    index:checked.issued.index,load:checked.issueLoad.index,externalCalls:0}
  const release={format:'sealed-heldout/2',state:'published',...checked.package,publishedUTC:new Date().toISOString(),
    path:'sealed/history/e23-2',sourceSha256:checked.source,tree:checked.tree,proofs,publicRegression,
    seeds:checked.seeds,workers:checked.workers,maximum:checked.maximum,
    intakeAtPublication:'absent',unknownTransfer:'unproved',independentTranscription:'unverified',
    automaticUnderstanding:'unproved',literaryQuality:'unassessed',liveIntegration:'unassessed',
    next:'initial state only; observation form withheld until world lock',externalCalls:0}
  const bytes=Buffer.from(JSON.stringify(release,null,2)+'\n')
  fs.writeFileSync(p.join(folder,'release.json'),bytes,{flag:'wx',flush:true})
  a.ok(read('release.json').equals(bytes))
  gate('published',pin)
  console.log(JSON.stringify({state:release.state,edition:release.name,commit:release.commit,pin,sha256:sha(bytes),
    files:release.files,proofs:proofFiles.length,externalCalls:0}))
}
a.equal(process.argv.length,3)
publish(process.argv[2])
