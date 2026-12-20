'use strict'
// Review alone can see comparison material. There is no execution entry.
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
function compare(a,b){
  const diff=paired(a,b)
  // A scheduler version or a dormant parameter alone is not a consequence.
  const grades=['opportunity','observations','feasible','priorities','attempt','outcome','decision','uses',
    'transfer','obligations','physical','external']
  const witnesses=grades.filter(k=>diff.first[k]).map(k=>({kind:k,...diff.first[k]})).sort((a,b)=>a.at-b.at)
  return {changed:witnesses.length>0,firstDifference:witnesses[0]??null,layers:diff.first,
    counts:Object.fromEntries(grades.map(k=>[k,diff.differences[k].length])),net:diff.net,
    schedulingOnly:!witnesses.length&&!!diff.first.schedule}
}
module.exports={verify,observe,compare,known,publicPaths}
