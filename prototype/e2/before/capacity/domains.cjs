'use strict'
const {check}=require('../source/index.cjs')
const {codeOrder}=require('../source/terms.cjs')
const maxSamples=12,maxEnumeration=4096
// Domains must come from the original or a signed clarification. The engine
// does not invent bounds from qualitative adjectives, nor use questions.
function invalid(ctx,fields){
  const get=key=>Object.hasOwn(fields,key)?fields[key]:ctx.value(key)
  const bounds={care:[0,16],share:[0,16],reserve:[0,16],delay:[1,1e6],duration:[1,1e6],
    period:[1,1e6],capacity:[1,8],rate:[1,1e6],quality:[0,16],walk:[0,64],
    interest:[0,100],ticket:[1,1e6],distance:[1,64]}
  for(const [path,value] of Object.entries(fields)){
    const [type,id]=path.split('/'),key=path.split('/').at(-1),prefix=type+'/'+id+'/v/'
    const [lo,hi]=bounds[key]??[0,1e6]
    if(value<lo||value>hi)return [path,'adopted-range']
    if(['duration','period'].includes(key)&&get(prefix+'duration')>get(prefix+'period')&&get(prefix+'period')!==null)
      return [path,'duration-exceeds-period']
    if(['low','high'].includes(key)&&get(prefix+'high')!==null&&get(prefix+'low')>get(prefix+'high'))
      return [path,'inverted-interval']
    if(key==='cycles'){
      const role=ctx.value(type+'/'+id+'/role')
      const upper=ctx.info('life/'+id+'/version')?24:['resident','market'].includes(role)?128:1e6
      if(!value||value>upper)return [path,'cycle-range']
    }
    if(['water','units','solute'].includes(key)){
      const limit=get(type+'/'+id+'/limits/'+key)
      if(limit!==null&&get(prefix+key)>limit)return [path,'stock-above-limit']
    }
    if(key==='ticket'&&ctx.live.some(row=>row.id!==id&&get(row.key+'/v/ticket')===value))
      return [path,'duplicate-ticket']
  }
  return null
}
function distances(length){
  const choices=[]
  let lo=0,hi=length-1
  while(lo<=hi){choices.push(lo++);if(lo<=hi)choices.push(hi--)}
  return choices
}
function allocate(ctx,domains){
  check(domains.length<=16,'budget')
  const dims=[...domains].sort((a,b)=>codeOrder(a.path,b.path))
  const card=dims.reduce((n,d)=>n*BigInt(d.values.length),1n)
  const total=card>BigInt(Number.MAX_SAFE_INTEGER)?card.toString():Number(card)
  const skipped=[],eligible=[],selected=[]
  const plan={method:'boundary-pairwise/1',limit:maxSamples,enumeration:maxEnumeration,total,
    selected,excluded:skipped,uncovered:0,uncoveredSet:[],exhaustive:true}
  if(card>maxEnumeration){
    plan.exhaustive=false;plan.uncovered=total
    plan.uncoveredSet=[{reason:'enumeration-budget',count:total}]
    return plan
  }
  function build(index,values,rank){
    if(index<dims.length){
      const dim=dims[index],order=distances(dim.values.length)
      for(const n of order)build(index+1,{...values,[dim.path]:dim.values[n]},[...rank,order.indexOf(n)])
      return
    }
    const issue=invalid(ctx,values)
    if(issue){skipped.push({values,path:issue[0],reason:issue[1]});return}
    const terms=[],single=[]
    for(const [i,v] of rank.entries()){
      const key=i+'='+v
      single.push(key)
      for(let j=0;j<i;j++)terms.push(j+'='+rank[j]+'/'+key)
    }
    eligible.push({values,rank,terms,single,mass:rank.reduce((n,x)=>n+x,0),ordinal:eligible.length})
  }
  build(0,{},[])
  if(eligible.length<=maxSamples){
    selected.push(...eligible.map(x=>x.values))
    return plan
  }
  // Baseline first. Then alternate the edges of each field, prioritising
  // unused levels. Fill the remaining slots by previously unseen pairs.
  const singles=new Set(),pairs=new Set()
  while(selected.length<maxSamples){
    let best=-1,score=-Infinity
    for(const [i,c] of eligible.entries()){
      const missing=c.single.filter(x=>!singles.has(x)).length
      const gain=c.terms.filter(x=>!pairs.has(x)).length
      const rank=selected.length===0?-c.mass:missing?1e6-c.mass*100+missing:gain*1000-c.mass
      if(rank>score){score=rank;best=i}
    }
    const [item]=eligible.splice(best,1)
    selected.push(item.values)
    for(const k of item.single)singles.add(k)
    for(const k of item.terms)pairs.add(k)
  }
  plan.uncovered=eligible.length
  plan.uncoveredSet=eligible.map(i=>i.ordinal)
  plan.exhaustive=false
  return plan
}
module.exports={allocate,maxSamples,maxEnumeration}
