'use strict'
const fs=require('node:fs'),p=__dirname+'/../',{compile}=require(p+'compile.cjs'),{run}=require(p+'execute.cjs'),review=require(p+'review.cjs'),eq=require('node:util').isDeepStrictEqual
const hydro=fs.readFileSync(p+'public/hydro.txt','utf8'), wide=hydro.replace('s2在yard，可供工作、阅读，开放，可容纳1人','s2在yard，可供工作、阅读，开放，容量未明')+'试验假设s2的容量取1、2、3、4、5、6人。'

const crypto=require('node:crypto'),assert=require('node:assert/strict')
const digest=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex')
const activity=fs.readFileSync(p+'public/activity.txt','utf8')
function runOne(s,seed){
  const t=run(s,seed)
  review.verify(s,seed,t)
  return t
}
const method=[['hydro',hydro,'兴趣3点','兴趣4点'],['activity',activity,'护物意愿9点','护物意愿8点'],['activity',activity,'兴趣4点','兴趣5点']]
const probes=[]
for(const [name,source,from,to] of method){
  const a=compile(source),b=compile(source.replace(from,to))
  assert.equal(a.variants.length,b.variants.length)
  assert.equal(a.gaps.length+b.gaps.length,0)
  for(const [i,v] of a.variants.entries())for(const seed of [17,43,107]){
    const A=runOne(v.setup,seed),B=runOne(b.variants[i].setup,seed),result=review.compare(A,B)
    const docs=[A,B].map(t=>review.observe(t))
    const marks=Object.fromEntries(Object.entries(result.layers).filter(([k,v])=>v).map(([k,v])=>[k,v.at]))
    const net=Object.fromEntries(Object.entries(result.net).map(([k,v])=>[k,v.length]))
    probes.push({name,from,to,seed,key:v.key,changed:result.changed,marks,net,equal:eq(...docs),digest:docs.map(digest)})
  }
}
const suspect=[]
for(const id of ['r8','r10','z10']){
 const s=hydro.replaceAll('r8',id)+id+'在north停留。',c=compile(s)
 suspect.push({id,entities:c.variants.map(v=>v.setup?.entities.length??null),errors:c.gaps.map(g=>g.reason),yard:c.plan.find(p=>p.path==='entity/r1').status,north:c.plan.find(p=>p.path==='entity/'+id).status})
}
const signature=(s,id='r2')=>compile(s).variants.map(v=>[v.values['entity/'+id+'/v/duration'],v.values['entity/s2/v/capacity']].join('/')).sort()
const order={before:signature(wide),display:signature(wide+'r2又名晴汐。'),key:signature(wide.replaceAll('r2','z2'),'z2')}
const modules=['review.cjs','capacity/graph.cjs','capacity/domains.cjs','pairs/ledger.cjs','public/hydro.txt','public/activity.txt'].map(f=>[f,digest(fs.readFileSync(p+f,'utf8'))])
console.log(JSON.stringify({runtime:process.version,modules,probes,suspect,order},null,2))
assert.equal(probes.length,15)
for(const x of probes){
  assert.equal(x.equal,true)
  assert.equal(x.changed,false)
  assert.ok(Object.values(x.net).every(count=>count===0))
}
for(const x of suspect){
  assert.equal(x.yard,'eligible')
  assert.ok(x.entities.every(count=>count===11))
  assert.notEqual(x.north,'eligible')
}
assert.deepEqual(order.before,order.display)
