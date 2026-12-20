'use strict'
// Bounded personal working set. The world journal owns the permissions and
// actual occupation, even if every current goal is later retired.
const {copy,demand}=require('../../kernel/store.cjs')
const {caps}=require('./shape.cjs')
const {drive,blockedKey,deliberating}=require('./care.cjs')

const move=(g,state,at,ordinal,why)=>{
  if(g.state===state||!deliberating(g)&&g.state!==null)return
  g.state=state
  g.history.push({at,ordinal,state,why})
}
function create(m,parent,kind,subject,at,ordinal,condition,source,trigger,priority) {
  const depth=parent?parent.depth+1:0
  demand(depth<=caps.depth&&(!parent||parent.children.length<caps.children),'goal-budget')
  const id=m.who+'-g'+(m.goals.length+1)
  const g={id,who:m.who,parent:parent?.id??null,children:[],depth,kind,subject,condition,
    source,trigger:copy(trigger),priority,mayDrop:true,expires:copy(m.expires),state:null,latest:null,
    opened:at,responsibilities:[],history:[]}
  m.goals.push(g)
  if(parent)parent.children.push(id)
  move(g,'considered',at,ordinal,'new-evidence')
  return g
}
function startMemory(actor,start) {
  const v=actor.v
  return {who:actor.id,expires:{ordinal:v.cycles,at:start+v.delay+(v.cycles-1)*v.period},
    goals:[],stopped:[]}
}
function observe(m,sensed,at,ordinal) {
  const {body,observations}=sensed
  const {self,goods,grants,surfaces}=body
  const owner='life/'+m.who
  let root=m.goals[0]
  if(!root){
    root=create(m,null,'routine',self.need,at,ordinal,'ordinary-opportunity',
      {field:'entity/'+m.who+'/v/need'}, {at,mode:'own',topic:'interest',value:self.interest},
      {interest:self.interest})
    move(root,'adopted',at,ordinal,'personal-activity')
  }
  for(const g of m.goals)if(deliberating(g)&&g.kind==='access'){
    const permission=grants.includes(g.subject)
    const s=surfaces.find(x=>x.id===g.subject)
    if(permission)move(g,'achieved',at,ordinal,'grant-in-ledger')
    else if(s?.access==='declined')move(g,'abandoned',at,ordinal,'refusal-heard')
    else move(g,'deferred',at,ordinal,'awaiting-response')
  }
  for(const g of m.goals)if(deliberating(g)&&g.kind==='care'){
    const obj=goods.find(x=>x.id===g.subject)
    if(obj?.water===0)move(g,'achieved',at,ordinal,'observed-dry')
    else if(!obj||obj.water===null)move(g,'deferred',at,ordinal,'no-current-sight')
    else g.priority={pressure:drive(self,obj),interest:self.interest}
  }
  for(const obj of goods){
    if(self.care===0||!(obj.water>0)||root.children.length>=caps.children)continue
    // A persistent problem does not become a new goal at each hearing or after
    // giving up. A later episode requires an intervening known dry condition.
    const old=m.goals.findLast(x=>x.kind==='care'&&x.subject===obj.id)
    if(old&&old.state!=='achieved')continue
    const trigger=observations.find(x=>x.topic==='moisture'&&x.subject===obj.id)
    demand(trigger&&trigger.value>0,'care-evidence')
    create(m,root,'care',obj.id,at,ordinal,'perceived-water-positive',
      {field:owner+'/care',value:self.care},trigger,{pressure:drive(self,obj),interest:self.interest})
  }
  for(const g of m.goals){
    if(g.kind==='routine')g.responsibilities=copy(grants)
    else if(g.kind==='access')g.responsibilities=grants.filter(id=>id===g.subject)
    else g.responsibilities=grants.filter(id=>m.goals.some(x=>x.parent===g.id&&x.subject===id))
  }
  // Only local, remembered facts are retained in the operative packet. The
  // registration order and the diagnostic source references remain host-side.
  body.memory={stopped:copy(m.stopped),concerns:m.goals.filter(x=>x.kind==='care'&&deliberating(x))
    .map(x=>({subject:x.subject,state:x.state,attempted:m.goals.filter(c=>c.parent===x.id).map(c=>c.subject)}))}
  return body
}
function record(m,row,plan) {
  const {at,ordinal,action,code,kind,attempt,outcome}=row
  const root=m.goals[0]
  const latest={at,ordinal,kind,action,attempt,code,outcome}
  if(kind!=='technical')root.latest=copy(latest)
  const packet=row.input.local
  const affected=plan.selected?.item
  const actual=kind==='physical'||kind==='station'&&plan.selected?.kind==='pause'
  const stopped=kind==='technical'?plan.pick?.action:kind==='physical'&&outcome!=='ok'?action:null
  if(stopped) {
    const key=blockedKey(packet,stopped)
    if(!m.stopped.includes(key))m.stopped.push(key)
  }
  for(const g of [...m.goals]){
    if(g.kind!=='care'||!deliberating(g))continue
    if(kind==='technical'){
      move(g,'deferred',at,ordinal,'technical')
      continue
    }
    if(actual&&affected===g.subject)g.latest=copy(latest)
    if(plan.retire.includes(g.subject)){
      move(g,'abandoned',at,ordinal,'no-visible-method')
    }else if(actual&&affected===g.subject){
      const state=plan.selected.kind==='pause'?'deferred':'adopted'
      move(g,state,at,ordinal,plan.selected.reason)
      if(action?.op==='borrow'&&code==='requested'&&g.children.length<caps.children){
        const trigger=row.observations.find(x=>x.topic==='support'&&x.subject===action.item)
        demand(trigger,'request-sight')
        const c=create(m,g,'access',action.item,at,ordinal,'own-pending-request',
          {goal:g.id},trigger,{pressure:g.priority.pressure,interest:g.priority.interest})
        move(c,'adopted',at,ordinal,'actual-request')
        c.latest=copy(latest)
      }
    }else move(g,'deferred',at,ordinal,'other-priority')
  }
  if(ordinal===m.expires.ordinal){
    for(const g of m.goals)if(deliberating(g))move(g,'expired',at,ordinal,'last-window')
  }
}
// Called after a real transaction, independently of assuming any new desire.
function account(m,active) {
  const mine=active.filter(x=>x.to===m.who&&!x.returned).map(x=>x.item).sort()
  for(const g of m.goals){
    if(g.kind==='routine')g.responsibilities=copy(mine)
    else if(g.kind==='access')g.responsibilities=mine.filter(x=>x===g.subject)
    else g.responsibilities=mine.filter(id=>m.goals.some(x=>x.parent===g.id&&x.subject===id))
  }
}
module.exports={startMemory,observe,record,account}
