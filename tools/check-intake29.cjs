'use strict'
// Check both byte-level receipts separately before comparing content.
// Only six pre-registered public dispatches are in scope.
const fs=require('node:fs'),p=require('node:path'),a=require('node:assert/strict')
const {gunzipSync}=require('node:zlib'),{createHash}=require('node:crypto')
const sha=v=>createHash('sha256').update(v).digest('hex')
const bytes=v=>Buffer.from(JSON.stringify(v)+'\n')
const area=p.resolve(__dirname,'../evidence/e22-extension/A/authority')
const read=name=>fs.readFileSync(p.join(area,name))
const opened=name=>JSON.parse(gunzipSync(read(name+'.json.gz')))
const original=JSON.parse(read('dispatch-raw.json'))
const report=name=>JSON.parse(read(name+'.json'))
function controls(run,archive){
  a.equal(run.rows.length,6)
  a.equal(run.failed,0)
  a.equal(run.external,0)
  a.equal(run.source,sha(read('dispatch-raw.json')))
  a.equal(archive.length,6)
  const clock=x=>a.ok(Number.isFinite(Date.parse(x)))
  const {rows,...context}=run
  return {context,rows:rows.map((row,i)=>{
    const [source,ticket,seal]=archive[i]
    const [s,t,v]=[source,ticket,seal].map(b=>{
      a.equal(typeof b,'string')
      const parsed=JSON.parse(b)
      a.ok(bytes(parsed).equals(Buffer.from(b)))
      a.equal(parsed.mode,'public')
      a.equal(parsed.edition,run.edition)
      clock(parsed.at)
      return parsed
    })
    const {term,key}=original.rows[i]
    a.equal(row.term,term)
    a.equal(row.key,key)
    a.equal(row.ok,true)
    const text=Buffer.from(original.part+term+original.north)
    a.equal(s.source.sha256,sha(text))
    a.equal(s.source.bytes,text.length)
    a.equal(s.source.base64,text.toString('base64'))
    a.equal(row.input,s.source.sha256)
    a.equal(sha(source),row.head)
    a.equal(sha(source),t.head)
    a.equal(sha(source),v.head)
    a.equal(sha(ticket),v.ticket)
    a.equal(sha(seal),row.seal)
    a.deepEqual(t.proposal,v.proposal)
    const {receipt}=v,{stats,reply}=receipt
    a.equal(receipt.status,'complete')
    a.equal(reply.status,'complete')
    a.equal(receipt.code,'compiled')
    a.equal(reply.code,'compiled')
    a.deepEqual(stats,row.stats)
    a.equal(t.input,stats.inputSha)
    a.equal(reply.input,stats.inputSha)
    a.equal(stats.outputBytes,bytes(reply).length)
    a.equal(stats.outputSha,sha(bytes(reply)))
    a.equal(row.draft,sha(bytes(reply.draft)))
    clock(stats.started)
    a.ok(stats.elapsedMs>0)
    const {usage,...data}=reply
    a.deepEqual(Object.keys(usage).sort(),['peakKiB','systemMicros','userMicros'])
    a.ok(Object.values(usage).every(n=>Number.isSafeInteger(n)&&n>=0))
    a.ok(usage.peakKiB>0)
    // All four mutable digest fields have already been bound back to bytes.
    const {at:sAt,...input}=s,{at:tAt,head:th,...registration}=t
    const {at:vAt,head:vh,ticket:vt,receipt:vr,...transcription}=v
    const {stats:rs,seal:rSeal,head:rHead,...summary}=row
    const {started,elapsedMs,outputBytes,outputSha,...fixed}=stats
    const {stats:recorded,reply:worker,...state}=receipt
    return {input,registration,transcription,summary,fixed,state,data}
  })}
}
function compare(scan,contents){
  const reference=controls(report('dispatch-after'),opened('reference'))
  const check=controls(scan,contents)
  a.deepEqual(check,reference)
  a.ok(bytes(check).equals(bytes(reference)))
  return {rows:6,receipts:18,whole:sha(bytes(check)),content:check.rows.map(x=>sha(bytes(x))),
    verifiedBeforeComparison:['source','ticket','seal','rawText','workerOutput','draft'],
    separateMeasurements:['at','started','elapsedMs','usage']}
}
function registered(){
  const data=opened('first-comparison')
  const scan=report('dispatch-again')
  const result=compare(scan,data)
  const reference=report('dispatch-after')
  const differences=scan.rows.map((r,i)=>Object.keys(r.stats).filter(k=>r.stats[k]!==reference.rows[i].stats[k]))
  const held=report('regression-failed')
  a.equal(held.failed,'first-dispatch')
  a.equal(held.steps.at(-1).log,sha(read('dispatch-again.json')))
  return {...result,differences}
}
function revised(scan,materials){
  const ref=controls(report('dispatch-after'),opened('reference'))
  const revised=controls(scan,materials)
  const latest='7d7042fbc614a759652e847276a55d13d0d0b3a81cef9fd5b1fc7d60bc77c130'
  a.equal(scan.edition,latest)
  // Preserve each edition's own pins. Across editions compare all other
  // data explicitly; do not discard any entitlement or proposal fields.
  const matchEdition=value=>{
    a.equal(value.edition,latest)
    return {...value,edition:ref.context.edition}
  }
  const aligned={context:matchEdition(revised.context),rows:revised.rows.map(row=>({...row,
    input:matchEdition(row.input),registration:matchEdition(row.registration),
    transcription:matchEdition(row.transcription)}))}
  a.deepEqual(aligned,ref)
  a.ok(bytes(aligned).equals(bytes(ref)))
  return {edition:latest,prior:ref.context.edition,actual:sha(bytes(revised)),whole:sha(bytes(aligned)),
    content:aligned.rows.map(x=>sha(bytes(x)))}
}
function lineage(){
  const folder=p.resolve(area,'../../F/lineage')
  const get=name=>JSON.parse(fs.readFileSync(p.join(folder,name+'.json')))
  const raw=gunzipSync(fs.readFileSync(p.join(folder,'first-run.json.gz')))
  const compared=revised(get('dispatch'),JSON.parse(raw))
  for(const [file,earlier] of [['tone','after'],['permissions','../../C/permissions/after']]){
    const prior=report(earlier),next=get(file),key='trial/letters.cjs'
    a.equal(prior.version[key],'095e0598a5f0acf146da8c8e713ffde8a66154153ed078a421535a46a3475db9')
    const {digest}=require('../prototype/e2/before/source/index.cjs')
    a.equal(next.version[key],digest(fs.readFileSync(p.resolve(__dirname,'../prototype/e2/before',key),'utf8')))
    a.notEqual(prior.version[key],next.version[key])
    a.deepEqual({...prior,version:{...prior.version,[key]:next.version[key]}},next)
  }
  const first=get('before'),after=get('after')
  a.equal(first.failed,10)
  a.equal(after.failed,0)
  a.equal(after.rows.length,14)
  a.equal(first.rows.length,14)
  for(const [i,b] of first.rows.entries()){
    const r=after.rows[i]
    for(const k of ['test','live','requirement','issues','fingerprint'])a.deepEqual(r[k],b[k])
    // The first comparison must also withhold the stronger designation
    // when its common compilation fails, even if both proposals succeeded.
    if(b.issues.joint){
      a.equal(b.r1,'distinct-proposals-unverified')
      a.equal(r.r1,'repeatability-only')
    }else a.equal(r.r1,b.r1)
    a.equal(r.qualified,false)
    a.equal(r.summary.rounds,2)
    if(!b.actual)a.equal(r.actual,null)
    else for(const k of ['errors','registered','verified','events','opportunities','traces','replays'])
      a.deepEqual(r.actual[k],b.actual[k])
  }
  return {compared,before:first.failed,after:after.failed,checks:after.rows.length}
}
function live(scan,folder){
  const parent=p.resolve(__dirname,'../runs/29-trial')
  a.equal(p.dirname(folder),parent)
  a.match(p.basename(folder),/^public-scope-[a-zA-Z0-9_-]+$/)
  a.equal(fs.realpathSync(folder),folder)
  const raw=Array.from({length:6},(_,i)=>['source','ticket-A','A'].map(k=>
    fs.readFileSync(p.join(folder,String(i+1),k+'-001.json'),'utf8')))
  return revised(scan,raw)
}
if(require.main===module)console.log(JSON.stringify(process.argv[2]==='chain'?lineage():registered(),null,2))
module.exports={registered,live}
