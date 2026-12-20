'use strict'
// Independent reconstruction from JSON only. No imports of execution or scoring code.
const {isDeepStrictEqual:equal}=require('node:util')
const {createHash}=require('node:crypto')
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const nat=x=>Number.isSafeInteger(x)&&x>=0
const edge=(kind,from,to)=>['r',kind,from,to].join(':')
const id=x=>typeof x==='string'&&x.length>0
const stocks=['water','units','solute']
const singular=new Set(['endA','endB','enroute','at','held','on','owner','offered','landing','inlet','outlet','bypass','requires','inside'])
const steps={accepted:['sent','unknown','withdrawn'],sent:['delivered','unknown','withdrawn'],
  unknown:['sent','delivered','withdrawn'],delivered:['read','withdrawn'],read:['withdrawn'],withdrawn:[]}
const sorted=a=>[...a].sort()
function requireEvidence(value,code,row){
  if(!value){
    const error=new Error('review/'+code+(row?' at seq '+row.seq:''))
    error.code=code
    if(row)error.seq=row.seq
    throw error
  }
}
const must=requireEvidence
const groupKeys=(k,x)=>{
  if(k.startsWith('r:'))return [[x.from,'*'],['*',x.to],['*','*']].map(([a,b])=>['g',x.kind,a,b].join(':'))
  if(k.startsWith('o:'))return ['eyes:'+x.who]
  if(k.startsWith('e:'))return x.caps.map(c=>'cap:'+c)
  if(k.startsWith('station:'))return (x.advertised?['sites','listed']:['sites'])
    .flatMap(kind=>[kind+':'+x.at,...x.services.map(s=>kind+':'+x.at+':'+s)])
  if(k.startsWith('route:'))return ['routes:'+x.from]
  return []
}
class Facts{
  rows=new Map()
  version=new Map()
  unknown=new Set()
  counts={events:0,observations:0,pending:0}
  constructor(book){
    must(book?.format==='book/1'&&nat(book.start)&&Array.isArray(book.entities)&&Array.isArray(book.links),'initial')
    for(const e of book.entities){
      must(id(e.id)&&!this.entity(e.id),'entity-identity')
      this.checkEntity(e)
      this.put('e:'+e.id,null,e,1)
    }
    for(const rel of book.links){
      const {kind,from,to}=rel
      const k=edge(kind,from,to)
      must(id(kind)&&from!==to&&this.entity(from)&&this.entity(to)&&!this.rows.has(k),'initial-edge')
      this.put(k,null,{...rel,since:book.start,via:'origin'},1)
    }
    for(const {id,caps,v} of book.entities){
      if(caps.some(x=>['station','market','routine'].includes(x))){
        must(!this.rows.has('ticket:'+v.ticket),'duplicate-ticket')
        this.put('ticket:'+v.ticket,null,{id},1)
      }
      if(caps.includes('station'))this.put('station:'+id,null,{id,at:this.first('at',id),services:v.services,
        advertised:!!v.advertised},1)
      if(caps.includes('connector')){
        const a=this.first('endA',id),b=this.first('endB',id)
        for(const [from,to] of [[a,b],[b,a]])this.put('route:'+from+':'+id,null,{id,from,to},1)
      }
    }
    for(const cell of book.cells??[]){
      const key='x-'+hash([cell.source,cell.unit,cell.revision]).slice(0,24)
      this.put('x:'+cell.unit,null,{...cell,seed:book.seed??17},1)
      this.put('reserved:'+key,null,{unit:cell.unit},1)
    }
    this.geometry()
  }
  checkEntity(e,row){
    must(id(e.id)&&Array.isArray(e.caps)&&e.caps.length&&e.caps.every(id)&&
      new Set(e.caps).size===e.caps.length&&e.v&&typeof e.v==='object','entity',row)
    for(const k of stocks)if(Object.hasOwn(e.v,k)){
      const n=e.v[k],limit=e.limits?.[k]
      must(nat(limit)&&(n===null||nat(n)&&n<=limit),'quantity',row)
      if(n===null)this.unknown.add(e.id+':'+k)
    }
  }
  entity(x){return this.rows.get('e:'+x)}
  links(kind,from,to){
    const out=[]
    for(const [k,x] of this.rows)if(k.startsWith('r:')&&x.kind===kind&&
      (from==null||x.from===from)&&(to==null||x.to===to))out.push(x)
    return out
  }
  first(kind,from){return this.links(kind,from)[0]?.to??null}
  rev(key){return this.version.get(key)??0}
  put(k,old,next,seq){
    this.version.set(k,seq)
    if(next===null)this.rows.delete(k)
    else this.rows.set(k,next)
    const a=old?groupKeys(k,old):[],b=next?groupKeys(k,next):[]
    for(const group of new Set([...a,...b]))if(a.includes(group)!==b.includes(group))this.version.set(group,seq)
  }
  geometry(row){
    const location=new Set(),parents=new Map(),occupancy=new Map()
    const unique=new Set(),loads=new Map(),surfaces=new Set()
    for(const [k,e] of this.rows)if(k.startsWith('r:')){
      const {kind,from,to}=e,child=this.entity(from),parent=this.entity(to)
      must(child&&parent&&from!==to,'dangling-edge',row)
      if(singular.has(kind)){
        const key=kind+':'+from
        must(!unique.has(key),'duplicate-edge',row)
        unique.add(key)
      }
      if(kind==='held')must(parent.caps.includes('person')&&!this.first('fixed',from),'held-fixed',row)
      if(kind==='on'||kind==='inside'){
        if(!loads.has(to))loads.set(to,[])
        loads.get(to).push(child)
        if(kind==='on')surfaces.add(to)
      }
      if(['at','held','on','inside'].includes(kind)&&child.caps.includes('portable')){
        must(!location.has(from),'double-location',row)
        location.add(from)
      }
      if(['on','inside','held','fixed'].includes(kind)){
        const p=parents.get(from)??[]
        p.push(to)
        parents.set(from,p)
        if(kind==='on'||kind==='fixed')must(parent.v.phase!=='ended','expired-support',row)
      }
      if(kind==='uses'){
        const count=(occupancy.get(to)??0)+1
        must(parent.caps.includes('station')&&count<=parent.v.capacity,'over-capacity',row)
        occupancy.set(to,count)
      }
      if(kind==='offered')must(this.first('held',from)&&this.first('held',from)!==to,'handoff',row)
    }
    const path=new Set(),done=new Set()
    function visit(x){
      if(done.has(x))return
      must(!path.has(x),'placement-cycle',row)
      path.add(x)
      for(const p of parents.get(x)??[])visit(p)
      path.delete(x)
      done.add(x)
    }
    for(const k of parents.keys())visit(k)
    const supported=id=>this.entity(id).caps.includes('anchor')||
      this.links('fixed',id).some(r=>this.entity(r.to).caps.includes('anchor'))||
      this.first('on',id)&&supported(this.first('on',id))
    const load=id=>(loads.get(id)??[]).reduce((n,child)=>{
      must(nat(child.v.mass),'unknown-load',row)
      return n+child.v.mass+load(child.id)
    },0)
    for(const id of surfaces){
      const e=this.entity(id),v=e.v,items=this.links('on',null,id).map(r=>this.entity(r.from))
      must(e.caps.includes('surface')&&items.every(x=>supported(x.id)),'unanchored',row)
      must(nat(v.limit)&&load(id)<=v.limit,'overload',row)
      if(v.seat==='paired')must(items.length===1&&items[0].caps.includes('rigid'),'paired',row)
      else must(v.seat!=='slope'&&v.seat!==null&&nat(v.area)&&items.every(x=>nat(x.v.area))&&
        items.reduce((sum,x)=>sum+x.v.area,0)<=v.area,'fit',row)
    }
  }
  verifyMail(k,b,a,row){
    const x=row.action
    must(a&&a.at===row.at&&k==='mail:'+x.message&&a.to===x.to,'mail-scope',row)
    if(!b){
      must(x.op==='report'&&a.stage==='accepted'&&a.from===row.actor&&a.source===x.source&&a.subject===x.item&&
        this.links('channel',row.actor,a.to).length===1&&
        this.rows.has(['o',row.actor,x.source,'seen',a.topic,x.item].join(':')),'mail-source',row)
      return
    }
    must(row.actor==='@host'&&x.op==='receipt'&&x.stage===a.stage&&steps[b.stage]?.includes(a.stage)&&
      equal(a,{...b,stage:x.stage,at:row.at}),'mail-transition',row)
    const ref='mail-'+x.message
    if(a.stage==='read')must(row.changes.some(([key,,z])=>key.startsWith('o:')&&z?.mode==='heard'&&z.ref===ref),
      'missing-read',row)
    if(a.stage==='withdrawn')must(row.changes.some(([key,,z])=>key==='retired:'+ref&&z===true),'missing-retirement',row)
  }
  checkReads(reads,row){
    must(Array.isArray(reads),'read-shape',row)
    const used=new Map()
    for(const pair of reads){
      must(Array.isArray(pair)&&pair.length===2&&id(pair[0])&&nat(pair[1])&&!used.has(pair[0]),'read-key',row)
      const [k,rev]=pair
      // The book does not expose its materialized task origins. They can have
      // version 1 only on first sight. Later versions must come from the ledger.
      if(!this.strictTasks&&k.startsWith('p:')&&!this.version.has(k)){
        must(rev<=1,'task-origin',row)
        this.version.set(k,rev)
      }
      must(rev===this.rev(k),'read-version',row)
      used.set(k,rev)
    }
    return used
  }
  checkChanges(row){
    const keys=new Set(),balance=new Map(stocks.map(k=>[k,0])),missing=new Set()
    must(Array.isArray(row.changes),'changes',row)
    for(const change of row.changes){
      must(Array.isArray(change)&&change.length===3,'change-shape',row)
      const [k,b,a]=change
      must(id(k)&&!keys.has(k)&&!equal(a,b),'change-key',row)
      keys.add(k)
      if(!this.strictTasks&&k.startsWith('p:')&&this.rev(k)===1&&!this.rows.has(k)){
        must(b&&typeof b==='object'&&Object.hasOwn(b,'due'),'task-before',row)
      }else must(equal(this.rows.get(k)??null,b),'before',row)
      if(k.startsWith('e:')){
        must(a&&k==='e:'+a.id,'identity',row)
        this.checkEntity(a,row)
        if(b)must(equal(a.limits,b.limits)&&equal(a.caps,b.caps)&&equal(a.origin,b.origin),'immutable-instance',row)
        if(!b)must(a.origin?.via===row.id&&a.origin.at===row.at,'birth-origin',row)
        if(!b&&a.origin.unit){
          const c=this.rows.get('x:'+a.origin.unit)
          const option=c?.variants[row.audit?.selected]
          const {id:ignored,origin,...attrs}=a
          must(option&&c.source===origin.source&&c.revision===origin.edition&&
            this.rows.get('reserved:'+a.id)?.unit===c.unit&&
            equal(Object.fromEntries(Object.entries(option).filter(([k])=>k!=='to')),attrs),'instance-basis',row)
          // A selected cell may expose its own registered initial stock.
          // It may not supply any of the other items in this transaction.
          continue
        }
        for(const unit of stocks){
          if(a.v[unit]===null&&b?.v[unit]===null)continue
          if(a.v[unit]===null||b?.v[unit]===null){missing.add(unit);continue}
          balance.set(unit,balance.get(unit)+(a.v[unit]??0)-(b?.v[unit]??0))
        }
      }
      if(k.startsWith('mail:'))this.verifyMail(k,b,a,row)
      if(k.startsWith('r:')){
        const x=a??b
        must(k===edge(x.kind,x.from,x.to),'edge-key',row)
        if(a)must(a.via===row.id&&a.since===row.at,'edge-evidence',row)
      }
      if(k.startsWith('o:')&&a){
        must(a.at===row.at&&id(a.who)&&id(a.ref)&&k===['o',a.who,a.ref,a.mode,a.topic,a.subject].join(':'),'observation',row)
        if(a.mode==='heard'&&a.ref.startsWith('mail-')){
          const receipt='mail:'+a.ref.slice(5)
          const was=this.rows.get(receipt)
          const now=row.changes.find(([key])=>key===receipt)?.[2]
          must(was?.stage==='delivered'&&now?.stage==='read'&&a.who===now.to&&a.subject===now.subject&&
            a.topic===now.topic&&row.action.op==='receipt','read-proof',row)
        }
      }
      if(k.startsWith('p:')&&a)must(a.due===null||nat(a.due)&&a.due>row.at,'task-deadline',row)
    }
    for(const [unit,delta] of balance)if(!missing.has(unit))must(delta===0,'balance-'+unit,row)
    if(['blocked','rejected'].includes(row.result?.status))
      must(![...keys].some(k=>/^(e|r|o|mail):/.test(k)),'failed-write',row)
  }
  apply(row){
    this.counts.events++
    if(row.result?.status==='pending')this.counts.pending++
    for(const [k,b,a] of row.changes){
      this.put(k,b,a,row.seq)
      if(k.startsWith('o:')&&a)this.counts.observations++
    }
    this.geometry(row)
  }
}
function replay(trace,hooks={}){
  must(trace&&nat(trace.now)&&trace.now>=trace.book?.start&&Array.isArray(trace.events),'trace')
  const facts=new Facts(trace.book),decisions=new Set()
  let seq=1,at=trace.book.start
  hooks.start?.(facts)
  for(const row of trace.events){
    must(row&&row.seq===++seq&&nat(row.at)&&row.at>=at&&row.at<=trace.now,'order',row)
    must(id(row.id)&&!decisions.has(row.id)&&id(row.action?.op)&&id(row.actor),'decision',row)
    decisions.add(row.id)
    at=row.at
    const reads=facts.checkReads(row.reads,row)
    facts.checkChanges(row)
    hooks.before?.(facts,row,reads)
    facts.apply(row)
    hooks.after?.(facts,row)
  }
  if(trace.next!==undefined&&trace.next!==null)must(nat(trace.next)&&trace.next>=trace.now,'next')
  hooks.end?.(facts)
  return facts
}
function auditFacts(trace){
  const facts=replay(trace)
  const entities=[],links=[],stocksByUnit=Object.fromEntries(stocks.map(k=>[k,0]))
  for(const [key,row] of facts.rows){
    if(key.startsWith('e:')){
      entities.push(row.id)
      for(const unit of stocks)stocksByUnit[unit]+=row.v[unit]??0
    }
    if(key.startsWith('r:'))links.push(key)
  }
  return {scope:'ledger-only',counts:{...facts.counts,entities:entities.length,links:links.length},
    knownStocks:stocksByUnit,unknown:sorted(facts.unknown),through:trace.now,
    limits:['initial task internals','domain-specific causality','unobserved or external effects']}
}
module.exports={auditFacts,replay,must,equal,nat,sorted,edge,hash}
