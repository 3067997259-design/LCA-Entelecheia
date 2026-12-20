'use strict'
const {nat}=require('../../review/ledger.cjs')
const {position,permitted,visible}=require('./state.cjs')
const {cap}=require('./vocabulary.cjs')
const {graph}=require('./physical.cjs')
// Check a stated refusal against the actor's actual preconditions. No action
// is executed, and a refusal cannot be used as a substitute for a missing fact.
function placement(p,id,to){
  const {t}=p,g=graph(p)
  const depends=(k,visited=new Set())=>{
    if(k===id)return true
    if(visited.has(k))return false
    visited.add(k)
    return ['on','held','inside','fixed'].some(kind=>g.parents(kind,k).some(x=>depends(x,visited)))
  }
  if(depends(to))return 'cycle'
  if(!g.stable(to))return 'unstable'
  const dest=t.entity(to),v=dest.v
  if(!cap(dest,'surface'))return 'no-seat'
  if(v.seat===null)return 'unresolved'
  if(v.seat==='slope')return 'no-seat'
  const objects=g.children('on',to).concat(id).map(k=>t.entity(k))
  if(v.seat==='paired'){
    if(objects.length!==1||!cap(objects[0],'rigid'))return 'no-space'
  }else{
    if(v.area===null||objects.some(x=>x.v.area===null))return 'unresolved'
    if(objects.reduce((s,x)=>s+x.v.area,0)>v.area)return 'no-space'
  }
  function gross(k){
    const value=t.entity(k).v.mass
    return nat(value)?value+weight(k):NaN
  }
  function weight(k){
    return [...g.children('on',k),...g.children('inside',k)].reduce((n,x)=>n+gross(x),0)
  }
  const amount=gross(id)
  for(const parent of g.stem(to)){
    const limit=t.entity(parent).v.limit,full=amount+weight(parent)
    if(!nat(limit)||!nat(full))return 'unresolved'
    if(full>limit)return 'overload'
  }
  return null
}
function grounds(p){
  const {t,x,actor}=p,{op,item:id,to}=x,a=t.entity(actor),e=t.entity(id),dest=t.entity(to)
  const local=k=>!!position(t,actor)&&position(t,actor)===position(t,k)
  const has=(kind,from,to)=>t.links(kind,from,to).length>0
  const controls=k=>has('controls',actor,k)
  if(!cap(a,'person')||!cap(e))return 'unavailable'
  if(op==='report'||op==='draft'){
    if(!cap(dest,'person')||!has('channel',actor,to))return 'address'
    const seen=[...t.rows].some(([k,o])=>k.startsWith('o:')&&o.who===actor&&o.subject===id&&
      o.mode==='seen'&&o.ref===x.source)
    return !seen||t.rows.has('mail:'+x.message)?'source':null
  }
  if([id,to,x.tool,x.on].some(k=>k&&!visible(t,actor,k)))return 'unavailable'
  if(op==='observe'){
    if(!a.v.attention||!local(id)&&(!position(t,actor)||!has('sight',actor,id)))return 'not-observed'
    if(!cap(e,'aggregate'))return 'capability'
    return e.v.units===null?'unknown-stock':null
  }
  if(op==='toggle')return cap(e,'flow')&&controls(id)?null:'permission'
  if(!local(id))return 'unavailable'
  if(op==='separate'){
    if(!local(to))return 'unavailable'
    return controls(id)&&has('contact',id,to)?null:'permission'
  }
  if(op==='remove')return controls(id)&&t.first('on',id)?null:'permission'
  const owner=t.first('owner',id),held=t.first('held',id),allowed=permitted(t,actor,id)
  if(op==='borrow')return !owner||allowed||has('requested',id,actor)?'not-available':null
  if(op==='answer')return owner===actor&&has('requested',id,to)&&local(to)?null:'no-request'
  if(op==='inspect')return e.v.seat===null?'unresolved':null
  if(op==='collect'||op==='disperse'){
    if(!cap(e,'aggregate')||!has('path',id,to)||!permitted(t,actor,to))return 'path'
    if(op==='collect'){
      if(!cap(dest,'catcher')||!Object.hasOwn(dest.v,'units')||!local(to)||t.entity(x.instance)||
        t.rows.has('reserved:'+x.instance))return 'path'
    }else if(!cap(t.entity(x.tool),'displacer')||!controls(x.tool)||!local(x.tool)||
      !cap(dest,'aggregate')||cap(dest,'catcher'))return 'path'
    if(e.v.units===null||dest.v.units===null)return 'unknown-stock'
    return !e.v.units||dest.v.units===dest.limits.units?'empty-or-full':null
  }
  if(op==='receive')return held&&held!==actor&&local(held)&&has('offered',id,actor)?null:'not-offered'
  if(op==='crease')return held===actor&&typeof e.v.crease==='boolean'?null:'not-held'
  if(!allowed)return 'permission'
  if(op==='divide'){
    if(!local(to)||!permitted(t,actor,to))return 'permission'
    if(!cap(e,'liquid')||!cap(dest,'liquid')||!has('path',id,to))return 'path'
    const v=e.v,b=dest.v,n=x.amount
    if([v.water,v.solute,v.warmth,b.water,b.solute].some(k=>k==null))return 'unresolved'
    if(!n||n>=v.water||b.water||b.solute||n>dest.limits.water)return 'capacity'
    const share=v.solute*n/v.water
    return !nat(share)?'granularity':share>dest.limits.solute?'capacity':null
  }
  if(op==='reach')return null
  if(op==='giveBack')return !cap(t.entity(owner),'person')||!local(owner)||!has('permit',id,actor)||
    held&&held!==actor||has('on',null,id)||t.first('offered',id)||!held&&t.first('on',id)?'in-use':null
  if(!cap(e,'portable'))return 'immovable'
  if(op==='take')return held||has('on',null,id)||t.first('fixed',id)||t.first('inside',id)?'in-use':null
  if(held!==actor||t.first('offered',id))return 'not-held'
  if(op==='offer')return to===actor||!cap(dest,'person')||!local(to)?'unavailable':null
  if(op==='open')return cap(e,'articulated')?null:'capability'
  if(op==='place'){
    if(!local(x.on)||graph(p).stem(x.on).some(k=>!permitted(t,actor,k)))return 'permission'
    return placement(p,id,x.on)
  }
  return null
}
function checkRefusal(p){
  const code=grounds(p)
  p.require(code!==null,'unfounded-refusal')
  p.result(['unresolved','unknown-stock','granularity'].includes(code)?'pending':'blocked',code)
}
module.exports={checkRefusal}
