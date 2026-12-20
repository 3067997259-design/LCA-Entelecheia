'use strict'
// All branches originate in the no-preference compilation of the same first
// letter. A preference annotates a branch. It cannot create, remove or reorder it.
const {limits,cost}=require('./limits.cjs')
const {admit}=require('./input.cjs')
const {must,shape,label,object,list,distinct,digest,canon,equal,json,integer,sha,pin}=require('./data.cjs')
const {num}=require('./archive.cjs')

function descriptor(p){
  shape(p,['writer','session','method','choices','seenOther','seenQuestion','seenResults'])
  must(label(p.writer)&&label(p.session),'writer')
  must(p.seenOther===false&&p.seenQuestion===false&&p.seenResults===false,'exposed')
  must(['program','assisted'].includes(p.method)&&object(p.choices),'descriptor')
  const names=Object.keys(p.choices)
  must(names.length<=256&&(!names.length||p.method==='assisted'),'proposal')
  for(const [path,v] of Object.entries(p.choices)){
    must(/^[a-zA-Z0-9_\p{Script=Han}-]+(?:\/[a-zA-Z0-9_\p{Script=Han}-]+)+$/u.test(path)&&path.length<=200,'choice-path')
    must(v===null||typeof v==='boolean'||integer(v,0,1e9)||
      typeof v==='string'&&/^[a-zA-Z0-9_\p{Script=Han}-]{1,64}$/u.test(v),'choice-value')
  }
  return p
}
function independence(a,b,exposure,draftA,draftB){
  const sameWriter=a.writer===b.writer,sameSession=a.session===b.session
  const sameCompiler=true,sharedDefaults=true
  const hasChoice=(actor,draft)=>actor.method==='assisted'&&draft?.mode==='assisted'&&
    Object.keys(actor.choices).length>0
  const proposed={A:hasChoice(a,draftA),B:hasChoice(b,draftB)}
  const assisted=proposed.A&&proposed.B
  const repeatabilityOnly=sameWriter||sameSession||!assisted
  const level=exposure.length?'practice-only':repeatabilityOnly?'repeatability-only':'distinct-proposals-unverified'
  return {level,qualified:false,sameWriter,sameSession,sameCompiler,sharedDefaults,assisted,
    sharedModel:false,modelCalls:0,proposed,seenEarly:exposure,manualVerification:'required'}
}
function checkReceipt(obj,role,request,allow){
  const {status,stats,reply}=obj
  must(status==='complete'&&reply?.status==='complete'&&obj.code===reply.code,'incomplete')
  const code=role==='execution'?'settled':'compiled'
  must(obj.code===code&&stats.launched===true&&stats.exit===0&&stats.signal===null&&stats.diagnostics===null,'process')
  must(Number.isFinite(stats.elapsedMs)&&stats.elapsedMs>=0&&stats.elapsedMs<=limits.timeoutMs,'time')
  const input=json(request),output=json(reply)
  pin(sha(input),stats.inputSha,'input-receipt')
  pin(stats.inputSha,reply.input,'input-receipt')
  pin(sha(output),stats.outputSha,'output-receipt')
  pin(stats.allow,allow,'allowlist')
  must(stats.inputBytes===input.length&&stats.outputBytes===output.length&&
    input.length<=(role==='execution'?limits.inputBytes:limits.requestBytes)&&
    output.length<=(role==='execution'?limits.outputBytes:limits.transcriptBytes),'size')
  for(const field of ['peakKiB','userMicros','systemMicros'])
    must(integer(reply.usage[field],0,Number.MAX_SAFE_INTEGER),'cost')
  return reply
}
function validDraft(d){
  must(d?.format==='transcription/2'&&['program','assisted'].includes(d.mode),'transcription')
  for(const key of ['fields','claims','gaps','domains','selected','variants'])must(Array.isArray(d[key]),'missing-'+key)
  must(object(d.aliases)&&d.plan&&d.coverage&&d.omitted===0,'incomplete-coverage')
  list(d.variants,limits.maxVariants)
  distinct(d.variants.map(v=>v.key))
  const variants=new Map(d.variants.map(v=>[v.key,v]))
  for(const v of d.variants){
    must(typeof v.key==='string'&&/^v[0-9]{3}$/.test(v.key)&&object(v.values),'variant')
    for(const data of [v.setup,...(Object.hasOwn(v,'deleted')?[v.deleted]:[])])if(data!==null)admit(data)
  }
  distinct(d.selected)
  must(d.selected.every(key=>variants.has(key))&&(!d.variants.length||d.selected.length>0||
    d.coverage.uncovered>0||d.coverage.pending>0),'selection')
  return d
}
function assertSelected(d,choices){
  for(const [path,value] of Object.entries(choices)){
    const domain=d.domains.find(v=>v.path===path)
    must(domain?.values.some(v=>equal(v,value)),'unsupported-choice')
  }
  const selected=d.variants.filter(v=>Object.entries(choices).every(([key,val])=>
    Object.hasOwn(v.values,key)&&equal(v.values[key],val))).map(v=>v.key)
  must(equal([...selected].sort(),[...d.selected].sort()),'changed-selection')
}
function stagePrograms(drafts){
  const joint=validDraft(drafts.joint)
  const arms=['A','B']
  for(const lane of arms){
    const d=validDraft(drafts[lane])
    must(equal(d.aliases,joint.aliases)&&equal(d.variants,joint.variants)&&
      equal(d.domains,joint.domains),'changed-world')
  }
  assertSelected(joint,{})
  const selected=Object.fromEntries(arms.map(k=>[k,[...drafts[k].selected]]))
  const candidates=joint.variants.length?joint.variants:[{key:'v000',values:{},setup:null}]
  return schedule(candidates,selected)
}
function schedule(candidates,selected){
  const variants=[],programs=[],tasks=[],keyed=new Map()
  function register(setup,variant,arm){
    const structural=setup===null?'unknown/'+variant.key+'/'+arm:digest(canon(setup))
    let record=keyed.get(structural)
    if(!record){
      record={id:'P'+num(programs.length+1),setup,structural,bindings:[]}
      programs.push(record);keyed.set(structural,record)
    }else must(equal(record.setup,setup),'program-identity')
    record.bindings.push({key:variant.key,arm})
    return record.id
  }
  for(const v of candidates){
    const record={key:v.key,values:v.values,ordinary:register(v.setup,v,'ordinary')}
    if(Object.hasOwn(v,'deleted'))record.deleted=register(v.deleted,v,'deleted')
    variants.push(record)
  }
  list(programs,limits.maxPrograms,1,'program-budget')
  for(const {id,setup} of programs)for(const seed of limits.seeds){
    tasks.push({slot:tasks.length+1,id,seed,input:setup?digest({setup,seed}):null})
  }
  const executionDigest=digest({format:limits.format,variants,tasks,budget:limits})
  return {variants,selected,programs,tasks,executionDigest,cost:cost(programs.length,variants.length,selected===null)}
}
function directProgram(setup){
  admit(setup)
  return schedule([{key:'v001',values:{},setup}],null)
}
module.exports={descriptor,independence,checkReceipt,validDraft,assertSelected,stagePrograms,directProgram}
