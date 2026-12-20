'use strict'
// Shared structural admission. No source text, scoring, answer or module paths
// can occur in the value accepted by this module. JSON only.
const {keys,nat,token,copy,demand,hash}=require('../kernel/store.cjs')
const {actionShape,stages}=require('../rules/actions.cjs')
const {World,VERSION}=require('../engine.cjs')
const limits=require('./limits.json')
const {profiles,relations}=require('../rules/ordinary.cjs')
const {identity}=require('../rules/expansion.cjs')
const named=v=>token(v)&&!['undefined','null','true','false'].includes(v)
function list(xs,max,low=0){
  demand(Array.isArray(xs)&&xs.length>=low&&xs.length<=max,'count')
}
function unique(xs){
  demand(xs.every(named)&&new Set(xs).size===xs.length,'identifiers')
}
// Optional values are properties of a capability, never an extensible bag of
// flags. A tracked destination initially contains no unattributed known items.
const extras={
  person:['arrival'],routine:['onChange'],station:['advertised'],
  portable:['crease','folded','water'],surface:['seat','air'],
  liquid:['opened','solute','warmth'],material:['water','units','solute','mass','opened'],
  catcher:['units']
}
function vocabulary(e){
  const fields=new Set()
  for(const k of e.caps){
    demand(Object.hasOwn(profiles,k),'capability')
    for(const f of profiles[k].concat(extras[k]??[]))fields.add(f)
  }
  for(const k of Object.keys(e.v))demand(fields.has(k),'misplaced-'+k)
  if(e.caps.includes('catcher'))demand([0,null].includes(e.v.units),'initial-collection')
  if(e.caps.includes('solid'))demand(!e.caps.includes('liquid')&&['solid','ice'].includes(e.v.phase),'phase')
  if(e.caps.includes('flow'))demand(e.v.period>0,'period')
}
function validateSetup(fields){
  keys(fields,['start','until','entities','links','cells','inputs'])
  const {start,until,entities,links,cells,inputs}=fields
  list(entities,limits.entities)
  list(links,limits.links)
  list(cells,limits.cells)
  list(inputs,limits.interventions)
  demand(nat(start,1e8)&&nat(until,1e9)&&until>=start&&until-start<=limits.elapsedSteps,'horizon')
  unique(entities.map(x=>x.id))
  unique(cells.map(x=>x.unit))
  unique(inputs.map(x=>x.id))
  const index=new Map(entities.map(e=>[e.id,e]))
  const declared=new Set(entities.map(e=>e.id))
  let count=0
  for(const e of entities){
    keys(e,['id','caps','v'],['limits'])
    list(e.caps,Object.keys(profiles).length,1)
    vocabulary(e)
    if(e.caps.includes('routine')||e.caps.includes('market')){
      count+=Math.min(e.v.cycles,Math.max(0,1+Math.floor((until-start-e.v.delay)/e.v.period)))
    }
    // No new effects can be smuggled into individual objects. A registered
    // capability is not permission to combine disjoint spaces into one object.
    if(e.caps.includes('place'))demand(e.caps.length===1,'place-type')
    if(e.caps.includes('person'))demand(e.caps.every(k=>k==='person'||k==='routine'),'actor-type')
    if(e.caps.includes('flow'))demand(e.caps.length===1,'process-type')
    if(e.caps.includes('catcher'))demand(!e.caps.includes('aggregate')&&Object.hasOwn(e.v,'units'),'tracked-stock')
  }
  demand(count<=limits.opportunities,'opportunities')
  for(const rel of links){
    demand(Object.hasOwn(relations,rel.kind)&&declared.has(rel.from)&&declared.has(rel.to),'relation')
    const x=index.get(rel.from),y=index.get(rel.to)
    if(rel.kind==='inside')demand(!x.caps.includes('person')&&!y.caps.includes('person'),'unlicensed-containment')
    if(rel.kind==='enroute')demand(!x.caps.includes('routine'),'mobile-route')
  }
  const byUnit=new Map(cells.map(c=>[c.unit,c]))
  for(const c of cells){
    demand(!index.has(c.unit)&&!byUnit.has(identity(c))&&!declared.has(identity(c)),'reserved-id')
    declared.add(identity(c))
  }
  let cursor=start
  const byMessage=new Map(),all=new Set(inputs.map(x=>x.id)),prior=new Set(),takes=new Set()
  let countInputs=0
  function take(at,item){
    const key=at+':'+item
    demand(!takes.has(key),'use-simultaneous')
    takes.add(key)
  }
  for(const d of inputs){
    demand(named(d.id)&&!d.id.startsWith('mail-')&&d.id!=='origin'&&nat(d.at,until)&&d.at>=cursor,'input-order')
    cursor=d.at
    countInputs+=d.kind==='joint'?d.parties.length:1
    demand(countInputs<=limits.interventions,'input-count')
    const common=['id','at','kind']
    const manual=who=>{
      const caps=index.get(who)?.caps??[]
      demand(caps.includes('person')&&!caps.includes('routine'),'not-external')
    }
    if(d.kind==='attempt'){
      keys(d,[...common,'actor','action'])
      manual(d.actor)
      actionShape(d.action)
      const a=d.action
      if(a.op==='take')take(d.at,a.item)
      if(a.op==='report'||a.op==='draft')demand(prior.has(a.source),'unmapped-reference')
      for(const field of ['source','message'])if(Object.hasOwn(a,field))demand(named(a[field]),'argument')
      for(const id of [a.item,a.to,a.on,a.tool].filter(Boolean))demand(declared.has(id),'unmapped-object')
      if(a.op==='collect'){
        demand(named(a.instance)&&!declared.has(a.instance)&&!byUnit.has(a.instance),'taken-id')
        declared.add(a.instance)
      }
      if(a.op==='report'){
        demand(!byMessage.has(a.message),'report-id')
        byMessage.set(a.message,{to:a.to,stage:'accepted'})
      }
    }else if(d.kind==='joint'){
      keys(d,[...common,'item','parties'])
      list(d.parties,limits.interventions,2)
      unique(d.parties.map(x=>x.actor))
      demand(declared.has(d.item),'unmapped-object')
      take(d.at,d.item)
      for(const {id,actor} of d.parties){
        manual(actor)
        demand(named(id)&&id!=='origin'&&!id.startsWith('mail-')&&!all.has(id),'joint-id')
        all.add(id)
      }
      for(const entry of d.parties)keys(entry,['id','actor'])
    }else if(d.kind==='receipt'){
      keys(d,[...common,'message','to','stage'])
      const record=byMessage.get(d.message)
      demand(named(d.message)&&record&&record.to===d.to&&Object.values(stages).flat().includes(d.stage),'unbound-proof')
      demand(record.stage===d.stage||stages[record.stage].includes(d.stage),'receipt-order')
      record.stage=d.stage
    }else if(d.kind==='survey'){
      keys(d,[...common,'actor','unit'])
      manual(d.actor)
      demand(byUnit.get(d.unit)?.trigger==='action','unit')
    }else{
      keys(d,common.concat('unit'))
      demand(d.kind==='install'&&byUnit.get(d.unit)?.trigger==='authorized','source')
    }
    prior.add(d.id)
  }
  return true
}
function compile(setup,seed){
  demand(VERSION===limits.ruleVersion&&limits.seeds.includes(seed),'edition')
  validateSetup(setup)
  const {start,entities,links,cells,until,inputs}=copy(setup)
  const book={format:'book/1',book:'anonymous',branch:'main',start,entities,links,cells,
    policy:limits.policy,seed}
  const data={book,until,inputs}
  demand(Buffer.byteLength(JSON.stringify(data))<=limits.inputBytes,'input-bytes')
  const w=new World(book)
  demand(w.head===0&&w.now===start,'genesis')
  return data
}
function parseProgram(data){
  keys(data,['book','until','inputs'])
  const {book:b,until,inputs}=data
  keys(b,['format','book','branch','start','entities','links','cells','policy','seed'])
  const exact=compile({start:b.start,entities:b.entities,links:b.links,cells:b.cells,until,inputs},b.seed)
  demand(hash(data)===hash(exact),'program')
  return exact
}
module.exports={limits,compile,parseProgram,named,list,unique,validateSetup,extras}
