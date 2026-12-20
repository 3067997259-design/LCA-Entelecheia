'use strict'
// Exercise real public-only transcription processes. All phrases and
// expectations come from the independent public experiment.
const fs=require('node:fs'),p=require('node:path')
const {Trial}=require('../trial/session.cjs')
const {json,sha,digest}=require('../trial/data.cjs')
const src=p.resolve(__dirname,'../../../../evidence/e22-extension/A/authority/dispatch-raw.json')
const parent=p.resolve(__dirname,'../../../../runs/29-trial')
const {part,north,rows:inputs}=JSON.parse(fs.readFileSync(src))
const version=()=>digest(['trial/letters.cjs','trial/data.cjs','source/clauses.cjs','source/index.cjs','source/read.cjs',
  'capacity/graph.cjs','compile.cjs','trial/transcription-worker.cjs','worker-files.json','public/dispatch-audit.cjs'].map(f=>
    [f,sha(fs.readFileSync(p.resolve(__dirname,'..',f)))]))
function dispatch(){
  fs.mkdirSync(parent,{recursive:true})
  const workspace=fs.mkdtempSync(p.join(parent,'public-scope-'))
  const edition=version()
  const rows=inputs.map(({term,key,failure},i)=>{
    const base=p.join(workspace,String(i+1))
    fs.mkdirSync(base)
    const t=new Trial({base,mode:'public',edition,guard:version})
    const receipt=t.firstLetter(Buffer.from(part+term+north))
    const source=t.source(),seen=t.disclosures().seenBy
    const record=t.transcribe(receipt.head,'A',json({writer:'public',session:'same',method:'program',
      choices:{},seenOther:false,seenQuestion:false,seenResults:false}))
    const draft=t.draft(source,'A',record.seal).draft
    const attempts=draft?.variants[0]?.setup?.inputs?.length??null
    const filtered=source.original.slice(part.length,-north.length)
    const ok=record.status==='complete'&&(key==='ordinary'?seen.length===0&&attempts===1&&filtered===term:
      seen.includes('intake-controller')&&attempts===0&&!/干预|拿取|结果|判据|观察|问题/.test(filtered))
    return {term,key,previouslyFailed:failure,ok,filtered,seen,attempts,head:receipt.head,seal:record.seal,
      input:receipt.original,draft:digest(draft),stats:JSON.parse(fs.readFileSync(p.join(base,'A-001.json'))).receipt.stats}
  })
  return {scope:'same program, no question or execution',edition,source:sha(fs.readFileSync(src)),rows,external:0,
    failed:rows.filter(r=>!r.ok).length}
}
module.exports={dispatch}
if(require.main===module){
  const result=dispatch()
  console.log(JSON.stringify(result,null,2))
  if(result.failed)process.exitCode=1
}
