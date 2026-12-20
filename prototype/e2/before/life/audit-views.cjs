'use strict'
// Independent reconstruction from review/ledger.Facts only. The production
// projection uses the live Draft index. This review iterates committed facts,
// including the carrying chains and permissions behind visible occupants.
const {edge,must,sorted}=require('../../review/ledger.cjs')
const {position,visible}=require('../../blind/validation/state.cjs')
const {cap}=require('../../blind/validation/vocabulary.cjs')

function material(t,u,at,p,mask) {
  const who=u.subject
  const from=position(t,who)
  const whoValues=t.entity(who).v
  const nearby=id=>!!(whoValues.attention&&from&&visible(t,who,id)&&position(t,id)===from)
  const rows=sorted(t.rows.keys())
  const items=rows.filter(k=>k.startsWith('e:')).map(k=>t.rows.get(k))
  const links=rows.filter(k=>k.startsWith('r:')).map(k=>t.rows.get(k))
  const readings=new Map(u.reads)
  const observations=[]
  function mark(k){
    readings.set(k,t.rev(k))
    return [k,t.rev(k)]
  }
  const relation=({kind,from,to})=>mark(edge(kind,from,to))
  const found=(mode,topic,subject,value,source)=>observations.push({at,mode,topic,subject,value,source})
  for(const name of ['care','share','reserve'])readings.set('life/'+who+'/'+name,1)
  const refusal=new Set()
  for(const k of rows){
    if(!k.startsWith('o:'))continue
    const q=t.rows.get(k)
    if(q.who!==who||q.mode!=='heard'||q.ref.startsWith('mail-')||t.rows.has('retired:'+q.ref))continue
    if(q.topic==='refused')refusal.add(q.subject)
    if(q.topic==='lent'||q.topic==='refused')found('heard','response',q.subject,q.topic,mark(k))
  }
  const grants=[]
  for(const x of links)if(x.kind==='permit'&&x.to===who&&x.via!=='origin'){
    grants.push(x.from)
    found('own','permission',x.from,true,relation(x))
  }
  const goods=[],surfaces=[],requests=[]
  for(const x of items.filter(x=>cap(x,'portable')&&cap(x,'articulated')&&'water'in x.v&&nearby(x.id))){
    const id=x.id,held=t.first('held',id),mine=t.first('owner',id)===who
    if(held?held!==who:!mine)continue
    const on=t.first('on',id)
    const source=mark('e:'+id)
    if(mine)mark(edge('owner',id,who))
    if(held)mark(edge('held',id,who))
    if(on)mark(edge('on',id,on))
    const seen=!mask.some(c=>c.item===id&&c.subject===who)
    if(seen)found('seen','moisture',id,x.v.water,source)
    const free=!held&&!t.first('inside',id)&&!t.first('fixed',id)&&
      !links.some(r=>r.kind==='on'&&r.to===id&&nearby(r.from))
    goods.push({id,held:!!held,on,canLift:free,opened:x.v.opened,area:x.v.area,water:seen?x.v.water:null})
  }
  for(const target of items.filter(x=>cap(x,'surface')&&nearby(x.id))){
    const id=target.id,owner=t.first('owner',id)
    const source=mark('e:'+id)
    const permit=t.rows.has(edge('permit',id,who))
    const requested=t.rows.has(edge('requested',id,who))
    if(owner)mark(edge('owner',id,owner))
    if(permit)mark(edge('permit',id,who))
    if(requested)mark(edge('requested',id,who))
    const contact=!!owner&&nearby(owner)
    let access='allowed'
    if(owner&&owner!==who&&!permit){
      access=requested?'pending':refusal.has(id)?'declined':contact?'ask':'private'
    }
    let grounded=false,tip=id
    for(;;){
      if(cap(t.entity(tip),'anchor')||t.links('fixed',tip).some(x=>cap(t.entity(x.to),'anchor')))grounded=true
      const above=t.first('on',tip)
      if(!above)break
      tip=above
    }
    const air=grounded&&t.entity(tip).v.air===true
    let remaining=target.v.area,busy=false
    for(const r of links)if(r.kind==='on'&&r.to===id&&nearby(r.from)){
      busy=true
      relation(r)
      mark('e:'+r.from)
      const n=t.entity(r.from).v.area
      remaining=n===null||remaining===null?null:remaining-n
    }
    const visibleSupport={id,air,flat:target.v.seat==='flat',remaining,busy,access,returnable:contact&&permit}
    surfaces.push(visibleSupport)
    found('seen','support',id,visibleSupport,source)
    if(owner===who)for(const q of links)
      if(q.kind==='requested'&&q.from===id&&nearby(q.to)){
        requests.push({item:id,from:q.to})
        found('heard','request',id,q.to,relation(q))
      }
  }
  const self={need:whoValues.need,interest:whoValues.interest,care:p.care,share:p.share,reserve:p.reserve}
  for(const obs of observations)must(obs.source[1]>0,'unbound-sense')
  return {local:{self,goods,surfaces,requests,grants},reads:[...readings],observations}
}

function rights(events) {
  const entries=[]
  for(const event of events){
    const a=event.action
    if(a.op!=='answer'||!a.allow||event.result.code!=='lent')continue
    const loan={item:a.item,by:event.actor,to:a.to,grant:event.seq,asOf:event.at,
      occupied:[],released:[],returned:null,phase:'permitted'}
    const permission=edge('permit',a.item,a.to)
    must(event.changes.some(([k,b,v])=>k===permission&&!b&&v?.via===event.id),'missing-grant',event)
    for(const e of events.slice(event.seq-1)){
      for(const [k,b,v] of e.changes){
        if(k===permission&&!v){
          must(e.actor===a.to&&e.action.op==='giveBack'&&e.result.code==='returned','spurious-return',e)
          loan.phase='returned';loan.returned=e.seq
        }
        if(!k.startsWith('r:on:'))continue
        if(v?.to===a.item&&e.actor===a.to){
          loan.occupied.push({item:v.from,seq:e.seq})
          loan.phase='in-use'
        }
        if(b?.to===a.item&&loan.occupied.some(o=>o.item===b.from)){
          loan.released.push({item:b.from,seq:e.seq})
          loan.phase='clear'
        }
      }
      if(loan.returned)break
    }
    entries.push(loan)
  }
  return entries
}
module.exports={material,rights}
