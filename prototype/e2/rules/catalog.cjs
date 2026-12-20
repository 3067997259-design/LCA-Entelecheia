'use strict'
// Ledger vocabulary for common places. The policy is a separate module.
// Adding an unknown effect can register an unanswered research question only.
const {keys,nat,demand,token,hash}=require('../kernel/store.cjs')
const services=['rest','display','work','angling','shelter','wash','trade','reading']
const shared=['ticket','need','low','high','interest','duration','delay','period','cycles']
const profiles={
  connector:['active','distance'],
  station:['active','quality','ticket','services','water','capacity'],
  routine:[...shared,'walk','fatigue'],
  market:[...shared,'consent','units']
}
const fields={distance:'steps',quality:'points',ticket:'unique',services:'services',walk:'steps',
  low:'water',high:'water',need:services,duration:'ticks',interest:'points',
  fatigue:'points',consent:'boolean',onChange:'boolean',advertised:'boolean'}
const relations={endA:['connector','place'],endB:['connector','place']}
function validate(e){
  const kinds=e.caps.filter(c=>Object.hasOwn(profiles,c))
  if(!kinds.length){
    demand(!Object.keys(e.v).some(k=>Object.hasOwn(fields,k)),'misplaced-field')
    return
  }
  const v=e.v,k=kinds[0]
  demand(kinds.length===1&&(k==='routine'?e.caps.length===2&&e.caps.includes('person'):e.caps.length===1),'profile')
  keys(v,profiles[k],k==='routine'?['attention','onChange']:k==='station'?['advertised']:[])
  if(k==='connector')return demand(v.distance>=1&&v.distance<=64,'distance')
  demand(v.ticket>0&&v.ticket<=1e6,'ticket')
  if(k==='station'){
    demand(v.capacity>0&&v.capacity<=8&&v.quality<=16,'station')
    return
  }
  demand(v.period>=v.duration&&v.duration>0&&v.cycles>=1&&v.cycles<=128&&v.delay>0,'cadence')
  demand(v.low<=v.high&&v.interest<=100,'limits')
  if(k==='routine')demand(v.walk<=64&&v.fatigue<=100,'limits')
}
function validateServices(array){
  demand(Array.isArray(array)&&array.length>0&&array.length<=services.length&&new Set(array).size===array.length&&
    array.every(k=>services.includes(k)),'service')
}
function index(t,e){
  const {id,v}=e
  if(e.caps.includes('connector')){
    const a=t.first('endA',id),b=t.first('endB',id)
    demand(a&&b&&a!==b,'ends')
    for(const [from,to] of [[a,b],[b,a]])t.write('route:'+from+':'+id,{from,to,id})
    return
  }
  const has=k=>e.caps.includes(k)
  if(!has('station')&&!has('routine')&&!has('market'))return
  const at=t.first('at',id)
  demand(at&&!t.first('inside',id)&&!t.first('owner',id),'locality')
  demand(!t.read('ticket:'+v.ticket),'duplicate-ticket')
  t.write('ticket:'+v.ticket,{id})
  if(has('station')){
    t.write('station:'+id,{id,at,services:v.services,advertised:!!v.advertised})
  }else{
    t.schedule('p:window:'+id,t.at+v.delay,[],{kind:'window',subject:id,ordinal:1,remaining:v.cycles})
  }
}
function study(question){
  keys(question,['cause','quantity'])
  demand(token(question.cause)&&token(question.quantity),'notation')
  return {id:hash(question),state:'research-only',adopted:false}
}
module.exports={fields,profiles,relations,services,validate,validateServices,index,study}
