'use strict'
const {must,nat}=require('../../review/ledger.cjs')

const fields={
  state:['entity','field'],exists:['entity'],link:['relation','from','to'],
  saw:['who','mode','topic','subject'],distance:['from','to'],
  window:['subject','ordinal','field'],action:['id']
}
const scalars=new Set([
  'distance','quality','ticket','walk','low','high','need','duration','interest','fatigue','consent',
  'onChange','advertised','mass','area','limit','water','solute','units','warmth','threshold',
  'rate','period','cycles','folded','crease','opened','attention','open','air','active','delay',
  'capacity','seat','medium','condition','phase','arrival','work'
])
const relations=new Set([
  'endA','endB','enroute','at','held','on','fixed','owner','permit','offered','requested',
  'landing','inlet','outlet','bypass','contact','requires','channel','path','inside','sight','controls','uses'
])
const topics=new Set([
  'gathered','dispersed','inspected','collected','found','checked-empty','station','using','occupied',
  'contact','lent','refused','reach','take','offer','receive','place','crease','open'
])
const token=s=>typeof s==='string'&&/^[a-z][a-z0-9_-]{0,39}$/i.test(s)&&!Object.hasOwn(Object.prototype,s)
const tick=n=>nat(n)&&n<=1e9
const sight=(mode,topic)=>topics.has(topic)&&(['seen','heard'].includes(mode)||mode==='posted'&&['station','occupied'].includes(topic))

function decision(id){
  if(token(id))return !id.startsWith('mail-')
  if(typeof id!=='string'||id.length>80)return false
  const m=/^@(?:(window):|(batch):)?(0|[1-9]\d{0,9})(?::p:(flow|cooling|work|arrive|emerge|release):([^:]+))?$/.exec(id)
  if(!m||!tick(Number(m[3])))return false
  return m[1]?!m[4]:token(m[5])&&(!m[2]||m[4]==='flow')
}
function record(x){
  if(!x||typeof x!=='object'||Object.getPrototypeOf(x)!==Object.prototype)return false
  return Reflect.ownKeys(x).every(k=>{
    const d=Object.getOwnPropertyDescriptor(x,k)
    return typeof k==='string'&&d.enumerable&&Object.hasOwn(d,'value')
  })
}
function validate(q){
  must(record(q)&&Object.hasOwn(q,'kind')&&typeof q.kind==='string'&&Object.hasOwn(fields,q.kind),'query-kind')
  const required=['kind','at',...fields[q.kind]]
  must(required.every(k=>Object.hasOwn(q,k))&&Object.keys(q).length===required.length,'query-fields')
  must(tick(q.at),'query-at')
  for(const k of ['entity','who','from','to','subject'])if(Object.hasOwn(q,k))must(token(q[k]),'query-'+k)
  switch(q.kind){
    case 'state':must(scalars.has(q.field),'query-field');break
    case 'link':must(relations.has(q.relation),'query-relation');break
    case 'saw':must(sight(q.mode,q.topic),'query-observation');break
    case 'window':
      must(nat(q.ordinal)&&q.ordinal>=1&&q.ordinal<=128,'query-ordinal')
      must(['outcome','attempt','available'].includes(q.field),'query-field')
      break
    case 'action':must(decision(q.id),'query-id')
  }
  return true
}
module.exports={validate,decision,record,token,tick,sight}
