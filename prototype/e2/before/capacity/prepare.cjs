'use strict'
const {families,declarations}=require('./catalog.cjs')
const {gap,makeField,verifyGraph,check}=require('../source/index.cjs')
const {codeOrder:compare,tagged,lookup}=require('../source/terms.cjs')
const {relations,singular,stock}=require('../../rules/ordinary.cjs')
const actKeys=new Set(['actor','action/item','action/to','action/on','action/tool'])
const names=(items,head)=>[...new Set(items.filter(p=>p.startsWith(head+'/')).map(p=>p.split('/')[1]))].sort()
const sorted=items=>[...new Set(items)].sort()
const roleKey=p=>p+'/role'
const fieldKey=(p,k)=>p+'/v/'+k
const version='compiler/2'
const allocated=(k,i)=>tagged(({entity:'e',cell:'u',input:'i'})[k],i+1)
class Index {
  constructor(ledger){
    this.byPath=verifyGraph(ledger.fields)
    this.raw=[...this.byPath.keys()]
    this.gaps=structuredClone(ledger.gaps)
    this.rows=new Map()
    this.edges=[]
    this.aliases={entities:[],units:[],inputs:[],messages:[]}
    this.rootErrors=[]
    this.issues=[]
    this.unknown=ledger.claims.filter(c=>c.disposition==='pending')
    this.plan=[]
    this.clear=[]
  }
  value(k){return this.byPath.get(k)?.value??null}
  entries(p){return this.raw.filter(k=>k.startsWith(p+'/'))}
  info(k){return this.byPath.get(k)}
  add(f){
    check(!this.byPath.has(f.path),'duplicate '+f.path)
    check(this.byPath.size<8192,'budget')
    this.byPath.set(f.path,f)
    return f
  }
  rule(path,value,rule,parents,condition,extra={}){
    return this.add(makeField(path,'rule',value,{parents,rule:rule+'/'+version,condition,
      revision:'re-evaluate only on a new source before the world lock',...extra}))
  }
  missing(k,reason='not-specified',parents=[]){
    return this.info(k)??this.add(makeField(k,'unknown',null,{parents,reason,when:'before-dependent-operation'}))
  }
  report(row,path,reason,blocks,extra={}){
    const claims=this.info(path)?.claims??[]
    if(!this.gaps.some(g=>g.path===path&&g.reason===reason)){
      this.gaps.push({...gap(path,reason,blocks,undefined,claims),layer:'instance',...extra})
    }
    if(row&&!row.errors.includes(path))row.errors.push(path)
    if(!row&&!this.rootErrors.includes(path))this.rootErrors.push(path)
  }
  node(kind,id){
    const key=kind+'/'+id
    if(this.rows.has(key))return this.rows.get(key)
    const row={key,id,kind,caps:[],fields:[],explanations:[],neighbors:new Set(),errors:[],identity:[],tags:[]}
    this.rows.set(key,row)
    return row
  }
  join(a,b){a.neighbors.add(b.key);b.neighbors.add(a.key)}
  need(row,key,block){
    if(!this.info(key))this.missing(key)
    const f=this.info(key)
    if(f.source==='unknown'||f.source==='excluded')this.report(row,key,f.reason??'not-specified',[block])
    return f
  }
}
function allocate(ctx,kind,group){
  const slots=[...ctx.rows.values()].filter(r=>r.kind===kind&&r.caps.length).sort((a,b)=>compare(a.id,b.id))
  const many=slots.length
  check(many<=({entity:64,cell:8,input:24})[kind],'budget')
  for(const [i,row] of slots.entries()){
    const key=row.key+'/alias'
    row.alias=allocated(kind,i)
    ctx.aliases[group].push([row.id,row.alias])
    ctx.rule(key,row.alias,'stable-id',[...row.identity,'rule/order'],
      'rank only registered typed identities of this category by original key before removal',{unit:'identity',rank:i+1})
    row.explanations.push(key)
  }
}
function implied(ctx,path,value,parent,why){
  return ctx.rule(path,value,'typed-property',[parent],why)
}
function describe(ctx,row){
  const {key,id,kind}=row
  if(kind==='input'){
    // All fields in a submitted attempt must agree. Even with a known
    // actor and item, a conflicting verb or time prevents the whole attempt.
    for(const path of ctx.entries(key))ctx.need(row,path,'attempt')
    row.caps=[ctx.value(key+'/kind')??'pending-attempt']
    row.identity=[key+'/id']
    row.fields=ctx.entries(key)
    return
  }
  const rolePath=roleKey(key),services=fieldKey(key,'services')
  if(!ctx.info(rolePath)&&ctx.info(services)?.source==='explicit')
    implied(ctx,rolePath,'station',services,'the specified finite set of supported uses is a station property')
  const role=ctx.value(rolePath)
  row.role=role
  const lead=ctx.entries(key).find(p=>p.endsWith('/identity'))??ctx.entries(key)[0]
  row.identity=[ctx.info(rolePath)?rolePath:lead].filter(Boolean)
  if(role==='business'){
    for(const k of ['capacity','services','active']){
      const f=ctx.missing(fieldKey(key,k),'unquantified',[rolePath])
      if(f.source==='unknown')ctx.report(row,f.path,f.reason,[k==='capacity'?'capacity':'use'])
    }
    ctx.report(row,key+'/economy','missing-law',['account-balance','closure','trade'],
      {layer:'domain-law',request:'business-outcome',when:'separate-validated-rule-release'})
  }else if(role==='animal'){
    ctx.report(row,key+'/activity','missing-law',['animal-perception','animal-action','rest'],
      {layer:'domain-law',request:'animal-activity',when:'separate-validated-rule-release'})
  }
  if(!lookup(families,role)||kind==='cell'&&role!=='station'){
    if(!role)ctx.need(row,rolePath,'type-selection')
    else if(!row.errors.length)ctx.report(row,rolePath,'unregistered-combination',['materialize'])
    return
  }
  row.caps=families[role].slice()
  const caps=key+'/caps'
  ctx.rule(caps,row.caps,'capability-registry',[rolePath],'positive role with frozen prerequisites',{registry:'offline/2.2',unit:'capabilities'})
  row.explanations.push(caps)
  const props=new Set()
  for(const cap of row.caps){
    const spec=declarations[cap]
    for(const k of spec.required){
      props.add(k)
      ctx.need(row,fieldKey(key,k),cap)
    }
    for(const k of spec.available){
      props.add(k)
      const path=fieldKey(key,k)
      if(ctx.info(path))ctx.need(row,path,cap)
      else if(['advertised','onChange','air'].includes(k))
        ctx.rule(key+'/absent/'+k,false,'feature-absence',[caps],
          'no advertised listing, change-only sleep or ventilation benefit without a positive declaration',{unit:'boolean'})
    }
  }
  for(const k of ctx.entries(key).filter(k=>k.startsWith(key+'/v/')||k.startsWith(key+'/limits/'))){
    const parts=k.slice(key.length+1).split('/')
    if(parts.length===3&&parts[2]==='minutes')continue
    const [type,field]=parts
    if(!props.has(field)||type==='limits'&&!stock.includes(field))ctx.report(row,k,'unregistered-property',['assignment'])
    if(stock.includes(field)){
      ctx.need(row,key+'/limits/'+field,'upper-bound')
      ctx.need(row,fieldKey(key,field),'inventory')
    }
    row.fields.push(k)
  }
  if(kind==='cell'){
    const trigger=ctx.need(row,key+'/trigger','expansion').value
    ctx.need(row,key+'/source','expansion')
    if(trigger==='nature')for(const k of ['depends','minimum'])ctx.need(row,key+'/'+k,'expansion')
    ctx.rule(key+'/revision',1,'expansion-revision',[key+'/trigger'],'once per registered unit; no draw during transcription')
    row.tags.push('expansion')
  }
  const motive='life/'+id
  if(kind==='entity'&&ctx.entries(motive).length){
    if(role!=='resident')ctx.report(row,motive,'no-autonomous-role',['care'])
    for(const k of ['care','reserve','share'])ctx.need(row,motive+'/'+k,'care')
    row.tags.push('care')
    ctx.rule(motive+'/version','life/1','bounded-goals',[caps,...['care','share','reserve'].map(k=>motive+'/'+k)],
      'registered resident and all three declared weights; same opportunities')
  }
}
function relationsOf(ctx){
  const all=ctx.raw.filter(k=>k.startsWith('link/'))
  check(all.length<=192,'budget')
  for(const key of all){
    const [,kind,from,to]=key.split('/')
    const x=ctx.node('entity',from),y=ctx.node('entity',to)
    const edge={kind,from,to,x,y,key}
    // Explicit non-relations are NOT positive graph edges.
    if(ctx.value(key)===false){ctx.clear.push(key);continue}
    ctx.join(x,y)
    if(ctx.value(key)!==true){ctx.report(x,key,'conflict',['relation']);continue}
    if(!Object.hasOwn(relations,kind)){
      ctx.report(x,key,'descriptive-only',['instantiate-relation'])
      continue
    }
    if(from===to)ctx.report(x,key,'self-link',['relation'])
    ctx.edges.push(edge)
  }
  for(const k of ctx.raw.filter(p=>p.startsWith('preference/'))){
    const target=ctx.value(k),who=k.split('/')[1],x=ctx.node('entity',who)
    if(!target)continue
    const y=ctx.node('entity',target)
    // A preference alone creates neither position nor access. It has no
    // backward veto over a genuinely independent physical support.
    if(!ctx.info('entity/'+target+'/v/limit'))ctx.report(x,y.key+'/support','needs-evidence',['support'])
    ctx.report(x,y.key+'/access','needs-evidence',['access'])
    if(!ctx.info(y.key+'/identity'))ctx.missing(y.key+'/identity','unspecified-reference',[k])
  }
  for(const row of ctx.rows.values()){
    const {key,kind}=row
    if(kind==='cell')for(const part of ['source','depends']){
      const target=ctx.value(key+'/'+part)
      if(target)ctx.join(row,ctx.node('entity',target))
    }
    if(kind==='input')for(const path of ctx.entries(key)){
      const tail=path.slice(key.length+1),f=ctx.info(path)
      // A conflict can name several possible components. Quarantine each
      // referenced endpoint instead of silently omitting the dependency.
      if(!actKeys.has(tail)&&tail!=='unit')continue
      for(const id of new Set((f.support??[]).map(s=>s.value))){
        if(typeof id==='string')ctx.join(row,ctx.node(tail==='unit'?'cell':'entity',id))
      }
    }
  }
}
function authority(ctx){
  const tickets=new Map()
  for(const row of ctx.rows.values()){
    const path=row.key+'/v/ticket',n=ctx.value(path)
    if(n===null)continue
    if(!tickets.has(n))tickets.set(n,[])
    tickets.get(n).push(row)
  }
  for(const group of tickets.values())if(group.length>1){
    for(const row of group)ctx.report(row,row.key+'/v/ticket','duplicate-ticket',['stable-order'],
      {collidesWith:group.filter(o=>o!==row).map(o=>o.key+'/v/ticket')})
  }
  const pref=(kind,id)=>ctx.edges.filter(e=>e.kind===kind&&e.from===id)
  const lives=[...ctx.rows.values()].some(r=>r.tags.includes('care'))
  const ext=ctx.raw.filter(k=>k.startsWith('input/')&&k.endsWith('/kind'))
  for(const row of ctx.rows.values()){
    const {key,kind,id}=row
    if(kind==='input'){
      if(ctx.value('policy/interventions')===false)ctx.report(row,key,'forbidden-intervention',['attempt'],
        {claims:ctx.info('policy/interventions').claims})
      const denied=ctx.unknown.filter(c=>c.certainty==='restriction')
      if(denied.length)ctx.report(row,key,'unresolved-restriction',['attempt'],{claims:denied.map(c=>c.id)})
      if(ctx.value(key+'/at')<ctx.value('time/start')||ctx.value(key+'/at')>ctx.value('time/until'))
        ctx.report(row,key+'/at','outside-period',['attempt'])
      const actor=ctx.rows.get('entity/'+ctx.value(key+'/actor'))
      if(actor?.role!=='person')ctx.report(row,key+'/actor','not-external',['attempt'])
      continue
    }
    if(kind!=='entity'||!row.caps.length)continue
    const owns=pref('owner',id),owner=owns[0]?.to
    const publicAccess=ctx.value(key+'/ownership')==='public'
    if(owner&&publicAccess)ctx.report(row,key+'/ownership','conflict',['permission'])
    if(owns.some(e=>e.y.caps.indexOf('person')<0))ctx.report(row,owns[0].key,'unknown-principal',['permission'])
    for(const k of singular){
      const edges=pref(k,id)
      if(edges.length>1)for(const e of edges)ctx.report(row,e.key,'conflict',['singular-'+k])
    }
    for(const right of ['permit','controls','sight']){
      if(!pref(right,id).length)ctx.rule(key+'/absence/'+right,'no-positive-grant','closed-authorization',[key+'/caps'],
        'no new '+right+' edge without a licensed positive claim',{absence:'default',explicitNo:ctx.clear.filter(k=>k.startsWith('link/'+right+'/'+id+'/'))})
    }
    for(const e of pref('permit',id)){
      if(!owner||ctx.value('authority/'+id+'/'+e.to)!==owner)
        ctx.report(row,e.key,'unconfirmed-authority',['permit'])
    }
    if(!owner&&!publicAccess){
      const physical=row.caps.some(c=>['portable','surface','catcher','liquid','aggregate'].includes(c))
      const subjectOfAttempt=ext.some(k=>['item','on','to','tool'].some(f=>ctx.value(k.slice(0,-4)+'action/'+f)===id))
      const protection=lives&&row.caps.some(c=>['portable','surface'].includes(c))
      const restricted=physical&&(protection||subjectOfAttempt)
      if(physical)ctx.missing(key+'/ownership','unknown-ownership',[key+'/caps'])
      if(restricted)ctx.report(row,key+'/ownership','unknown-ownership',['take','lend','use','transfer'])
    }
    for(const k of row.role==='flow'?['inlet','outlet']:row.role==='connector'?['endA','endB']:
      row.role==='work'?['requires']:['station','resident','market','person'].includes(row.role)?['at']:[]){
      if(!pref(k,id).length){
        const p='required/'+k+'/'+id
        ctx.missing(p,'unresolved-endpoint',[key+'/caps'])
        ctx.report(row,p,'unresolved-endpoint',[row.role])
      }
    }
  }
}
module.exports={Index,describe,relationsOf,authority,allocate,names,sorted}
