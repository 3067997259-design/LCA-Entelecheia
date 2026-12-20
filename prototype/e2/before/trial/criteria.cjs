'use strict'
// This module is absent from both worker allowlists. Only the trusted
// registrar and the post-run reviewer interpret a question.
const {validate}=require('../review/exact.cjs')
// Mirrors the admissible physical operations in the frozen life/1 vocabulary.
const physicalActions=Object.freeze(['take','open','borrow','answer','place','giveBack'])
const {catalogue}=require('../../blind/reference.cjs')
const {schema}=require('../../rules/ordinary.cjs')
const {limits}=require('./limits.cjs')
const {must,shape,object,integer,label,visible,list,distinct,digest,canon,plain,lines,parse,packed,
  unpack,pin,equal}=require('./data.cjs')
const {names,has,read,append,at}=require('./archive.cjs')
const {Letters,entry,stamp,check,bytes}=require('./letters.cjs')
const cap=2*limits.rulesBytes
const mandatory=k=>['open','observe','exact','barrier'].includes(k)
const requested=(c,arm)=>c.side==='both'||(c.side??'ordinary')===arm
function validAssertion(q,v){
  if(q.kind==='action')return label(v)
  if(q.kind==='distance')return v===null||integer(v,0,1e9)
  if(['exists','link','saw'].includes(q.kind))return typeof v==='boolean'
  if(q.kind==='state'){
    const type=schema[q.field]
    if(Array.isArray(type))return type.includes(v)
    return type==='boolean'?typeof v==='boolean':integer(v,0,1e6)
  }
  if(q.field==='outcome')return ['wait','used','contested','ok','blocked','pending'].includes(v)
  if(q.field==='resolution')return label(v)
  if(q.field==='attempt')return v===null||label(v)
  return Array.isArray(v)&&new Set(v).size===v.length&&v.every(label)
}
function expected(c,key,seed){
  let x=c.expected
  if(object(x)&&Object.hasOwn(x,'byVariant'))x=x.byVariant[key]
  if(object(x)){
    shape(x,['perSeed'])
    list(x.perSeed,limits.seeds.length,limits.seeds.length)
    x=x.perSeed[limits.seeds.indexOf(seed)]
  }
  return x
}
function reach(c,setup,key){
  if(c.kind==='outside'||c.kind==='gap')return c.reason
  if(!setup)return 'no-program'
  if(c.kind==='open')return null
  const q=c.query
  if(q.at>setup.until||q.at<setup.start)return 'outside-horizon'
  const vocab=catalogue(setup)
  try{
    vocab.check(q)
    if(['exact','barrier'].includes(c.kind))for(const seed of limits.seeds){
      const value=expected(c,key,seed)
      const physical=q.kind==='window'&&setup.life?.actors.some(a=>a.id===q.subject)
      if(q.kind==='window'&&q.field==='resolution'){
        must(physical||['wait','used','contested'].includes(value),'resolution')
        if(c.kind==='barrier')must(physical,'physical-barrier')
      }else if(q.kind==='window'&&q.field==='outcome'){
        must(physical||['wait','used','contested'].includes(value),'outcome')
      }else if(!(physical&&q.field==='attempt'&&physicalActions.includes(value)))vocab.expected(q,value)
    }
  }catch{return 'outside-locked-world'}
  return null
}
function register(body,question,world,mode){
  shape(body,['format','checks'],['notes','title'])
  must(body.format==='criteria/2','criteria-version')
  if(Object.hasOwn(body,'title'))must(visible(body.title,400),'title')
  if(Object.hasOwn(body,'notes'))must(visible(body.notes,4000),'notes')
  list(body.checks,limits.checks,1)
  distinct(body.checks.map(x=>x.id),'check-id')
  const text=lines(question),coverage=new Set(),predicates=new Set(),index=[]
  const variableKeys=world.variants.map(x=>x.key)
  for(const c of body.checks){
    const basic=['id','kind','source'],optional=['side']
    const {kind:k}=c
    must(label(c.id)&&['open','observe','exact','barrier','unknown','gap','outside'].includes(k),'check-kind')
    const valued=k==='exact'||k==='barrier'
    if(k==='gap'||k==='outside')basic.push('reason')
    else if(k!=='open')basic.push('query')
    if(valued)basic.push('expected','basis')
    shape(c,basic,optional)
    must(['ordinary','deleted','both'].includes(c.side??'ordinary'),'side')
    shape(c.source,['from','to'])
    const {from,to}=c.source
    must(integer(from,1,text.length)&&integer(to,from,text.length)&&text.slice(from-1,to).join('').trim(),'citation')
    for(let i=from;i<=to;i++)coverage.add(i)
    if(k==='gap')must(['unknown-parameter','missing-law','no-evidence','ambiguous'].includes(c.reason),'gap')
    if(k==='outside')must(['extra-intervention','outside-horizon','unsupported','uncovered','over-limit'].includes(c.reason),'outside')
    if(c.query){
      validate(c.query)
      if(k==='barrier')must(c.query.kind==='action'||c.query.kind==='window'&&c.query.field==='resolution','barrier')
      if(k==='unknown')must(['action','state','window'].includes(c.query.kind),'unknown')
    }else must(k==='open'||k==='outside'||k==='gap','query')
    if(c.query||k==='open')for(const arm of ['ordinary','deleted'])if(requested(c,arm)){
      const ref=digest(canon([arm,c.query??'all']))
      must(!predicates.has(ref),'duplicate-query')
      predicates.add(ref)
    }
    if(valued){
      shape(c.basis,['method','evidence'])
      must(['independent-reference','stated-rule'].includes(c.basis.method)||
        c.basis.method==='public-calibration'&&mode==='public','independent-basis')
      must(visible(c.basis.evidence,2000),'evidence')
      if(object(c.expected)&&Object.hasOwn(c.expected,'byVariant')){
        shape(c.expected,['byVariant'])
        must(object(c.expected.byVariant)&&equal(Object.keys(c.expected.byVariant).sort(),[...variableKeys].sort()),'conditional-domain')
      }
      for(const key of variableKeys)for(const seed of limits.seeds)
        must(validAssertion(c.query,expected(c,key,seed)),'expected-type')
    }
    for(const v of world.variants)for(const arm of ['ordinary','deleted'])if(requested(c,arm)){
      const id=v[arm]??null
      const setup=world.programs.find(p=>p.id===id)?.setup??null
      index.push({id:c.id,key:v.key,arm,program:id,mandatory:mandatory(k),reason:id?
        reach(c,setup,v.key):'outside-locked-world'})
    }
  }
  for(const [i,s] of text.entries())if(s.trim())must(coverage.has(i+1),'uncovered-question')
  return index
}
class Criteria extends Letters{
  secondLetter(worldPin,load){
    this.guard()
    // Do not open an early question file, even for an error message.
    must(has(this.dir,'world.json')&&!has(this.dir,'question.json'),'question-stage')
    this.world(worldPin)
    const source=bytes(load)
    plain(source)
    const exposed=this.disclosures()
    const data=stamp(this,{worldPin,exposure:exposed.head,source:packed(source)})
    const questionPin=append(this.dir,'question.json',data)
    this.guard()
    return {worldPin,questionPin,original:data.source.sha256,bytes:data.source.bytes}
  }
  question(questionPin){
    const r=read(this.dir,'question.json')
    pin(r.pin,questionPin,'question-pin')
    check(this,r.value)
    const {worldPin,source,exposure}=r.value
    must(this.disclosures().head===exposure,'changed-exposure')
    const world=this.world(worldPin)
    return {worldPin,world,exposure,text:plain(unpack(source))}
  }
  revisions(questionPin){
    const ctx=this.question(questionPin)
    const records=names(this.dir).filter(n=>n.startsWith('criteria-'))
    list(records,limits.reviews)
    let digest=null,latest=null,index=null
    for(const [i,file] of records.entries()){
      must(file===entry('criteria',i+1),'criteria-order')
      const r=read(this.dir,file,cap),v=r.value
      check(this,v)
      must(v.questionPin===questionPin&&v.previous===digest&&v.number===i+1,'criteria-chain')
      latest=parse(unpack(v.body,limits.rulesBytes))
      index=register(latest,ctx.text,ctx.world,this.mode)
      must(equal(index,v.index),'criteria-scope')
      digest=r.pin
    }
    return {...ctx,digest,count:records.length,latest,index}
  }
  criteria(questionPin,load){
    this.guard()
    must(!has(this.dir,'gate.json'),'criteria-locked')
    const ctx=this.revisions(questionPin),number=ctx.count+1
    must(number<=limits.reviews,'too-many-revisions')
    const raw=bytes(load),body=parse(raw),index=register(body,ctx.text,ctx.world,this.mode)
    const file=entry('criteria',number)
    const item=stamp(this,{questionPin,number,previous:ctx.digest,body:packed(raw),index})
    const digest=append(this.dir,file,item,cap)
    this.guard()
    return {questionPin,digest,number,preview:at(this.dir,file),index}
  }
  lockCriteria(digest){
    this.guard()
    must(!has(this.dir,'gate.json'),'criteria-locked')
    const questionPin=read(this.dir,'question.json').pin
    const ctx=this.revisions(questionPin)
    pin(ctx.digest,digest,'superseded')
    const data=stamp(this,{questionPin,worldPin:ctx.worldPin,digest,executionDigest:ctx.world.executionDigest})
    const criteriaPin=append(this.dir,'gate.json',data)
    this.guard()
    this.locked(criteriaPin)
    return {worldPin:ctx.worldPin,questionPin,digest,criteriaPin,executionDigest:data.executionDigest,slots:ctx.world.tasks.length}
  }
  locked(criteriaPin){
    const item=read(this.dir,'gate.json')
    pin(item.pin,criteriaPin,'criteria-pin')
    check(this,item.value)
    const {questionPin,worldPin,digest,executionDigest}=item.value
    const ctx=this.revisions(questionPin)
    must(ctx.worldPin===worldPin&&ctx.digest===digest&&ctx.world.executionDigest===executionDigest,'locked-evidence')
    return {world:ctx.world,worldPin,questionPin,criteriaPin,exposure:ctx.exposure,
      checks:ctx.latest.checks,index:ctx.index,criteriaDigest:digest}
  }
}
module.exports={Criteria,register,expected,mandatory,requested}
