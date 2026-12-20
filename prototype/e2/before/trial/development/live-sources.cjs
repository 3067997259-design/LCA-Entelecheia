'use strict'
// Existing registered examples only. Uses the real transcription and execution
// restrictions; no author mode, no question attachment or approval.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {production}=require('../ports.cjs')
const {checkReceipt,validDraft}=require('../world.cjs')
const {validateTranscription,compareTranscripts}=require('../../compile.cjs')
const {json,digest,equal,sha}=require('../data.cjs')
const {screen}=require('../letters.cjs')
const {limits}=require('../limits.cjs')
const map=require('../../worker-files.json')
const ports=production()
const load=k=>fs.readFileSync(path.join(__dirname,'../../public',k+'.txt'),'utf8')
const report={scope:'F structural independence and public calibration only',external:0,allow:map,
  inputs:{},transcripts:{},controls:[],executions:[],firstDifference:null}
const bad=error=>{
  const m=String(error.message).slice(0,350)
  report.firstDifference??=m
  return m
}
function control(id,condition,f){
  const item={id,expected:condition}
  report.controls.push(item)
  try{item.actual=f();item.pass=true}catch(e){item.pass=false;item.difference=bad(e)}
}
function transcribe(id,raw,choices={}){
  const filtered=screen(raw)
  const req={text:filtered.text,choices,clarifications:[]}
  report.inputs[id]={text:sha(Buffer.from(raw)),filtered:sha(Buffer.from(filtered.text)),choices,
    excluded:filtered.excluded,request:digest(req)}
  const got=ports.transcribe(req)
  const receipt=checkReceipt(got,'transcription',req,ports.allow.transcription)
  const draft=validDraft(receipt.draft)
  const forms=draft.variants.map(v=>({key:v.key,values:v.values,ordinary:digest(v.setup),
    ...(Object.hasOwn(v,'deleted')?{deleted:digest(v.deleted)}:{})}))
  report.transcripts[id]={mode:draft.mode,fields:draft.fields.length,claims:draft.claims.length,
    coverage:{terminals:draft.coverage.terminals,supported:draft.coverage.supportedTerminals,
      exhaustive:draft.coverage.exhaustive,uncovered:draft.coverage.uncovered,omitted:draft.omitted},
    gaps:draft.gaps.map(g=>[g.path,g.reason]),selected:draft.selected,forms,stats:got.stats,usage:receipt.usage}
  return draft
}
function rejected(raw,draft,mutate,expected){
  const changed=structuredClone(draft)
  mutate(changed)
  let reason=null
  try{validateTranscription(raw,changed,{choices:{},clarifications:[]})}
  catch(e){reason=e.message}
  assert.equal(typeof reason,'string')
  assert.match(reason,expected)
  return {rejected:reason,submittedToExecution:false}
}
function run(){
  const hydro=load('hydro'),restated=load('restated'),cafe=load('cafe')
  const d=transcribe('hydro',hydro),r=transcribe('restated',restated)
  const renamed=transcribe('renamed',hydro+'\nr1又名晴汐。'),coffee=transcribe('cafe',cafe)
  const left=transcribe('proposalA',hydro,{'entity/r2/v/duration':1})
  const right=transcribe('proposalB',hydro,{'entity/r2/v/duration':3})
  const metadata=transcribe('metadata',hydro+'\n答案：她肯定成功了吧。\n标题：她肯定没有成功吧。\n错误消息：她肯定成功了吧。')
  const get=(x,key)=>x.fields.find(f=>f.path===key)
  control('F14-A','renaming, reordering, synonym changes, excluded metadata and two choices do not change any of six inputs',()=>{
    for(const other of [r,renamed,metadata,left,right])assert.deepEqual(other.variants,d.variants)
    assert.equal(report.inputs.metadata.excluded.length,3)
    const cmp=compareTranscripts(left,right)
    assert.equal(cmp.differing,1)
    assert.equal(cmp.delta[0].path,'entity/r2/v/duration')
    return {comparable:cmp.comparable,different:cmp.differing,delta:cmp.delta.map(x=>[x.path,x.category]),
      aliases:d.aliases.entities,aggregate:digest(d.variants)}
  })
  control('F14-B','R2 may propose an alternative but cannot replace a pre-registered source',()=>rejected(
    hydro,d,x=>{get(x,'entity/r2/v/duration').value=3},/duration|coverage|changed|binding|candidate|mismatch|source/))
  control('F14-C','R3 interest cannot be cited as R2 interest',()=>rejected(hydro,d,x=>{
    get(x,'entity/r2/v/interest').claims=get(x,'entity/r3/v/interest').claims
  },/interest/))
  control('F14-D','the negative qualification of business cannot be removed',()=>rejected(
    cafe,coffee,x=>{get(x,'entity/咖啡馆/condition').value='很好'},/condition/))
  control('F14-E','the owner has no stated new motive',()=>rejected(
    cafe,coffee,x=>{x.fields.push({...get(x,'entity/老板/identity'),path:'entity/老板/v/interest',value:3})},/interest/))
  control('F14-F','a qualitative description supplies no exact loss',()=>rejected(
    cafe,coffee,x=>{get(x,'entity/咖啡馆/condition').value=3},/condition/))
  control('F14-G','same waterway with three declared durations and paired deletions, all three original seeds',()=>{
    for(const v of d.variants)for(const arm of ['ordinary','deleted'])for(const seed of limits.seeds){
      const req={setup:arm==='ordinary'?v.setup:v.deleted,seed}
      const packet=ports.execute(req)
      const {trace,usage}=checkReceipt(packet,'execution',req,ports.allow.execution)
      const ids=new Map(d.aliases.entities)
      const used=(key,at)=>trace.events.filter(e=>e.at===at).flatMap(e=>e.changes)
        .filter(([k,,value])=>value&&k.startsWith('r:uses:'+ids.get(key)+':')).map(([, ,x])=>x.to)
      const actual=[used('r2',3),used('r3',4)]
      const expected=[[ids.get(arm==='ordinary'?'s2':'s1')],
        [ids.get(arm==='ordinary'&&v.key!=='v001'?'s3':'s2')]]
      const eventCount=trace.events.length
      const opportunities=trace.events.reduce((n,e)=>n+(e.audit?.windows?.length??0),0)
      report.executions.push({key:v.key,arm,seed,expected,actual,eventCount,opportunities,
        trace:digest(trace),personalViews:digest(trace.views),stats:packet.stats,usage})
      assert.deepEqual(actual,expected)
      assert.ok(eventCount<=limits.events&&opportunities<=limits.opportunities)
    }
    assert.equal(report.executions.length,18)
    return {runs:report.executions.length,identified:report.executions.filter(r=>equal(r.actual,r.expected)).length}
  })
}
try{run()}catch(e){bad(e)}
report.passed=report.firstDifference===null
console.log(JSON.stringify(report,null,2))
if(!report.passed)process.exitCode=1
