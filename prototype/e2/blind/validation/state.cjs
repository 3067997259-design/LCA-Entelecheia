'use strict'
const {must,equal,edge,sorted}=require('../../review/ledger.cjs')
const {cap}=require('./vocabulary.cjs')
const task=(due,meta,watch=[])=>({...meta,due,watch:sorted(new Set(watch))})
const tasks=t=>[...t.rows].filter(([k])=>k.startsWith('p:')).sort(([a],[b])=>a.localeCompare(b))
function startTasks(t,book){
  t.strictTasks=true
  const add=(kind,subject,due,more={},watch=[])=>t.put(['p',kind,subject].join(':'),null,
    task(due,{kind,subject,...more},watch),1)
  for(const e of book.entities){
    const {id,v}=e
    if(t.first('enroute',id))add('arrive',id,book.start+v.arrival)
    if(cap(e,'flow'))add('flow',id,book.start+v.period,{remaining:v.cycles})
    if(cap(e,'work')&&v.work!=='finished')add('work',id,book.start+1,{remaining:v.cycles??null})
    if(cap(e,'cooling')&&v.warmth!==0)add('cooling',id,book.start+1,{remaining:v.cycles??null})
    if(cap(e,'routine')||cap(e,'market'))add('window',id,book.start+v.delay,{remaining:v.cycles,ordinal:1})
  }
  for(const c of book.cells??[])if(c.trigger==='nature'){
    const due=t.entity(c.depends).v.water>=c.minimum?book.start+1:null
    add('emerge',c.unit,due,{depends:c.depends},['v:'+c.depends+':water'])
  }
}
function finalViews(t){
  const views=new Map()
  for(const [k,e] of t.rows)if(k.startsWith('e:')&&e.caps.includes('person'))views.set(e.id,{observations:[]})
  const entries=[...t.rows].filter(([k,o])=>k.startsWith('o:')&&!t.rows.has('retired:'+o.ref))
  entries.sort(([a,x],[b,y])=>x.at-y.at||t.rev(a)-t.rev(b)||(a<b?-1:1))
  for(const [,o] of entries){
    const {who,...record}=o
    must(views.has(who),'unknown-recipient')
    views.get(who).observations.push(record)
  }
  return Object.fromEntries(views)
}
class Proof{
  expected=new Map()
  touched=new Set()
  due=new Set()
  constructor(t,row,reads,seed){
    this.t=t;this.r=row;this.reads=reads;this.seed=seed
    this.x=row.action;this.now=row.at;this.actor=row.actor
    this.ok=!!row.result&&row.result.status==='ok'
    this.require(['ok','blocked','pending'].includes(row.result?.status)&&
      typeof row.result.code==='string'&&row.rule==='offline/2.2','rule')
    for(const [k,job] of tasks(t))if(job.due!==null){
      this.require(job.due>=row.at,'past-due')
      if(job.due===row.at)this.due.add(k)
    }
    for(const [k] of row.changes)this.read(k)
  }
  require(valid,code){must(valid,code,this.r)}
  read(k){this.require(this.reads.has(k),'missing-read');return this.t.rows.get(k)??null}
  result(status,code,extra={}){
    this.require(equal(this.r.result,{status,code,...extra}),'result-evidence')
  }
  get(k){return this.expected.has(k)?this.expected.get(k):this.t.rows.get(k)??null}
  write(k,a){
    if(equal(a,this.t.rows.get(k)??null))this.expected.delete(k)
    else this.expected.set(k,a)
  }
  alter(id,values){
    const e=this.get('e:'+id)
    this.require(e,'missing-target')
    this.write('e:'+id,{...e,v:{...e.v,...values}})
  }
  add(kind,from,to){
    const k=edge(kind,from,to)
    if(!this.get(k))this.write(k,{kind,from,to,since:this.now,via:this.r.id})
  }
  drop(kind,from,to){
    this.require(from&&to&&this.get(edge(kind,from,to)),'unjustified-removal')
    this.write(edge(kind,from,to),null)
  }
  notice(who,mode,topic,subject,ref=this.r.id){
    this.require(cap(this.t.entity(who),'person'),'observer')
    const key=['o',who,ref,mode,topic,subject].join(':')
    this.write(key,{who,at:this.now,ref,mode,topic,subject})
  }
  schedule(kind,subject,after,watch=[],meta={}){
    const k=['p',kind,subject].join(':')
    this.write(k,task(after,{kind,subject,...meta},watch))
  }
  consume(kind,id){
    const k=['p',kind,id].join(':'),prior=this.read(k)
    this.require(this.due.delete(k)&&prior?.kind===kind&&prior.subject===id,'due')
    this.write(k,null)
    return prior
  }
  wake(){
    for(const [k,a] of this.expected){
      const b=this.t.rows.get(k),x=b??a
      this.touched.add(k)
      if(k.startsWith('e:'))for(const name of new Set([...Object.keys(a?.v??{}),...Object.keys(b?.v??{})])){
        if(!equal(b?.v[name],a?.v[name]))this.touched.add('v:'+x.id+':'+name)
      }
      if(k.startsWith('r:')){
        for(const suffix of ['*:*',x.from+':*','*:'+x.to])this.touched.add('g:'+x.kind+':'+suffix)
      }
      if(k.startsWith('route:'))this.touched.add('routes:'+x.from)
      if(k.startsWith('station:'))for(const prefix of x.advertised?['sites:','listed:']:['sites:']){
        this.touched.add(prefix+x.at)
        for(const service of x.services)this.touched.add(prefix+x.at+':'+service)
      }
    }
    for(const [k,x] of tasks(this.t)){
      if(x.due!==null||this.expected.has(k)||!x.watch.some(w=>this.touched.has(w)))continue
      this.write(k,{...x,due:Math.max(this.now+1,x.earliest??0)})
    }
  }
  finish(){
    this.wake()
    this.require(equal(sorted(this.r.changes.map(([k])=>k)),sorted(this.expected.keys())),'unsupported-changes')
    for(const [k,,a] of this.r.changes)this.require(equal(a,this.expected.get(k)),'unsupported-value-'+k.split(':')[0])
  }
}
const permitted=(t,who,id)=>!t.first('owner',id)||t.first('owner',id)===who||!!t.links('permit',id,who).length
function position(t,id){
  if(!id)return null
  if(cap(t.entity(id),'place'))return id
  for(const rel of ['held','on','inside','fixed']){
    const parent=t.first(rel,id)
    if(parent)return position(t,parent)
  }
  return t.first('at',id)
}
function visible(t,who,id,visited=new Set()){
  if(visited.has(id))return true
  visited.add(id)
  if(!cap(t.entity(id)))return false
  for(const rel of ['on','inside','held','fixed'])for(const {to} of t.links(rel,id)){
    if(rel==='inside'&&(!t.entity(to).v.opened||!permitted(t,who,to)))return false
    if(!visible(t,who,to,visited))return false
  }
  return true
}
module.exports={Proof,task,tasks,startTasks,finalViews,position,visible,permitted}
