'use strict'
// Public, acyclic transcription pipeline. No simulation or question interface.
const {isDeepStrictEqual:equal}=require('node:util')
const {extract,audit,check,gap,verifyGraph}=require('./source/index.cjs')
const {tagged}=require('./source/terms.cjs')
const {basicPlan}=require('./capacity/graph.cjs')
const {allocate}=require('./capacity/domains.cjs')
const {materialize,certify,partition}=require('./capacity/materialize.cjs')
const {compareTranscripts}=require('./capacity/compare.cjs')
const plain=o=>o!==null&&typeof o==='object'&&Object.getPrototypeOf(o)===Object.prototype
function selection(options,domains){
  check(plain(options)&&Object.keys(options).every(k=>k==='clarifications'||k==='choices'),'transcription-options')
  const {choices={}}=options
  check(plain(choices),'choices')
  for(const [k,v] of Object.entries(choices))check(domains.some(d=>d.path===k&&d.values.includes(v)),'choice')
  return structuredClone(choices)
}
function compile(text,options={}){
  check(plain(options),'transcription-options')
  const {clarifications=[]}=options
  const ledger=extract(text,clarifications)
  audit(text,ledger,clarifications)
  const {claims,documents,domains}=ledger
  const choices=selection(options,domains)
  const ctx=basicPlan(ledger)
  const {fields,gaps,plan,aliases}=ctx
  const grid=allocate(ctx,domains)
  const {selected:combinations,...sampling}=grid
  const bindings=[],variants=[],scheduled=[],unresolved=[],seen=new Set()
  const add=(key,arm,record)=>{
    if(record.reason){
      unresolved.push({key,arm,reason:record.reason})
      if(!seen.has(record.reason)){
        gaps.push(gap('projection/'+key+'/'+arm,record.reason,['execute'],'resolve-before-world-lock'))
        seen.add(record.reason)
      }
    }
    for(const [to,source,...parents] of record.map)bindings.push({key,arm,to,source,parents})
    if(record.bounds)scheduled.push({key,arm,...record.bounds})
    return record.setup
  }
  for(const [i,values] of combinations.entries()){
    const key=tagged('v',i+1)
    const {ordinary,scope,paused}=partition(ctx,values)
    for(const [n,{members,reason}] of paused.entries()){
      const path='projection/'+key+'/component/'+n
      const arms=ctx.info('control/remove')?['ordinary','deleted']:['ordinary']
      gaps.push({...gap(path,reason,['affected-component'],'resolve-before-world-lock'),members,arms,key})
      for(const arm of arms)unresolved.push({key,arm,reason,members})
      for(const row of plan)if(members.includes(row.path)){
        row.status='pending'
        row.blockedBy.push(path)
        ;(row.pausedVariants??=[]).push(key)
      }
    }
    const setup=add(key,'ordinary',ordinary)
    const v={key,values,setup}
    if(ctx.info('control/remove'))v.deleted=add(key,'deleted',materialize(scope,values,true))
    variants.push(v)
  }
  const selected=variants.filter(v=>Object.entries(choices).every(([k,n])=>v.values[k]===n)).map(v=>v.key)
  if(!variants.length)gaps.push(gap('domains',grid.uncovered?'enumeration-budget':'no-legal-combination',['execute']))
  const adjustments=Object.entries(choices).map(([path,value])=>({
    path,before:null,proposal:value,origin:'assisted',basis:ctx.info(path).basis,selected,appliedToWorld:false,
    status:selected.length?'branch-marked-only':'not-covered',otherValues:ctx.info(path).domain.filter(n=>n!==value),
    reason:'proposal cannot remove, reprioritize or create a branch'}))
  const distribution={}
  for(const f of fields)distribution[f.source]=(distribution[f.source]??0)+1
  const coverage={...ledger.coverage,fields:fields.length,sourceFields:ledger.fields.length,distribution,
    supported:fields.filter(f=>f.claims.length||f.parents.length||f.rule).length,
    terminals:bindings.length,supportedTerminals:bindings.length,unresolved,allocation:sampling,
    exhaustive:grid.exhaustive,uncovered:grid.uncovered,registered:variants.length,scheduled,
    stage:'pre-execution',policy:'daily-2',modelCalls:0,simulatedWindows:0,independentSemantics:'pending'}
  return {format:'transcription/2',mode:adjustments.length?'assisted':'program',documents,claims,fields,gaps,plan,
    aliases,domains,variants,bindings,coverage,components:ctx.groups,explicitRemovals:ctx.clear,omitted:ledger.coverage.unhandledClaims,
    choices,selected,adjustments}
}
function validateTranscription(text,draft,options={}){
  const table=verifyGraph(draft.fields)
  let terms=0
  for(const v of draft.variants)for(const arm of ['ordinary','deleted']){
    const subset=draft.bindings.filter(b=>b.key===v.key&&b.arm===arm)
    const bindings=subset.map(b=>[b.to,b.source,...b.parents])
    terms+=certify(arm==='ordinary'?v.setup:v.deleted,bindings,table,v.values)
  }
  check(terms===draft.bindings.length&&draft.coverage.terminals===terms&&draft.coverage.supportedTerminals===terms,'coverage')
  const original=compile(text,options)
  const index=new Map(original.fields.map(f=>[f.path,f]))
  for(const item of draft.fields)check(equal(item,index.get(item.path)),'unsupported '+item.path)
  for(const item of original.fields)check(table.has(item.path),'omitted '+item.path)
  check(equal(original,draft),'reconciliation')
  return true
}
module.exports={compile,validateTranscription,compareTranscripts}
