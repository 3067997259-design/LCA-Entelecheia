'use strict'
// Public, structural calibration registration. No simulation and no access to
// output, candidate scoring, blind material or another participant's notes.
const {createHash}=require('node:crypto')
const {stable,equal,asc,requireValue:ok,reference}=require('./stable.cjs')
const {variants,applyFields}=require('./variants.cjs')
const {setup,known}=require('../../blind/known.cjs')
const plan=require('./plan.json')
const hydro=require('../../growth/registry/hydrology.json')
const contest=require('../../growth/registry/scarcity.json')
const a1=require('../../../../evidence/e22-extension/A/v1/hydro.json')
const sha=x=>createHash('sha256').update(x).digest('hex')
const digest=x=>sha(stable(x))
function addresses(s){
  const rows=[['time/start',s.start],['time/until',s.until]]
  for(const e of s.entities){
    const prefix='entity/'+e.id+'/'
    rows.push([prefix+'caps',e.caps])
    for(const name of ['v','limits'])for(const [k,v] of Object.entries(e[name]??{}))rows.push([prefix+name+'/'+k,v])
    ok(Object.keys(e).every(k=>['id','caps','v','limits'].includes(k)),'entity-schema')
  }
  for(const link of s.links){
    ok(Object.keys(link).length===3,'link-schema')
    rows.push([['link',link.kind,link.from,link.to].join('/'),true])
  }
  for(const row of s.inputs){
    const prefix='input/'+row.id+'/'
    for(const [k,v] of Object.entries(row)){
      if(k==='action')for(const [prop,value] of Object.entries(v))rows.push([prefix+'action/'+prop,value])
      else if(k!=='id')rows.push([prefix+k,v])
    }
  }
  // No expansion unit or life pack is in the preregistered structural set.
  ok(!s.cells.length&&!s.life,'unsupported-unit')
  const table=Object.fromEntries(rows.sort(([a],[b])=>asc(a,b)))
  ok(rows.length===Object.keys(table).length,'field-collision')
  return table
}
function sourceFields(family,source){
  const paths=addresses(source),proofs=[]
  for(const d of family.domain)if(d.origin==='review-only')paths[d.path]=family.baseline[d.path]
  const lookup=new Map(a1.fields.map(field=>[field.path,field]))
  const roles={place:['place'],resident:['person','routine'],station:['station'],flow:['flow'],material:['material']}
  for(const [path,value] of Object.entries(paths)){
    const domain=family.domain.find(d=>d.path===path)
    let basis='public-structure',claimPaths=[]
    if(family.id==='duration'){
      const translated=path.endsWith('/caps')
      const field=lookup.get(path.replace(/\/caps$/,'/role'))
      // A1 specifies a station by what it offers. There is no direct
      // statement of "caps" or even "role" for service-providing entities.
      const serviceRole=translated&&!field
      const origin=serviceRole?lookup.get(path.replace(/\/caps$/,'/v/services')):field
      ok(origin,'missing-A1-'+path)
      claimPaths=origin.claims
      if(domain){
        ok(origin.source==='candidate'&&origin.value===null&&equal(origin.domain,domain.values),'assumption-mislabeled')
        ok(a1.domains.some(x=>x.path===path&&equal(x.values,domain.values)&&x.unit==='ticks'),'domain-mismatch')
      }else{
        const expected=serviceRole?roles.station:translated?roles[origin.value]:origin.value
        if(serviceRole)ok(Array.isArray(origin.value)&&origin.value.length,'missing-service')
        ok(origin.source==='explicit'&&equal(expected,value),'A1-mismatch-'+path)
        basis=serviceRole?'service-expansion':translated?'role-expansion':'A1-explicit'
      }
    }
    proofs.push(domain?{path,source:domain.origin,claimPaths,domain:domain.values}:
      {path,source:basis,claimPaths,value})
  }
  const controls=[]
  if(family.id==='duration'){
    for(const [path,value] of [['control/remove',family.cut],['policy/interventions',source.inputs.length>0]]){
      const record=lookup.get(path)
      ok(record?.source==='explicit'&&record.value===value,'A1-control')
      controls.push({path,value,claimPaths:record.claims})
    }
    const allClaims=new Set([...proofs,...controls].flatMap(x=>x.claimPaths))
    ok(a1.fields.every(f=>f.claims.every(c=>allClaims.has(c))),'unused-A1-claim')
  }
  const counts={}
  for(const x of proofs)counts[x.source]=(counts[x.source]??0)+1
  return {fields:proofs,total:proofs.length,counts,controls}
}
function remove(s,id){
  ok(s.entities.some(e=>e.id===id)&&s.inputs.length===0,'remove-target')
  return {...structuredClone(s),entities:s.entities.filter(e=>e.id!==id),links:s.links.filter(l=>l.from!==id&&l.to!==id)}
}
function withLabel(s,display){
  const copy=structuredClone(s)
  copy.entities.find(e=>e.id==='r2').label=display
  const stripped=setup(copy,copy.until,copy.inputs)
  ok(equal(stripped,s),'alias-leak')
  return stripped
}
function diffFields(source,altered){
  const a=addresses(source),b=addresses(altered)
  const keys=[...new Set([...Object.keys(a),...Object.keys(b)])].sort()
  return keys.flatMap(path=>equal(a[path],b[path])?[]:[{path,
    before:Object.hasOwn(a,path)?{value:a[path]}:{absent:true},
    after:Object.hasOwn(b,path)?{value:b[path]}:{absent:true}}])
}
function register(){
  const publicInputs=new Map(known().map(x=>[x.id,x.setup]))
  const setups={},studies=[],trials=[],slots=[]
  const keep=s=>{
    const id=digest(s)
    if(Object.hasOwn(setups,id))ok(equal(s,setups[id]),'setup-collision')
    else setups[id]=structuredClone(s)
    return id
  }
  const phases={free:[],sameCause:[],acrossValues:[]}
  for(const family of plan.families){
    const source=family.source==='H01'?publicInputs.get(family.source):
      setup(family.source==='hydrology'?hydro:contest,family.until)
    const {id,domain,baseline}=family
    ok(source&&source.until===family.until,'structure')
    const fields=sourceFields(family,source)
    const labels=domain.filter(d=>d.origin==='review-only')
    ok(!labels.length||domain.length===1&&labels.length===1,'alias-domain')
    const selected=labels.length?{total:labels[0].values.length,exhaustive:true,excluded:[],pending:[],uncovered:[],
      cases:labels[0].values.map(v=>({setup:withLabel(source,v),fields:{[labels[0].path]:v}}))}:
      variants(source,domain.map(({path,values})=>({path,values})),{limit:64,exclusions:family.excluded})
    const {cases,...grid}=selected
    ok(grid.exhaustive&&!grid.excluded.length&&grid.total===cases.length,'incomplete-design')
    ok(cases.some(c=>equal(c.fields,baseline)),'baseline-missing')
    const control=family.cut==='H05'?publicInputs.get('H05'):remove(source,family.cut)
    const change=diffFields(source,control)
    studies.push({family:id,fields,change,grid,sourceDigest:digest(source),cutDigest:digest(control)})
    for(const c of cases){
      const altered=labels.length?withLabel(control,c.fields[labels[0].path]):applyFields(control,c.fields)
      ok(equal(diffFields(c.setup,altered),change),'unrelated-change')
      if(!labels.length)for(const [path,v] of Object.entries(c.fields)){
        for(const side of [c.setup,altered]){
          const {owner,field}=reference(side,path)
          ok(equal(owner[field],v),'different-assumption')
        }
      }
      const source=keep(c.setup),intervention=keep(altered)
      for(const seed of plan.seed){
        const condition={family:id,fields:c.fields,seed}
        const key=digest(condition),anchor=digest({family:id,fields:baseline,seed})
        const trial={key,...condition,source,intervention,anchor,slots:{}}
        for(const [arm,[program,supplier]] of Object.entries(plan.arms)){
          const anchored=supplier?.startsWith('baseline/')
          if(anchored&&key===anchor)continue
          const forced=supplier?digest({key:anchored?anchor:key,arm:supplier.split('/').at(-1)}):null
          const slot=digest({key,arm})
          trial.slots[arm]=slot
          const phase=anchored?'acrossValues':supplier?'sameCause':'free'
          phases[phase].push({slot,key,arm,setup:trial[program],seed,forced})
        }
        trials.push(trial)
      }
    }
  }
  for(const group of Object.values(phases))slots.push(...group.sort((a,b)=>asc(a.slot,b.slot)))
  const seen=new Set()
  for(const s of slots){
    ok(!seen.has(s.slot)&&(!s.forced||seen.has(s.forced)),'order')
    seen.add(s.slot)
  }
  const n=plan.execution
  ok(slots.length===n.slots&&trials.length===n.pairedAssignments,'slot-count')
  const budgets={allArms:slots.length,perPhase:Object.fromEntries(Object.entries(phases).map(([k,a])=>[k,a.length])),
    allAssignments:trials.length,uniqueInputBooks:Object.keys(setups).length,
    freeUnique:new Set(phases.free.map(s=>s.setup+':'+s.seed)).size,
    events:slots.length*n.maxEvents,opportunities:slots.length*n.maxOpportunities,
    bytesIn:slots.length*n.inputBytes,bytesOut:slots.length*n.outputBytes,
    totalWorkerMs:slots.length*n.maxMs,retries:n.retries,coldReplays:n.verificationReplays}
  return {version:plan.version,plan:digest(plan),budgets,studies,setups,trials:trials.sort((a,b)=>asc(a.key,b.key)),slots}
}
module.exports={register,plan,digest,sha,addresses}
