'use strict'
const {equal,nat}=require('../../review/ledger.cjs')
const {word,cap}=require('./vocabulary.cjs')
const {position,visible,permitted}=require('./state.cjs')
const {settle,graph}=require('./physical.cjs')
const {checkRefusal}=require('./refusal.cjs')
const eyeActions=new Set(['take','place','offer','reach','receive','crease','open'])
const fields={offer:['to'],place:['on'],answer:['to','allow'],open:['value'],collect:['to','instance'],
  disperse:['to','tool'],toggle:['value'],separate:['to'],divide:['to','amount'],
  report:['to','message','source'],draft:['to','message','source']}
const codes={reach:'reached',take:'taken',offer:'offered',receive:'received',crease:'creased',place:'stable',
  borrow:'requested',giveBack:'returned',open:'changed',inspect:'checked',collect:'collected',toggle:'changed',
  separate:'separated',divide:'divided',draft:'draft',report:'accepted'}
const near=(t,who,id)=>!!position(t,who)&&position(t,id)===position(t,who)
function receipt(p){
  const {t,x}=p,key='mail:'+x.message
  const was=p.read(key)
  p.require(was&&was.to===x.to,'recipient')
  if(was.stage===x.stage){
    return x.stage==='unknown'?p.result('pending','unconfirmed'):p.result('ok','duplicate')
  }
  p.write(key,{...was,stage:x.stage,at:p.now})
  const ref='mail-'+x.message
  if(x.stage==='read')p.notice(x.to,'heard',was.topic,was.subject,ref)
  if(x.stage==='withdrawn')p.write('retired:'+ref,true)
  if(x.stage==='unknown')p.result('pending','unconfirmed')
  else p.result('ok',x.stage)
}
function witnesses(p,who,x){
  const {t}=p,where=position(t,who)
  if(!where)return
  for(const {from:id} of t.links('at',null,where)){
    const person=t.entity(id)
    if(!cap(person,'person')||!person.v.attention)continue
    // A placement is witnessed through the containing support after the
    // placement. Taking removes that dependency before observations are made.
    const seen=x.op==='place'?visible(t,id,x.on):x.op==='take'?true:visible(t,id,x.item)
    if(seen)p.notice(id,'seen',x.op,x.item)
  }
}
function canTake(t,who,id){
  return cap(t.entity(who),'person')&&cap(t.entity(id),'portable')&&visible(t,who,id)&&
    near(t,who,id)&&permitted(t,who,id)&&!t.first('held',id)&&!t.first('fixed',id)&&
    !t.first('inside',id)&&!t.links('on',null,id).length
}
function take(p,who,x){
  const t=p.t
  p.require(canTake(t,who,x.item),'unauthorized-possession')
  for(const k of ['on','at']){
    const parent=t.first(k,x.item)
    if(parent)p.drop(k,x.item,parent)
  }
  p.add('held',x.item,who)
}
function competition(p){
  const {r,t}=p,attempts=r.action.attempts
  p.require(attempts.length>=2&&r.audit.receipts.length===attempts.length&&
    new Set(attempts.map(x=>x.actor)).size===attempts.length&&new Set(attempts.map(x=>x.id)).size===attempts.length,
    'attempts')
  const target=attempts[0].action.item
  const valid=attempts.filter(x=>canTake(t,x.actor,target))
  for(const x of attempts){
    p.require(x.from<=p.now&&x.until>=p.now&&!t.rows.has('window:'+x.id)&&x.action.op==='take'&&x.action.item===target,
      'window-binding')
    const read=t.checkReads(x.pre,r)
    for(const [k,n] of read)p.require(p.reads.get(k)===n,'attempt-read')
    p.write('window:'+x.id,{actor:x.actor,at:p.now,id:r.id})
    const result=r.audit.receipts.find(y=>y.actor===x.actor)?.result
    if(!valid.includes(x)){p.require(result?.status==='blocked','invalid-take');continue}
    if(valid.length>1){
      p.require(equal(result,{status:'ok',code:'contact'}),'simultaneous-contact')
      p.notice(x.actor,'seen','contact',target)
    }else{
      p.require(equal(result,{status:'ok',code:'taken'}),'uncontested')
      take(p,x.actor,x.action)
      witnesses(p,x.actor,x.action)
    }
  }
  if(valid.length>1)p.result('ok','shared-contact',{touches:valid.length})
  else if(valid.length===1)p.result('ok','taken')
  else p.result('blocked','unavailable')
}
function report(p){
  const {t,x,actor}=p
  p.require(t.links('channel',actor,x.to).length&&cap(t.entity(x.to),'person')&&!t.rows.has('mail:'+x.message),'address')
  const records=[...t.rows].filter(([k,a])=>k.startsWith('o:')&&a.who===actor&&a.mode==='seen'&&
    a.ref===x.source&&a.subject===x.item).sort(([a],[b])=>a<b?-1:1)
  p.require(records.length>0&&word(x.source)&&!t.rows.has('retired:'+x.source),'statement-basis')
  const [key,evidence]=records[0]
  p.read(key)
  if(x.op==='report')p.write('mail:'+x.message,{from:actor,to:x.to,source:x.source,subject:x.item,
    topic:evidence.topic,stage:'accepted',at:p.now})
}
function measure(p,from,to,unit,n){
  p.require(nat(n)&&from!==to,'amount')
  const x=p.t.entity(from).v[unit],y=p.t.entity(to).v[unit]
  p.require(nat(x)&&nat(y)&&n<=x&&y+n<=p.t.entity(to).limits[unit],'conservation')
  p.alter(from,{[unit]:x-n})
  p.alter(to,{[unit]:y+n})
}
function ordinary(p){
  const {x,r,t,actor}=p,{op,item:id,to}=x
  p.require(Object.hasOwn(codes,op)||['answer','observe','disperse','remove'].includes(op),'action-kind')
  const extra=fields[op]??[]
  p.require(equal(Object.keys(x).sort(),['op','item',...extra].sort())&&extra.every(k=>
    k==='amount'?nat(x[k])&&x[k]<=1e6:['value','allow'].includes(k)?typeof x[k]==='boolean':word(x[k])),'action-fields')
  p.require(word(actor)&&word(id)&&word(r.id)&&!r.id.startsWith('mail-'),'action-identity')
  const binding=r.audit?.binding
  p.require(binding&&nat(binding.from)&&nat(binding.until)&&binding.from<=p.now&&binding.until>=p.now,'action-time')
  p.require(equal(binding.pre,r.reads.slice(0,binding.pre.length))&&
    r.reads.slice(binding.pre.length).every(([key])=>key.startsWith('p:')),'action-binding')
  for(const [k,v] of t.checkReads(binding.pre,r))p.require(p.reads.get(k)===v,'action-read')
  p.read('e:'+id);p.read('e:'+actor)
  if(!p.ok){
    checkRefusal(p)
    if(r.result.status==='pending'&&op==='inspect'){
      p.require(visible(t,actor,id)&&near(t,actor,id)&&t.entity(id).v.seat===null,'unknown-surface')
      p.notice(actor,'seen','inspected',id)
    }
    return
  }
  const agent=t.entity(actor),item=t.entity(id)
  p.require(cap(agent,'person')&&cap(item),'absent-action')
  if(codes[op])p.result('ok',codes[op])
  if(op==='draft'||op==='report')return report(p)
  for(const thing of [id,to,x.on,x.tool].filter(Boolean))p.require(visible(t,actor,thing),'unavailable')
  const controls=target=>!!t.links('controls',actor,target).length
  if(op==='toggle'){
    p.require(cap(item,'flow')&&controls(id)&&typeof x.value==='boolean','toggle')
    return p.alter(id,{open:x.value})
  }
  if(op==='observe'){
    p.require(agent.v.attention&&cap(item,'aggregate')&&nat(item.v.units)&&
      (near(t,actor,id)||position(t,actor)&&t.links('sight',actor,id).length),'observation-source')
    const topic=item.v.units>=item.v.threshold?'gathered':'dispersed'
    p.result('ok',topic)
    return p.notice(actor,'seen',topic,id)
  }
  p.require(near(t,actor,id),'position')
  const owner=t.first('owner',id),held=t.first('held',id)
  if(op==='borrow'){
    p.require(owner&&!permitted(t,actor,id)&&!t.links('requested',id,actor).length,'borrow')
    return p.add('requested',id,actor)
  }
  if(op==='answer'){
    p.require(owner===actor&&near(t,actor,to)&&typeof x.allow==='boolean','owner-response')
    p.drop('requested',id,to)
    if(x.allow)p.add('permit',id,to)
    const code=x.allow?'lent':'refused'
    p.result('ok',code)
    return p.notice(to,'heard',code,id)
  }
  if(op==='inspect'){
    p.require(item.v.seat!==null,'inspect')
    return p.notice(actor,'seen','inspected',id)
  }
  if(op==='collect'||op==='disperse'){
    const dest=t.entity(to)
    p.require(cap(item,'aggregate')&&t.links('path',id,to).length&&permitted(t,actor,to),'transfer-path')
    if(op==='collect'){
      p.require(cap(dest,'catcher')&&near(t,actor,to)&&word(x.instance)&&!t.entity(x.instance)&&
        !t.rows.has('reserved:'+x.instance),'individual')
      measure(p,id,to,'units',1)
      p.write('e:'+x.instance,{id:x.instance,caps:['material'],v:{},origin:{from:id,via:r.id,at:p.now}})
      p.add('inside',x.instance,to)
      return p.notice(actor,'seen','collected',x.instance)
    }
    p.require(cap(dest,'aggregate')&&!cap(dest,'catcher')&&cap(t.entity(x.tool),'displacer')&&
      controls(x.tool)&&near(t,actor,x.tool),'dispersal')
    const amount=Math.min(item.v.units,dest.limits.units-dest.v.units)
    p.require(amount>0,'empty')
    p.result('ok','dispersed',{amount})
    return measure(p,id,to,'units',amount)
  }
  if(op==='remove'){
    p.require(controls(id),'remove-authority')
    p.drop('on',id,t.first('on',id))
    settle(p,id)
    return p.result('ok',graph(p).stable(id)?'stable':'unstable')
  }
  if(op==='separate'){
    p.require(controls(id)&&near(t,actor,to),'contact-authority')
    return p.drop('contact',id,to)
  }
  if(op==='receive'){
    p.require(held&&held!==actor&&near(t,actor,held),'holder')
    p.drop('held',id,held);p.drop('offered',id,actor);p.add('held',id,actor)
  }else if(op==='crease'){
    p.require(held===actor&&typeof item.v.crease==='boolean','crease')
    p.alter(id,{crease:true})
  }else{
    p.require(permitted(t,actor,id),'permission')
    if(op==='divide'){
      const b=t.entity(to),a=item.v
      p.require(near(t,actor,to)&&permitted(t,actor,to)&&cap(item,'liquid')&&cap(b,'liquid')&&
        t.links('path',id,to).length&&b.v.water===0&&b.v.solute===0&&nat(a.warmth)&&x.amount>0&&x.amount<a.water,
      'divide-path')
      measure(p,id,to,'water',x.amount);measure(p,id,to,'solute',a.solute*x.amount/a.water)
      p.alter(to,{warmth:a.warmth})
      if(cap(b,'cooling')&&a.warmth>0&&t.rows.get('p:cooling:'+to)?.due==null)
        p.schedule('cooling',to,p.now+1,[],{remaining:null})
      return
    }
    if(op==='giveBack'){
      p.require(near(t,actor,owner)&&cap(t.entity(owner),'person')&&(!held||held===actor)&&
        !t.first('offered',id)&&!t.links('on',null,id).length&&(held||!t.first('on',id)),'return')
      if(held){p.drop('held',id,actor);p.add('held',id,owner)}
      return p.drop('permit',id,actor)
    }
    if(op==='take')take(p,actor,x)
    else if(op!=='reach'){
      p.require(held===actor&&!t.first('offered',id),'holding')
      if(op==='offer'){
        p.require(to!==actor&&cap(t.entity(to),'person')&&near(t,actor,to),'offer')
        p.add('offered',id,to)
      }else if(op==='open'){
        p.require(cap(item,'articulated')&&typeof x.value==='boolean','open')
        p.alter(id,{opened:x.value})
      }else{
        const g=graph(p)
        p.require(op==='place'&&near(t,actor,x.on)&&g.stem(x.on).every(k=>permitted(t,actor,k))&&
          g.fits(id,x.on),'place')
        p.drop('held',id,actor);p.add('on',id,x.on)
      }
    }
  }
  if(eyeActions.has(op))witnesses(p,actor,x)
}
module.exports={receipt,competition,ordinary}
