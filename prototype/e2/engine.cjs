'use strict'
const {Tables,Draft,copy,hash,keys,demand,token,nat,equal}=require('./kernel/store.cjs')
const {validateSupports}=require('./kernel/mechanics.cjs')
const {load,capable}=require('./rules/ordinary.cjs')
const physical=require('./rules/processes.cjs')
const {actionShape,perform,receipt,stages}=require('./rules/actions.cjs')

const VERSION='offline/1'
const reject=code=>({status:'rejected',code})
function allowedId(id){return token(id)&&!id.startsWith('mail-')}
function build(book){
  const tables=new Tables()
  const t=new Draft(tables,book.start,'origin')
  load(t,book)
  validateSupports(t)
  for(const e of book.entities)physical.start(t,e)
  tables.apply({seq:1,reads:[],changes:t.changes()})
  return tables
}
function replay(book,events,at){
  const tables=build(book)
  for(const row of events){
    if(row.at>at)break
    tables.apply(row)
  }
  return tables
}
// This internal API is held by the trusted host. Only a new limited view can
// cross into an actor, never the ledger or the commands used to address it.
class World {
  #book; #tables; #events=[]; #decisions=new Map(); #scope; #now; #persist
  constructor(input,{persist=null}={}){
    this.#book=copy(input)
    this.#tables=build(this.#book)
    this.#scope={book:input.book,branch:input.branch,epoch:1,rules:VERSION,policy:input.policy??'daily-2'}
    this.#now=input.start
    this.#persist=persist
  }
  get now(){return this.#now}
  get scope(){return copy(this.#scope)}
  get next(){return this.#tables.next()}
  get head(){return this.#events.length}
  events(){return copy(this.#events)}
  #snapshot(at){
    demand(nat(at,1e9)&&at>=this.#book.start&&at<=this.now,'time')
    return new Draft(at===this.now?this.#tables:replay(this.#book,this.#events,at),at,'query')
  }
  entity(id,at=this.now){return copy(this.#snapshot(at).entity(id))}
  links(kind,from=null,to=null,at=this.now){return copy(this.#snapshot(at).links(kind,from,to))}
  tasks(){
    return copy([...this.#tables.records].filter(([k])=>k.startsWith('p:')).sort(([a],[b])=>a.localeCompare(b)))
  }
  view(who,at=this.now){
    const t=this.#snapshot(at)
    demand(capable(t.entity(who),'person'),'subject')
    const order=o=>t.tables.rev('o:'+who+':'+o.ref+':'+o.mode+':'+o.topic+':'+o.subject)
    const observations=t.entries('eyes:'+who)
      .filter(o=>!this.#tables.records.has('retired:'+o.ref))
      .sort((a,b)=>a.at-b.at||order(a)-order(b))
      .map(({at,mode,topic,subject,ref})=>({at,mode,topic,subject,ref}))
    return {observations}
  }
  #store(t,actor,action,result,audit=null){
    demand(!this.#decisions.has(t.id),'duplicate-decision')
    t.invalidate()
    const row=copy({seq:this.head+2,at:t.at,id:t.id,actor,action,rule:this.#scope.rules,
      reads:[...t.reads],changes:t.changes(),result,audit})
    if(this.#persist)this.#persist(copy(row))
    this.#tables.apply(row)
    this.#events.push(row)
    this.#decisions.set(t.id,row)
    this.#now=t.at
    return copy(result)
  }
  #old(id,actor,action){
    const old=this.#decisions.get(id)
    if(!old)return null
    if(old.actor!==actor||!equal(old.action,action))return reject('id-conflict')
    if(['receipt','report'].includes(action.op)&&['ok','pending'].includes(old.result.status)){
      const stage=this.#tables.records.get('mail:'+action.message)?.stage
      if(stage==='withdrawn'&&action.stage!=='withdrawn')return reject('source')
      if(stage==='unknown')return {status:'pending',code:'unconfirmed'}
      if(stage&&stage!==(action.stage??'accepted'))return {status:'ok',code:stage}
    }
    return copy(old.result)
  }
  bind(actor,action,id,until=this.now){
    demand(token(actor)&&allowedId(id)&&nat(until,1e9),'binding')
    actionShape(action)
    const t=new Draft(this.#tables,this.now,id)
    perform(t,actor,action)
    return copy({scope:this.scope,actor,action,id,from:this.now,until,pre:[...t.reads]})
  }
  dispatch(command){
    try{
      keys(command,['scope','id','actor','action','from','until','pre'])
      actionShape(command.action)
    }catch{return reject('shape')}
    const {scope,actor,action,id,pre,from,until}=command
    if(!equal(scope,this.#scope))return reject('scope')
    if(!allowedId(id)||!token(actor)||!nat(from,1e9)||!nat(until,1e9))return reject('binding')
    const old=this.#old(id,actor,action)
    if(old)return old
    if(from>this.now||until<this.now)return reject('expired')
    const t=new Draft(this.#tables,this.now,id)
    const result=perform(t,actor,action)
    if(!equal(pre,[...t.reads]))return reject('stale')
    return this.#store(t,actor,action,result)
  }
  do(actor,action,id){
    if(!allowedId(id)||!token(actor))return reject('binding')
    const old=this.#old(id,actor,action)
    if(old)return old
    try{actionShape(action)}catch{return reject('shape')}
    return this.dispatch(this.bind(actor,action,id))
  }
  confirm(boundScope,proof,id){
    if(!equal(boundScope,this.#scope))return reject('scope')
    try{keys(proof,['message','to','stage'])}catch{return reject('shape')}
    if(!allowedId(id)||!token(proof.to)||!token(proof.message)||!token(proof.stage)||
      !Object.values(stages).flat().includes(proof.stage))return reject('shape')
    const action={op:'receipt',...proof}
    const old=this.#old(id,'@host',action)
    if(old)return old
    const t=new Draft(this.#tables,this.now,id)
    const result=receipt(t,proof)
    if(result.status==='blocked')return reject(result.code)
    return this.#store(t,'@host',action,result)
  }
  advance(target,{limit=20000}={}){
    demand(nat(target,1e9)&&target>=this.now&&nat(limit),'time')
    const start=this.head
    while(this.next!==null&&this.next<=target){
      const at=this.next
      demand(at>=this.now,'clock-regression')
      const due=[...this.#tables.due.get(at)].sort()
      if(this.head-start>=limit)return {settled:this.now,pending:at,target,code:'budget'}
      if(due.filter(k=>k.startsWith('p:flow:')).length>1){
        const t=new Draft(this.#tables,at,'@conflict:'+at)
        const conflict=physical.conflicts(t,due,Draft)
        if(conflict.length)this.#store(t,'@nature',{op:'resolve',subjects:conflict},{status:'pending',code:'simultaneous-stock'})
      }
      for(const key of due){
        if(this.head-start>=limit)return {settled:this.now,pending:at,target,code:'budget'}
        const t=new Draft(this.#tables,at,'@'+at+':'+key)
        const task=t.read(key)
        if(task?.due!==at)continue
        const result=physical.process(t,key,task)
        this.#store(t,'@nature',{op:task.kind,subject:task.subject},result)
      }
    }
    this.#now=target
    return {settled:this.now,pending:null,next:this.next}
  }
  save(){
    const data=copy({version:VERSION,book:this.#book,scope:this.#scope,events:this.#events,now:this.now})
    return {...data,checksum:hash(data)}
  }
  static restore(saved,{persist=null}={}){
    const {checksum,...data}=copy(saved)
    demand(checksum===hash(data)&&data.version===VERSION,'integrity')
    const w=new World(data.book,{persist})
    demand(equal(w.scope,{...data.scope,epoch:1})&&nat(data.scope.epoch)&&data.scope.epoch>0,'scope')
    w.#scope.epoch=data.scope.epoch+1
    for(const row of data.events){
      demand(row.seq===w.head+2&&row.at>=w.now&&!w.#decisions.has(row.id),'order')
      w.#tables.apply(row)
      w.#events.push(row)
      w.#decisions.set(row.id,row)
      w.#now=row.at
    }
    demand(nat(data.now,1e9)&&data.now>=w.now&&(w.next===null||w.next>=data.now),'cursor')
    w.#now=data.now
    return w
  }
  fork(branch){
    demand(token(branch)&&branch!==this.scope.branch,'branch')
    const w=World.restore(this.save())
    w.#book.branch=branch
    w.#scope.branch=branch
    return w
  }
}
module.exports={World,VERSION}
