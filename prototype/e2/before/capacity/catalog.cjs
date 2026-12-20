'use strict'
const {profiles,schema}=require('../../rules/ordinary.cjs')
const {unitOf}=require('../source/terms.cjs')
// L1 instances select an existing declaration by positive evidence. L2 laws
// are not loaded from content. Missing laws and substrate changes are separate.
const families={
  place:['place'],resident:['person','routine'],person:['person'],material:['material'],liquid:['liquid'],
  solid:['solid'],surface:['surface'],anchoredSurface:['anchor','surface'],anchor:['anchor'],
  portable:['portable'],rigid:['portable','rigid'],articulated:['portable','articulated'],
  station:['station'],work:['work'],market:['market'],coolingLiquid:['liquid','cooling'],
  aggregate:['aggregate'],catcher:['catcher'],displacer:['displacer'],flow:['flow'],connector:['connector']
}
const optional={routine:['onChange'],station:['advertised'],portable:['water'],surface:['air'],
  liquid:['opened','solute','warmth'],material:['water','units','solute','mass','opened']}
const mandatory={surface:['seat'],catcher:['units']}
const rows={
  place:['bounded location','none','locality','at and reachable sites','only via current position or licensed listing','disconnect route','same spelling does not connect two places'],
  person:['attention and authority for an actual attempt','one attempt','individual notices','current perception','personal ledger','loss of attention','ownership does not imply knowledge'],
  routine:['explicit resident and complete cadence','window and fatigue if successful','proposal or wait','reachable vacant sites','own visible list','expiry, no legal site or missed window','purpose does not promise an outcome'],
  station:['at a place, active, suitable water, use and capacity','one slot until release','temporary uses','local, or advertised when stated','vacancies and evidence at a window','full, closed, off-route, unmet range','occupancy never proves a sale'],
  market:['consent, units and legal site','a site slot and window','temporary use only','reachable stations','own listing','closed, no stock, expired window','opening gives no account balance'],
  connector:['two distinct places and positive distance','travel budget','bounded path','declared endpoints','reachable paths only','inactive or too far','co-location alone does not build a route'],
  material:['declared stock and upper bound for transfer','limited available balance','remaining stock','per instance','only actual observations','unknown stock, empty or full','no source from a noun'],
  flow:['existing source, target, channel and matching stock','limited quantity per eligible interval','equal quantity at target or bypass','declared path','actual local changes only','closed, depleted, saturated or expired','two disconnected inventories cannot exchange'],
  portable:['permitted, visible and same place','hand or stable support','held, placed or offered','item and its support chain','present attentive observers','occupied or fixed','permission alone does not move it'],
  rigid:['portable and valid paired support','paired footprint','admissible support','surface','physical attempt','overload or slot in use','rigidity does not establish a support'],
  surface:['shape, area, load and grounding','free area and weight allowance','support occupancy','ancestors in support chain','perceived at attempt','slope, unstable, insufficient capacity','a name is not an anchor'],
  anchor:['explicit anchor','none','grounding','attached item or surface','actual attachment','detached','grounding does not imply unlimited load'],
  articulated:['correct holder and movable joint','attempt','opened state','one item','actual observer','not held or offered','opening does not remove moisture'],
  cooling:['registered warmth','one band per tick down to zero','new warmth','one instance','local measurement only','zero or unknown','no conversion from a real temperature'],
  liquid:['inventory and target capacity','divisible integer stock','conserved transfer','path and accessible target','actual transfer','fractional share or no path','cannot fabricate a remainder'],
  solid:['phase and water','available water on a valid melt path','liquid and possible retirement','registered destination','physical change','wrong phase or full target','retirement cannot delete unrelated items'],
  aggregate:['integer population and positive threshold','one unit per legal collection','instance with origin','registered connection','observed threshold only','depleted or unlicensed','a label never creates an individual'],
  catcher:['capacity and authorized path','one empty slot per collection','contained individual','target container','actual holder or witness','full or pending','existing residents cannot be invented inside it'],
  displacer:['controlled tool and valid path','available population','conserved movement','connected destination','visible effects only','permission or capacity','movement cannot double population'],
  work:['named dependency','time while obstructed','delayed or finished record','direct occupancy','observed record','dependency released','being nearby does not obstruct work'],
  care:['explicit weights, own evidence, routine opportunity','same window as old policy','personal goal or ordinary choice','own observations and obligations','only the owner of the view','withdrawal, loss of basis, expiry','a wish cannot confer permission'],
  expansion:['declared place, evidence and threshold or survey','one immutable draw','stable identity or checked absence','one registered unit','only after materialization','trigger absent or already resolved','query cannot create an earlier object']
}
const declarations=Object.fromEntries(Object.entries(rows).map(([kind,desc])=>{
  const [requires,consumes,produces,range,observation,invalidation,counterexample]=desc
  const required=[...(profiles[kind]??[]),...(mandatory[kind]??[])]
  if(kind==='care')required.push('care','reserve','share')
  if(kind==='expansion')required.push('source','trigger','revision')
  const available=optional[kind]??[]
  const fields=Object.fromEntries([...required,...available].map(k=>[k,{required:required.includes(k),unit:schema[k]==='boolean'?'boolean':unitOf('v/'+k,null),
    type:schema[k]??({care:'points',reserve:'points',share:'points',source:'identity',trigger:'symbol',revision:'version'})[k]}]))
  return [kind,{kind,version:kind==='care'?'care/1':'offline/2.2',layer:'adopted-rule',fields,required,available,
    requires,consumes,produces,range,observation,invalidation,counterexample}]
}))
const research={
  'animal-activity':{layer:'domain-law',status:'not-adopted',needs:['perception','mobility','activity','opportunities'],
    positive:'activity needs an actual permitted route and a decision',negative:'a habitual preference cannot show current position'},
  'business-outcome':{layer:'domain-law',status:'not-adopted',needs:['ledger','price','exchange','decision'],
    positive:'a transfer requires both evidence and a rule',negative:'an occupied seat is not a trade'},
  'unspecified-continuum':{layer:'kernel',status:'not-adopted',needs:['units','time resolution','conservation'],
    positive:'exact declared lattice conversion',negative:'unsupported real units may not be rounded into discrete ones'}
}
module.exports={families,declarations,research}
