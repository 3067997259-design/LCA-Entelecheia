'use strict'
// Unpublished integrated rehearsal. All files stay in the development data root.
// Only the restored capsule wrapper can exercise the issued digest and entry.
const fs=require('node:fs'),path=require('node:path')
const {pilot}=require('../pilot.cjs')
const {sha,json,digest}=require('../data.cjs')
const root=path.resolve(__dirname,'../../../../..'), out=path.join(root,'runs/29-trial')
fs.mkdirSync(out,{recursive:true})
const base=fs.mkdtempSync(path.join(out,'live-'))
const files=['../worker-files.json','../review.cjs','../compile.cjs','../execute.cjs','../public/hydro.txt',
  ...fs.readdirSync(path.resolve(__dirname,'..')).filter(x=>x.endsWith('.cjs')&&!x.endsWith('.test.cjs'))]
const fingerprint=()=>Object.fromEntries(files.map(name=>[name,sha(fs.readFileSync(path.resolve(__dirname,'..',name)))]))
const before=fingerprint()
const edition=digest(before)
const scope='unpublished public development only'
try{
  const result=pilot({base,mode:'public',edition,guard:()=>edition})
  const report={scope,before,changed:files.filter(n=>before[n]!==fingerprint()[n]),...result}
  fs.writeFileSync(path.join(base,'pilot.json'),json(report),{flag:'wx'})
  console.log(JSON.stringify(report,null,2))
}catch(e){
  console.log(JSON.stringify({base,scope,before,error:e.message,stack:e.stack},null,2))
  process.exitCode=1
}
