'use strict'
const test=require('node:test'),a=require('node:assert/strict')
const {known,exportKnown,exact}=require('./known.cjs')
const {prepare}=require('./transcript.cjs')
const {compile,limits}=require('./program.cjs')
const {launch}=require('./launch.cjs')
const {gradeSlot,summary}=require('./grading.cjs')
function register(items){
  const pair=exportKnown(items)
  return prepare(pair.raw,pair.parts)
}
function run(w,seed){return [launch(compile(w.setup,seed)),launch(compile(w.setup,seed))]}
function at(plan,index=0){
  const w=plan.worlds[index],c=plan.criteria[index]
  const exec=run(w,17)
  return (criterion=c)=>gradeSlot(w,criterion,0,...exec)
}
test('S1 同组共读不算机械参与，负载、活动的物质传输、前一笔放置可追溯，单一延误不计新后果',()=>{
  const b=known()[0],ids=b.setup.entities.map(x=>x.id)
  const ref=id=>'entity/'+ids.indexOf(id)
  b.checks.push(exact('dry',{kind:'state',entity:'first',field:'water',at:1},1))
  const p=register([b]),judge=at(p)
  function candidate(claim,...components){
    const r=judge({...p.criteria[0],newEffects:[{claim,components}]})
    a.ok(r.verified)
    a.equal(r.counts.error,0)
    return r.candidates[0]
  }
  const active=candidate('dry',ref('first'),ref('dry-first'),'input/2')
  a.ok(active.traceable)
  a.deepEqual(active.events,[2,3,4,6])
  for(const pair of [['dry-second','wet-second'],['dry-first','wet-first'],['first','second']]){
    a.equal(candidate('dry',...pair.map(ref)).traceable,false)
  }
  const owner=b.setup.links.findIndex(l=>l.kind==='at'&&l.from==='owner')
  a.equal(candidate('seat',ref('owner'),'link/'+owner).traceable,false)
  a.equal(candidate('seat',ref('first'),ref('board')).traceable,true)
  const delay=candidate('delayed',ref('shift'),'link/'+b.setup.links.findIndex(l=>l.kind==='requires'))
  a.equal(delay.traceable,false)
  a.equal(delay.limitation,'delay-only')
})
test('木桥 · 实际展开来源和输入应能支持新路径。使用一方与地点不能被旁观者冒充',()=>{
  const b=known().at(-1)
  const ref=id=>'entity/'+b.setup.entities.findIndex(e=>e.id===id)
  b.checks.push(exact('uses',{kind:'link',relation:'uses',from:'walker',to:'seat',at:2},true))
  b.newEffects=[{claim:'road',components:['cell/0','input/0']},{claim:'uses',components:[ref('walker'),ref('seat')]}]
  const p=register([b]),judge=at(p),g=judge()
  a.equal(g.candidates.length,2)
  a.ok(g.candidates.every(c=>c.traceable))
  p.criteria[0].newEffects[1].components[0]=ref('visitor')
  a.equal(judge().candidates[1].traceable,false)
})
test('S5 全部待定不能进作者确认，重复初态及各个种子仅视为一个设置，所有原始局保留',()=>{
  const item=known()[1]
  item.newEffects=[{claim:'phase',components:['entity/2','entity/3']}]
  const same=structuredClone(item)
  same.id='repeat'
  same.setup=Object.fromEntries(Object.entries(same.setup).reverse())
  const p=register([item,same])
  const runs=p.worlds.map(w=>limits.seeds.map(seed=>run(w,seed)))
  const make=()=>summary(p,p.worlds.flatMap((w,i)=>runs[i].map((pair,j)=>gradeSlot(w,p.criteria[i],j,...pair))))
  const r=make()
  a.equal(r.counts.distinctSetups,1)
  a.equal(r.cases[1].duplicateOf,'S5')
  a.equal(r.counts.executed,6)
  a.equal(r.counts.verifiedExecutions,6)
  a.equal(r.gates.witnessedPrograms,1)
  a.ok(r.cases.every(e=>e.known))
  a.equal(r.gates.unmatchedPrograms,0)
  a.equal(r.awaitingAuthorReview,false)
  a.equal(r.gates.measurableCandidates,6)
  a.equal(r.transfer,'unproved')
  for(const c of p.criteria)c.checks.push({id:'gap',type:'gap',reason:'missing-law'})
  const g=make()
  a.equal(g.counts.cases.pending,2)
  a.equal(g.gates.measurableCandidates,0)
  a.equal(g.awaitingAuthorReview,false)
  a.equal(g.transfer,'unproved')
})
