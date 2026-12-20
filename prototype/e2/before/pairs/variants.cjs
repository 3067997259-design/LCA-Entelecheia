'use strict'
// Registered data -> isolated copies. Neither questions nor observed outcomes
// are inputs to enumeration. This module never calls a simulation or loader.
const {createHash}=require('node:crypto')
const {requireValue:ok,plain,smallInt,asc,equal,stable,order,reference}=require('./stable.cjs')
const digest=x=>createHash('sha256').update(stable(x)).digest('hex')
const MAX_GRID=32768
const valueOrder=(a,b)=>typeof a==='number'&&typeof b==='number'?a-b:asc(stable(a),stable(b))
const only=(record,allowed)=>plain(record)&&Object.keys(record).every(k=>allowed.includes(k))
function legal(value,before){
  const valid=smallInt(value)||typeof value==='boolean'||
    typeof value==='string'&&value.length<=80||
    Array.isArray(value)&&value.length<=16&&value.every(x=>typeof x==='string'&&x.length<=40)
  ok(valid,'candidate-value')
  if(before!==null)ok(Array.isArray(before)===Array.isArray(value)&&typeof before===typeof value,'type')
}
function applyFields(setup,fields){
  ok(plain(fields)&&plain(setup),'assignments')
  const copy=structuredClone(setup)
  for(const [path,value] of Object.entries(fields)){
    const {owner,field}=reference(copy,path)
    legal(value,owner[field])
    owner[field]=structuredClone(value)
  }
  // A change in time cannot silently rewrite same-instant author ordering.
  // The execution admission check reports a nonmonotonic program as invalid.
  return copy
}
function dimension(setup,d){
  ok(only(d,['path','values','range'])&&Object.hasOwn(d,'values')!==Object.hasOwn(d,'range'),'domain')
  const {owner,field}=reference(setup,d.path)
  let values,priority=[],count
  if(Object.hasOwn(d,'values')){
    ok(Array.isArray(d.values)&&d.values.length<=MAX_GRID,'enumeration')
    values=d.values.map(order).sort(valueOrder)
    count=values.length
    ok(new Set(values.map(stable)).size===count,'duplicate-value')
  }else{
    ok(only(d.range,['min','max','step','thresholds']),'range')
    const {min,max,step=1,thresholds=[]}=d.range
    ok(smallInt(min)&&smallInt(max)&&min<=max&&smallInt(step)&&step>0&&
      (max-min)%step===0&&Array.isArray(thresholds)&&thresholds.length<=128,'grid')
    count=1+(max-min)/step
    const points=[min,max]
    for(const t of [...thresholds].sort((a,b)=>a-b)){
      ok(smallInt(t)&&t>=min&&t<=max&&(t-min)%step===0,'threshold')
      points.push(t,t-step,t+step)
    }
    priority=[...new Set(points.filter(x=>x>=min&&x<=max))]
    if(count<=MAX_GRID){
      const seen=new Set(priority)
      values=priority.concat(Array.from({length:count},(_,i)=>min+i*step).filter(v=>!seen.has(v)))
    }else values=priority
  }
  for(const v of values)legal(v,owner[field])
  const contains=d.range?v=>smallInt(v)&&v>=d.range.min&&v<=d.range.max&&
    (v-d.range.min)%(d.range.step??1)===0:v=>values.some(x=>equal(x,v))
  return {path:d.path,values,priority,count,contains}
}
function variants(setup,domains=[],options={}){
  ok(Array.isArray(domains)&&domains.length<=16&&only(options,['limit','exclusions']),'domains')
  const {limit=64,exclusions=[]}=options
  ok(smallInt(limit,MAX_GRID)&&Array.isArray(exclusions)&&exclusions.length<=256,'plan')
  const dims=domains.map(d=>dimension(setup,d)).sort((a,b)=>asc(a.path,b.path))
  const byPath=new Map(dims.map(d=>[d.path,d]))
  ok(byPath.size===dims.length,'duplicate-path')
  for(const rule of exclusions){
    ok(only(rule,['when','reason'])&&typeof rule.reason==='string'&&rule.reason.trim()&&
      plain(rule.when)&&Object.keys(rule.when).length,'constraint')
    for(const [path,v] of Object.entries(rule.when)){
      const d=byPath.get(path)
      ok(d&&d.contains(v),'unknown-constraint')
    }
  }
  const cases=[],excluded=[],uncovered=[],pending=[]
  const unknown=dims.filter(d=>!d.count).map(d=>d.path)
  const cardinality=dims.reduce((n,d)=>n*BigInt(d.count||1),1n)
  const total=cardinality<=BigInt(Number.MAX_SAFE_INTEGER)?Number(cardinality):cardinality.toString()
  const finish=()=>({total,cases,excluded,uncovered,pending,exhaustive:!uncovered.length&&!pending.length})
  let examined=Number(cardinality)
  if(cardinality>BigInt(MAX_GRID)){
    // Bounded rectangular subgrid. Start with registered threshold neighbours
    // and endpoints. A finite enumeration is sampled only when the product
    // itself exceeds the enumeration ceiling. Publish the raw, unexamined
    // remainder, as exclusions outside the sampled subgrid are not known.
    examined=1
    for(const d of dims){
      const xs=d.values
      if(!d.priority.length&&xs.length>2)d.values=[xs[0],xs.at(-1),...xs.slice(1,-1)]
      d.take=1
    }
    const target=Math.max(limit,Math.min(MAX_GRID,dims.reduce((n,d)=>n*(d.priority.length||Math.min(d.count,2)||1),1)))
    for(let changed=true;changed&&examined<target;){
      changed=false
      for(const d of dims){
        if(d.take>=d.values.length)continue
        const next=examined/d.take*(d.take+1)
        if(next>MAX_GRID)continue
        d.take++
        examined=next
        changed=true
      }
    }
    for(const d of dims)d.values=d.values.slice(0,d.take)
    const rest=cardinality-BigInt(examined)
    uncovered.push({reason:'enumeration-budget',
      count:rest<=BigInt(Number.MAX_SAFE_INTEGER)?Number(rest):rest.toString()})
  }
  const eligible=[]
  function visit(i,fields,ordinals){
    if(i<dims.length){
      const {path,values}=dims[i]
      if(!values.length)return visit(i+1,fields,ordinals)
      for(const [index,value] of values.entries())
        visit(i+1,{...fields,[path]:value},[...ordinals,index])
      return
    }
    const slot={key:digest({fields,unknown}),fields:structuredClone(fields)}
    const excludedBy=exclusions.filter(rule=>Object.entries(rule.when).every(([k,v])=>equal(v,fields[k]))).map(x=>x.reason)
    if(excludedBy.length)excluded.push({...slot,reasons:excludedBy.sort()})
    else if(unknown.length)pending.push({...slot,reason:'no-legal-range',paths:[...unknown]})
    else eligible.push({slot,rank:ordinals.reduce((s,n)=>s+n,0)})
  }
  visit(0,{},[])
  // The selection order is fixed before any call to run. Small grids are
  // exhaustive. For limited grids prioritize registered boundary probes.
  eligible.sort((a,b)=>a.rank-b.rank||asc(a.slot.key,b.slot.key))
  for(const {slot} of eligible){
    if(cases.length<limit)cases.push({...slot,setup:applyFields(setup,slot.fields)})
    else uncovered.push({...slot,reason:'execution-budget'})
  }
  ok(cases.length+excluded.length+pending.length+uncovered.filter(x=>x.key).length===examined,'lost-combinations')
  return finish()
}
module.exports={variants,applyFields}
