'use strict'
// Audit the finite alternatives and their ordering from materialized personal
// evidence, independently of the choice function and its live working set.
const {must,hash,equal}=require('../../review/ledger.cjs')
function signature(packet,a){
  const {item:id,op}=a
  const base=[op,id,a.to??null,a.on??null,a.value??null]
  if(op!=='answer'&&op!=='borrow'){
    const x=packet.goods.find(g=>g.id===id)
    const y=packet.surfaces.find(s=>s.id===(a.on??id))
    base.splice(0,base.length,[...base],x?[x.held,x.opened,x.on,x.canLift]:null,y?[y.remaining,y.access,y.returnable]:null)
  }
  return JSON.stringify(base)
}
function eligible(body,entropy){
  const {self,memory,goods,surfaces,requests,grants}=body
  const actions=[],reservation=new Set(),abandon=[]
  const emit=(action,score,reason,item=null)=>{
    if(action&&memory.stopped.includes(signature(body,action)))return
    const kind=action?'physical':item?'pause':'routine'
    actions.push({kind,score,reason,item,action})
  }
  emit(null,self.interest,'ordinary-activity')
  for(const r of requests){
    emit({op:'answer',item:r.item,to:r.from,allow:true},120+2*self.share,'can-share')
    const occupied=surfaces.some(s=>s.id===r.item&&s.busy)
    emit({op:'answer',item:r.item,to:r.from,allow:false},121+2*self.reserve+(occupied?8:0),'reserved')
  }
  for(const goal of memory.concerns){
    const item=goal.subject
    const x=goods.find(y=>y.id===item)
    if(!(x?.water>0))continue
    const weight=(Math.min(4,x.water)+1)*self.care
    if(weight<=self.interest)continue
    if(x.opened&&surfaces.some(s=>s.id===x.on&&s.air)){
      reservation.add(x.on)
      emit(null,weight,'exposure',item)
      continue
    }
    const sites=[]
    for(const s of surfaces){
      if(!s.air||!s.flat||s.id===x.on||s.id===item||s.remaining!==null&&x.area!==null&&x.area>s.remaining)continue
      if(s.access==='private'||s.access==='declined')continue
      if(memory.stopped.includes(signature(body,{op:'place',item,on:s.id})))continue
      if(s.access==='ask'&&(goal.attempted.length>=2||goal.attempted.includes(s.id)||
        memory.stopped.includes(signature(body,{op:'borrow',item:s.id}))))continue
      sites.push(s)
    }
    const prior=actions.length
    if(sites.length&&x.canLift)emit({op:'take',item},weight+3,'move-possession',item)
    if(sites.length&&x.held&&!x.opened)emit({op:'open',item,value:true},weight+2,'expose-material',item)
    if(sites.some(s=>s.access==='allowed')){
      for(const s of sites)if(s.access==='allowed'){
        reservation.add(s.id)
        if(x.held&&x.opened)emit({op:'place',item,on:s.id},weight+4,'use-support',item)
      }
    }else if(sites.some(s=>s.access==='pending'))emit(null,weight,'pending-permission',item)
    else if(x.held||x.canLift)for(const s of sites)emit({op:'borrow',item:s.id},weight+1,'seek-access',item)
    if(prior===actions.length){
      abandon.push(item)
      if(x.held&&x.opened)emit({op:'open',item,value:false},weight+1,'close-for-carry',item)
    }
  }
  for(const item of grants){
    const s=surfaces.find(y=>y.id===item)
    if(!s||reservation.has(item))continue
    for(const x of goods)if(x.on===item&&x.canLift&&x.water===0)
      emit({op:'take',item:x.id},109,'clear-loan',x.id)
    if(s.returnable&&!s.busy)emit({op:'giveBack',item},107,'return-access')
  }
  must(actions.length<=64,'menu-budget')
  const score=Math.max(...actions.map(x=>x.score))
  const draw=x=>hash([entropy,x.action,x.item,x.kind])
  const preferred=actions.filter(x=>x.score===score).reduce((a,b)=>draw(a)<=draw(b)?a:b)
  return {actions,preferred,abandon}
}

