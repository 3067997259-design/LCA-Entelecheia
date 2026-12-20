'use strict'
// X never receives the question, asker, story focus, viewpoint or the
// intervening event count. Unknown laws do not become rules here.
const {demand,keys,token,nat,hash}=require('../kernel/store.cjs')
const {capable,entity}=require('./ordinary.cjs')
const catalog=require('./catalog.cjs')
const {ok,blocked,pending}=require('../kernel/mechanics.cjs')
function numeric(seed){return parseInt(hash(seed).slice(0,12),16)}
function identity(c){return 'x-'+hash([c.source,c.unit,c.revision]).slice(0,24)}
function load(t,cells,seed){
  demand(Array.isArray(cells)&&cells.length<=64,'cells')
  const reserved=new Map()
  for(const c of cells){
    keys(c,['unit','source','revision','trigger','variants'],c.trigger==='nature'?['depends','minimum']:[])
    demand(token(c.unit)&&token(c.source)&&c.revision===1&&capable(t.entity(c.source),'place'),'source')
    demand(!t.read('x:'+c.unit)&&!t.entity(identity(c)),'unit')
    demand(['authorized','action','nature'].includes(c.trigger),'trigger')
    demand(Array.isArray(c.variants)&&c.variants.length>0&&c.variants.length<=8,'alternatives')
    const seen=new Set()
    for(const option of c.variants){
      if(option===null){demand(c.trigger!=='authorized'&&!seen.has(null),'empty');seen.add(null);continue}
      keys(option,['caps','v'],['limits','to'])
      const {to,...prototype}=option
      const id=identity(c)
      entity({id,...prototype})
      const kind=prototype.caps[0]
      demand(['connector','station'].includes(kind),'unregistered')
      if(kind==='connector'){
        demand(token(to)&&to!==c.source&&capable(t.entity(to),'place'),'endpoint')
      }else{
        demand(!Object.hasOwn(option,'to'),'path')
        const n=option.v.ticket
        demand(!t.read('ticket:'+n)&&(!reserved.has(n)||reserved.get(n)===c.unit),'ticket')
        reserved.set(n,c.unit)
      }
      // A ticket distinguishes instantiated sites. It cannot multiply a
      // semantic alternative within the same expansion unit.
      const values={...option.v}
      if(kind==='station'){
        delete values.ticket
        values.services=[...values.services].sort()
        values.advertised=values.advertised??false
      }
      const k=hash([kind,to??null,Object.entries(values).sort(),Object.entries(option.limits??{}).sort()])
      demand(!seen.has(k),'duplicate-option')
      seen.add(k)
    }
    t.write('x:'+c.unit,{...c,seed})
    t.write('reserved:'+identity(c),{unit:c.unit})
    if(c.trigger==='nature'){
      const source=t.entity(c.depends)
      demand(token(c.depends)&&nat(c.minimum)&&c.minimum>0&&source&&
        (capable(source,'material')||capable(source,'station'))&&
        t.first('at',c.depends)===c.source&&source.limits?.water>=c.minimum,'natural-evidence')
      const watch=['v:'+c.depends+':water']
      t.schedule('p:emerge:'+c.unit,source.v.water>=c.minimum?t.at+1:null,watch,
        {kind:'emerge',subject:c.unit,depends:c.depends})
    }
  }
}
function choose({unit,source,revision,seed,variants}){
  const input={task:'expansion/1',unit,source,revision,seed,variants}
  const selected=numeric([seed,unit,source,revision])%variants.length
  return {input,selected,excluded:variants.map((_,i)=>i).filter(i=>i!==selected).map(i=>[i,'fixed-draw'])}
}
function resolve(t,unit,trigger,who){
  const c=t.read('x:'+unit)
  if(!c||c.trigger!==trigger)return {result:blocked('unavailable')}
  if(trigger==='action'){
    const person=t.entity(who)
    if(!capable(person,'person')||!person.v.attention||t.first('at',who)!==c.source)return {result:blocked('unavailable')}
  }
  if(trigger==='nature'){
    const amount=t.entity(c.depends).v.water
    const key='p:emerge:'+unit
    if(amount===null||amount<c.minimum){
      const p=t.read(key)
      t.schedule(key,null,p.watch,p)
      return {result:amount===null?pending('unknown-stock'):blocked('threshold')}
    }
    t.write(key,null)
  }
  let audit=null
  if(!Object.hasOwn(c,'instance')){
    audit=choose(c)
    const candidate=c.variants[audit.selected]
    const id=candidate===null?null:identity(c)
    if(id!==null){
      const {to,...obj}=candidate
      const origin={source:c.source,unit,edition:c.revision,via:t.id,at:t.at,match:obj.caps}
      const instance={id,...obj,origin}
      demand(!t.entity(id),'identity')
      t.write('e:'+id,instance)
      if(to){
        t.link('endA',id,c.source)
        t.link('endB',id,to)
      }else t.link('at',id,c.source)
      catalog.index(t,instance)
    }
    t.write('x:'+unit,{...c,instance:id,via:t.id})
  }else if(trigger==='authorized')return {result:blocked('occupied')}
  const {instance}=t.read('x:'+unit)
  const code=instance===null?'checked-empty':trigger==='authorized'?'installed':'found'
  if(who)t.notice(who,'seen',code,instance??unit)
  return {result:ok(code,{instance}),audit}
}
function roads(t,source,limit=Number.MAX_SAFE_INTEGER){
  const dist=new Map([[source,0]]),waiting=new Set([source])
  while(waiting.size){
    let here=null
    for(const k of waiting)if(!here||dist.get(k)<dist.get(here))here=k
    waiting.delete(here)
    for(const {id,to} of t.entries('routes:'+here)){
      const v=t.entity(id).v
      const d=v.distance+dist.get(here)
      if(!v.active||d>limit||d>=(dist.get(to)??Infinity))continue
      dist.set(to,d)
      waiting.add(to)
    }
  }
  return dist
}
module.exports={load,resolve,roads,numeric,identity}
