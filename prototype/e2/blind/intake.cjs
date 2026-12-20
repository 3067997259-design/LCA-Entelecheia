'use strict'
// The intake and review records are private local artifacts. Never pass this
// path, the prose, or a digest of the answer to the execution worker.
const fs=require('node:fs'),path=require('node:path')
const {isDeepStrictEqual:equal}=require('node:util')
const {plainDir,fileBytes,makeDir}=require('../../../tools/snapshot/recover.cjs')
const {limits}=require('./program.cjs')
const {files,sources,prepare}=require('./transcript.cjs')
const {must,sha,json,strict,validDigest,fingerprint}=require('./bytes.cjs')
const time=()=>new Date().toISOString()
const recordCap=limits.outputBytes*2
const file=(d,n)=>{
  must(typeof n==='string'&&/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(n),'record-name')
  return path.join(plainDir(d),n)
}
const present=(d,n)=>fs.existsSync(file(d,n))
const read=(d,n,max=recordCap)=>fileBytes(file(d,n),max)
const load=(d,n,max)=>strict(read(d,n,max))
const child=(d,n)=>plainDir(file(d,n))
function fresh(d,n){
  const p=file(d,n)
  fs.mkdirSync(p)
  return plainDir(p)
}
function write(d,n,bytes){
  must(Buffer.isBuffer(bytes),'not-bytes')
  const p=file(d,n),fd=fs.openSync(p,'wx',0o600)
  try{
    fs.writeFileSync(fd,bytes)
    fs.fsyncSync(fd)
  }finally{fs.closeSync(fd)}
  fs.chmodSync(p,0o400)
  must(fileBytes(p,bytes.length).equals(bytes),'write')
  return sha(bytes)
}
function store(d,n,value){return write(d,n,json(value))}
function inspectParts(d){
  const actual=fs.readdirSync(plainDir(d)).sort()
  must(equal(actual,[...files].sort()),'transcript-files')
  return Object.fromEntries(files.map(name=>[name,read(d,name,limits.partBytes)]))
}
function prose(p){
  must(/\.(md|txt)$/i.test(p),'text-file')
  const file=path.resolve(p)
  plainDir(path.dirname(file))
  return fileBytes(file,limits.sourceBytes)
}
function show(plan){
  const {rows,lines,ignored}=plan.preview
  const out=['逐行转录核对 · 首跑前','摘要 '+plan.digest,'']
  const index=new Map()
  for(const x of rows)for(let i=x.from;i<=x.to;i++){
    const k=x.source+':'+i
    if(!index.has(k))index.set(k,[])
    index.get(k).push(x.path)
  }
  for(const x of ignored)for(let i=x.from;i<=x.to;i++){
    index.set(x.source+':'+i,['【不参与转录】 '+x.because])
  }
  for(const [key,text] of Object.entries(lines)){
    out.push('〔'+key+'〕'+(key==='notes'?' 只供评阅，禁止输入执行器':''))
    for(const [i,line] of text.entries()){
      const n=i+1
      const refs=index.get(key+':'+n)??[]
      out.push('L'+n+'  '+JSON.stringify(line),'    '+(refs.length?refs.join('  '):'【未引用】'))
    }
    out.push('')
  }
  out.push('〔逐条数据与依据〕')
  for(const x of rows)out.push(x.path+'  ← '+x.source+' '+x.from+'–'+x.to,
    '  '+JSON.stringify(x.value),'  '+x.because)
  out.push('','〔编号、匿名化执行初态与单独判据〕',JSON.stringify(plan.preview.mapped,null,2))
  out.push('','〔执行内容摘要〕',JSON.stringify(plan.pin.programs,null,2),
    '每个初态直接映射已有能力。评语、预期、问题、题号和解释不送入执行进程。')
  return Buffer.from(out.join('\n')+'\n')
}
class Intake{
  constructor({base,mode,edition,guard}){
    must(['author','public'].includes(mode)&&validDigest(edition)&&typeof guard==='function','edition')
    this.dir=plainDir(base)
    this.edition=edition
    this.mode=mode
    this.inspect=guard
  }
  guard(){
    must(this.inspect()===this.edition,'edition-changed')
    return this.edition
  }
  intake(original,notes){
    this.guard()
    const raw=notes===undefined?{original}:{original,notes}
    sources(raw)
    const d=fresh(this.dir,'source')
    const originalSource=fingerprint(original)
    const base={edition:this.edition,mode:this.mode,at:time(),files:{}}
    for(const [name,b] of Object.entries(raw)){
      write(d,name+'.txt',b)
      base.files[name]=fingerprint(b)
    }
    const head=store(d,'received.json',base)
    this.guard()
    return {edition:this.edition,mode:this.mode,original:originalSource,head}
  }
  current(){
    const d=child(this.dir,'source'),base=load(d,'received.json')
    must(base.edition===this.edition&&base.mode===this.mode,'source-edition')
    const expected=['received.json'],raw={}
    let head=sha(read(d,'received.json'))
    function acquire(key,spec){
      const name=key+'.txt'
      expected.push(name)
      const b=read(d,name,limits.sourceBytes)
      must(equal(fingerprint(b),spec),'source-changed')
      raw[key]=b
    }
    acquire('original',base.files.original)
    if(base.files.notes)acquire('notes',base.files.notes)
    must(Object.keys(base.files).length===Object.keys(raw).length,'source-files')
    let count=0
    while(present(d,'clarification-'+(count+1)+'.json')){
      const key='clarification-'+(++count),name=key+'.json'
      expected.push(name)
      const m=load(d,name)
      must(count<=limits.clarifications&&m.previous===head&&m.key===key,'clarification')
      acquire(key,m.entry)
      head=sha(read(d,name))
    }
    must(equal(fs.readdirSync(d).sort(),expected.sort()),'unexpected-source')
    sources(raw)
    return {head,count,raw}
  }
  clarify(previous,buffer){
    this.guard()
    must(!present(this.dir,'lock')&&!present(this.dir,'first'),'already-locked')
    const {head,count,raw}=this.current()
    must(validDigest(previous)&&head===previous&&count<limits.clarifications,'source-head')
    const key='clarification-'+(count+1),d=child(this.dir,'source')
    sources({...raw,[key]:buffer})
    write(d,key+'.txt',buffer)
    const next=store(d,key+'.json',{previous,key,at:time(),entry:fingerprint(buffer)})
    this.guard()
    return {key,head:next}
  }
  reviewIndex(){
    if(!present(this.dir,'review-index'))return {head:null,entries:[]}
    const directory=child(this.dir,'review-index')
    const names=fs.readdirSync(directory).sort(),entries=[]
    let head=null
    for(const [i,name] of names.entries()){
      must(name===String(i+1).padStart(6,'0')+'.json','review-name')
      const value=read(directory,name,4096),record=strict(value)
      must(record.previous===head&&validDigest(record.digest)&&validDigest(record.source)&&
        !entries.includes(record.digest)&&present(child(this.dir,'reviews'),record.digest),'review-order')
      entries.push(record.digest)
      head=sha(value)
    }
    return {head,entries}
  }
  latestReview(digest){
    const {head,entries}=this.reviewIndex()
    must(entries.at(-1)===digest,'not-latest')
    must(equal(fs.readdirSync(child(this.dir,'reviews')).sort(),[...entries].sort()),'unindexed-review')
    return head
  }
  preview(parts){
    this.guard()
    must(!present(this.dir,'lock'),'already-locked')
    const {head,raw}=this.current(),plan=prepare(raw,parts)
    const parent=makeDir(this.dir,'reviews')
    const order=makeDir(this.dir,'review-index')
    const history=this.reviewIndex()
    if(history.entries.includes(plan.digest))must(history.entries.at(-1)===plan.digest,'superseded')
    const member={'preview.json':json(plan.preview),'preview.txt':show(plan),'head.json':json({head}),...parts}
    if(!present(parent,plan.digest)){
      const d=fresh(parent,plan.digest)
      for(const [name,b] of Object.entries(member))write(d,name,b)
    }
    this.inspectPlan(plan.digest)
    if(history.entries.at(-1)!==plan.digest){
      must(!present(this.dir,'lock'),'already-locked')
      store(order,String(history.entries.length+1).padStart(6,'0')+'.json',
        {previous:history.head,source:head,digest:plan.digest,at:time()})
    }
    const review=this.latestReview(plan.digest)
    this.guard()
    return {digest:plan.digest,head,review,preview:path.join(parent,plan.digest,'preview.txt'),cases:plan.worlds.map(x=>x.id)}
  }
  inspectPlan(digest){
    must(validDigest(digest),'digest')
    const d=child(child(this.dir,'reviews'),digest)
    const {head,raw}=this.current()
    const parts=Object.fromEntries(files.map(n=>[n,read(d,n,limits.partBytes)]))
    const plan=prepare(raw,parts)
    const prior=load(d,'head.json')
    must(prior.head===head&&digest===plan.digest,'stale-plan')
    const text=show(plan),summary=json(plan.preview)
    must(read(d,'preview.txt',text.length).equals(text)&&read(d,'preview.json',summary.length).equals(summary),'preview-changed')
    must(equal(fs.readdirSync(d).sort(),[...files,'head.json','preview.json','preview.txt'].sort()),'unexpected-plan')
    return {head,plan}
  }
  lock(digest){
    this.guard()
    const {head,plan}=this.inspectPlan(digest)
    const review=this.latestReview(digest)
    const d=fresh(this.dir,'lock')
    const binding={edition:this.edition,mode:this.mode,at:time(),digest,head,review,pin:plan.pin,seeds:limits.seeds}
    const lock=store(d,'binding.json',binding)
    this.guard()
    this.locked(lock)
    return {lock,digest,mode:this.mode,head,cases:plan.worlds.map(w=>w.id),seeds:limits.seeds}
  }
  locked(pin){
    const d=child(this.dir,'lock')
    const b=read(d,'binding.json')
    must(validDigest(pin)&&sha(b)===pin,'lock-pin')
    must(equal(fs.readdirSync(d),['binding.json']),'lock-files')
    const binding=strict(b)
    must(binding.edition===this.edition&&binding.mode===this.mode&&equal(binding.seeds,limits.seeds),'lock-edition')
    const {head,plan}=this.inspectPlan(binding.digest)
    must(head===binding.head&&equal(plan.pin,binding.pin)&&binding.review===this.latestReview(binding.digest),'lock-changed')
    return plan
  }
}
module.exports={Intake,inspectParts,prose,read,store,write,child,fresh,present,load,time,recordCap}