const ongoing=x=>x.state===null||['considered','deferred','adopted'].includes(x.state)
function lineage(subject,v,start) {
  let tick=0,n=0
  const expires={ordinal:v.cycles,at:start+v.delay+(v.cycles-1)*v.period}
  const goals=[],stopped=[]
  function transition(g,state,why) {
    if(g.state===state||!ongoing(g))return
    g.state=state
    g.history.push({at:tick,ordinal:n,state,why})
  }
  function open(parent,kind,target,condition,source,trigger,priority){
    const id=subject+'-g'+(goals.length+1)
    const goal={id,who:subject,parent:parent?.id??null,children:[],depth:parent?parent.depth+1:0,
      kind,subject:target,condition,source,trigger,priority,mayDrop:true,expires,state:null,latest:null,
      opened:tick,responsibilities:[],history:[]}
    if(parent)parent.children.push(id)
    goals.push(goal)
    transition(goal,'considered','new-evidence')
    return goal
  }
  const active=()=>goals.filter(g=>g.kind==='care'&&ongoing(g))
  function inspect(h,local,observations){
    tick=h.at
    n=h.ordinal
    const {self,goods,surfaces,grants}=local
    const interest=self.interest
    must(tick===start+v.delay+(n-1)*v.period,'extra-wake')
    if(goals.length===0){
      const root=open(null,'routine',v.need,'ordinary-opportunity',
        {field:'entity/'+subject+'/v/need'},{at:tick,mode:'own',topic:'interest',value:interest},{interest})
      transition(root,'adopted','personal-activity')
    }
    const priority=water=>({pressure:self.care*(Math.min(4,water)+1),interest})
    for(const g of goals.filter(x=>x.kind==='access'&&ongoing(x))){
      if(grants.includes(g.subject))transition(g,'achieved','grant-in-ledger')
      else if(surfaces.some(s=>s.id===g.subject&&s.access==='declined'))
        transition(g,'abandoned','refusal-heard')
      else transition(g,'deferred','awaiting-response')
    }
    for(const g of active()){
      const item=goods.find(o=>o.id===g.subject)
      if(!item||item.water===null)transition(g,'deferred','no-current-sight')
      else if(item.water===0)transition(g,'achieved','observed-dry')
      else g.priority=priority(item.water)
    }
    if(self.care>0)for(const obs of observations){
      if(obs.topic!=='moisture'||!(obs.value>0)||goals[0].children.length>=2)continue
      const prior=goals.filter(g=>g.subject===obs.subject&&g.kind==='care').at(-1)
      if(prior&&prior.state!=='achieved')continue
      open(goals[0],'care',obs.subject,'perceived-water-positive',
        {field:'life/'+subject+'/care',value:self.care},obs,priority(obs.value))
    }
    const concerns=active().map(g=>({subject:g.subject,state:g.state,
      attempted:goals.filter(c=>c.parent===g.id).map(c=>c.subject)}))
    return {stopped:[...stopped],concerns}
  }
  function end(c,menu,actual){
    const {at,ordinal,kind,action,attempt,code,outcome}=c
    const latest={at,ordinal,kind,action,attempt,code,outcome}
    if(kind!=='technical')goals[0].latest=latest
    const denied=kind==='technical'?menu.preferred.action:action&&outcome!=='ok'?action:null
    if(denied){
      const k=signature(c.input.local,denied)
      if(!stopped.includes(k))stopped.push(k)
    }
    for(const g of active()){
      if(kind==='technical'){
        transition(g,'deferred','technical')
        continue
      }
      const acting=actual?.item===g.subject
      if(acting)g.latest=latest
      if(menu.abandon.includes(g.subject))transition(g,'abandoned','no-visible-method')
      else if(!acting)transition(g,'deferred','other-priority')
      else{
        transition(g,actual.kind==='pause'?'deferred':'adopted',actual.reason)
        if(code==='requested'){
          const trigger=c.observations.find(x=>x.topic==='support'&&x.subject===action.item)
          must(trigger&&g.children.length<2,'unseen-request')
          const a=open(g,'access',action.item,'own-pending-request',{goal:g.id},trigger,g.priority)
          transition(a,'adopted','actual-request')
          a.latest=latest
        }
      }
    }
    if(n===v.cycles)for (const g of goals)transition(g,'expired','last-window')
  }
  function account(loans){
    const due=loans.filter(r=>r.to===subject&&!r.returned).map(r=>r.item).sort()
    for(const g of goals){
      g.responsibilities=due.filter(id=>g.kind==='routine'||g.kind==='access'&&g.subject===id||
        g.children.some(key=>goals.find(c=>c.id===key)?.subject===id))
    }
  }
  return {inspect,end,account,goals,view:()=>({who:subject,expires,goals,stopped})}
}
function matchMenu(menu,request) {
  if(!menu)return null
  if(request.kind==='physical')return menu.actions.find(x=>equal(x.action,request.action))??null
  if(request.kind==='technical')return null
  if(request.attempt===null&&menu.preferred.kind==='pause')return menu.preferred
  return menu.actions[0]
}
module.exports={eligible,lineage,matchMenu}
