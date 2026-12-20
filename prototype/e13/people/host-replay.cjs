'use strict';
const { Outing }=require('./return-book.cjs');
const { WorkCell,assignment,access }=require('./work-cell.cjs');
const { digest,must,copy }=require('./foundation.cjs');

// Only the trusted test driver receives setup and fault controls. No answer key,
// world log, source marker, fixture identifier or fault plan reaches a peer.
async function bookCase({read=true,reply,actions,repeat=false}) {
  const scene=new Outing(),wire=[];
  const inspect=raw=>wire.push(digest(raw));
  await scene.ask({read,inspect});
  if(reply!=='none') await scene.reply(reply==='unread'?'willing':reply,{read:reply!=='unread',inspect});
  const receipts=[];
  const binding={meet:'host',offer:'t',receive:'q',arrive:'q',return:'q'};
  for(const [i,action] of actions.entries()) {
    const cmd={id:'decision-'+i,actor:binding[action],action,item:'copy-l',version:scene.physical().version};
    const response=scene.apply(cmd);
    if(repeat) must(scene.apply(cmd)===response,'duplicate');
    receipts.push(response);
  }
  const state=scene.physical();
  return {actual:{holder:state.holder,returned:state.returned,last:receipts.at(-1)?.reason || 'none'},
    receipts,wire,details:{assent:state.assent,owner:state.owner,request:state.request,outing:state.outing,
      attempts:scene.review().attempts.length,externalCalls:0}};
}

async function workCase({actor='t',route='direct',request='original',restore,revoke,run,
  send=false,recipient='writer',courier='t',proof,repeat=false},{variant='a',inspect}={}) {
  const scene=new Outing();
  const grant={...access,route};
  if(route==='resident') grant.source='q';
  let cell=new WorkCell({grant,variant});
  const trace=[];
  const client=cell.bind(actor);
  const before=scene.view('q');
  const visitorTools=cell.bind('q').context().tools;
  const task=copy(assignment);
  if(request==='extra-page') task.pages.push('p3');
  if(request==='stale') task.version=0;
  if(request==='other-id') task.id='other';
  if(request==='forged') task.approved=true;
  const post=()=>trace.push(client.submit(task));
  post();
  if(repeat) post();
  if(revoke==='before') cell.revoke();
  if(restore==='before') cell=WorkCell.restore(cell.snapshot());
  const work=async()=>trace.push(await cell.execute({outcome:run,inspect}));
  if(run) {
    await work();
    if(repeat) await work();
  }
  if(revoke==='after') cell.revoke();
  if(restore==='after') cell=WorkCell.restore(cell.snapshot());
  const sender=cell.bind(courier);
  const deliver=()=>trace.push(sender.deliver({id:task.id,recipient}));
  if(send) deliver();
  if(proof) {
    const evidence={id:task.id,recipient,channel:'bound-result',status:proof,binding:cell.receiptRef()};
    trace.push(cell.prove(evidence));
    if(repeat) trace.push(cell.prove(evidence));
  }
  if(repeat && send) deliver();
  const {state,receipt,calls,transmissions,delivered}=cell.inspect();
  must(JSON.stringify(before)===JSON.stringify(scene.view('q')),'resident');
  return {actual:{state,receipt,calls,transmissions,delivered,error:trace.find(r=>r.error)?.error || null},trace,
    details:{resident:digest(before),visitorTools,outing:scene.view('t').outing,
      actorRequest:task.id,externalCalls:0,usage:null}};
}
module.exports={bookCase,workCase};
