'use strict'
// Test-only reader over committed World data. No import of the adjudicator,
// no write methods, no model transport, and no external drawing protocol.
const {createHash}=require('node:crypto')
const {isDeepStrictEqual:equal}=require('node:util')
const {catalog,calendar,note,agenda}=require('./fixture.json')
function requireThat(v,reason){if(!v)throw Error(reason)}
function freeze(v){
  if(v&&typeof v==='object'&&!Object.isFrozen(v)){
    for(const field of Object.values(v))freeze(field)
    Object.freeze(v)
  }
  return v
}
function digest(x){return createHash('sha256').update(JSON.stringify(x)).digest('hex')}
function scope(w){return {book:w.scope.book,branch:w.scope.branch}}
function inRange(w,at){
  requireThat(Number.isSafeInteger(at)&&at>=0&&at<=w.now,'time')
}
function identity(w,a,b){
  // Identity survives a reload. This comparison is not an authority to write.
  for(const reference of [a,b]){
    if(reference?.scope?.book!==w.scope.book||reference.scope.branch!==w.scope.branch||
       !catalog.copies.includes(reference.id))return 'unknown'
  }
  return a.id===b.id?'same':'different'
}
function physical(w,id,at=w.now){
  inRange(w,at)
  requireThat(catalog.copies.includes(id),'catalog')
  const e=w.entity(id,at)
  function target(kind){
    const edges=w.links(kind,id,null,at)
    requireThat(edges.length<=1,'ambiguous-'+kind)
    return edges[0]?.to??null
  }
  const holder=target('held'),on=target('on')
  requireThat((holder!==null)!==(on!==null),'ambiguous-location')
  return {
    id:e.id,label:e.label,edition:catalog.edition,owner:target('owner'),
    holder,location:holder?'hand-'+holder:on,support:holder??on,offer:target('offered'),
    folded:e.v.folded,crease:e.v.crease
  }
}
function lookup(w,slot,{at=w.now,indexed=w.now,sources=[]}={}){
  inRange(w,at)
  inRange(w,indexed)
  if(indexed<at)return {status:'unavailable',reason:'index-behind'}
  if(!catalog.slots.includes(slot))return {status:'unknown'}
  requireThat(Array.isArray(sources)&&sources.every(x=>catalog.copies.includes(x)),'source')
  const inventory=w.links('on',null,slot,at).map(edge=>edge.from)
  if(inventory.length>1||sources.some(id=>!inventory.includes(id)))return {status:'conflict'}
  if(inventory.length)return {status:'confirmed',id:inventory[0],at}
  // Only these two singly inventoried shelves were covered in the trial.
  return {status:'absent',at,source:catalog.source,slot}
}
function observed(w,who,at){
  inRange(w,at)
  requireThat(catalog.roles.includes(who),'observer')
  return w.view(who,at).observations.map(({at,mode,topic,subject,ref})=>({at,mode,topic,subject,ref}))
}
const includesWitness=(w,who,event)=>observed(w,who,event.at).some(o=>
  o.at===event.at&&o.ref===event.id&&o.mode==='seen'&&o.topic===event.action.op&&o.subject===event.action.item)
