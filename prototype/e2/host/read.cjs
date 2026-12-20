'use strict'
// J1 synthetic harness. Build histories once, issue read-only, actor-bound
// projections. Test names, truth tables and the backing stores do not cross V.
const {demand,copy,hash}=require('../kernel/store.cjs')
const {runSpring}=require('../reference/run.cjs')
const {start,input,resume}=require('../../e13/people/fixture.cjs')
const {World}=require('../engine.cjs')
const {support}=require('../content/paper.cjs')
const {C1}=require('../../../contracts/v1/synthetic.json')
const itemMap={'obj-2':'stand','obj-6':'board','obj-4':'first','obj-5':'second','obj-3':'sill'}
const spring={H01:{},H05:{draft:true},unread:{read:false}}
const stages=['C1','C2','C3','C4']
const times=[780,790,792,794,796,800,805,810]

// Independent port of the *inputs*, not the E1 shop output or a policy.
function bench(allow){
  const b=support({licensed:false})
  for(const e of b.entities)if(e.caps.includes('articulated'))e.v.opened=false
  const w=new World(b)
  const verdicts=[]
  const act=(actor,action)=>{
    const r=w.do(actor,action,'a-'+(w.head+1))
    verdicts.push(r.code)
  }
  for(const a of C1.actions){
    if(a.op==='ask'){
      for(const k of a.ids)act('artist',{op:'borrow',item:itemMap[k]})
      for(const k of a.ids)act('owner',{op:'answer',item:itemMap[k],to:'artist',allow})
    }else{
      const op={op:a.op,item:itemMap[a.item]}
      if(a.on)op.on=itemMap[a.on]
      if(a.op==='open')op.value=true
      act('artist',op)
    }
  }
  return {w,verdicts}
}
function springView(w,subject,at){
  return {subject,observations:w.view(subject,at).observations.map(o=>{
    if(o.mode==='heard')return {at:o.at,phase:'read',mode:'heard',topic:o.topic,ref:'s1',precision:'minute'}
    const collected=o.topic==='collected'
    return {at:o.at,phase:collected?'collect':'observe',mode:o.mode,topic:o.topic,
      ref:collected?'item1':subject==='q'?'o1':'o2',precision:'minute'}
  }),options:[],rules:'ordinary-1'}
}
async function shopViews(allow){
  const {w,verdicts}=bench(allow)
  const study=await start({arm:'11',config:{policy:allow?'lend':'refuse'}})
  const frames=new Map()
  const capture=stage=>{
    const wet=['first','second'].map(id=>w.entity(id).v.water)
    const before=study.summary()
    demand(String(wet)===String(before.wet)&&before.debt===w.links('permit').length,'port-divergence')
    if(stage==='C4')demand(w.entity('shift').v.work===before.work,'delay')
    for(const peer of ['t','w']){
      const task=study.begin({peer}).input
      // Decision context only. Never pass this to an expression task.
      frames.set(stage+peer,{subject:'q',peer,at:w.now,precision:'step',
        wet,recent:task.experience.recent,declined:task.experience.declined,
        actions:task.actionMemory??[],incoming:task.contact.incoming,
        dialogue:task.dialogueMemory??[],obligations:task.now.obligations,
        verbs:Object.keys(task.options.verbs),tools:[]})
    }
  }
  capture('C1')
  // C2 includes the historical question, its answer and the actual invitation.
  const {say,through,turn}=require('../../e13/people/fixture.cjs')
  for(const [ref,act,response] of [['question','shell','blue'],['invitation','invite','later']]){
    input(study.mail,'t','q',ref,act)
    through(study.mail,(await turn(study,say(response),'t')).address)
  }
  capture('C2')
  input(study.mail,'w','q','suggestion','suggest')
  capture('C3')
  resume(study)
  w.advance(1)
  capture('C4')
  demand(verdicts.includes(allow?'overload':'refused'),'borrow')
  return {frames,w}
}
async function openRead({book,variant,subject,peer=null}){
  let read,world
  if(book==='spring'&&Object.hasOwn(spring,variant)&&['q','t'].includes(subject)&&peer===null){
    world=runSpring(spring[variant]).x.w
    read=at=>{
      demand(times.includes(at),'unavailable')
      return springView(world,subject,at)
    }
  }else if(book==='shop'&&['lend','refuse'].includes(variant)&&subject==='q'&&['t','w'].includes(peer)){
    const {frames,w}=await shopViews(variant==='lend')
    world=w
    read=at=>{
      demand(stages.includes(at),'unavailable')
      return copy(frames.get(at+peer))
    }
  }else throw Error('binding')
  // This capability never takes actor, scope, source, materials or purpose from a model.
  return Object.freeze({read,position:()=>({now:world.now,head:world.head,next:world.next,digest:hash(world.save())})})
}
module.exports={openRead,bench}
