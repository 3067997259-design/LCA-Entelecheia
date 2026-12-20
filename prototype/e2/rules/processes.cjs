'use strict'
const {capable}=require('./ordinary.cjs')
const {transfer,retireSupport,chain,grounded,ok,pending}=require('../kernel/mechanics.cjs')
const {range}=require('../kernel/store.cjs')
function start(t,e){
  if(t.first('enroute',e.id))t.schedule('p:arrive:'+e.id,t.at+e.v.arrival,[],{kind:'arrive',subject:e.id})
  for(const kind of ['flow','cooling','work']){
    if(!capable(e,kind))continue
    const first=kind==='flow'?e.v.period:1
    if(kind==='work'&&e.v.work==='finished'||kind==='cooling'&&e.v.warmth===0)continue
    t.schedule('p:'+kind+':'+e.id,t.at+first,[],{kind,subject:e.id,remaining:e.v.cycles??null})
  }
}
function exposed(t,id){
  const item=t.entity(id)
  if(!capable(item,'articulated')||!item.v.opened||!grounded(t,id))return false
  return !!t.entity(chain(t,id).at(-1)).v.air
}
function process(t,key,p){
  const {kind,subject:id}=p,e=t.entity(id)
  const later=(delay,watch=[],other={})=>t.schedule(key,delay===null?null:t.at+delay,watch,{...p,...other})
  const end=()=>t.write(key,null)
  if(kind==='arrive'){
    const destination=t.first('enroute',id)
    t.unlink('enroute',id)
    t.link('at',id,destination)
    end()
    return ok('arrived')
  }
  if(kind==='cooling'){
    if(e.v.warmth===null){
      later(null,['e:'+id])
      return pending('unknown-temperature')
    }
    t.alter(id,{warmth:Math.max(0,e.v.warmth-1)})
    if(e.v.warmth>1)later(1)
    else end()
    return ok('cooled')
  }
  if(kind==='work'){
    const target=t.first('requires',id)
    const busy=!!t.links('on',null,target).length
    t.alter(id,{work:busy?'delayed':'finished'})
    if(busy)later(null,[range('on',null,target)])
    else end()
    return ok(busy?'delayed':'finished')
  }
  const {medium,rate,period,condition,open}=e.v
  const src=t.first('inlet',id),dst=t.first('outlet',id),alt=t.first('bypass',id)
  const enabled=open&&(
    condition==='always'||condition==='melt'&&t.entity(src).v.phase==='ice'||
    condition==='exposed'&&(exposed(t,src)||exposed(t,dst))||
    condition==='contact'&&!!t.links('contact',src,dst).length)
  const n=enabled?transfer(t,medium,src,dst,rate):0
  const routed=alt&&n!==null&&n<rate?transfer(t,medium,src,alt,rate-n):0
  // Indivisible unknown routes suspend only this dependency. A lack of
  // evidence is never booked as zero throughput.
  if(n===null||routed===null){
    t.pending.clear()
    later(null,['e:'+src,'e:'+dst,...(alt?['e:'+alt]:[])])
    return pending('unknown-stock')
  }
  const exhausted=condition==='melt'&&t.entity(src).v.water===0
  if(exhausted){
    t.alter(src,{phase:'ended'})
    retireSupport(t,src)
  }
  if(p.remaining===1||exhausted)end()
  else later(period,[],{remaining:p.remaining-1})
  return ok(exhausted?'phase-ended':'flow',{amount:n,alternate:routed,medium})
}
module.exports={start,process}
