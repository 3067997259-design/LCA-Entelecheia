'use strict'
// Static shape, identity, load-bearing and graph validation. This dependency
// tree does not import World, controllers, actor policy, selectors or review.
// No time advancement, task dequeue, draw, trial scoring or action attempt.
const {Draft,Tables,nat,demand}=require('../../kernel/store.cjs')
const rules=require('../../rules/ordinary.cjs')
const {load:reserve}=require('../../rules/expansion.cjs')
const {validateSupports}=require('../../kernel/mechanics.cjs')
function preflight(s){
  const {start,until,entities,links,cells,inputs,life}=s
  demand(nat(start,1e8)&&nat(until,1e9)&&until>=start&&until-start<=256,'horizon')
  demand(entities.length>0&&entities.length<=64&&links.length<=192&&cells.length<=8&&inputs.length<=24,'count')
  const t=new Draft(new Tables(),start,'origin')
  rules.load(t,{format:'book/1',book:'anonymous',branch:'main',start,entities,links})
  // Match the anonymous program boundary without importing a simulator.
  // Holding and physical containment have separate permissions.
  for(const {from,to} of t.links('inside'))
    demand(![from,to].some(id=>t.entity(id).caps.includes('person')),'unlicensed-containment')
  validateSupports(t)
  reserve(t,cells,17)
  let windows=0
  for(const e of entities){
    if(e.caps.includes('routine')||e.caps.includes('market')){
      windows+=Math.min(e.v.cycles,Math.max(0,1+Math.floor((until-start-e.v.delay)/e.v.period)))
    }
    if(e.caps.includes('solid'))demand(['solid','ice'].includes(e.v.phase),'phase')
    if(e.caps.includes('catcher'))demand(e.v.units===0,'initial-collection')
  }
  demand(windows<=128,'opportunity-budget')
  if(life){
    demand(life.actors.length<=8&&life.actors.length>0,'actor-budget')
    for(const x of life.actors){
      const e=t.entity(x.id)
      demand(e?.caps.includes('routine')&&!e.v.onChange&&e.v.cycles<=24,'life-schedule')
      demand(['care','share','reserve'].every(k=>nat(x[k],16)),'weights')
    }
  }
  const taken=new Set()
  for(const x of inputs){
    demand(t.entity(x.actor)?.caps.includes('person')&&!t.entity(x.actor).caps.includes('routine'),'not-external')
    demand(nat(x.at,until)&&x.at>=start,'input-time')
    if(x.kind==='survey')demand(cells.some(c=>c.unit===x.unit&&c.trigger==='action'),'survey')
    else{
      const m=x.action
      for(const k of ['item','to','tool','on'])if(Object.hasOwn(m,k))demand(t.entity(m[k]),'unknown-object')
      if(m.op==='take'){
        const key=[x.at,m.item].join('/')
        demand(!taken.has(key),'use-simultaneous')
        taken.add(key)
      }
      if(m.op==='divide')demand(nat(m.amount),'amount')
    }
  }
  demand(Buffer.byteLength(JSON.stringify({setup:s,seed:107}))<=65536,'input-budget')
  return {windows,events:192,inputs:inputs.length,expansions:cells.length}
}
module.exports={preflight}
