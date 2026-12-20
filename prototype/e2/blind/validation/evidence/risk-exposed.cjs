'use strict'
// Published melting support with the S1 exposed drying condition and S2 cooling.
const {World,VERSION}=require('../../../engine.cjs')
const P=require('../../../content/paper.cjs')
const {certify}=require('../facts.cjs')
const e=(book,id)=>book.entities.find(x=>x.id===id)
function run(id,split){
  const book=P.melt()
  const ice=e(book,'form'),scarf=e(book,'scarf-1')
  ice.caps.push('cooling')
  ice.v.warmth=3
  ice.v.air=true
  scarf.caps.push('articulated')
  scarf.v.opened=true
  scarf.v.water=1
  scarf.limits={water:1}
  book.entities.push(P.water('air',0,2))
  P.flow(book,id,'water','scarf-1','air',{condition:'exposed'})
  let w=new World(book)
  if(split){w.advance(1,{limit:2});w=World.restore(w.save())}
  w.advance(1)
  const atOne={tasks:w.tasks(),water:w.entity('scarf-1').v.water,phase:w.entity('form').v.phase}
  w.advance(5)
  let result
  try{result=certify({book,events:w.events(),now:w.now,next:w.next,tasks:w.tasks(),views:{}})}
  catch(err){result=err.message}
  return {id,split,atOne,steps:w.events().map(r=>[r.at,r.action.op,r.action.subject,r.result.code]),
    warmth:w.entity('form').v.warmth,air:w.entity('air').v.water,proof:result}
}
console.log(JSON.stringify({version:VERSION,trials:['dry','z-dry'].flatMap(id=>[false,true].map(split=>run(id,split)))},null,2))
