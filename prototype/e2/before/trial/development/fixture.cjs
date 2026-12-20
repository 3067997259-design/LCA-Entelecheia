'use strict'
// PUBLIC STRUCTURAL ADAPTER. No NLP claim, no release integration. Only the
// registry fixture and the three R2 durations from §1.1 are accepted here.
const fs=require('node:fs'),path=require('node:path')
const {Trial}=require('../session.cjs')
const {sha,json,strict,digest,equal,must}=require('../data.cjs')
const {compile}=require('../../../blind/program.cjs')
const {measure}=require('../../../blind/measure/read.cjs')
const {certify}=require('../../../blind/validation/facts.cjs')
const {World}=require('../../../engine.cjs')
const initial=require('../../../growth/registry/hydrology.json')
const field='entity/r2/v/duration',edition='0'.repeat(64)
const worldText=()=>fs.readFileSync(path.resolve(__dirname,'../../public/hydro.txt'))
const note=(positive=true)=>Buffer.from(positive?'她肯定成功了吧':'她肯定没有成功吧')
const alias=initial.entities.map(e=>e.id).sort().map((id,i)=>[id,'e'+String(i+1).padStart(3,'0')])
const names=new Map(alias)
function variant(duration,deleted=false){
  const b=structuredClone(initial)
  if(deleted){
    b.entities=b.entities.filter(x=>x.id!=='channel')
    b.links=b.links.filter(r=>r.to!=='channel'&&r.from!=='channel')
  }
  b.entities.find(x=>x.id==='r2').v.duration=duration
  for(const e of b.entities){delete e.label;e.id=names.get(e.id)}
  for(const l of b.links){l.from=names.get(l.from);l.to=names.get(l.to)}
  return {start:b.start,until:12,entities:b.entities,links:b.links,cells:[],inputs:[]}
}
function proposal(x,writer='same'){
  return json({writer,session:writer,method:'assisted',seenOther:false,seenQuestion:false,seenResults:false,
    choices:{[field]:x}})
}
function criteria(kind='open'){
  const source={from:1,to:1}
  const checks=kind==='range'?[{id:'extra',kind:'observe',source,query:{kind:'exists',entity:'e001',at:15}}]:
    [{id:kind==='metadata'?'answer':'all',kind:'open',source}]
  return json({format:'criteria/2',checks,...(kind==='metadata'?{title:'她肯定成功了吧',notes:'公开校准备注与答案'}:{})})
}
function draft({text,clarifications,choices},options={}){
  must(text===worldText().toString('utf8'),'mechanism-only')
  must(clarifications.every(x=>x==='短暂工作，时长未明'),'clarification')
  const variants=[1,2,3].slice(0,options.limit??3).map(x=>({key:'v00'+x,values:{[field]:x},setup:variant(x),deleted:variant(x,true)}))
  return {format:'transcription/2',mode:choices[field]?'assisted':'program',
    fields:[{path:field,value:choices[field]??null,unit:'tick',source:'hypothesis'}],
    claims:[],gaps:[],plan:[],aliases:{entities:alias},domains:[{path:field,values:[1,2,3]}],
    variants,selected:variants.filter(v=>!choices[field]||v.values[field]===choices[field]).map(v=>v.key),
    coverage:{adapter:'structural-only',uncovered:3-variants.length,exhaustive:variants.length===3,pending:0},omitted:0}
}
function run({setup,seed}){
  const book=compile(setup,seed).book
  const w=new World(book)
  w.advance(setup.until)
  const persons=book.entities.filter(x=>x.caps.includes('person'))
  return {book,events:w.events(),now:w.now,next:w.next,
    views:Object.fromEntries(persons.map(p=>[p.id,w.view(p.id)])),tasks:w.tasks()}
}
function observe(trace,query){
  if(query)return measure(trace,query)
  return {changes:trace.events.map(e=>e.seq),net:[],effects:[],observations:Object.values(trace.views),
    decisions:trace.events.filter(e=>e.action.op==='window').flatMap(e=>e.audit.windows.map(w=>
      [e.at,w.subject,w.ordinal,w.attempt,w.outcome])),unfinished:[]}
}
function fixture(options={}){
  const out=path.resolve(__dirname,'../../../../../runs/29-trial')
  fs.mkdirSync(out,{recursive:true})
  const base=options.base??fs.mkdtempSync(path.join(out,'public-'))
  const allow={transcription:digest(['test-compiler']),execution:digest(['test-engine'])}
  const spy={calls:0,programs:[]}
  function envelope(role,req,payload){
    const reply={...payload,input:digest(req),usage:{peakKiB:0,userMicros:0,systemMicros:0}}
    const stats={launched:true,exit:0,signal:null,diagnostics:null,elapsedMs:0,inputSha:digest(req),
      inputBytes:json(req).length,outputBytes:json(reply).length,outputSha:digest(reply),allow:allow[role]}
    return {status:reply.status,code:reply.code,stats,reply}
  }
  const ports={
    allow,known:()=>true,
    transcribe:req=>envelope('transcription',req,{status:'complete',code:'compiled',draft:draft(req,options)}),
    compareTranscripts:(a,b)=>({comparable:1,differing:Number(!equal(a.selected,b.selected))}),
    execute:req=>{
      spy.calls++
      spy.programs.push(digest(req))
      if(spy.calls===options.interruptAt)process.exit(73)
      const response=spy.calls===options.faultAt?{status:'error',code:'event-budget'}:
        {status:'complete',code:'settled',trace:run(req)}
      return envelope('execution',req,response)
    },
    verify:(s,z,t)=>certify(t),observe,
    compare:(a,b)=>({changed:!equal(a.events,b.events),firstDifference:null})
  }
  const trial=new Trial({base:options.base??base,edition,mode:'public',guard:()=>edition,ports})
  return {trial,spy,base:trial.dir,ports}
}
function stage(options={}){
  const f=fixture(options),t=f.trial
  const {head}=t.firstLetter(worldText())
  const a=t.transcribe(head,'A',proposal(1)),b=t.transcribe(head,'B',proposal(3))
  const cmp=t.compare(head,a.seal,b.seal)
  const world=t.lockWorld(cmp.comparison)
  return {...f,world,cmp}
}
module.exports={fixture,proposal,note,criteria,variant,worldText,stage,field,names,run}
