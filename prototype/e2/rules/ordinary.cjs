'use strict'
// L1. Values are indexed by a typed vocabulary. null is explicitly unknown.
// Limits of depletable stocks belong to the instance, not to its display name.
const {demand,keys,nat,token}=require('../kernel/store.cjs')
const catalog=require('./catalog.cjs')
const stock=['water','solute','units']
const schema={
  ...catalog.fields,
  mass:'mass',area:'cells',limit:'mass',water:'water',solute:'solute',units:'count',
  warmth:'band',threshold:'count',rate:'perTick',period:'ticks',cycles:'ticks',
  folded:'boolean',crease:'boolean',opened:'boolean',attention:'boolean',
  open:'boolean',air:'boolean',active:'boolean',delay:'ticks',capacity:'slots',
  seat:['flat','paired','slope'],medium:stock,
  condition:['always','exposed','contact','melt'],phase:['ice','liquid','solid','ended'],
  arrival:'ticks',work:['due','delayed','finished']
}
const profiles={
  ...catalog.profiles,
  place:[],person:['attention'],anchor:[],portable:['mass','area'],surface:['area','limit'],
  rigid:[],articulated:['opened'],flow:['medium','rate','period','cycles','open','condition'],
  cooling:['warmth'],aggregate:['units','threshold'],work:['work'],catcher:[],displacer:[],
  material:[],liquid:['water'],solid:['water','phase']
}
const relations={
  ...catalog.relations,
  enroute:['person','place'],at:[null,'place'],held:['portable','person'],on:['portable','surface'],fixed:['portable','anchor'],
  owner:[null,null],permit:[null,'person'],offered:['portable','person'],requested:[null,'person'],
  landing:['portable','surface'],inlet:['flow',null],outlet:['flow',null],bypass:['flow',null],
  contact:[null,null],requires:['work',null],channel:['person','person'],path:[null,null],
  inside:[null,null],sight:['person',null],controls:['person',null]
}
const singular=['endA','endB','enroute','at','held','on','owner','offered','landing','inlet','outlet','bypass','requires','inside']
function entity(e){
  keys(e,['id','caps','v'],['label','limits'])
  demand(token(e.id)&&(!Object.hasOwn(e,'label')||typeof e.label==='string'&&e.label.length<=80),'identity')
  demand(Array.isArray(e.caps)&&e.caps.length&&e.caps.length===new Set(e.caps).size,'capability')
  const needed=new Set()
  for(const c of e.caps){
    demand(typeof c==='string'&&Object.hasOwn(profiles,c),'capability')
    for(const k of profiles[c])needed.add(k)
  }
  keys(e.v,[...needed],Object.keys(schema))
  if(e.limits!==undefined)keys(e.limits,[],stock)
  for(const k of Object.keys(e.limits??{}))demand(Object.hasOwn(e.v,k)&&nat(e.limits[k]),'bound')
  for(const [k,v] of Object.entries(e.v)){
    const t=schema[k]
    if(stock.includes(k))demand(nat(e.limits?.[k])&&(v===null||nat(v,e.limits[k])),'stock')
    else if(v===null)demand(['seat','limit','area','mass','warmth'].includes(k),'unknown')
    else if(Array.isArray(t))demand(t.includes(v),'unlicensed-input')
    else if(t==='services')catalog.validateServices(v)
    else if(t==='boolean')demand(typeof v==='boolean','boolean')
    else demand(nat(v),'unit')
  }
  catalog.validate(e)
  if(e.caps.includes('flow'))demand(e.v.period>0&&e.v.rate>0&&e.v.cycles>0,'non-progress')
  if(e.caps.includes('aggregate'))demand(e.v.threshold>0,'threshold')
}
const capable=(e,c)=>!!e&&(!c||e.caps.includes(c))&&e.v.phase!=='ended'
function validateGraph(t){
  for(const f of t.byCap('flow')){
    const a=t.entity(t.first('inlet',f.id)),b=t.entity(t.first('outlet',f.id))
    const fallback=t.first('bypass',f.id)
    const {medium,condition}=f.v
    demand(a&&b&&a!==b&&[a,b].every(x=>Object.hasOwn(x.v,medium)),'path')
    if(fallback)demand(fallback!==a.id&&fallback!==b.id&&Object.hasOwn(t.entity(fallback).v,medium),'bypass')
    if(medium==='units')demand(![a,b,t.entity(fallback)].some(x=>capable(x,'catcher')),'tracked-units')
    if(condition==='melt')demand(medium==='water'&&capable(a,'solid')&&a.v.phase==='ice'&&capable(b,'liquid'),'phase')
    if(condition==='exposed')demand(medium==='water'&&[a,b].some(x=>x.caps.includes('articulated')),'exposure')
  }
  for(const w of t.byCap('work'))demand(t.first('requires',w.id),'work-dependency')
}
function load(t,b){
  keys(b,['format','book','branch','start','entities','links'],['policy','seed','cells'])
  demand(b.format==='book/1'&&token(b.book)&&token(b.branch)&&nat(b.start,1e8),'book')
  demand((!Object.hasOwn(b,'policy')||b.policy==='daily-2')&&
    (!Object.hasOwn(b,'seed')||nat(b.seed)),'policy')
  demand(Array.isArray(b.entities)&&b.entities.length<=256&&Array.isArray(b.links)&&b.links.length<=1024,'size')
  for(const e of b.entities){
    entity(e)
    demand(!t.entity(e.id),'duplicate')
    t.write('e:'+e.id,e)
  }
  for(const link of b.links){
    keys(link,['kind','from','to'])
    const {kind,from,to}=link
    demand([from,to].every(token)&&from!==to&&typeof kind==='string'&&Object.hasOwn(relations,kind),'relation')
    const [left,right]=relations[kind]
    demand(capable(t.entity(from),left)&&capable(t.entity(to),right),'endpoint')
    demand(!t.links(kind,from,singular.includes(kind)?null:to).length,'duplicate-edge')
    t.link(kind,from,to)
  }
  for(const {from,to} of t.links('offered')){
    const holder=t.first('held',from)
    demand(holder&&holder!==to&&t.first('at',holder)&&t.first('at',holder)===t.first('at',to),'offer')
  }
  for(const {from,to} of t.links('inside')){
    const seen=new Set([from])
    let parent=to
    while(parent){
      demand(!seen.has(parent),'cycle')
      seen.add(parent)
      parent=t.first('inside',parent)
    }
  }
  for(const {from} of t.links('enroute'))demand(t.entity(from).v.arrival>0&&!t.first('at',from),'travel')
  validateGraph(t)
  for(const e of b.entities)catalog.index(t,e)
}
module.exports={schema,stock,profiles,relations,singular,entity,capable,load}
