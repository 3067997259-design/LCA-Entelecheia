'use strict'
// Final crossing into the simulator. Only an approved program and a seed,
// never a question, branch label, source citation, reviewer or expected value.
const {validate}=require('../life/shape.cjs')
const {compile:genesis}=require('../../blind/program.cjs')
const {entity}=require('../../rules/ordinary.cjs')
const {identity}=require('../../rules/expansion.cjs')
const {limits}=require('./limits.cjs')
const {must,shape,integer,list,json}=require('./data.cjs')
const typed=(s,p)=>typeof s==='string'&&s[0]===p&&/^[eium][0-9]{3}$/.test(s)&&s.slice(1)!=='000'
function admit(setup){
  shape(setup,['start','until','entities','links','cells','inputs'],['life'],'world-fields')
  validate(setup)
  const {life,...plain}=setup
  must(plain.until-plain.start<=limits.elapsedSteps,'horizon')
  const derived=new Set(plain.cells.map(c=>identity(c)))
  const object=id=>must(typed(id,'e')||derived.has(id),'anonymous-object')
  for(const e of plain.entities){
    must(typed(e.id,'e'),'anonymous-entity')
    entity(e)
  }
  for(const r of plain.links){
    shape(r,['kind','from','to'])
    object(r.from);object(r.to)
  }
  for(const c of plain.cells){
    shape(c,['unit','source','trigger','revision','variants'],c.trigger==='nature'?['depends','minimum']:[])
    must(typed(c.unit,'u')&&['action','nature','authorized'].includes(c.trigger)&&c.revision===1,'anonymous-cell')
    object(c.source)
    if(c.trigger==='nature'){
      object(c.depends)
      must(integer(c.minimum,1,1e6),'cell-limit')
    }
    list(c.variants,8,1)
    for(const v of c.variants)if(v!==null){
      shape(v,['caps','v'],['limits','to'])
      const {to,...attrs}=v
      if(to!==undefined)object(to)
      entity({id:identity(c),...attrs})
    }
  }
  for(const d of plain.inputs){
    must(typed(d.id,'i'),'anonymous-input')
    for(const k of ['actor','item','to'])if(Object.hasOwn(d,k))object(d[k])
    if(d.unit)must(typed(d.unit,'u'),'anonymous-cell')
    if(d.message)must(typed(d.message,'m'),'anonymous-message')
    for(const a of d.parties??[]){
      object(a.actor)
      must(typed(a.id,'i'),'anonymous-party')
    }
    if(!d.action)continue
    const a=d.action
    for(const k of ['item','instance','to','tool','on'])if(Object.hasOwn(a,k))object(a[k])
    if(a.source)must(typed(a.source,'i'),'anonymous-source')
    if(a.message)must(typed(a.message,'m'),'anonymous-message')
  }
  if(Object.hasOwn(setup,'life')){
    for(const actor of life.actors)object(actor.id)
  }
  must(json({setup,seed:107}).length<=limits.inputBytes,'input-budget')
  // The old genesis checker only loads the initial graph, validates capacity,
  // relation types and dependencies, and requires head=0. No event is issued.
  genesis(plain,107)
  return true
}
function request(input){
  shape(input,['setup','seed'])
  must(limits.seeds.includes(input.seed),'seed')
  admit(input.setup)
  return input
}
module.exports={admit,request}
