'use strict'
// Review alone can see comparison material. There is no execution entry.
const {isDeepStrictEqual:equal}=require('node:util')
const {verify}=require('./review/check.cjs')
const {measure}=require('./review/exact.cjs')
const {open}=require('./review/open.cjs')
const {compare:paired}=require('./pairs/difference.cjs')
const {identify,signature,components}=require('./review/novelty.cjs')
const legacy=new Set(require('../blind/published.json').identities)
const released=require('./public-seen.json')
function known(setup){
  return legacy.has(identify(setup).mechanism)||released.programs.includes(signature(setup))||
    released.patterns.includes(signature(setup,true))
}
function publicPaths(setup){
  const result=new Set()
  for(const {pattern,ids} of components(setup)){
    if(released.components.includes(pattern))for(const id of ids)result.add(id)
  }
  return result
}
function observe(trace,query,at){
  if(query!==undefined&&query!==null){
    if(at!==undefined&&at!==query.at)throw Error('conflicting-cut')
    return measure(trace,query)
  }
  return open(trace,at)
}
function expenses(left,right){
  const ticks=new Map()
  for(const [side,trace] of [['left',left],['right',right]]){
    for(const row of trace.events)for(const [id,before,after] of row.changes){
      if(!id.startsWith('e:')||!before||!after)continue
      const a=before.v.interest,b=after.v.interest
      if(!Number.isInteger(a)||!Number.isInteger(b)||a===b)continue
      // Interest is a level on entry. Only record a committed delta, and
      // aggregate an atomic tick before comparing two certified histories.
      const key='entity/'+after.id+'/v/interest',tag=row.at+'/'+key
      const pair=ticks.get(tag)??{at:row.at,key,left:0,right:0,leftSeq:[],rightSeq:[]}
      pair[side]+=a-b
      pair[side+'Seq'].push(row.seq)
      ticks.set(tag,pair)
    }
  }
  return [...ticks.values()].filter(p=>p.left!==p.right)
    .sort((a,b)=>a.at-b.at||(a.key===b.key?0:a.key<b.key?-1:1))
}
function compare(a,b){
  const diff=paired(a,b)
  // B's decision bundles the initial level of interest with the decision
  // itself. Preserve it for audit, but only compare its actual constituents
  // (menu, attempt, outcome) here. A new perceived fact counts even if no
  // actor pursues it. The subject's input parameters are not perceptions.
  const perceived=[]
  for(const {left,right,...key} of diff.differences.input){
    const a=left?.station?.perceived??[],b=right?.station?.perceived??[]
    if(!equal(a,b))perceived.push({...key,left:a,right:b})
  }
  const consumption=expenses(a,b)
  const layers={...diff.first,perceived:perceived[0]??null,consumption:consumption[0]??null}
  const counts=Object.fromEntries(Object.entries(diff.differences).map(([k,items])=>[k,items.length]))
  counts.perceived=perceived.length
  counts.consumption=consumption.length
  const grades=['opportunity','observations','perceived','feasible','attempt','outcome','uses',
    'transfer','obligations','physical','external','consumption']
  const witnesses=grades.filter(k=>layers[k]).map(k=>({kind:k,...layers[k]})).sort((a,b)=>a.at-b.at)
  const changed=witnesses.length>0
  return {changed,firstDifference:witnesses[0]??null,layers,counts,net:diff.net,
    internalOnly:!changed&&!layers.schedule&&!!(layers.input||layers.decision||layers.priorities),
    schedulingOnly:!changed&&!!layers.schedule}
}
module.exports={verify,observe,compare,known,publicPaths}
