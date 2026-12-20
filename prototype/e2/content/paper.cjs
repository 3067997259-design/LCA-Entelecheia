'use strict'
// Public, fixed mechanisms. These schedules are NEVER used by the free trials.
function entity(id,caps,v={},limits){
  return {id,caps:caps.split(' '),v,...(limits?{limits}:{})}
}
const link=(kind,from,to)=>({kind,from,to})
function book(entities,links,start=0){
  return {format:'book/1',book:'paper',branch:'main',start,entities,links,seed:17}
}
function flow(b,id,medium,from,to,params={},fallback=null){
  b.entities.push(entity(id,'flow',{medium,condition:'always',open:true,period:1,cycles:1,rate:1,...params}))
  b.links.push(link('inlet',id,from),link('outlet',id,to))
  if(fallback)b.links.push(link('bypass',id,fallback))
}
const water=(id,n,max)=>entity(id,'material',{water:n},{water:max})
const person=(id,attention=true)=>entity(id,'person',{attention})
const group=(id,n)=>entity(id,'aggregate',{units:n,threshold:2},{units:4})
const at=(to,...ids)=>ids.map(x=>link('at',x,to))
const surface=(id,area,limit)=>entity(id,'surface anchor',{area,limit})
function support({seat='paired',limit=4,licensed=true,cycles=2,initial=2,sill=0}={}){
  const b=book([entity('studio','place'),person('artist'),person('owner'),surface('sill',sill,6),
    entity('stand','surface anchor',{area:0,limit,seat,air:true}),
    entity('board','portable surface rigid',{mass:1,area:4,limit:5}),
    ...['first','second'].map(id=>entity(id,'portable articulated',{mass:2,area:2,opened:true,water:initial},{water:2})),
    entity('shift','work',{work:'due'}),water('out',0,8),water('cloud',4,4)],
    [...at('studio','artist','owner','stand','board','sill'),
      ...['stand','board'].flatMap(id=>[link('owner',id,'owner'),...(licensed?[link('permit',id,'artist')]:[])]),
      ...['first','second'].flatMap(id=>[link('held',id,'artist'),link('owner',id,'artist')]),
      link('requires','shift','stand'),link('controls','owner','board')])
  for(const x of ['first','second']){
    flow(b,'dry-'+x,'water',x,'out',{cycles,condition:'exposed'})
    flow(b,'wet-'+x,'water','cloud',x,{cycles,condition:'exposed',open:false})
    for(const k of ['dry-','wet-'])b.links.push(link('controls','owner',k+x))
  }
  b.entities.find(e=>e.id==='sill').v.air=true
  return b
}
function steep({sealed=false}={}){
  const b=book([entity('room','place'),person('maker'),
    entity('extract','material',{solute:3},{solute:3}),
    entity('cup','liquid cooling',{opened:true,water:4,solute:0,warmth:3},{water:4,solute:3}),
    entity('other','liquid',{water:0,solute:0,warmth:null},{water:2,solute:3})],
    [...at('room','maker','cup','other'),link('inside','extract','cup'),link('path','cup','other'),
      link('controls','maker','extract'),...(!sealed?[link('contact','extract','cup')]:[])])
  flow(b,'diffuse','solute','extract','cup',{condition:'contact',cycles:2})
  return b
}
function catchment({bypass=false,initial=0,capacity=10,cycles=2}={}){
  const b=book([person('mender'),water('rain',cycles*2,cycles*2),water('inside',initial,capacity),water('drain',0,cycles*2)],
    [link('controls','mender','a'),link('controls','mender','b')])
  for(const id of ['a','b'])flow(b,id,'water','rain','inside',{cycles,open:id==='a'||bypass},'drain')
  return b
}
function melt({tied=false,scarf='scarf-1',landing=true}={}){
  return addMelt(book([surface('ground',12,12),entity('branch','anchor'),
    entity('form','solid surface anchor',{water:1,phase:'ice',area:5,limit:4},{water:1}),
    entity('puddle','liquid',{water:0},{water:1}),entity(scarf,'portable',{mass:1,area:1})],
    [link('on',scarf,'form'),...(tied?[link('fixed',scarf,'branch')]:[]),...(landing?[link('landing',scarf,'ground')]:[])]))
}
function addMelt(b){
  flow(b,'thaw','water','form','puddle',{condition:'melt'})
  return b
}
function spring({slow=true,visitors=true,picked=true}={}){
  const b=book([entity('west','place'),entity('bridge','place'),group('tree',4),group('bend',0),group('loose',0)],
    [...at('west','bend','tree'),link('path','bend','loose')],780)
  flow(b,'wind','units','tree','bend',{period:10,rate:4,open:slow},'loose')
  if(visitors){
    b.entities.push(...[['q',12],['t',25],['pilot',20]].map(([id,arrival])=>entity(id,'person',{attention:id!=='pilot',arrival})),entity('hull','displacer'),
      entity('bag','catcher',{units:0},{units:picked?1:0}))
    b.links.push(...at('west','hull','bag'),link('enroute','q','west'),link('enroute','pilot','west'),link('enroute','t','bridge'),link('owner','bag','q'),
      link('controls','pilot','hull'),link('path','bend','bag'),link('channel','q','t'),link('sight','t','bend'))
  }
  return b
}
module.exports={entity,link,book,flow,water,person,at,surface,support,steep,catchment,melt,spring}
