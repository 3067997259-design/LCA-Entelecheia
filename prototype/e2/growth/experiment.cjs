'use strict'
// H controls an offline experiment only. The extra renderer and private notes live
// outside the book. This module is not part of the blind execution path.
const {World}=require('../engine.cjs')
const {hash,copy,demand,equal}=require('../kernel/store.cjs')
const plan=require('./registry/plan.json')
const annex=require('./registry/addition.json')
const person=e=>e.caps.includes('routine')||e.caps.includes('market')
const windows=trace=>trace.events.flatMap(r=>r.audit?.windows??[])
function remove(book,ids){
  return {...book,entities:book.entities.filter(e=>!ids.has(e.id)),links:book.links.filter(l=>!ids.has(l.from)&&!ids.has(l.to))}
}
function alone(book,id){
  return remove(book,new Set(book.entities.filter(e=>person(e)&&e.id!==id).map(e=>e.id)))
}
function register(){
  const items=[]
  for(const [domain,removed] of plan.domains)for(const seed of plan.seeds)for(const change of plan.changes){
    const group=[domain,seed,change].join('-')
    const overlay=channels(change)
    function input(quiet=false){
      const raw=copy(require('./registry/'+domain+(quiet?'-quiet':'')+'.json'))
      if(overlay.visitor){
        raw.entities.push(...copy(annex.entities))
        raw.links.push(...copy(annex.links))
      }
      raw.seed=seed
      return raw
    }
    const base=input()
    const del=remove(base,new Set([removed]))
    demand(base.entities.length===del.entities.length+1,'cause')
    // Restore precisely the missing rows at their former ordinal positions.
    const restored=copy(del)
    for(const key of ['entities','links'])for(const [i,x] of base[key].entries()){
      if(x.id===removed||x.from===removed||x.to===removed)restored[key].splice(i,0,copy(x))
    }
    demand(equal(base,restored),'positive')
    const variants={ordinary:base,quiet:input(true),delete:del,restore:restored}
    for(const kind of plan.initial)items.push({id:group+'-'+kind,domain,removed,kind,seed,change,group,
      overlay,book:variants[kind],input:hash(variants[kind])})
  }
  demand(new Set(items.map(x=>x.id)).size===plan.freeruns&&items.length===plan.freeruns,'registry')
  return items
}
function channels(mode){
  const has=feature=>mode===feature||mode==='all'
  return {visitor:has('visitor'),reader:has('reader'),presentation:has('presentation'),
    focus:has('focus')?['r2','r1']:['r1','r2'],notes:has('wish')?['private-help','private-luck']:['private-quiet']}
}
function record(trace){
  return new Map(windows(trace).map(w=>[w.subject+':'+w.ordinal,{attempt:w.attempt}]))
}
function fixedControls(trace,removed){
  const m=record(trace)
  for(const k of m.keys())if(k.startsWith(removed+':'))m.delete(k)
  return m
}
function simulate(book,{control=null,split=false,overlay=channels('none')}={}){
  let w=new World(book)
  const ids=book.entities.filter(e=>e.caps.includes('person')).map(x=>x.id)
  const displays={reads:0,narrated:0,pictures:0,external:0,focus:hash(overlay.focus),private:hash(overlay.notes)}
  // Deliberately exercise repeated reads *between* decisions, even at a
  // different precision. A narrative or illustration count is never an action.
  function observe(){
    if(!overlay.reader&&!overlay.presentation)return
    const initial=w.save().checksum
    if(overlay.reader){
      for(const id of ids)for(const at of [w.now,0,w.now]){w.view(id,at);displays.reads++}
    }
    if(overlay.presentation){
      const choice=overlay.focus.find(id=>ids.includes(id))
      if(choice){
        const latest=w.view(choice).observations.filter(o=>o.at===w.now&&o.topic==='using')
        displays.narrated+=latest.length
        displays.pictures+=3*latest.length
      }
    }
    demand(initial===w.save().checksum,'read-mutated-world')
  }
  observe()
  const cuts=split?Array.from({length:plan.horizon},(_,i)=>i+1):[plan.horizon]
  for(const target of cuts){
    while(w.next!==null&&w.next<target&&(overlay.reader||overlay.presentation)){
      const r=w.advance(w.next,{control,limit:plan.limits.events-w.head})
      if(r.code==='budget')throw Error('budget')
      observe()
    }
    const r=w.advance(target,{limit:plan.limits.events-w.head,control})
    if(r.code==='budget')throw Error('budget')
    observe()
    if(split)w=World.restore(w.save())
  }
  const trace={book,events:w.events(),now:w.now,next:w.next,tasks:w.tasks(),
    views:Object.fromEntries(ids.map(id=>[id,w.view(id)]))}
  return {trace,displays}
}
function projection(trace,{newcomer=false}={}){
  const ignored=new Set(newcomer?annex.entities.map(e=>e.id):[])
  const valid=x=>!ignored.has(x)
  const events=trace.events.flatMap(r=>{
    const records=r.changes.filter(([k,old,after])=>{
      const v=after??old
      if(k.startsWith('r:'))return valid(v.from)&&valid(v.to)
      if(k.startsWith('e:'))return valid(v.id)
      if(k.startsWith('p:'))return valid(v.subject)
      if(k.startsWith('o:'))return valid(v.who)
      return true
    })
    const opportunities=(r.audit?.windows??[]).filter(x=>valid(x.subject)).map(({reads,mode,...x})=>x)
    return records.length||opportunities.length?[{at:r.at,id:r.id,records,opportunities}]:[]
  })
  const views=Object.fromEntries(Object.entries(trace.views).filter(([who])=>valid(who)))
  return {events,views,now:trace.now}
}
function rename(book){
  const other=copy(book)
  for(const [i,e] of other.entities.entries())e.label='别名'+i
  other.entities.reverse()
  other.links.reverse()
  return other
}
module.exports={register,plan,person,remove,alone,channels,record,fixedControls,simulate,projection,windows,rename}
