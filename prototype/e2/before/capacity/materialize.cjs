'use strict'
const {check}=require('../source/index.cjs')
const {codeOrder}=require('../source/terms.cjs')
const {isDeepStrictEqual:equal}=require('node:util')
const {preflight}=require('./preflight.cjs')
function leaves(value,prefix='',list=[]){
  if(value&&typeof value==='object'&&Object.keys(value).length){
    for(const [key,x] of Object.entries(value))leaves(x,prefix+'/'+key,list)
  }else list.push([prefix,value])
  return list
}
function populate(ctx,values,exclude=null){
  const rows=ctx.live.filter(r=>r!==exclude)
  const entities=rows.filter(r=>r.kind==='entity')
  if(!entities.length)return {setup:null,map:[],reason:'no-executable-component'}
  const get=k=>Object.hasOwn(values,k)?values[k]:ctx.value(k)
  const alias=(k,section='entity')=>ctx.rows.get(section+'/'+get(k))?.alias
  const links=ctx.links.filter(e=>e.x!==exclude&&e.y!==exclude)
  const cells=rows.filter(r=>r.kind==='cell')
  const inputs=rows.filter(r=>r.kind==='input').sort((a,b)=>get(a.key+'/at')-get(b.key+'/at')||codeOrder(a.id,b.id))
  const actors=entities.filter(r=>r.tags.includes('care'))
  const map=[]
  function take(at,value,source,...parents){
    check(value!==undefined&&value!==null&&ctx.info(source),'unbound '+source)
    for(const [path] of leaves(value,at))map.push([path,source,...parents])
    return value
  }
  function use(at,k){return take(at,get(k),k)}
  function ref(at,k,type='entity'){return take(at,alias(k,type),k,type+'/'+get(k)+'/alias')}
  function body(row,at){
    const {key}=row
    const result={caps:use(at+'/caps',key+'/caps'),v:{}}
    for(const k of row.fields){
      const part=k.slice(key.length+1)
      const [sec,field]=part.split('/')
      result[sec]??={}
      result[sec][field]=use(at+'/'+part,k)
    }
    if(!Object.keys(result.v).length)take(at+'/v',{},key+'/caps')
    return result
  }
  const setup={
    start:use('/start','time/start'),until:use('/until','time/until'),
    entities:entities.map((r,i)=>({id:use('/entities/'+i+'/id',r.key+'/alias'),...body(r,'/entities/'+i)})),
    links:links.map((e,i)=>{
      const path='/links/'+i+'/'
      return {kind:take(path+'kind',e.kind,e.key),
        from:take(path+'from',e.x.alias,e.key,e.x.key+'/alias'),to:take(path+'to',e.y.alias,e.key,e.y.key+'/alias')}
    }),
    cells:cells.map((r,i)=>{
      const at='/cells/'+i,k=r.key,trigger=get(k+'/trigger')
      return {unit:use(at+'/unit',k+'/alias'),source:ref(at+'/source',k+'/source'),
        revision:use(at+'/revision',k+'/revision'),trigger:use(at+'/trigger',k+'/trigger'),
        ...(trigger==='nature'?{depends:ref(at+'/depends',k+'/depends'),minimum:use(at+'/minimum',k+'/minimum')}:{}),
        variants:[body(r,at+'/variants/0')]}
    }),
    inputs:inputs.map((r,i)=>{
      const at='/inputs/'+i,k=r.key
      const d={id:use(at+'/id',k+'/alias'),at:use(at+'/at',k+'/at'),kind:use(at+'/kind',k+'/kind'),actor:ref(at+'/actor',k+'/actor')}
      if(d.kind==='survey')d.unit=ref(at+'/unit',k+'/unit','cell')
      else{
        d.action={}
        for(const s of r.fields.filter(p=>p.startsWith(k+'/action/'))){
          const field=s.split('/').at(-1)
          d.action[field]=(['item','on','to','tool'].includes(field)?ref:use)(at+'/action/'+field,s)
        }
      }
      return d
    })
  }
  for(const k of ['cells','inputs','links'])if(!setup[k].length)take('/'+k,[],'rule/empty/'+k)
  if(actors.length)setup.life={
    version:take('/life/version','life/1',...actors.map(x=>'life/'+x.id+'/version')),
    actors:actors.map((r,i)=>{
      const at='/life/actors/'+i+'/',prefix='life/'+r.id+'/'
      return {id:use(at+'id',r.key+'/alias'),care:use(at+'care',prefix+'care'),
        share:use(at+'share',prefix+'share'),reserve:use(at+'reserve',prefix+'reserve')}
    })
  }
  return {setup,map}
}
// Independent projection check. Resolve every terminal, including empty
// sections, the two ends of each relation and elements of set-valued fields.
function certify(setup,map,fields,values){
  if(!setup){check(!map.length,'phantom binding');return 0}
  const table=new Map(map.map(([path,...refs])=>[path,refs]))
  const leavesOf=leaves(setup)
  check(table.size===map.length&&leavesOf.length===map.length,'binding coverage')
  for(const [path,value] of leavesOf){
    const refs=table.get(path)
    check(refs?.length&&refs.every(k=>fields.has(k)),'unsupported terminal '+path)
    const [source,...extra]=refs.map(k=>fields.get(k))
    check(!['unknown','excluded'].includes(source.source),'unresolved terminal '+path)
    let expected=source.value
    if(source.source==='candidate'){
      expected=values[source.path]
      check(source.domain.includes(expected),'domain '+path)
    }
    if(source.path.startsWith('link/')){
      check(expected===true,'non-positive link '+path)
      const [,kind,from,to]=source.path.split('/')
      if(path.endsWith('/kind'))expected=kind
      else{
        const parent=path.endsWith('/from')?from:to
        check(extra[0]?.path==='entity/'+parent+'/alias','link endpoint '+path)
        expected=extra[0].value
      }
    }else if(extra.length&&!path.endsWith('/version')){
      check(extra[0].path.endsWith('/'+expected+'/alias'),'identity '+path)
      expected=extra[0].value
    }else if(Array.isArray(expected)&&expected.length){
      if(path.endsWith('/v')&&source.path.endsWith('/caps'))expected={}
      else expected=expected[Number(path.split('/').at(-1))]
    }
    check(equal(expected,value),'binding value '+path)
  }
  return leavesOf.length
}
function materialize(ctx,values,deleted=false){
  if(deleted&&(!ctx.remove||!ctx.kept.has(ctx.remove.key)))return {setup:null,map:[],reason:'unavailable-delete'}
  const {setup,map,reason}=populate(ctx,values,deleted?ctx.remove:null)
  if(!setup)return {setup,map,reason}
  certify(setup,map,ctx.byPath,values)
  let bounds
  try{bounds=preflight(setup)}
  catch(e){return {setup:null,map:[],reason:'preflight/'+e.message}}
  return {setup,map,bounds}
}
// A selected assignment might invalidate one connected area even when the
// graph without candidate values was legitimate. Only isolate a component
// if the same admission error is independently reproducible within it.
// Never remove a participant to rescue a timeout or an over-budget book.
function partition(ctx,values){
  const original=materialize(ctx,values)
  const fallback={ordinary:original,scope:ctx,paused:[]}
  const localFailure=s=>s?.startsWith('preflight/')&&!s.includes('budget')&&s!=='preflight/count'
  if(!localFailure(original.reason))return fallback
  function sub(keys){
    const scope=Object.create(ctx)
    scope.kept=keys
    scope.live=ctx.live.filter(r=>keys.has(r.key))
    scope.links=ctx.links.filter(e=>keys.has(e.x.key)&&keys.has(e.y.key))
    return scope
  }
  const kept=new Set(ctx.kept),paused=[]
  for(const {members} of ctx.groups){
    const keys=members.filter(k=>ctx.kept.has(k))
    if(!keys.length)continue
    const record=materialize(sub(new Set(keys)),values)
    if(!record.reason)continue
    if(!localFailure(record.reason))return fallback
    paused.push({members:keys,reason:record.reason})
    for(const k of keys)kept.delete(k)
  }
  if(!paused.some(group=>group.reason===original.reason))return fallback
  const scope=sub(kept)
  const ordinary=materialize(scope,values)
  if(ordinary.reason&&kept.size)return fallback
  return {ordinary,scope,paused}
}
module.exports={leaves,populate,certify,materialize,partition}
