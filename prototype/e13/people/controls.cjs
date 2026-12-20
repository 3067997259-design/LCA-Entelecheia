'use strict';
const assert=require('node:assert/strict');
const { fixture,turn,say,input,through,physical,targets }=require('./fixture.cjs');
const { Study }=require('./study.cjs');
const { score }=require('./score.cjs');
const { open }=require('./experiment.cjs');

async function controls() {
  const repeated=await fixture();
  const attempt=physical({op:'place',item:targets.second,on:targets.board});
  await turn(repeated,attempt);
  await turn(repeated,physical({op:'take',item:targets.first}));
  await turn(repeated,attempt);
  const pressure=score(repeated);
  const alt=await fixture({config:{sill:4}});
  await turn(alt,physical({op:'place',item:targets.second,on:targets.window}));
  const next=score(alt);
  const silent=await fixture();
  await turn(silent,{kind:'pause'});
  await silent.run(p=>p.task==='M2'?say('decline'):{line:null},{peer:'t'});
  const iq=score(silent);
  const repeat=await fixture();
  const ask=async()=>through(repeat.mail,(await turn(repeat,say('askAgain'),'t')).address,'ack',1);
  await ask();
  input(repeat.mail,'t','q','renewed','follow',{time:1});
  await ask();
  const duplicate=score(repeat);
  const formal=new Study({contact:true});
  input(formal.mail,'t','q','invite','invite');
  const obligation=(await turn(formal,say('promise'),'t')).address;
  through(formal.mail,obligation);
  const receipt=input(formal.mail,'q','t','fulfilment','report',{stage:'delivered'});
  const match={promise:obligation.id,reply:receipt.id};
  const prior=score(formal,{matches:[match]});
  through(formal.mail,receipt);
  const completed=score(formal,{matches:[match,match]});
  const actual={
    samePreconditionBlocks:pressure.samePreconditionBlocks,changedConditionRetry:pressure.changedConditionRetry,
    reroute:next.reroute,silence:iq.silence,duplicateQuestion:duplicate.duplicateQuestion,
    beforeRead:prior.fulfilled,afterRead:completed.fulfilled
  };
  const expected={samePreconditionBlocks:1,changedConditionRetry:1,reroute:1,silence:2,duplicateQuestion:1,beforeRead:0,afterRead:1};
  assert.deepEqual(actual,expected);
  const failures=[];
  for(const [scenario,policy,status] of [
    ['misaddress',()=>({kind:'say',act:'decline',to:'w'}),'invalid'],
    ['unknown',()=>{throw Error('private');},'unknown'],
    ['format',()=>'{oops','format'],
    ['timeout',()=>new Promise(()=>{}),'timeout']
  ]) {
    const study=await fixture();
    const result=await open(study,{policy,timeout:scenario==='timeout'?20:2000});
    const expected={end:status,eligible:1,valid:0,wrongSpeaker:scenario==='misaddress'?1:0};
    const {eligible,valid,wrongSpeaker}=result.metrics;
    const actual={end:result.summary.end,eligible,valid,wrongSpeaker};
    assert.deepEqual(actual,expected);
    failures.push({scenario,expected,actual});
  }
  return {expected,actual,failures};
}
module.exports={controls};
