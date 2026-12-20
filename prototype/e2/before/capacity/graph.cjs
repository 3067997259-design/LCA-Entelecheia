'use strict'
const {Index,describe,relationsOf,authority,allocate,names,sorted}=require('./prepare.cjs')
const {verifyGraph,check}=require('../source/index.cjs')
const {codeOrder}=require('../source/terms.cjs')
const {materialize}=require('./materialize.cjs')
function mentioned(text,id){
  // A Latin key has lexical boundaries even when embedded in Chinese
  // prose. Do not quarantine r1 on a reference to r10 or a longer key.
  if(/^[A-Za-z][A-Za-z0-9_-]*$/.test(id))
    return new RegExp('(?:^|[^A-Za-z0-9_-])'+id+'(?![A-Za-z0-9_-])','u').test(text)
  return text.includes(id)
}
function groups(ctx){
  const seen=new Set(),list=[]
  for(const row of ctx.rows.values()){
    if(seen.has(row.key))continue
    const frontier=new Set([row.key]),rows=[]
    for(const key of frontier){
      const node=ctx.rows.get(key)
      rows.push(node);seen.add(key)
      for(const neighbor of node.neighbors)frontier.add(neighbor)
    }
    const issues=sorted(rows.flatMap(n=>n.errors))
    // If one participant cannot yet be instantiated, dropping just this
    // participant could free a scarce resource. Suspend its dependency closure.
    for(const r of rows){
      r.hold=issues.length>0
      if(r.hold&&!r.errors.length)r.deferredBy=issues
    }
    list.push({members:sorted(frontier),issues})
  }
  return list
}
function checkComponents(ctx,ledger){
  // Disconnected components may still share a registry ticket. Those
  // conflicts have already been checked over the entire submitted book.
  if(ctx.rootErrors.length)return
  const issues=groups(ctx)
  for(const {members,issues:blocked} of issues){
    if(blocked.length)continue
    const nodes=members.map(k=>ctx.rows.get(k))
    if(!nodes.some(r=>r.kind==='entity'&&r.caps.length))continue
    const keys=new Set(members)
    if(ledger.domains.some(d=>keys.has(d.path.split('/').slice(0,2).join('/').replace(/^life\//,'entity/'))))continue
    const local=Object.create(ctx)
    local.live=nodes.filter(r=>r.alias)
    local.links=ctx.edges.filter(e=>keys.has(e.x.key)&&keys.has(e.y.key))
    const {reason}=materialize(local,{})
    if(!reason?.startsWith('preflight/'))continue
    const issue=reason.slice(10)
    const associated=local.links.filter(e=>{
      if(issue==='unlicensed-containment')return e.kind==='inside'&&[e.x,e.y].some(r=>r.caps.includes('person'))
      if(['cycle','multiple-location','unsupported','support','inconsistent-location'].includes(issue))
        return ['on','inside','held','fixed','at'].includes(e.kind)&&e.x.caps.includes('portable')
      if(['path','exposure','bypass','phase'].includes(issue))return ['inlet','outlet','bypass'].includes(e.kind)
      return false
    })
    if(associated.length){
      for(const e of associated)ctx.report(e.x,e.key,reason,['physical-compatibility'],{component:members})
    }else ctx.report(nodes[0],nodes[0].key,reason,['admission'],{component:members})
  }
}
function basicPlan(ledger){
  const ctx=new Index(ledger)
  for(const type of ['entity','cell','input','life'])
    for(const id of names(ctx.raw,type))ctx.node(type==='life'?'entity':type,id)
  check(ctx.rows.size<=256,'budget')
  for(const k of ['start','until'])ctx.need(null,'time/'+k,'clock')
  const start=ctx.value('time/start'),until=ctx.value('time/until')
  if(start!==null&&until!==null&&(start>1e8||until<start||until-start>256))ctx.report(null,'time','horizon',['clock'])
  relationsOf(ctx)
  check(ctx.rows.size<=256,'budget')
  for(const row of ctx.rows.values())describe(ctx,row)
  authority(ctx)
  for(const q of ctx.unknown){
    // No unsupported remainder is parsed by guessing a verb or a role.
    // If it names an active subject, quarantine that component as well.
    for(const row of ctx.rows.values())if(mentioned(q.quote,row.id))ctx.report(row,'claim/'+q.id,'unsupported-clause',['ambiguous-scope'])
    if(q.possibleScope&&ctx.rows.has(q.possibleScope))
      ctx.report(ctx.rows.get(q.possibleScope),'claim/'+q.id,'unresolved-context',['dependent-component'],
        {claims:[q.id],possibleScope:q.possibleScope})
    if(q.certainty!=='restriction'&&!q.deferredPaths&&q.quote.startsWith('干预'))ctx.report(null,'claim/'+q.id,'unresolved-intervention',['timeline'])
  }
  ctx.rule('rule/order','stable-code-unit-before-delete','order',[],
    'original keys in UTF-16 order; times ascending then intervention key; never display name or question; tickets separately explicit')
  for(const [kind,group] of [['entity','entities'],['cell','units'],['input','inputs']])allocate(ctx,kind,group)
  for(const [k,label] of Object.entries({entities:'registered identities',links:'authorized positive links',
    cells:'predeclared expansion units',inputs:'explicit permitted attempts'})){
    ctx.rule('rule/empty/'+k,[],'empty-program-section',k==='inputs'&&ctx.info('policy/interventions')?['policy/interventions']:[],
      'no eligible '+label+' in this projection',{unit:'empty'})
  }
  ctx.rule('rule/policy','daily-2','consequence-limit',[],'offline/2.2, L2 upper bound, no real delivery or ambient agency')
  ctx.rule('rule/horizon',256,'budget',[],'ticks per first letter')
  ctx.rule('rule/seeds',[17,43,107],'seed-order',[],'public fixed ordering before any source is processed',{unit:'seed-list'})
  const controls=ctx.value('control/remove')
  if(controls){
    const subject=ctx.rows.get('entity/'+controls)
    const dependent=[...ctx.rows.values()].some(r=>['cell','input'].includes(r.kind)&&r.neighbors.has(subject?.key))
    const downstream=ctx.edges.some(e=>e.y===subject)
    if(subject?.role==='flow'&&!dependent&&!downstream&&ctx.edges.every(e=>e.x!==subject||['inlet','outlet','bypass'].includes(e.kind)))
      ctx.remove=subject
    else ctx.gaps.push({path:'control/remove',reason:'unsafe-delete',blocks:['paired-control'],when:'independent-process-without-references',claims:ctx.info('control/remove').claims})
  }
  checkComponents(ctx,ledger)
  ctx.groups=groups(ctx)
  const ordered=[...ctx.rows.values()].sort((a,b)=>codeOrder(a.key,b.key))
  for(const row of ordered){
    const status=row.errors.length?(row.errors.some(k=>ctx.gaps.some(g=>g.path===k&&g.reason==='conflict'))?'conflict':
      row.errors.some(k=>ctx.gaps.some(g=>g.path===k&&g.reason==='missing-law'))?'missing-law':'pending'):
      row.hold||ctx.rootErrors.length?'pending':row.kind==='cell'?(ctx.value(row.key+'/trigger')==='action'?'survey-required':'natural-trigger-required'):'eligible'
    ctx.plan.push({path:row.key,alias:row.alias??null,role:row.role??row.kind,capabilities:[...row.caps,...row.tags],
      scope:row.kind==='cell'?'registered-not-instantiated':'opening',status,evidence:sorted([...row.identity,...row.fields,...row.explanations]),
      errors:row.errors,blockedBy:[...ctx.rootErrors,...(row.deferredBy??[])]})
  }
  ctx.live=ordered.filter(r=>!r.hold&&r.alias&&!ctx.rootErrors.length)
  ctx.kept=new Set(ctx.live.map(r=>r.key))
  ctx.links=ctx.edges.filter(e=>ctx.kept.has(e.x.key)&&ctx.kept.has(e.y.key)).sort((a,b)=>
    codeOrder(a.kind,b.kind)||codeOrder(a.x.alias,b.x.alias)||codeOrder(a.y.alias,b.y.alias))
  ctx.fields=[...ctx.byPath.values()].sort((a,b)=>codeOrder(a.path,b.path))
  verifyGraph(ctx.fields)
  return ctx
}
module.exports={basicPlan}
