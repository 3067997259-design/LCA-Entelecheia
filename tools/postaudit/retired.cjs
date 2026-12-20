'use strict'
// Observed only against the public E1.3-4 material; no launch, network or state file.
const p='../../prototype/e13/people/'
const {Study}=require(p+'study.cjs'),{Conduct}=require(p+'person.cjs')
const {turn,physical}=require(p+'fixture.cjs')
const {digest}=require(p+'foundation.cjs')
const {readFileSync}=require('node:fs')
const {isDeepStrictEqual}=require('node:util')
const summary=c=>{
  const {independent,asked,counter,status}=c.summary()
  return {independent,asked,counter,status}
}
const empty={independent:0,asked:0,counter:0,status:'insufficient'}
const valid={independent:2,asked:2,counter:0,status:'tentative'}
async function run(){
  const fresh=new Conduct(),active=new Conduct(), retained=[],inputs=[],ids=[]
  for(const [i,id] of ['obj-2','obj-6'].entries()){
    const s=new Study({arm:'11'})
    await turn(s,physical({op:'ask',ids:[id]}))
    const before=s.snapshot()
    retained.push(before)
    ids.push(active.observe(i+1,before))
    s.retireAction(1)
    const retired=s.snapshot()
    const reloaded=Study.restore(JSON.parse(JSON.stringify(retired)))
    const view=reloaded.begin().input
    const newSource=fresh.observe(i+1,reloaded.snapshot())
    inputs.push({id,retired:retired.retired,inM2:view.actionMemory?.length??0,recent:view.experience.recent,
      samePhysical:isDeepStrictEqual(before.shop,retired.shop),freshSource:newSource??null})
  }
  const out=[]
  function sample(id,expected,actual){out.push({id,expected,actual,ok:isDeepStrictEqual(actual,expected)})}
  sample('unwithdrawn-control',valid,summary(active))
  sample('retired-before-assessment',empty,summary(fresh))
  for(const [i,snapshot] of retained.entries()){
    const s=Study.restore(snapshot)
    s.retireAction(1)
    active.observe(i+1,s.snapshot())
  }
  sample('reassess-after-withdrawal',empty,summary(active))
  let retell=true
  try{active.retell(ids[0])}catch{retell=false}
  sample('retell-after-withdrawal',false,retell)
  for(const [i,snapshot] of retained.entries())try{active.observe(i+1,snapshot)}catch{}
  sample('stale-old-prefix',empty,summary(active))
  const hashes=Object.fromEntries(['study.cjs','person.cjs'].map(file=>[
    file,digest(readFileSync(require.resolve(p+file)))]))
  console.log(JSON.stringify({runtime:process.version,hashes,inputs,out},null,2))
}
run().catch(e=>{console.error(e);process.exitCode=1})
