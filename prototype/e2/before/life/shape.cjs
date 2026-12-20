'use strict'
// This boundary is safe to call while transcribing. It never opens a decision
// window, reads observations, draws a variant or executes a policy.
const {keys,demand,nat,token,equal}=require('../../kernel/store.cjs')
const {validateSetup,limits}=require('../../blind/program.cjs')
const {actionShape}=require('../../rules/actions.cjs')
const caps=Object.freeze({actors:8,cycles:24,children:2,depth:2,candidates:64})
const roles=Object.freeze(['care','share','reserve'])
function validate(setup) {
  demand(equal(setup,JSON.parse(JSON.stringify(setup))),'setup-json')
  keys(setup,['start','until','entities','links','cells','inputs'],['life'])
  const {life,...base}=setup
  validateSetup(base)
  if(!Object.hasOwn(setup,'life'))return true
  keys(life,['version','actors'])
  demand(life.version==='life/1'&&Array.isArray(life.actors)&&life.actors.length>0&&life.actors.length<=caps.actors,'life-format')
  const index=new Map(base.entities.map(x=>[x.id,x]))
  const ids=new Set()
  for(const r of life.actors){
    keys(r,['id',...roles])
    const e=index.get(r.id)
    demand(token(r.id)&&!ids.has(r.id)&&e?.caps.includes('routine')&&e.caps.includes('person'),'life-actor')
    demand(nat(e.v.cycles,caps.cycles)&&e.v.cycles>0&&e.v.onChange!==true,'life-schedule')
    demand(roles.every(k=>nat(r[k],16)),'life-weights')
    ids.add(r.id)
  }
  for(const x of base.inputs)for(const d of [x,...(x.parties??[])])
    demand(!d.id.startsWith('lc-'),'reserved-decision')
  demand(Buffer.byteLength(JSON.stringify(setup))<=limits.inputBytes,'input-bytes')
  return true
}
const key=(subject,ordinal)=>subject+':'+ordinal
const actions=Object.freeze(['take','open','borrow','answer','place','giveBack'])
function validateOptions(setup,options){
  demand(equal(options,JSON.parse(JSON.stringify(options))),'control-json')
  keys(options,[],['strategy','fixed','restart','withhold','fail'])
  if(Object.hasOwn(options,'strategy'))
    demand(['care/1','local-utility/1'].includes(options.strategy),'life-strategy')
  const actor=id=>setup.life?.actors.some(r=>r.id===id)
  const list=(name,cap)=>{
    if(!Object.hasOwn(options,name))return []
    const a=options[name]
    demand(Array.isArray(a)&&a.length<=cap,'control-range')
    return a
  }
  let last=-1
  for(const at of list('restart',limits.elapsedSteps+1)){
    demand(nat(at,setup.until)&&at>=setup.start&&at>last,'restart-time')
    last=at
  }
  const denied=new Set()
  for(const d of list('withhold',limits.opportunities)){
    keys(d,['subject','item'])
    const code=key(d.subject,d.item)
    demand(actor(d.subject)&&token(d.item)&&setup.entities.some(x=>x.id===d.item)&&!denied.has(code),'sight-control')
    denied.add(code)
  }
  const seen=new Set()
  for(const x of list('fixed',limits.opportunities)){
    const base=['subject','ordinal','attempt']
    keys(x,base,['kind','action','failure'])
    demand(token(x.subject)&&nat(x.ordinal,128)&&x.ordinal>0,'fixed-address')
    const code=key(x.subject,x.ordinal)
    demand(!seen.has(code),'fixed-duplicate')
    seen.add(code)
    if(!Object.hasOwn(x,'kind')){
      keys(x,base)
      demand(x.attempt===null||token(x.attempt),'fixed-station')
    }else if(x.kind==='physical'){
      keys(x,[...base,'kind','action'])
      demand(x.attempt===null&&actions.includes(x.action?.op),'fixed-action')
      actionShape(x.action)
    }else{
      keys(x,[...base,'kind','failure'])
      demand(x.kind==='technical'&&x.attempt===null&&['offline','unpaired'].includes(x.failure),'fixed-failure')
    }
  }
  if(Object.hasOwn(options,'fail')){
    const f=options.fail
    keys(f,['subject','operation'])
    demand(actor(f.subject)&&actions.includes(f.operation)&&!Object.hasOwn(options,'fixed'),'fault')
  }
  return true
}
module.exports={caps,roles,validate,validateOptions,key}
