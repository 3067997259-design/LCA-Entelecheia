'use strict'
// J2. Only the trusted main-process substitute supplies the binding. No sockets,
// day-to-day data or fallback writer. This domain contains one allocated window.
const {TrialHost}=require('../../e13/host.cjs')
const {World}=require('../engine.cjs')
const {demand,copy,hash}=require('../kernel/store.cjs')
const {support}=require('../content/paper.cjs')
const {bench}=require('./read.cjs')
const version='1.0.0'
function sample(epoch=1){
  const scope={book:'shop',branch:'trial',epoch,rules:'ordinary-1',policy:'daily-2'}
  const grant={scope,actor:'q',channel:'local',audience:['k'],purpose:'act',materials:['u1'],display:false}
  const request={version,op:'attempt',scope,actor:'q',at:0,channel:'local',audience:['k'],purpose:'act',
    body:{window:'w1',action:'borrow',object:'u1',owner:'k'},id:'loan-1',until:1,expected:{object:1}}
  return {grant:copy(grant),request:copy(request)}
}
function openLoan({reply='lend',revision=1,epoch=1}={}){
  demand(['lend','refuse'].includes(reply)&&[1,2].includes(revision)&&Number.isSafeInteger(epoch)&&epoch>=1,'fixture')
  const {scope}=sample(epoch).grant
  const initial={scope,now:0,next:1,indexed:true,address:1,sources:[],observations:[],
    items:[{ref:'u1',revision,owner:'k',reply,licensedTo:null}],
    windows:[{ref:'w1',actor:'q',from:0,until:1,objects:['u1']}]}
  const book=support({licensed:false})
  Object.assign(book,{book:scope.book,branch:scope.branch})
  let w=new World(book),history=[],frozen=false
  function issue(grant,request,{disconnect=false}={}){
    const fail=code=>({version,op:'attempt',status:'rejected',code,data:null})
    if(frozen||request?.op!=='attempt')return fail('scope')
    // Validate on a scratch route. Nothing becomes visible unless both
    // the independent permission response and the actual world agree.
    const gate=new TrialHost(initial)
    for(const r of history)gate.issue(r.grant,r.request)
    const r=gate.issue(grant,request)
    if(!['ok','blocked'].includes(r.status))return r
    if(!history.length){
      const staging=World.restore(w.save())
      const proposal=staging.do('artist',{op:'borrow',item:'stand'},'request')
      demand(proposal.code==='requested'&&staging.links('permit').length===0,'request')
      const response=staging.do('owner',{op:'answer',item:'stand',to:'artist',allow:reply==='lend'},'response')
      demand(response.code===(r.status==='ok'?'lent':'refused')&&
        staging.links('permit','stand','artist').length===(r.status==='ok'?1:0),'decision')
      w=staging
      history=copy([{grant,request}])
      if(disconnect)throw Error('after-commit')
    }
    return r
  }
  function state(){
    return {permission:w.links('permit','stand','artist').length===1,occupied:!!w.links('on',null,'stand').length,
      holder:w.links('held','stand')[0]?.to??null,owner:'k',decisions:w.head,windowUsed:history.length===1}
  }
  function checkpoint(){
    const data=copy({format:'loan/1',epoch,reply,revision,history,events:w.events()})
    return {...data,checksum:hash(data)}
  }
  return Object.freeze({issue,state,checkpoint,freeze(){frozen=true;return checkpoint()}})
}
function restoreLoan(saved){
  const {checksum,...data}=copy(saved)
  demand(hash(data)===checksum&&data.format==='loan/1'&&data.history.length<=1,'integrity')
  const epoch=data.epoch+1,loan=openLoan({...data,epoch})
  for(const x of data.history){
    x.grant.scope.epoch=x.request.scope.epoch=epoch
    loan.issue(x.grant,x.request)
  }
  demand(hash(loan.checkpoint().events)===hash(data.events),'replay')
  return loan
}
function overload(){
  const {w,verdicts}=bench(true)
  return {result:verdicts.at(-2),first:w.links('on','first','board').length,
    second:w.links('held','second','artist').length,occupied:w.links('on','board','stand').length}
}
module.exports={sample,openLoan,restoreLoan,overload}
