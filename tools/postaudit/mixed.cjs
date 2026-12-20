'use strict'
const assert=require('node:assert/strict')
const root='../../prototype/e13/people/'
const {Study}=require(root+'study.cjs'),{Conduct}=require(root+'person.cjs')
const {turn,physical}=require(root+'fixture.cjs')
async function check(arm) {
  const first=new Study({arm}),second=new Study({arm}),third=new Study({arm,config:{sill:4}})
  await turn(first,physical({op:'ask',ids:['obj-2']}))
  await turn(second,physical({op:'ask',ids:['obj-6']}))
  await turn(third,physical({op:'open',item:'obj-4'}))
  await turn(third,physical({op:'place',item:'obj-4',on:'obj-3'}))
  const c=new Conduct()
  const active=first.snapshot(),old=second.snapshot(),counter=third.snapshot()
  const ids=[active,old,counter].map((x,i)=>c.observe(i+1,x))
  for(const id of ids)c.retell(id)
  const trim=({independent,asked,counter,status,history})=>[independent,asked,counter,status,history.length]
  const before=trim(c.summary())
  assert.deepEqual(before,[3,2,1,'mixed',6])
  second.retireAction(1)
  assert.equal(c.observe(2,second.snapshot()),null)
  const after=trim(c.summary())
  assert.deepEqual(after,[2,1,1,'insufficient',4])
  const cp=c.checkpoint()
  const fresh=Conduct.restore(JSON.parse(JSON.stringify(cp.data)),cp.head)
  assert.equal(fresh.observe(4,old),null)
  assert.throws(()=>fresh.retell(ids[1]),/origin/)
  assert.deepEqual(fresh.summary(),c.summary())
  for(const i of [0,2])fresh.retell(ids[i])
  const recovered=trim(fresh.summary())
  assert.deepEqual(recovered,[2,1,1,'insufficient',6])
  assert.equal(fresh.summary().history.some(x=>x.source===ids[1]),false)
  assert.deepEqual(old.shop,second.snapshot().shop)
  return {arm,before,after,recovered,expiredSource:'excluded',unaffectedSources:2}
}
;(async()=>{
  const out=[]
  for (const arm of ['00','10','01','11'])out.push(await check(arm))
  console.log(JSON.stringify({runtime:process.version,fields:['independent','asked','counter','status','historyLength'],out},null,2))
})().catch(e=>{console.error(e);process.exitCode=1})
