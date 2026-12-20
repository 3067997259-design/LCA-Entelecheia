'use strict'
const {Tables,Draft,copy,hash,keys,demand,token,nat,equal}=require('./kernel/store.cjs')
const {validateSupports}=require('./kernel/mechanics.cjs')
const {load,capable}=require('./rules/ordinary.cjs')
const physical=require('./rules/processes.cjs')
const {actionShape,perform,receipt,stages}=require('./rules/actions.cjs')

const X=require('./rules/expansion.cjs')
const community=require('./rules/community.cjs')
const VERSION='offline/2.2'
const reject=code=>({status:'rejected',code})
function allowedId(id){return token(id)&&!id.startsWith('mail-')}
function build(book){
  const tables=new Tables()
  const t=new Draft(tables,book.start,'origin')
  load(t,book)
  validateSupports(t)
  X.load(t,book.cells===undefined?[]:book.cells,book.seed??17)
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
  #handles=new WeakSet(); #grants=new WeakMap(); #book; #tables; #events=[]; #decisions=new Map(); #scope; #now; #persist
  constructor(input,{persist=null}={}){
    this.#book=copy(input)
    this.#tables=build(this.#book)
    this.#scope={book:input.book,branch:input.branch,epoch:1,rules:VERSION,policy:input.policy??'daily-2'}
    this.#now=input.start
    this.#persist=persist
  }
  get now(){return this.#now}
  get scope(){
    const handle=Object.freeze(copy(this.#scope))
    this.#handles.add(handle)
    return handle
  }
  #current(handle){return this.#handles.has(handle)&&equal(handle,this.#scope)}
  get next(){return this.#tables.next()}
  get settled(){return this.next===this.now?this.now-1:this.now}
  get head(){return this.#events.length}
  events(){return copy(this.#events)}
  #snapshot(at){
    demand(nat(at,1e9)&&at>=this.#book.start&&at<=this.now,'time')
    demand(at<=this.settled,'unsettled')
    return new Draft(at===this.now?this.#tables:replay(this.#book,this.#events,at),at,'query')
  }
  distance(from,to,at=this.now){
    const t=this.#snapshot(at)
    demand(capable(t.entity(from),'place')&&capable(t.entity(to),'place'),'place')
    return X.roads(t,from).get(to)??null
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
    if(this.#tables.records.has('window:'+id))return reject('window')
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
    demand(this.now===this.settled,'unsettled')
    demand(token(actor)&&allowedId(id)&&nat(until,1e9),'binding')
    actionShape(action)
    const t=new Draft(this.#tables,this.now,id)
    perform(t,actor,action)
    return {scope:this.scope,...copy({actor,action,id,from:this.now,until,pre:[...t.reads]})}
  }
  dispatch(command){
    try{
      keys(command,['scope','id','actor','action','from','until','pre'])
      actionShape(command.action)
    }catch{return reject('shape')}
    const {scope,actor,action,id,pre,from,until}=command
    if(!this.#current(scope))return reject('scope')
    if(!allowedId(id)||!token(actor)||!nat(from,1e9)||!nat(until,1e9))return reject('binding')
    const old=this.#old(id,actor,action)
    if(old){
      const binding=this.#decisions.get(id)?.audit?.binding
      if(binding&&!equal(binding,{from,until,pre}))return reject('id-conflict')
      return old
    }
    if(this.now!==this.settled)return reject('unsettled')
    if(from>this.now||until<this.now)return reject('expired')
    const t=new Draft(this.#tables,this.now,id)
    const result=perform(t,actor,action)
    if(!equal(pre,[...t.reads]))return reject('stale')
    return this.#store(t,actor,action,result,{binding:{from,until,pre}})
  }
  do(actor,action,id){
    if(!allowedId(id)||!token(actor))return reject('binding')
    const old=this.#old(id,actor,action)
    if(old)return old
    if(this.now!==this.settled)return reject('unsettled')
    try{actionShape(action)}catch{return reject('shape')}
    return this.dispatch(this.bind(actor,action,id))
  }
  // Terminal may send proposals in either order. A simultaneous first touch
  // with no established priority grants nobody sole possession of the item.
  compete(requests,id){
    if(!allowedId(id)||!Array.isArray(requests)||!requests.length||requests.length>256)return reject('shape')
    try{
      for(const r of requests){
        keys(r,['scope','id','actor','action','from','until','pre'])
        if(!this.#current(r.scope))return reject('scope')
        actionShape(r.action)
        if(r.action.op!=='take'||r.action.item!==requests[0].action.item||
          !allowedId(r.id)||r.id===id||!token(r.actor)||!nat(r.from,1e9)||!nat(r.until,1e9))return reject('shape')
      }
    }catch{return reject('shape')}
    const attempts=requests.map(({scope,...x})=>x).sort((a,b)=>a.actor<b.actor?-1:1)
    const action={op:'compete',attempts}
    const prev=this.#old(id,'@joint',action)
    if(prev)return prev
    if(attempts.length<2||['actor','id'].some(k=>new Set(attempts.map(r=>r[k])).size!==attempts.length))return reject('shape')
    if(this.now!==this.settled)return reject('unsettled')
    const t=new Draft(this.#tables,this.now,id),valid=[],receipts=[]
    for(const r of attempts){
      if(this.#decisions.has(r.id)||t.read('window:'+r.id))return reject('window')
      if(r.from>this.now||r.until<this.now)return reject('expired')
      const trial=new Draft(this.#tables,this.now,r.id)
      const result=perform(trial,r.actor,r.action)
      if(!equal(r.pre,[...trial.reads]))return reject('stale')
      for(const k of trial.reads.keys())t.read(k)
      if(result.status==='ok')valid.push(r)
      else receipts.push({actor:r.actor,result})
      t.write('window:'+r.id,{id,at:this.now,actor:r.actor})
    }
    const joint=valid.length>1
    for(const r of valid){
      const result=joint?{status:'ok',code:'contact'}:perform(t,r.actor,r.action)
      if(joint)t.notice(r.actor,'seen','contact',r.action.item)
      receipts.push({actor:r.actor,result})
    }
    const result=joint?{status:'ok',code:'shared-contact',touches:valid.length}:valid.length===1?
      {status:'ok',code:'taken'}:{status:'blocked',code:'unavailable'}
    return this.#store(t,'@joint',action,result,{receipts})
  }
  confirm(boundScope,proof,id){
    if(!this.#current(boundScope))return reject('scope')
    try{keys(proof,['message','to','stage'])}catch{return reject('shape')}
    if(!allowedId(id)||!token(proof.to)||!token(proof.message)||!token(proof.stage)||
      !Object.values(stages).flat().includes(proof.stage))return reject('shape')
    const action={op:'receipt',...proof}
    const old=this.#old(id,'@host',action)
    if(old)return old
    const t=new Draft(this.#tables,this.now,id)
    if(this.now!==this.settled)return reject('unsettled')
    const result=receipt(t,proof)
    if(result.status==='blocked')return reject(result.code)
    return this.#store(t,'@host',action,result)
  }
  search(actor,unit,id){
    if(!allowedId(id)||!token(actor)||!token(unit))return reject('binding')
    const action={op:'survey',unit}
    const old=this.#old(id,actor,action)
    if(old)return old
    if(this.now!==this.settled)return reject('unsettled')
    const t=new Draft(this.#tables,this.now,id)
    const {result,audit}=X.resolve(t,unit,'action',actor)
    return this.#store(t,actor,action,result,audit)
  }
  // Only a trusted host owns a World. Its non-serializable write approvals
  // bind to one loaded instance. A copied suggestion cannot be applied.
  grant(input,id,until=this.now){
    demand(allowedId(id)&&nat(until,1e9),'binding')
    if(input?.op==='install') {
      keys(input,['op','unit'])
      demand(token(input.unit),'unit')
    }else{
      keys(input,['op','edition'])
      demand(input.op==='adopt-effort'&&[1,2].includes(input.edition),'unregistered')
    }
    const key=input.op==='install'?'x:'+input.unit:'law:effort'
    const capability=Object.freeze({})
    this.#grants.set(capability,{scope:this.scope,input:copy(input),id,from:this.now,until,key,pre:this.#tables.rev(key)})
    return capability
  }
  applyGrant(grant){
    const auth=this.#grants.get(grant)
    if(!auth||!equal(auth.scope,this.scope))return reject('scope')
    const {id,input,from,until,key,pre}=auth
    const old=this.#old(id,'@host',input)
    if(old)return old
    if(this.now!==this.settled)return reject('unsettled')
    if(from>this.now||until<this.now)return reject('expired')
    if(this.#tables.rev(key)!==pre)return reject('stale')
    const t=new Draft(this.#tables,this.now,id)
    if(input.op==='install'){
      const {result,audit}=X.resolve(t,input.unit,'authorized')
      return this.#store(t,'@host',input,result,audit)
    }
    const previous=t.read(key)?.edition??1
    if(input.edition===previous)return reject('unchanged')
    t.write(key,{edition:input.edition,since:this.now,via:id})
    return this.#store(t,'@host',input,{status:'ok',code:'adopted'},{previous})
  }
  advance(target,{limit=20000,control=null}={}){
    demand(nat(target,1e9)&&target>=this.now&&nat(limit),'time')
    demand(control===null||control instanceof Map,'control')
    const start=this.head
    while(this.next!==null&&this.next<=target){
      const at=this.next
      demand(at>=this.now,'clock-regression')
      const due=[...this.#tables.due.get(at)].sort()
      if(this.head-start>=limit)return {settled:this.settled,pending:at,target,code:'budget'}
      const decisions=due.filter(k=>k.startsWith('p:window:'))
      // Continuous effects and releases settle before dependent expansion.
      // Only then may any resident consume this boundary's opportunity.
      const discovery=due.filter(k=>k.startsWith('p:emerge:'))
      const plan=physical.partitions(new Draft(this.#tables,at,'plan'),due.filter(k=>!/^p:(window|emerge):/.test(k)))
      for(const k of discovery)plan.push([k])
      if(decisions.length)plan.push(decisions)
      for(const group of plan){
        if(this.head-start>=limit)return {settled:this.settled,pending:at,target,code:'budget'}
        if(group===decisions){
          const t=new Draft(this.#tables,at,'@window:'+at)
          const {result,audit}=community.window(t,group,this.#book.seed??17,control)
          this.#store(t,'@community',{op:'window'},result,audit)
          continue
        }
        if(group.length>1){
          const t=new Draft(this.#tables,at,'@batch:'+at+':'+group[0])
          const {result,streams}=physical.simultaneous(t,group,Draft)
          this.#store(t,'@nature',{op:'resolve',subjects:group},result,{streams})
          continue
        }
        const key=group[0]
        const t=new Draft(this.#tables,at,'@'+at+':'+key)
        const task=t.read(key)
        if(task?.due!==at)continue
        const {result,audit}=task.kind==='emerge'?X.resolve(t,task.subject,'nature'):
          {result:task.kind==='release'?community.release(t,key,task):physical.process(t,key,task)}
        this.#store(t,'@nature',{op:task.kind,subject:task.subject},result,audit)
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
