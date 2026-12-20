'use strict'
// K: a single writer and a materialized index. The journal, including scheduled
// boundaries, is sufficient to rebuild every index without invoking a rule.
const {createHash}=require('node:crypto')
const {isDeepStrictEqual:equal}=require('node:util')
const copy=structuredClone
function demand(ok,code='shape'){ if(!ok)throw new Error(code) }
function keys(value,required,optional=[]){
  demand(value && Object.getPrototypeOf(value)===Object.prototype &&
    required.every(k=>Object.hasOwn(value,k))&&Object.keys(value).every(k=>required.includes(k)||optional.includes(k)))
}
const token=s=>typeof s==='string'&&/^[a-z][a-z0-9_-]{0,39}$/i.test(s)&&!Object.hasOwn(Object.prototype,s)
const nat=(v,max=1e6)=>Number.isSafeInteger(v)&&v>=0&&v<=max
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const edge=(kind,from,to)=>'r:'+kind+':'+from+':'+to
const range=(kind,from,to)=>'g:'+kind+':'+(from||'*')+':'+(to||'*')
function members(key,value){
  if(key.startsWith('r:')){
    const {kind,from,to}=value
    return [range(kind,from),range(kind,null,to),range(kind)]
  }
  if(key.startsWith('e:'))return value.caps.map(c=>'cap:'+c)
  if(key.startsWith('route:'))return ['routes:'+value.from]
  if(key.startsWith('station:'))return ['sites:'+value.at,...value.services.map(k=>'sites:'+value.at+':'+k),
    ...(value.advertised?['listed:'+value.at,...value.services.map(k=>'listed:'+value.at+':'+k)]:[])]
  if(key.startsWith('o:'))return ['eyes:'+value.who]
  return []
}
function index(index,k,member,on){
  if(!index.has(k))index.set(k,new Set())
  const set=index.get(k)
  if(on)set.add(member)
  else set.delete(member)
  if(!set.size)index.delete(k)
}
class Tables {
  records=new Map()
  versions=new Map()
  ranges=new Map()
  watches=new Map()
  due=new Map()
  rev(k){return this.versions.get(k)??0}
  write(key,before,after,seq){
    const prev=before?members(key,before):[],next=after?members(key,after):[]
    for(const k of prev)if(!next.includes(k)){index(this.ranges,k,key,false);this.versions.set(k,seq)}
    for(const k of next)if(!prev.includes(k)){index(this.ranges,k,key,true);this.versions.set(k,seq)}
    if(key.startsWith('p:')){
      if(before){
        if(before.due!==null)index(this.due,before.due,key,false)
        for(const dep of before.watch)index(this.watches,dep,key,false)
      }
      if(after){
        if(after.due!==null)index(this.due,after.due,key,true)
        for(const dep of after.watch)index(this.watches,dep,key,true)
      }
    }
    if(after===null)this.records.delete(key)
    else this.records.set(key,copy(after))
    this.versions.set(key,seq)
  }
  apply(row){
    for(const [k,version] of row.reads)demand(version===this.rev(k),'replay-read')
    for(const [k,before] of row.changes)demand(equal(before,this.records.get(k)??null),'replay-before')
    for(const [k,before,after] of row.changes)this.write(k,before,after,row.seq)
  }
  next(){
    let earliest=null
    for(const at of this.due.keys())if(earliest===null||at<earliest)earliest=at
    return earliest
  }
}
class Draft {
  pending=new Map()
  reads=new Map()
  constructor(tables,at,id){this.tables=tables; this.at=at; this.id=id}
  read(key){
    this.reads.set(key,this.tables.rev(key))
    return this.pending.has(key)?this.pending.get(key):this.tables.records.get(key)??null
  }
  write(key,value){
    if(equal(this.read(key),value))return
    if(equal(this.tables.records.get(key)??null,value))this.pending.delete(key)
    else this.pending.set(key,copy(value))
  }
  entries(group){
    this.reads.set(group,this.tables.rev(group))
    const keys=new Set(this.tables.ranges.get(group))
    for(const [k,x] of this.pending)if(x&&members(k,x).includes(group))keys.add(k)
    return [...keys].sort().map(k=>this.read(k)).filter(Boolean)
  }
  entity(id){return this.read('e:'+id)}
  alter(id,delta){
    const e=this.entity(id)
    demand(e,'missing')
    this.write('e:'+id,{...e,v:{...e.v,...delta}})
  }
  byCap(cap){return this.entries('cap:'+cap)}
  links(kind,from=null,to=null){
    if(from&&to){
      const link=this.read(edge(kind,from,to))
      return link?[link]:[]
    }
    return this.entries(range(kind,from,to))
  }
  first(kind,from){return this.links(kind,from)[0]?.to??null}
  link(kind,from,to){
    const k=edge(kind,from,to)
    if(!this.read(k))this.write(k,{kind,from,to,since:this.at,via:this.id})
  }
  unlink(kind,from,to){
    for(const rel of this.links(kind,from,to))this.write(edge(kind,rel.from,rel.to),null)
  }
  notice(who,mode,topic,subject,source=this.id){
    const value={who,at:this.at,mode,topic,subject,ref:source}
    this.write('o:'+who+':'+source+':'+mode+':'+topic+':'+subject,value)
  }
  changes(){return [...this.pending].map(([k,v])=>[k,this.tables.records.get(k)??null,v])}
  schedule(key,due,watch=[],meta={}){
    demand(due===null||nat(due,1e9)&&due>this.at,'non-progress')
    this.write(key,{...meta,due,watch:[...new Set(watch)].sort()})
  }
  // Wake a dependent that had no scheduled work. Do not allocate another
  // decision for an actor or reroll a completed occurrence.
  invalidate(){
    const changed=new Set()
    for(const [key,before,after] of this.changes()){
      changed.add(key)
      if(key.startsWith('e:')){
        for(const k of new Set([...Object.keys(before?.v??{}),...Object.keys(after?.v??{})])){
          if(before?.v[k]!==after?.v[k])changed.add('v:'+key.slice(2)+':'+k)
        }
      }
      if(key.startsWith('r:')||key.startsWith('route:')||key.startsWith('station:'))for(const k of members(key,before??after))changed.add(k)
    }
    for(const k of changed)for(const p of this.tables.watches.get(k)??[]){
      if(this.pending.has(p))continue
      const task=this.read(p)
      if(task?.due===null)this.schedule(p,Math.max(this.at+1,task.earliest??0),task.watch,task)
    }
  }
}
module.exports={demand,keys,token,nat,copy,equal,hash,edge,range,Tables,Draft}
