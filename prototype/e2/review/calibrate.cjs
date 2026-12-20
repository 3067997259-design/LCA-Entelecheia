'use strict'
// Structural compatibility sweep. Only synthetic books derived from hand.cjs.
// All parameter combinations run. There is no goal variable or score.
const {isDeepStrictEqual}=require('node:util')
const {World}=require('../engine.cjs')
const {mechanism,without}=require('./hand.cjs')
const {reconstruct,assess}=require('./check.cjs')
const get=(b,id)=>b.entities.find(e=>e.id===id)
function trace(book,control=null){
  const w=new World(book)
  w.advance(10,{control})
  return JSON.parse(JSON.stringify({book,now:w.now,next:w.next,events:w.events()}))
}
function review(book){
  const ordinary=trace(book)
  const base=reconstruct(ordinary)
  const outcomes=base.opportunities.map(w=>[w.subject,w.ordinal,w.at,w.attempt,w.outcome])
  const reversed={...book,entities:[...book.entities].reverse(),links:[...book.links].reverse()}
  const alternate=reconstruct(trace(reversed))
  if(!isDeepStrictEqual(outcomes,alternate.opportunities.map(w=>[w.subject,w.ordinal,w.at,w.attempt,w.outcome])))
    throw new Error('permutation')
  for(const removed of ['u','a','b']){
    const cut=without(book,[removed])
    const controls=new Map(base.opportunities.filter(w=>w.subject!==removed)
      .map(w=>[w.subject+':'+w.ordinal,{attempt:w.attempt}]))
    const others=book.entities.filter(e=>e.id!==removed&&e.caps.some(c=>c==='market'||c==='routine'))
    const r=assess({ordinary,removed,deleted:trace(cut),fixed:trace(cut,controls),
      alone:trace(without(book,others.map(e=>e.id)))})
    if(!isDeepStrictEqual(r,JSON.parse(JSON.stringify(r))))throw new Error('roundtrip')
    if(r.aftereffects.some(e=>!e.later.length||e.later.some(l=>l.at<=e.at)))
      throw new Error('missing-order')
  }
}
function sweep(){
  const failed=[]
  let checked=0
  for(const market of [false,true])for(const abundant of [false,true])for(const direct of [false,true])
    for(const delay of [1,2,3])for(const fatigue of [0,1])for(const tie of [false,true]){
      const b=mechanism({market,abundant,direct})
      for(const id of ['a','b'])Object.assign(get(b,id).v,{duration:2,period:3,cycles:3,fatigue,interest:2})
      if(market)Object.assign(get(b,'u').v,{duration:2,period:3,cycles:3})
      else Object.assign(get(b,'u').v,{cycles:3})
      get(b,'a').v.delay=delay
      if(tie)get(b,'y').v.quality=get(b,'x').v.quality
      try{review(b)}catch(e){failed.push({market,abundant,direct,delay,fatigue,tie,error:e.message,stack:e.stack})}
      checked++
    }
  return {scope:'synthetic-compatibility-only',checked,removedPerCase:3,failed}
}
if(require.main===module){
  const r=sweep()
  console.log(JSON.stringify(r,null,2))
  if(r.failed.length)process.exitCode=1
}
