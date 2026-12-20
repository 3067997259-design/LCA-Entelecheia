'use strict'
const {equal,edge,nat,sorted}=require('../../review/ledger.cjs')
const {cap}=require('./vocabulary.cjs')
function graph(p){
  const links=new Map([...p.t.rows].filter(([k])=>k.startsWith('r:')))
  for(const [k,v] of p.expected)if(k.startsWith('r:')){
    if(v)links.set(k,v)
    else links.delete(k)
  }
  const rows=[...links.values()]
  const parents=(kind,id)=>rows.filter(r=>r.kind===kind&&r.from===id).map(r=>r.to)
  const children=(kind,id)=>rows.filter(r=>r.kind===kind&&r.to===id).map(r=>r.from)
  const stem=id=>{
    const chain=[]
    while(id){
      p.require(!chain.includes(id),'cycle')
      chain.push(id);id=parents('on',id)[0]
    }
    return chain
  }
  const item=id=>p.get('e:'+id)
  const stable=id=>stem(id).some(k=>cap(item(k),'anchor')||parents('fixed',k).some(z=>cap(item(z),'anchor')))
  function load(id){
    return [...children('on',id),...children('inside',id)].reduce((n,c)=>{
      const m=item(c).v.mass
      return nat(m)?n+m+load(c):NaN
    },0)
  }
  function fits(id,to){
    const obj=item(id),base=item(to)
    if(!cap(obj,'portable')||!cap(base,'surface')||!stable(to)||stem(to).includes(id))return false
    const v=base.v,items=children('on',to).map(item).concat(obj)
    if(v.seat===null||v.seat==='slope'||!nat(obj.v.mass))return false
    const shape=v.seat==='paired'?items.length===1&&cap(obj,'rigid'):
      nat(v.area)&&items.every(x=>nat(x.v.area))&&items.reduce((n,x)=>n+x.v.area,0)<=v.area
    const extra=obj.v.mass+load(id)
    return shape&&stem(to).every(k=>nat(item(k).v.limit)&&load(k)+extra<=item(k).v.limit)
  }
  return {parents,children,stem,stable,fits}
}
function settle(p,id){
  const g=graph(p)
  if(g.stable(id))return
  for(const parent of g.parents('on',id))p.drop('on',id,parent)
  const landing=g.parents('landing',id)[0]
  if(landing&&graph(p).fits(id,landing)){p.add('on',id,landing);return}
  for(const child of g.children('on',id).sort())settle(p,child)
}
function retire(p,id){
  const g=graph(p),children=[]
  for(const kind of ['on','fixed'])for(const child of g.children(kind,id).sort()){
    children.push(child)
    p.drop(kind,child,id)
  }
  for(const base of g.parents('on',id))p.drop('on',id,base)
  for(const child of children)settle(p,child)
}
function path(p,id){
  const t=p.t,old=p.consume('flow',id),f=p.read('e:'+id).v
  const src=t.first('inlet',id),dst=t.first('outlet',id),other=t.first('bypass',id)
  const unit=f.medium
  for(const [kind,target] of [['inlet',src],['outlet',dst],['bypass',other]])if(target)p.read(edge(kind,id,target))
  const openToAir=k=>{
    const g=graph(p)
    return cap(t.entity(k),'articulated')&&t.entity(k).v.opened&&g.stable(k)&&t.entity(g.stem(k).at(-1)).v.air
  }
  const enabled=f.open&&(f.condition==='always'||f.condition==='melt'&&t.entity(src).v.phase==='ice'||
    f.condition==='contact'&&t.links('contact',src,dst).length||f.condition==='exposed'&&(openToAir(src)||openToAir(dst)))
  let supply=t.entity(src).v[unit]
  const moves=[]
  function shift(to,limit){
    p.read('e:'+src)
    const target=p.read('e:'+to)
    if(supply===null||target.v[unit]===null)return null
    const amount=Math.min(supply,target.limits[unit]-target.v[unit],limit)
    supply-=amount
    if(amount)moves.push([to,unit,amount])
    return amount
  }
  const n=enabled?shift(dst,f.rate):0
  const fallback=other&&n!==null&&n<f.rate?shift(other,f.rate-n):0
  const unknown=fallback===null||n===null
  const diffs=unknown||!moves.length?[]:[[src,unit,-n-fallback],...moves]
  return {old,id,f,src,dst,other,n,fallback,unit,unknown,diffs,conflict:false}
}
function transfers(p){
  const multi=p.x.op==='resolve'
  const ids=multi?p.x.subjects.map(k=>k.slice('p:flow:'.length)):[p.x.subject]
  const retiring=k=>cap(p.t.entity(k),'solid')&&p.t.entity(k).v.phase==='ice'
  const stocks=id=>{
    const flow=p.t.entity(id).v
    const endpoints=['inlet','outlet','bypass'].map(k=>p.t.first(k,id)).filter(Boolean)
    const dependencies=endpoints.map(k=>k+':'+(retiring(k)?'*':flow.medium))
    if(flow.condition==='exposed'){
      const before=graph(p)
      for(const endpoint of endpoints.slice(0,2))for(const k of before.stem(endpoint)){
        for(const anchor of [k,...before.parents('fixed',k)])if(retiring(anchor))dependencies.push(anchor+':*')
      }
    }
    return dependencies
  }
  const cells=new Set(stocks(ids[0])),connected=new Set([ids[0]])
  const due=[...p.due].filter(k=>k.startsWith('p:flow:')).map(k=>k.slice(7))
  for(let step=0;step<due.length;step++){
    let added=false
    for(const id of due)if(!connected.has(id)&&stocks(id).some(k=>cells.has(k))){
      connected.add(id);added=true
      for(const k of stocks(id))cells.add(k)
    }
    if(!added)break
  }
  p.require(equal(sorted(connected),ids),'shared-stock-group')
  const plans=ids.map(id=>path(p,id))
  if(multi)p.require(plans.length>1&&p.r.audit.streams.length===plans.length,'stream-count')
  const totals=new Map()
  for(const plan of plans)for(const [id,unit,n] of plan.diffs){
    const k=[id,unit,Math.sign(n)].join(':')
    totals.set(k,(totals.get(k)??0)+Math.abs(n))
  }
  const touchedIce=new Set()
  let pending=null
  for(const [i,plan] of plans.entries()){
    const {id,src,dst,other,n,fallback,old,f,unknown,unit,diffs}=plan
    const conflict=diffs.some(([k,u,d])=>{
      const obj=p.t.entity(k),sum=totals.get([k,u,Math.sign(d)].join(':'))
      return sum>(d<0?obj.v[u]:obj.limits[u]-obj.v[u])
    })
    const key='p:flow:'+id
    let result
    if(conflict||unknown){
      const code=conflict?'simultaneous-stock':'unknown-stock'
      if(conflict||!pending)pending=code
      result={status:'pending',code}
      const watch=conflict?[...diffs.map(([k])=>'v:'+k+':'+unit),'v:'+id+':open']:
        [src,dst,other].filter(k=>k&&p.t.entity(k).v[unit]===null).map(k=>'v:'+k+':'+unit)
      p.schedule('flow',id,null,watch,{remaining:old.remaining,...(conflict?{reason:code}:old.reason?{reason:old.reason}:{})})
    }else{
      for(const [target,u,d] of diffs)p.alter(target,{[u]:p.get('e:'+target).v[u]+d})
      const exhausted=!multi&&f.condition==='melt'&&p.t.entity(src).v.water===n+fallback
      if(f.condition==='melt')touchedIce.add(src)
      if(old.remaining>1&&!exhausted)p.schedule('flow',id,p.now+f.period,[],
        {remaining:old.remaining-1,...(old.reason?{reason:old.reason}:{})})
      result={status:'ok',code:exhausted?'phase-ended':'flow',amount:n,alternate:fallback,medium:unit}
    }
    if(multi){
      const received=p.r.audit.streams[i]
      p.require(received.key===key&&received.subject===id&&equal(received.result,result)&&
        equal(sorted(received.changes),sorted(conflict?[]:diffs)),'flow-evidence')
    }else p.require(equal(p.r.result,result),'transfer-result')
  }
  for(const src of touchedIce)if(p.get('e:'+src).v.water===0){
    p.alter(src,{phase:'ended'})
    retire(p,src)
    // Retire references on all three endpoints. Include sleeping flows and
    // those with future appointments, not just the adjudicated group.
    for(const relation of ['inlet','outlet','bypass'])for(const {from} of p.t.links(relation,null,src)){
      if(p.t.rows.has('p:flow:'+from))p.write('p:flow:'+from,null)
    }
    for(const kind of ['work','cooling'])p.write('p:'+kind+':'+src,null)
    for(const [k,x] of p.t.rows)if(k.startsWith('p:emerge:')&&x.depends===src)p.write(k,null)
  }
  if(multi)p.result(pending?'pending':'ok',pending??'simultaneous')
}
function physical(p){
  const {op,subject:id}=p.x
  if(['flow','resolve'].includes(op))return transfers(p)
  const t=p.t,prior=p.consume(op,id)
  if(op==='release'){
    const link=p.read(edge('uses',id,prior.target))
    p.require(link?.via===prior.via&&link.since+t.entity(id).v.duration===p.now,'lease-source')
    p.drop('uses',id,prior.target)
    return p.result('ok','released')
  }
  const v=p.read('e:'+id).v
  if(op==='arrive'){
    const target=t.first('enroute',id)
    p.drop('enroute',id,target)
    p.add('at',id,target)
    return p.result('ok','arrived')
  }
  if(op==='work'){
    const dest=t.first('requires',id)
    const waiting=t.links('on',null,dest).length>0
    p.alter(id,{work:waiting?'delayed':'finished'})
    if(waiting)p.schedule('work',id,null,['g:on:*:'+dest],{remaining:prior.remaining})
    return p.result('ok',waiting?'delayed':'finished')
  }
  p.require(op==='cooling','physical-law')
  if(v.warmth===null){
    p.schedule('cooling',id,null,['v:'+id+':warmth'],{remaining:prior.remaining})
    return p.result('pending','unknown-temperature')
  }
  p.alter(id,{warmth:Math.max(0,v.warmth-1)})
  if(v.warmth>1)p.schedule('cooling',id,p.now+1,[],{remaining:prior.remaining})
  p.result('ok','cooled')
}
module.exports={physical,settle,graph}
