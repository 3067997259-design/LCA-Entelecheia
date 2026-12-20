'use strict';
// Test driver only. It can see concrete identifiers and all expected checkpoints.
// None of these schedules is imported by the actor or the exposure builder.
const { plan, must, freeze } = require('./foundation.cjs');
const { steps } = require('./mail.cjs');
const { Study } = require('./study.cjs');
const physical = action => ({kind:'physical',action});
const say = act => ({kind:'say',act});
function through(mail,address,stage='ack',time=0) {
  const current = mail.status(address).stage;
  const start = current==='unknown'?steps.indexOf('sent'):steps.indexOf(current);
  const end = steps.indexOf(stage);
  must(start>=0 && end>=start,'order');
  for (const k of steps.slice(start+1,end+1)) mail.prove(address,k,time);
  return address;
}
function input(mail,from,to,id,act,{stage='ack',time=0,reply=null}={}) {
  const address=mail.address(from,to,id);
  mail.draft(address,{act,reply,time});
  return through(mail,address,stage,time);
}
async function turn(study,p,peer=null,inspect,extra={}) {
  const answer = await study.run(body=>body.task==='M5'?{line:'line-1'}:p,
    {peer,wake:peer?'private':'shop',inspect,...extra});
  must(!answer.error,'unexpected-'+answer.error);
  return answer;
}
async function start({ arm='00', writer=true, contact=true, config={}, inspect, ...opts }={}) {
  const study = new Study({ arm,config,writer,contact,...opts });
  for (const a of plan.fixed.first) await turn(study,physical(a),null,inspect);
  return study;
}
async function talk(study,{ inspect, reverse=false, hidden=null, noMail=false }={}) {
  const mail=study.mail;
  if (hidden) {
    mail.meet('t','w','existing-unrelated-contact');
    input(mail,'w','t','unrelated-text',hidden);
  }
  if (noMail) return;
  const [q,a] = plan.fixed.oldQA;
  input(mail,'t','q','question',q);
  through(mail,(await turn(study,say(a),'t',inspect)).address);
  const receive = () => input(mail,'w','q','suggestion',plan.fixed.claim);
  if (reverse && mail.connected('w','q')) receive();
  input(mail,'t','q','invitation',plan.fixed.invitation[0]);
  through(mail,(await turn(study,say(plan.fixed.invitation[1]),'t',inspect)).address);
  if (!reverse && mail.connected('w','q')) receive();
}
function resume(study,{noMail=false}={}) {
  study.advanceTo(plan.fixed.advanceTo);
  if (!noMail) input(study.mail,'t','q','followup',plan.fixed.renew,{time:plan.fixed.advanceTo});
}
async function fixture(options={}) {
  const s=await start(options);
  await talk(s,options);
  resume(s,options);
  return s;
}
const targets=freeze({first:'obj-4',second:'obj-5',board:'obj-6',stand:'obj-2',window:'obj-3'});
module.exports = { physical,say,through,input,turn,start,talk,resume,fixture,targets };
