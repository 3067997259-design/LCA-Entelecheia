'use strict'
// Execution-only entry. Do not import any experiment, registry, transcript,
// review, comparison or counterfactual selection utility on this side.
const {World}=require('../../engine.cjs')
const {compile,limits,named}=require('../../blind/program.cjs')
const {copy,demand,equal,keys,nat}=require('../../kernel/store.cjs')

function records(fixed,book){
  if(fixed===undefined)return null
  demand(Array.isArray(fixed)&&fixed.length<=limits.opportunities,'requests')
  const map=new Map()
  for(const r of fixed){
    keys(r,['subject','ordinal','attempt'])
    demand(named(r.subject)&&nat(r.ordinal,limits.opportunities)&&r.ordinal>0&&
      (r.attempt===null||named(r.attempt)),'proposal')
    const key=r.subject+':'+r.ordinal
    demand(!map.has(key),'duplicate-proposal')
    map.set(key,{attempt:r.attempt})
  }
  // A new opportunity has no recorded intention. Never quietly invoke the
  // selector, fabricate a refusal or give an extra object to a removed actor.
  for(const e of book.entities){
    if(!e.caps.includes('routine')&&!e.caps.includes('market'))continue
    for(let ordinal=1;ordinal<=e.v.cycles;ordinal++){
      const key=e.id+':'+ordinal
      if(!map.has(key))map.set(key,{failure:'unpaired',attempt:null})
    }
  }
  return map
}

function submit(world,d){
  const {id,actor,action,message,to,stage,unit}=d
  switch(d.kind){
    case 'attempt':return world.do(actor,action,id)
    case 'receipt':return world.confirm(world.scope,{message,to,stage},id)
    case 'install':return world.applyGrant(world.grant({op:'install',unit},id))
    case 'joint':return world.compete(d.parties.map(p=>world.bind(p.actor,{op:'take',item:d.item},p.id)),id)
    case 'survey':return world.search(actor,unit,id)
    default:throw Error('operation')
  }
}

function run(setup,seed,options={}){
  // Accept the old structural program verbatim. No implicit source default,
  // display alias, text, check or callback may accompany its execution.
  demand(equal(setup,JSON.parse(JSON.stringify(setup))),'setup-json')
  keys(options,[],['restart','fixed','strategy'])
  const {restart=[],fixed,strategy='local-utility/1'}=options
  demand(strategy===limits.choice,'strategy')
  const {book,until,inputs}=compile(setup,seed)
  demand(Array.isArray(restart)&&restart.length<=limits.elapsedSteps+1&&restart.every((t,i)=>
    nat(t,until)&&t>=book.start&&(!i||t>restart[i-1])),'restart')
  const control=records(fixed,book)
  let world=new World(book)
  const receipts=[]
  const steps=[...new Set([...restart,...inputs.map(d=>d.at),until])].sort((a,b)=>a-b)
  let cursor=0
  for(const at of steps){
    const verdict=world.advance(at,{limit:limits.events-world.head,control})
    demand(verdict.code!=='budget','event-budget')
    demand(world.now===at&&world.settled===at,'unsettled')
    // Preserve input ordering at a common instant. The clock is settled
    // before each externally authorized input, including the start tick.
    while(cursor<inputs.length&&inputs[cursor].at===at){
      const d=inputs[cursor++]
      demand(world.head<limits.events,'event-budget')
      const result=submit(world,d)
      demand(result.status!=='rejected','invalid-input')
      receipts.push({id:d.id,at,result})
    }
    if(restart.includes(at))world=World.restore(world.save())
  }
  demand(cursor===inputs.length&&world.settled===until,'unsettled')
  const views=Object.fromEntries(book.entities.filter(e=>e.caps.includes('person')).map(e=>[e.id,world.view(e.id)]))
  const events=world.events()
  const requests=events.flatMap(e=>e.audit?.windows??[]).map(w=>({subject:w.subject,ordinal:w.ordinal,attempt:w.attempt}))
  demand(requests.length<=limits.opportunities,'opportunity-budget')
  const result={book,events,now:world.now,next:world.next,views,tasks:world.tasks(),requests,receipts}
  const encoded=JSON.stringify(result)
  demand(Buffer.byteLength(encoded)<=limits.outputBytes,'output-budget')
  demand(equal(JSON.parse(encoded),result),'trace-json')
  return copy(result)
}
module.exports={run}