const seals=new WeakMap()
class Pages{
  #w
  #privateNote
  #edits=[]
  constructor(w,privateNote=null){
    requireThat(privateNote===null||(typeof privateNote==='string'&&privateNote.length<=128),'note')
    this.#w=w
    this.#privateNote=privateNote
  }
  personal(who,at){
    const observations=observed(this.#w,who,at)
    const allowed=who===note.author&&note.availableFrom<=at&&this.#privateNote!==null
    return freeze({who,observations,...(allowed?{privateNote:this.#privateNote}:{})})
  }
  withdrawNote(){this.#privateNote=null}
  saveCorrections(){
    return {scope:scope(this.#w),rows:structuredClone(this.#edits)}
  }
  static restoreCorrections(w,file){
    // Trusted, previously accepted local edits. A reload has no authority to
    // reinstate withdrawn note access, and cannot apply another branch's cut.
    requireThat(equal(file?.scope,scope(w))&&Array.isArray(file.rows)&&file.rows.length<=64,'edit-log')
    const p=new Pages(w)
    for(const row of file.rows){
      const {recordedAt,...change}=row
      requireThat(recordedAt===w.now,'edit-time')
      p.correct('editor',change)
    }
    requireThat(equal(file,p.saveCorrections()),'edit-replay')
    return p
  }
  #event(at){
    inRange(this.#w,at)
    const event=agenda.find(x=>x.at===at)
    requireThat(event&&at>=1&&at<=4,'not-visit')
    const stored=this.#w.events().find(x=>x.id===event.id)
    requireThat(stored&&stored.at===at&&stored.actor===event.actor&&stored.action.op===event.action.op&&
      stored.action.item===event.action.item&&stored.result.status==='ok','missing-event')
    return event
  }
  correct(editor,change){
    requireThat(editor==='editor'&&this.#w.now===6,'correction-authority')
    const {at,decision,item,value,source}=change
    requireThat(equal(change,{at,decision,item,value,source})&&['青灰','浅棕'].includes(value)&&
      typeof source==='string'&&/^[a-z0-9-]{1,48}$/.test(source),'edit')
    const event=this.#event(at)
    requireThat(event.id===decision&&event.action.item===item,'edit-target')
    const row={at,decision,item,value,source,recordedAt:this.#w.now}
    const prior=this.#edits.find(r=>r.source===source)
    if(prior){requireThat(equal(row,prior),'edit-conflict');return}
    requireThat(this.#edits.length<64,'edit-limit')
    this.#edits.push(row)
  }
  packet(at,observer,{asOf=at,revision}={}){
    // Dedicated whitelist. In particular, never pass personal() to this path.
    inRange(this.#w,asOf)
    requireThat(at<=asOf,'known-before-event')
    const event=this.#event(at)
    if(observer!=='public')requireThat(includesWitness(this.#w,observer,event),'no-witness')
    const copy=physical(this.#w,event.action.item,at)
    const available=this.#edits.filter(e=>e.decision===event.id&&e.item===copy.id&&e.recordedAt<=asOf)
    if(revision!==undefined)requireThat(Number.isInteger(revision)&&revision>=1&&revision<=available.length+1,'revision')
    const edits=revision===undefined?available:available.slice(0,revision-1)
    const edit=edits.at(-1)
    const color=edit?{status:'confirmed',value:edit.value,source:edit.source}:{status:'unknown'}
    const visible=catalog.roles.filter(id=>id!==observer&&this.#w.links('at',id,catalog.place,at).length)
    visible.push(copy.id)
    const snapshot={
      format:'local-cut/1',scope:scope(this.#w),moment:{...calendar.find(c=>c.at===at)},
      decision:event.id,phase:event.action.op,observer,copy,color,revision:edits.length+1,
      recorded:edit?.recordedAt??at,visible,distribution:'local_only'
    }
    snapshot.id=digest(snapshot)
    const prompt={phase:snapshot.phase,subject:copy.id,support:copy.support}
    const review={moment:at,holder:copy.holder,visible:[...visible]}
    const exportPreview={enabled:false,observer,visible:[...visible],source:snapshot.id}
    const bundle=freeze({snapshot,prompt,references:[...visible],review,exportPreview})
    seals.set(bundle,this)
    return bundle
  }
}

// Local-only receipt log. Serialized rows contain references instead of raw
// packets. On reload the authorized projection is recomputed, then matched.
class Desk{
  #pages
  #rows=[]
  #orders=new Map()
  #slots=new Map()
  constructor(pages){this.#pages=pages}
  submit(order,bundle){
    requireThat(typeof order==='string'&&/^[a-z0-9-]{1,48}$/.test(order),'order-id')
    requireThat(seals.get(bundle)===this.#pages,'unverified-packet')
    const {scope,moment:{at},id,observer,recorded,decision,revision}=bundle.snapshot
    const row={op:'submit',order,id,at,observer,recorded,revision}
    const prior=this.#orders.get(order)
    if(prior){requireThat(equal(prior.row,row),'intent-conflict');return}
    const slot=digest([scope,decision,observer,at])
    const current=this.#slots.get(slot)
    requireThat(!current||current.revision<=revision,'obsolete')
    this.#slots.set(slot,{order,revision})
    this.#orders.set(order,{row,slot,status:'pending'})
    this.#rows.push(row)
  }
  finish(order,id){
    const target=this.#orders.get(order)
    requireThat(target&&target.row.id===id,'wrong-source')
    if(target.status!=='pending')return target.status
    target.status=this.#slots.get(target.slot).order===order?'candidate':'archived'
    this.#rows.push({op:'finish',order,id,status:target.status})
    return target.status
  }
  save(){return structuredClone(this.#rows)}
  static restore(pages,rows){
    requireThat(Array.isArray(rows)&&rows.length<=256,'receipt-log')
    const d=new Desk(pages)
    for(const x of rows){
      if(x.op==='submit')d.submit(x.order,pages.packet(x.at,x.observer,{asOf:x.recorded,revision:x.revision}))
      else if(x.op==='finish')d.finish(x.order,x.id)
      else throw Error('receipt-op')
    }
    requireThat(equal(rows,d.save()),'receipt-replay')
    return d
  }
}
module.exports={identity,physical,lookup,Pages,Desk,digest}
