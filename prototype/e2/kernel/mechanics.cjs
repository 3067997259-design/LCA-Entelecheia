'use strict'
const {demand}=require('./store.cjs')
const {capable,stock}=require('../rules/ordinary.cjs')
const ok=(code,data={})=>({status:'ok',code,...data})
const blocked=code=>({status:'blocked',code})
const pending=code=>({status:'pending',code})
const permitted=(t,who,id)=>!t.first('owner',id)||t.first('owner',id)===who||!!t.links('permit',id,who).length
function chain(t,id){
  const seen=new Set()
  while(id){
    demand(!seen.has(id),'cycle')
    seen.add(id)
    id=t.first('on',id)
  }
  return [...seen]
}
function grounded(t,id){
  return chain(t,id).some(k=>capable(t.entity(k),'anchor')||t.links('fixed',k).some(l=>capable(t.entity(l.to),'anchor')))
}
function location(t,id,seen=new Set()){
  if(!id||seen.has(id))return null
  seen.add(id)
  if(capable(t.entity(id),'place'))return id
  const parent=t.first('held',id)||t.first('on',id)||t.first('inside',id)||t.first('fixed',id)
  return parent?location(t,parent,seen):t.first('at',id)
}
function mass(t,id){
  const m=t.entity(id).v.mass
  const load=weight(t,id)
  return m==null||load===null?null:m+load
}
function weight(t,id){
  let total=0
  for(const r of t.links('on',null,id)){
    const w=mass(t,r.from)
    if(w===null)return null
    total+=w
  }
  return total
}
function capacity(t,base,extra){
  const p=t.entity(base), v=p.v
  if(!capable(p,'surface'))return 'no-seat'
  if(v.seat===null)return 'unresolved'
  const children=t.links('on',null,base).map(r=>t.entity(r.from))
  if(extra)children.push(extra)
  if(v.seat==='slope'&&children.length)return 'no-seat'
  if(v.seat==='paired'){
    if(children.length>1||children.some(c=>!capable(c,'rigid')))return 'no-space'
  }else{
    if(v.area===null||children.some(c=>c.v.area===null))return 'unresolved'
    if(children.reduce((n,c)=>n+c.v.area,0)>v.area)return 'no-space'
  }
  return null
}
function checkPlace(t,item,base){
  const e=t.entity(item)
  if(!capable(e,'portable')||item===base||chain(t,base).includes(item))return 'cycle'
  if(!grounded(t,base))return 'unstable'
  const fit=capacity(t,base,e)
  if(fit)return fit
  const m=mass(t,item)
  for(const k of chain(t,base)){
    const w=weight(t,k),lim=t.entity(k).v.limit
    if(w===null||m===null||lim==null)return 'unresolved'
    if(w+m>lim)return 'overload'
  }
  return 'stable'
}
function validateSupports(t){
  for(const e of t.byCap('portable')){
    const n=['held','on','inside','at'].filter(k=>t.first(k,e.id)).length
    demand(n<=1&&!t.links('held',e.id).some(()=>t.first('fixed',e.id)),'multiple-location')
    if(t.first('on',e.id))demand(grounded(t,e.id),'unsupported')
  }
  for(const p of t.byCap('surface')){
    if(t.links('on',null,p.id).length){
      const w=weight(t,p.id)
      demand(!capacity(t,p.id)&&w!==null&&p.v.limit!=null&&w<=p.v.limit,'support')
    }
  }
}
function destabilize(t,id){
  if(grounded(t,id))return
  t.unlink('on',id)
  const surface=t.first('landing',id)
  if(surface&&checkPlace(t,id,surface)==='stable'){
    t.link('on',id,surface)
    return
  }
  for(const r of t.links('on',null,id))destabilize(t,r.from)
}
function retireSupport(t,id){
  const children=t.links('on',null,id)
  t.unlink('on',null,id)
  t.unlink('on',id)
  t.unlink('fixed',null,id)
  for(const r of children)destabilize(t,r.from)
}
function transfer(t,medium,from,to,limit){
  const a=t.entity(from),b=t.entity(to)
  demand(a&&b&&a!==b&&stock.includes(medium)&&Number.isSafeInteger(limit)&&limit>=0,'path')
  demand([a,b].every(o=>Object.hasOwn(o.v,medium)),'unit')
  if(a.v[medium]===null||b.v[medium]===null)return null
  const n=Math.min(limit,a.v[medium],b.limits[medium]-b.v[medium])
  if(n){
    t.alter(from,{[medium]:a.v[medium]-n})
    t.alter(to,{[medium]:b.v[medium]+n})
  }
  return n
}
function divide(t,from,to,amount){
  const a=t.entity(from),b=t.entity(to)
  if(!capable(a,'liquid')||!capable(b,'liquid')||!t.links('path',from,to).length)return blocked('path')
  if([a.v.water,b.v.water,a.v.solute,b.v.solute,a.v.warmth].some(x=>x==null))return pending('unresolved')
  if(!amount||amount>=a.v.water||b.v.water||b.v.solute||b.limits.water<amount)return blocked('capacity')
  const share=a.v.solute*amount/a.v.water
  if(!Number.isSafeInteger(share))return pending('granularity')
  if(share>b.limits.solute)return blocked('capacity')
  transfer(t,'water',from,to,amount)
  transfer(t,'solute',from,to,share)
  t.alter(to,{warmth:a.v.warmth})
  return ok('divided')
}
module.exports={ok,blocked,pending,permitted,chain,grounded,location,weight,checkPlace,validateSupports,
  destabilize,retireSupport,transfer,divide}
