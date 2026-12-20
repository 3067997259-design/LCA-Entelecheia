'use strict'
// A pure post-run estimator. Call once per question, intervention and path.
// A comparison is a witnessed Boolean flip, not a probability or an assertion
// of direct causation. Dependency evidence must come from the actual traces.
const {requireValue:ok,plain,smallInt,equal,asc,order,stable}=require('./stable.cjs')
const states=['ok','pending','error','budget','interrupted','uncovered']
const empty=()=>({different:0,comparable:0,unknown:0,total:0})
function names(xs){
  ok(Array.isArray(xs)&&xs.every(x=>typeof x==='string'&&x.length>0&&x.length<=200&&
    !Object.hasOwn(Object.prototype,x))&&new Set(xs).size===xs.length,'keys')
  return [...xs].sort()
}
function antichain(table){
  const kept=[]
  for(const item of [...table.values()].sort((a,b)=>a.fields.length-b.fields.length||asc(stable(a.fields),stable(b.fields)))){
    if(!kept.some(x=>x.fields.every(path=>item.fields.includes(path))))kept.push(item)
  }
  return kept
}
function evaluate(rows,paths,name,baseline){
  const trials=new Map()
  let tested=0
  const statuses={}
  for(const row of rows){
    const answer=row.checks?.[name]
    if(row.status==='ok')ok(answer==null||typeof answer==='boolean','predicate')
    const known=row.status==='ok'&&typeof answer==='boolean'
    const code=known?'ok':row.status==='ok'?'pending':row.status
    statuses[code]=(statuses[code]??0)+1
    if(known)tested++
    const key=stable([row.seed,row.fields])
    const point=trials.get(key)??{seed:row.seed,fields:row.fields,values:new Set(),runs:0}
    point.values.add(known?answer:null)
    point.runs++
    trials.set(key,point)
  }
  let conflicts=0
  const points=[...trials.entries()].sort(([k],[l])=>asc(k,l)).map(([,p])=>{
    if(p.values.has(true)&&p.values.has(false))conflicts++
    return {seed:p.seed,fields:p.fields,value:p.values.size===1?[...p.values][0]:null}
  })
  const byKey=new Map(points.map(p=>[stable([p.seed,p.fields]),p]))
  const within=empty(),between=empty()
  const minimal=new Map(),anchored=new Map(),joint=new Map()
  let crossSeed=null
  const pointAt=(seed,fields)=>byKey.get(stable([seed,fields]))
  function compare(a,b,record){
    record.total++
    if(a.value===null||b.value===null){record.unknown++;return false}
    record.comparable++
    if(a.value===b.value)return false
    record.different++
    return true
  }
  function add(table,changed,a,b,extra={}){
    const id=stable(changed)
    if(!table.has(id))table.set(id,{fields:changed,witness:[a,b],...extra})
  }
  for(const [index,p] of points.entries())for(let j=index+1;j<points.length;j++){
    const q=points[j]
    if(p.seed!==q.seed){
      if(equal(p.fields,q.fields)&&compare(p,q,between)&&crossSeed===null)crossSeed=[p,q]
      continue
    }
    if(!compare(p,q,within))continue
    const changed=paths.filter(k=>!equal(p.fields[k],q.fields[k]))
    ok(changed.length,'comparison-scope')
    add(minimal,changed,p,q)
  }
  // Joint means every strict subset of the changed fields was also tried
  // from the *same* reference, with unchanged result at the same seed.
  if(baseline)for(const q of points){
    const p=pointAt(q.seed,baseline)
    if(!p||q.value===null||p.value===null||p.value===q.value)continue
    const changed=paths.filter(k=>!equal(p.fields[k],q.fields[k]))
    add(anchored,changed,p,q)
    if(changed.length<2||changed.length>16||2**changed.length>points.length)continue
    const corners=[]
    for(let mask=1;mask<2**changed.length-1;mask++){
      const values={...p.fields}
      for(const [i,k] of changed.entries())if(mask&(1<<i))values[k]=q.fields[k]
      const step=pointAt(q.seed,values)
      if(!step||step.value!==p.value)break
      corners.push(step)
    }
    if(corners.length===2**changed.length-2)add(joint,changed,p,q,{corners})
  }
  const seedDifference=between.different>0,conditional=within.different>0
  const seen=conditional?(seedDifference?'mixed':'conditional'):seedDifference?'seed':'stable'
  const incomplete=tested<rows.length||!!conflicts||!within.comparable&&!between.comparable
  const perSeed=[...new Set(points.map(p=>p.seed))].sort((a,b)=>a-b).map(seed=>{
    const part=points.filter(p=>p.seed===seed)
    const yes=part.filter(p=>p.value===true),no=part.filter(p=>p.value===false)
    return {seed,yes:yes.length,no:no.length,unknown:part.length-yes.length-no.length,
      flip:yes.length>0&&no.length>0}
  })
  return {tested,unknown:rows.length-tested,statuses,conflicts,distinct:points.length,
    classification:incomplete?'undetermined':seen,conditional,seedDifference,within,between,perSeed,
    minimal:antichain(minimal),fromBaseline:antichain(anchored),joint:antichain(joint),seedWitness:crossSeed}
}
function sensitivity(rows,options={}){
  ok(Array.isArray(rows)&&rows.length<=2048&&plain(options)&&
    Object.keys(options).every(k=>['fields','checks','baseline','expected'].includes(k)),'analysis')
  const statuses=Object.fromEntries(states.map(k=>[k,0]))
  const input=rows.map(row=>{
    ok(plain(row)&&smallInt(row.seed)&&states.includes(row.status),'row')
    statuses[row.status]++
    const fields=row.fields??row.values
    ok(plain(fields)&&!(row.fields&&row.values&&!equal(row.fields,row.values)),'field-values')
    ok(row.checks==null||plain(row.checks),'checks')
    return {fields:order(fields),seed:row.seed,status:row.status,checks:row.checks}
  })
  if(options.expected!==undefined){
    ok(Array.isArray(options.expected)&&options.expected.length<=2048,'register')
    const declared=new Map()
    for(const item of options.expected){
      ok(plain(item)&&smallInt(item.seed)&&plain(item.fields??item.values),'register-point')
      const fields=order(item.fields??item.values),id=stable([item.seed,fields])
      ok(!declared.has(id),'repeated-registration')
      declared.set(id,{seed:item.seed,fields,status:'uncovered'})
    }
    const seen=new Set()
    for(const x of input){
      const id=stable([x.seed,x.fields])
      ok(declared.has(id),'unregistered-slot')
      seen.add(id)
    }
    for(const [id,item] of declared)if(!seen.has(id)){
      input.push(item)
      statuses.uncovered++
    }
    ok(input.length<=2048,'analysis-size')
  }
  const namesOf=selector=>[...new Set(input.flatMap(x=>Object.keys(selector(x)??{})))]
  const paths=names(options.fields??namesOf(x=>x.fields))
  const checks=names(options.checks??namesOf(x=>x.checks))
  ok(paths.length<=128&&checks.length>0&&checks.length<=128,'analysis-size')
  const baseline=options.baseline==null?null:order(options.baseline)
  ok(!baseline||plain(baseline)&&equal(Object.keys(baseline).sort(),paths),'baseline')
  for(const row of input)ok(equal(Object.keys(row.fields).sort(),paths),'missing-field')
  const results=Object.fromEntries(checks.map(k=>[k,evaluate(input,paths,k,baseline)]))
  return {total:input.length,statuses,fields:paths,checks,results,
    affectedChecks:checks.filter(k=>results[k].conditional),
    seedChecks:checks.filter(k=>results[k].seedDifference),
    undetermined:checks.filter(k=>results[k].classification==='undetermined')}
}
module.exports={sensitivity}
