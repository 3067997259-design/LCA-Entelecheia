'use strict'
const {keys,demand,nat,token}=require('../kernel/store.cjs')
const {capable}=require('./ordinary.cjs')
const {ok,pending,blocked,location,permitted,visible,grounded,chain,checkPlace,destabilize,transfer,divide}=require('../kernel/mechanics.cjs')
const fields={
  reach:[],take:[],offer:['to'],receive:[],crease:[],place:['on'],borrow:[],answer:['to','allow'],giveBack:[],
  open:['value'],inspect:[],observe:[],collect:['to','instance'],disperse:['to','tool'],
  toggle:['value'],separate:['to'],remove:[],divide:['to','amount'],
  report:['to','message','source'],draft:['to','message','source']
}
function actionShape(a){
  demand(a&&typeof a.op==='string'&&Object.hasOwn(fields,a.op),'operation')
  keys(a,['op','item',...fields[a.op]])
  for(const k of fields[a.op].concat('item')){
    demand(k==='amount'?nat(a[k]):['allow','value'].includes(k)?typeof a[k]==='boolean':token(a[k]),'argument')
  }
}
function samePlace(t,who,item){
  const at=location(t,who)
  return at!==null&&at===location(t,item)
}
function apply(t,actor,a){
  const {op,item:id,to}=a
  const e=t.entity(id),person=t.entity(actor)
  if(!capable(person,'person')||!capable(e))return blocked('unavailable')
  if(op==='report'||op==='draft'){
    if(!t.links('channel',actor,to).length||!capable(t.entity(to),'person'))return blocked('address')
    const basis=t.entries('eyes:'+actor).find(x=>x.ref===a.source&&x.subject===id&&x.mode==='seen')
    if(!basis||t.read('mail:'+a.message))return blocked('source')
    if(op==='draft')return ok('draft')
    t.write('mail:'+a.message,{from:actor,to,source:basis.ref,subject:id,topic:basis.topic,stage:'accepted',at:t.at})
    return ok('accepted')
  }
  for(const id of [a.item,a.to,a.on,a.tool].filter(Boolean)){
    if(!visible(t,actor,id))return blocked('unavailable')
  }
  if(op==='observe'){
    if(!samePlace(t,actor,id)&&!(location(t,actor)&&t.links('sight',actor,id).length)||!person.v.attention)return blocked('not-observed')
    if(!capable(e,'aggregate'))return blocked('capability')
    if(e.v.units===null)return pending('unknown-stock')
    const topic=e.v.units>=e.v.threshold?'gathered':'dispersed'
    t.notice(actor,'seen',topic,id)
    return ok(topic)
  }
  const controls=target=>!!t.links('controls',actor,target).length
  if(op==='toggle'){
    if(!capable(e,'flow')||!controls(id))return blocked('permission')
    t.alter(id,{open:a.value})
    return ok('changed')
  }
  if(op==='separate'){
    if(!samePlace(t,actor,id)||!samePlace(t,actor,to))return blocked('unavailable')
    if(!controls(id)||!t.links('contact',id,to).length)return blocked('permission')
    t.unlink('contact',id,to)
    return ok('separated')
  }
  if(op==='remove'){
    if(!samePlace(t,actor,id))return blocked('unavailable')
    if(!controls(id)||!t.first('on',id))return blocked('permission')
    t.unlink('on',id)
    destabilize(t,id)
    return ok(grounded(t,id)?'stable':'unstable')
  }
  if(!samePlace(t,actor,id))return blocked('unavailable')
  if(op==='borrow'){
    if(!t.first('owner',id)||permitted(t,actor,id)||t.links('requested',id,actor).length)return blocked('not-available')
    t.link('requested',id,actor)
    return ok('requested')
  }
  if(op==='answer'){
    if(t.first('owner',id)!==actor||!t.links('requested',id,to).length||!samePlace(t,actor,to))return blocked('no-request')
    t.unlink('requested',id,to)
    if(a.allow)t.link('permit',id,to)
    t.notice(to,'heard',a.allow?'lent':'refused',id)
    return ok(a.allow?'lent':'refused')
  }
  if(op==='inspect'){
    t.notice(actor,'seen','inspected',id)
    return e.v.seat===null?pending('unresolved'):ok('checked')
  }
  if(op==='collect'){
    const target=t.entity(to)
    if(!capable(e,'aggregate')||!capable(target,'catcher')||!Object.hasOwn(target.v,'units')||!permitted(t,actor,to)||!samePlace(t,actor,to)||
      !t.links('path',id,to).length||t.entity(a.instance)||t.read('reserved:'+a.instance))return blocked('path')
    if(e.v.units===null||target.v.units===null)return pending('unknown-stock')
    if(transfer(t,'units',id,to,1)!==1)return blocked('empty-or-full')
    // This identity indexes the destination's one unit. It has no stock of its own.
    t.write('e:'+a.instance,{id:a.instance,caps:['material'],v:{},origin:{from:id,at:t.at,via:t.id}})
    t.link('inside',a.instance,to)
    t.notice(actor,'seen','collected',a.instance)
    return ok('collected')
  }
  if(op==='disperse'){
    if(!capable(t.entity(a.tool),'displacer')||!controls(a.tool)||!samePlace(t,actor,a.tool)||
      !capable(e,'aggregate')||!t.links('path',id,to).length||!capable(t.entity(to),'aggregate')||!permitted(t,actor,to)||capable(t.entity(to),'catcher'))return blocked('path')
    const n=transfer(t,'units',id,to,1e6)
    return n===null?pending('unknown-stock'):n===0?blocked('empty-or-full'):ok('dispersed',{amount:n})
  }
  const held=t.first('held',id)
  if(op==='receive'){
    if(!held||held===actor||!t.links('offered',id,actor).length||!samePlace(t,actor,held))return blocked('not-offered')
    t.unlink('held',id)
    t.unlink('offered',id)
    t.link('held',id,actor)
    return ok('received')
  }
  if(op==='crease'){
    if(held!==actor||typeof e.v.crease!=='boolean')return blocked('not-held')
    t.alter(id,{crease:true})
    return ok('creased')
  }
  if(!permitted(t,actor,id))return blocked('permission')
  if(op==='divide'){
    if(!samePlace(t,actor,to)||!permitted(t,actor,to))return blocked('permission')
    return divide(t,id,to,a.amount)
  }
  if(op==='reach')return ok('reached')
  if(op==='giveBack'){
    const owner=t.first('owner',id)
    if(!capable(t.entity(owner),'person')||!t.links('permit',id,actor).length||!samePlace(t,actor,owner)||held&&held!==actor||
        t.links('on',null,id).length||t.first('offered',id))return blocked('in-use')
    if(held){
      t.unlink('held',id)
      t.link('held',id,owner)
    }else if(t.first('on',id))return blocked('in-use')
    t.unlink('permit',id,actor)
    return ok('returned')
  }
  if(!capable(e,'portable'))return blocked('immovable')
  if(op==='take'){
    if(held||t.links('on',null,id).length||t.first('fixed',id)||t.first('inside',id))return blocked('in-use')
    t.unlink('on',id)
    t.unlink('at',id)
    t.link('held',id,actor)
    return ok('taken')
  }
  if(held!==actor||t.first('offered',id))return blocked('not-held')
  if(op==='offer'){
    if(to===actor||!capable(t.entity(to),'person')||!samePlace(t,actor,to))return blocked('unavailable')
    t.link('offered',id,to)
    return ok('offered')
  }
  if(op==='open'){
    if(!capable(e,'articulated'))return blocked('capability')
    t.alter(id,{opened:a.value})
    return ok('changed')
  }
  if(op==='place'){
    if(!samePlace(t,actor,a.on)||!chain(t,a.on).every(k=>permitted(t,actor,k)))return blocked('permission')
    const reason=checkPlace(t,id,a.on)
    if(reason!=='stable')return reason==='unresolved'?pending(reason):blocked(reason)
    t.unlink('held',id)
    t.link('on',id,a.on)
    return ok(reason)
  }
  return blocked('unsupported')
}
function perform(t,actor,a){
  const place=location(t,actor)
  const result=apply(t,actor,a)
  if(result.status==='ok'&&place&&['reach','take','offer','receive','place','crease','open'].includes(a.op)){
    for(const {from} of t.links('at',null,place)){
      const p=t.entity(from)
      if(capable(p,'person')&&p.v.attention&&visible(t,from,a.item))t.notice(from,'seen',a.op,a.item)
    }
  }
  return result
}
const stages={accepted:['sent','unknown','withdrawn'],sent:['delivered','unknown','withdrawn'],
  unknown:['sent','delivered','withdrawn'],delivered:['read','withdrawn'],read:['withdrawn'],withdrawn:[]}
function receipt(t,{message,to,stage}){
  const m=t.read('mail:'+message)
  if(!m||m.to!==to)return blocked('binding')
  if(m.stage===stage)return stage==='unknown'?pending('unconfirmed'):ok('duplicate')
  if(!stages[m.stage].includes(stage))return blocked('stage')
  t.write('mail:'+message,{...m,stage,at:t.at})
  if(stage==='read')t.notice(to,'heard',m.topic,m.subject,'mail-'+message)
  if(stage==='withdrawn')t.write('retired:mail-'+message,true)
  return stage==='unknown'?pending('unconfirmed'):ok(stage)
}
module.exports={actionShape,perform,receipt,stages}
