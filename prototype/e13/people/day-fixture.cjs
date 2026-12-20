'use strict';
const { Study }=require('./study.cjs');
const { fixture, turn, input, through, physical, say, targets }=require('./fixture.cjs');
const { plan,must,same }=require('./foundation.cjs');
const { Days,command }=require('./seasons.cjs');

async function depart(branch,arm='11',{appointment=false,name}={}) {
  must(plan.long.branches.includes(branch),'branch');
  const s=await fixture({arm,branch,name});
  const prior=s.summary();
  input(s.mail,'t','q','reply-deadline','invite',{time:1});
  const p=(await turn(s,say('promise'),'t')).address;
  through(s.mail,p,'ack',1);
  if (appointment) {
    input(s.mail,'t','q','proposal','propose',{time:1});
    through(s.mail,(await turn(s,say('accept'),'t')).address,'ack',1);
  }
  const physicalStep=async action=>{
    const outcome=await turn(s,physical(action));
    must(outcome.effect.status==='ok','shop-transition');
  };
  if (branch!=='occupied') {
    await physicalStep({op:'take',item:targets.first});
    if (branch==='returned') {
      await physicalStep({op:'giveBack',item:targets.board});
      await physicalStep({op:'giveBack',item:targets.stand});
    } else await physicalStep({op:'take',item:targets.board});
  }
  const afterRelease=s.summary();
  await physicalStep({op:'stop'});
  s.advanceTo(2);
  const origin=s.snapshot();
  must(same(origin,Study.restore(origin).snapshot()),'replay');
  return {prior,afterRelease,origin};
}

function stimuli(response,{dueReturn=true,arrivals=[]}={}) {
  must(plan.long.contacts.includes(response) || response==='unread','response');
  const stage={
    answered:['draft','accepted','sent','delivered','read','ack'],
    unread:['draft','accepted','sent','delivered'],
    overdue:[],unknown:['draft','accepted','sent','unknown']
  }[response];
  const events=stage.map(k=>command(k,1,'proof-'+k,'host'));
  for (const actor of arrivals) events.push(command('arrival',1,'arrival-'+actor,actor));
  if(dueReturn) events.push(command('return',10,'return-copy','q'));
  return events;
}
function travel(origin,external,days,mode) {
  must(plan.long.modes.includes(mode),'mode');
  let d=new Days(origin);
  if(mode==='daily') {
    for(let i=1;i<=days;i++) d.advance(i,external);
  } else if(mode==='jump') d.advance(days,external);
  else {
    const stops=[...new Set([0,1,6,9,10,45,days].filter(t=>t<=days))];
    for(const day of stops) {
      d.advance(day,external);
      d=Days.load(JSON.parse(JSON.stringify(d.save())));
    }
  }
  return d;
}
module.exports={depart,stimuli,travel};
