'use strict'
// Deterministic private selector. Only the actor's packet and decision-local
// entropy enter this module. No World, task list, future weather or trial names.
const {createHash}=require('node:crypto')
const hash=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex')
const drive=(self,item)=>item.water===null?null:self.care*(1+Math.min(4,item.water))
const deliberating=g=>['considered','adopted','deferred'].includes(g.state)
function blockedKey(body,a) {
  const key=[a.op,a.item,a.to??null,a.on??null,a.value??null]
  // A reply or a request already attempted is not renewed by the mere passage
  // of time, a different mood or a change to some other object.
  if(['answer','borrow'].includes(a.op))return JSON.stringify(key)
  const item=body.goods.find(x=>x.id===a.item)
  const s=body.surfaces.find(x=>x.id===(a.on??a.item))
  return JSON.stringify([key,item&&[item.held,item.opened,item.on,item.canLift],s&&[s.remaining,s.access,s.returnable]])
}

function choose(body,entropy) {
  const {self,goods,surfaces,requests,grants,memory}=body
  const alternatives=[]
  const contains=x=>memory.stopped.includes(blockedKey(body,x))
  const add=(kind,score,reason,item=null,action=null)=>{
    if(action&&contains(action))return
    alternatives.push({kind,score,reason,item,action})
  }
  const physical=(score,reason,item,action)=>add('physical',score,reason,item,action)
  add('routine',self.interest,'ordinary-activity')
  for(const r of requests){
    const surface=surfaces.find(s=>s.id===r.item)
    const cost=self.reserve+(surface.busy?4:0)
    for(const allow of [true,false]){
      // Equal independent interests do not grant access.
      const value=allow?2*self.share:2*cost+1
      physical(120+value,allow?'can-share':'reserved',null,{op:'answer',item:r.item,to:r.from,allow})
    }
  }
  const using=new Set()
  const retire=[]
  for(const g of memory.concerns){
    if(!deliberating(g))continue
    const obj=goods.find(o=>o.id===g.subject)
    if(!obj||obj.water===null||obj.water===0)continue
    const pressure=drive(self,obj)
    if(pressure<=self.interest)continue
    const item=obj.id
    const current=surfaces.find(s=>s.id===obj.on)
    const possible=s=>{
      if(!s.flat||!s.air||s.id===item||s.id===obj.on)return false
      if(s.remaining!==null&&obj.area!==null&&s.remaining<obj.area)return false
      if(['declined','private'].includes(s.access))return false
      if(contains({op:'place',item,on:s.id}))return false
      if(s.access==='ask'&&(g.attempted.includes(s.id)||g.attempted.length>=2||
        contains({op:'borrow',item:s.id})))return false
      return true
    }
    if(current?.air&&obj.opened){
      using.add(current.id)
      add('pause',pressure,'exposure',item)
      continue
    }
    const usable=surfaces.filter(possible)
    const direct=usable.filter(s=>s.access==='allowed')
    const before=alternatives.length
    if(usable.length){
      if(!obj.held&&obj.canLift)
        physical(pressure+3,'move-possession',item,{op:'take',item})
      if(obj.held&&!obj.opened)
        physical(pressure+2,'expose-material',item,{op:'open',item,value:true})
      for(const s of direct){
        using.add(s.id)
        if(obj.held&&obj.opened)
          physical(pressure+4,'use-support',item,{op:'place',item,on:s.id})
      }
      if(!direct.length){
        if(usable.some(s=>s.access==='pending'))add('pause',pressure,'pending-permission',item)
        else if(obj.canLift||obj.held)for(const s of usable)
          physical(pressure+1,'seek-access',item,{op:'borrow',item:s.id})
      }
    }
    if(alternatives.length===before){
      retire.push(item)
      if(obj.held&&obj.opened)physical(pressure+1,'close-for-carry',item,{op:'open',item,value:false})
    }
  }
  // A grant survives loss of interest. Free the occupied surface first; the
  // granting owner must be present when the separate return is adjudicated.
  for(const id of grants){
    const s=surfaces.find(x=>x.id===id)
    if(!s||using.has(id))continue
    const own=goods.filter(x=>x.on===id)
    for(const obj of own)if(obj.canLift&&obj.water===0)
      physical(109,'clear-loan',obj.id,{op:'take',item:obj.id})
    if(!s.busy&&s.returnable)physical(107,'return-access',null,{op:'giveBack',item:id})
  }
  if(alternatives.length>64)throw Error('candidate-budget')
  const ranked=alternatives.map(x=>({x,rank:hash([entropy,x.action,x.item,x.kind])}))
    .sort((a,b)=>b.x.score-a.x.score||a.rank.localeCompare(b.rank))
  return {candidates:alternatives,pick:ranked[0].x,retire}
}
module.exports={choose,drive,blockedKey,deliberating}
