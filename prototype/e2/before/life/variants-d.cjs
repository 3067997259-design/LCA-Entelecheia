'use strict'
// Evaluation-only ablations on the public kernel fixture. The execution side
// receives the resulting world and bounded controls, never the name of a run.
const assert=require('node:assert/strict')
const {source}=require('./pre.cjs')
function variant(name,requests) {
  const {plan,setup}=source('D')
  assert.ok(plan.D.variants.includes(name))
  const e=id=>setup.entities.find(x=>x.id===id)
  const options={}
  switch(name){
    case 'old':options.strategy='local-utility/1';break
    case 'active':break
    case 'withheld':options.withhold=[{subject:'r1',item:'i1'}];break
    case 'no-care':setup.life.actors[0].care=0;break
    case 'low-priority':setup.life.actors[0].care=1;break
    case 'decline':setup.life.actors[1].reserve=15;break
    case 'public-alternative':{
      // A different person has an already-open article, and a public support
      // is available without asking the other resident for exclusive access.
      const old=e('r1')
      old.v.ticket=4
      old.v.need='work'
      e('i1').v.opened=true
      e('i1').v.mass=2
      e('i1').caps.push('material')
      e('f2').v.area=2
      e('f2').v.limit=2
      setup.links=setup.links.filter(x=>x.kind!=='owner'||x.from!=='f2')
      const sub=id=>({r1:'r4',i1:'i7',f2:'f7'})[id]??id
      for(const x of [...setup.entities,...setup.life.actors])x.id=sub(x.id)
      for(const l of setup.links){l.from=sub(l.from);l.to=sub(l.to)}
      break
    }
    case 'hidden-limit':e('f2').v.limit=0;break
    case 'answer-fault':options.fail={subject:'r2',operation:'answer'};break
    case 'short-horizon':setup.until=6;break
    case 'restart':options.restart=[1,3,5,7,9,12];break
    case 'fixed-self':assert.ok(Array.isArray(requests));options.fixed=structuredClone(requests);break
    default:throw Error('variant')
  }
  return {setup,options}
}
module.exports={variant}
