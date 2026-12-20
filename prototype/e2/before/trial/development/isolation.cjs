'use strict'
// Exercise the two real process boundaries while A–E are being developed.
// Copies selected project text into a new PUBLIC test directory only. The
// temporary inlet files are not a release and cannot receive a question.
const assert=require('node:assert/strict')
const path=require('node:path'),fs=require('node:fs')
const {worldText,variant}=require('./fixture.cjs')
const {json,digest}=require('../data.cjs')
const {checkReceipt}=require('../world.cjs')
const root=path.resolve(__dirname,'../../../../..')
const trial='prototype/e2/before/trial/'
const out=path.join(root,'runs','29-trial')
fs.mkdirSync(out,{recursive:true})
const work=fs.mkdtempSync(path.join(out,'isolation-'))
const shims={
  'prototype/e2/before/compile.cjs':[
    "const {extract,audit}=require('./source/index.cjs')",
    "exports.validateTranscription=(text,{format,sourceFormat,...d},opts)=>!!audit(text,{...d,format:sourceFormat},opts.clarifications)",
    "exports.compile=(text,opts)=>{const d=extract(text,opts.clarifications);return {...d,sourceFormat:d.format,format:'transcription/2'}}"
  ].join('\n'),
  'prototype/e2/before/execute.cjs':[
    "const {World}=require('../engine.cjs')",
    "const {compile}=require('../blind/program.cjs')",
    "exports.run=(setup,seed)=>{",
    " const book=compile(setup,seed).book,w=new World(book)",
    " w.advance(setup.until)",
    " const views=Object.fromEntries(book.entities.filter(e=>e.caps.includes('person')).map(e=>[e.id,w.view(e.id)]))",
    " return {book,events:w.events(),views,now:w.now,next:w.next,tasks:w.tasks()}",
    "}"
  ].join('\n')
}
function collect(entry){
  const files=new Set()
  function visit(file){
    if(files.has(file))return
    assert.ok(file.startsWith('prototype/e2/')&&!file.includes('..'))
    files.add(file)
    const source=shims[file]??fs.readFileSync(path.join(root,file),'utf8')
    const target=path.join(work,file)
    fs.mkdirSync(path.dirname(target),{recursive:true})
    if(!fs.existsSync(target))fs.writeFileSync(target,source,{flag:'wx'})
    for(const [,ref] of source.matchAll(/require\(['"](\..*?)['"]\)/g))
      visit(path.posix.join(path.posix.dirname(file),ref))
  }
  visit(entry)
  return [...files].sort()
}
function inspect(){
  const map={format:'isolation/2',transcription:collect(trial+'transcription-worker.cjs'),
    execution:collect(trial+'execution-worker.cjs')}
  collect(trial+'isolate.cjs')
  const {launch}=require(path.join(work,trial,'isolate.cjs'))
  const roles={}
  for(const role of ['transcription','execution']){
    const req=role==='transcription'?{text:worldText().toString(),choices:{},clarifications:[]}:
      {setup:variant(3),seed:17}
    const r=launch(role,req,map)
    roles[role]={files:map[role],stats:r.stats,status:r.status,code:r.code,usage:r.reply?.usage}
    if(r.status!=='complete')throw Error(JSON.stringify(roles[role]))
    checkReceipt(r,role,req,digest(map[role]))
    if(role==='transcription'){
      assert.ok(r.reply.draft.fields.length)
      assert.throws(()=>launch(role,{...req,question:'后来有哪些变化'},map))
    }else{
      assert.equal(r.reply.trace.now,12)
      assert.ok(r.reply.trace.events.length>0)
      assert.throws(()=>launch(role,{...req,title:'她肯定成功了吧'},map))
      assert.throws(()=>launch(role,{...req,notes:'答案'},map))
      assert.throws(()=>launch(role,{...req,errorMessage:'答案'},map))
    }
    assert.ok(!map[role].some(f=>/criteria|grading|session|pilot/.test(f)))
  }
  return {status:'isolated structural controls only',roles,external:0}
}
const verified=inspect()
fs.writeFileSync(path.join(work,'receipt.json'),json(verified),{flag:'wx'})
console.log(JSON.stringify(verified,null,2))
