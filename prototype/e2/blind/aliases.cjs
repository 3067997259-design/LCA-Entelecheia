'use strict'
// The key order in the transcript is not semantic. Ordinals within its
// arrays are fixed before preview. Never derive names from auxiliary prose.
const {identity}=require('../rules/expansion.cjs')
const {must}=require('./bytes.cjs')
function anonymize(world,criteria){
  const w=structuredClone(world),c=structuredClone(criteria),s=w.setup
  if(s===null)return {w,c,aliases:null}
  const entities=new Map(),cells=new Map(),decisions=new Map(),messages=new Map()
  const set=(map,k,prefix)=>{
    must(!map.has(k),'duplicated-alias')
    map.set(k,prefix+String(map.size+1).padStart(3,'0'))
  }
  const get=(map,id)=>{
    must(map.has(id),'unmapped-token')
    return map.get(id)
  }
  const obj=k=>get(entities,k),unit=k=>get(cells,k)
  const person=obj
  for(const e of s.entities)set(entities,e.id,'e')
  for(const x of s.cells)set(cells,x.unit,'u')
  for(const d of s.inputs){
    set(decisions,d.id,'i')
    if(d.kind==='joint')for(const p of d.parties)set(decisions,p.id,'i')
    if(d.action?.op==='collect')set(entities,d.action.instance,'e')
    if(d.action?.message&&!messages.has(d.action.message))set(messages,d.action.message,'m')
  }
  for(const e of s.entities)e.id=obj(e.id)
  for(const l of s.links){l.from=obj(l.from);l.to=obj(l.to)}
  for(const x of s.cells){
    const before=identity(x)
    x.unit=unit(x.unit)
    x.source=obj(x.source)
    if(x.depends)x.depends=obj(x.depends)
    for(const option of x.variants)if(option?.to)option.to=obj(option.to)
    entities.set(before,identity(x))
  }
  for(const d of s.inputs){
    d.id=get(decisions,d.id)
    if(d.actor)d.actor=person(d.actor)
    if(d.unit)d.unit=unit(d.unit)
    if(d.item)d.item=obj(d.item)
    if(d.message)d.message=get(messages,d.message)
    if(d.to)d.to=person(d.to)
    for(const p of d.parties??[]){p.id=get(decisions,p.id);p.actor=person(p.actor)}
    const a=d.action
    if(!a)continue
    for(const key of ['item','to','tool','on','instance'])if(a[key])a[key]=obj(a[key])
    if(a.message)a.message=get(messages,a.message)
    if(a.source)a.source=get(decisions,a.source)
  }
  for(const assertion of c.checks){
    const q=assertion.query
    if(!q)continue
    for(const key of ['from','to','who','entity','subject']){
      if(q[key])q[key]=q.kind==='saw'&&key==='subject'&&cells.has(q[key])?unit(q[key]):obj(q[key])
    }
    if(q.kind==='action'){
      if(!q.id.startsWith('@'))q.id=get(decisions,q.id)
      else if(!q.id.startsWith('@window:')){
        const parts=q.id.split(':'),key=parts.at(-1)
        parts[parts.length-1]=parts.at(-2)==='emerge'?unit(key):obj(key)
        q.id=parts.join(':')
      }
    }
    if(q.kind==='window'&&q.field!=='outcome'&&assertion.type==='exact'){
      const translate=v=>Array.isArray(v)?v.map(obj):v===null?null:obj(v)
      const v=assertion.expected
      if(v?.perSeed)v.perSeed=v.perSeed.map(translate)
      else assertion.expected=translate(v)
    }
  }
  const aliases=Object.fromEntries(Object.entries({entities,cells,decisions,messages}).map(([k,m])=>[k,[...m]]))
  return {w,c,aliases}
}
module.exports={anonymize}
