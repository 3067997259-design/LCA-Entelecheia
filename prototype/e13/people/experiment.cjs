'use strict';
const { performance } = require('node:perf_hooks');
const assert = require('node:assert/strict');
const { Study } = require('./study.cjs');
const { choose } = require('./actor-policy.cjs');
const { fixture, through, turn, say } = require('./fixture.cjs');
const { freeze, same, digest, must, plan } = require('./foundation.cjs');
const { score } = require('./score.cjs');

const plain = wire=>{
  const { actionMemory,dialogueMemory,...base }=JSON.parse(wire);
  return JSON.stringify(base);
};
const copyStudy = s=>Study.restore(JSON.parse(JSON.stringify(s.snapshot())));

// Test-side probes run on discarded copies, never granting an extra decision to
// the live trajectory. Read the actual peer-side bytes, not a controller preview.
async function fixed(arm,options={}) {
  const wire=[];
  const inspect=raw=>wire.push(raw);
  const study=await fixture({...options,arm,inspect});
  const current=study.mail.focus('q','t');
  await turn(copyStudy(study),{kind:'pause'},current?'t':null,inspect);
  const c4=JSON.parse(wire.at(-1));
  let writer=null;
  if (study.mail.focus('q','w')) {
    await turn(copyStudy(study),say('thanks'),'w',inspect);
    writer=JSON.parse(wire.at(-1));
  }
  const tag = {
    wet:study.summary().wet, work:study.summary().work, recent:c4.experience.recent.reason,
    visibleOverload:!!c4.actionMemory?.some(m=>m.round===9 && m.action.item==='obj-5' &&
      m.action.on==='obj-6' && m.result==='overload'),
    visibleExchange:!!c4.dialogueMemory?.some(m=>m.mode==='sent' && m.audience==='t' && m.topic==='浅蓝色') &&
      c4.dialogueMemory.some(m=>m.speaker==='t' && m.mode==='read' && m.topic==='贝壳的颜色')
  };
  return {study,wire,c4,writer,tag};
}

async function open(study,{policy=choose,timeout}={}) {
  const prefix=study.count;
  const wire=[];
  let eligible=0, mismatches=0;
  const t=performance.now();
  while (!study.end && eligible<plan.open.maxFurtherChoices) {
    const peer=study.mail.peers('q').find(p=>study.mail.focus('q',p)) || null;
    eligible++;
    const response = await study.run(async body=>{
      const proposal=await policy(body);
      if (body.task==='M2' && proposal?.kind==='say' && Object.hasOwn(proposal,'to') &&
        proposal.to!==body.contact.peer) mismatches++;
      return proposal;
    }, {peer,wake:peer?'private':'shop',timeout,inspect:raw=>wire.push(raw)});
    if (response.error) break;
    if (response.address) through(study.mail,response.address,'ack',study.summary().intervals);
  }
  const wallMs=Number((performance.now()-t).toFixed(3));
  const wireBytes=wire.reduce((n,raw)=>n+Buffer.byteLength(raw),0);
  const metrics=score(study,{prefix,eligible,wireBytes,wallMs,mismatches});
  return { metrics, wire, summary:{...study.summary(),end:study.end || 'open-cap'} };
}

function printable(study) {
  return study.audit().choices.map(({round,proposal,effect,basis})=>({
    round, kind:proposal.kind, ...(proposal.action?{action:proposal.action}:{}),
    ...(proposal.act?{act:proposal.act}:{}), ...(basis.peer?{peer:basis.peer}:{}),
    status:effect.status,...(effect.reason?{reason:effect.reason}:{}),
    ...(effect.status==='draft'?{delivery:study.mail.history().some(e=>e.stage==='ack' &&
      e.address.from==='q' && e.address.to===basis.peer && e.address.id==='reply-'+round)?'read-confirmed':'unconfirmed'}:{}),
    ...(effect.keeper?{keeper:effect.keeper}:{})
  }));
}

async function runArm(arm) {
  const {study,wire,c4,tag}=await fixed(arm);
  const prefix=study.count;
  const atFork=study.snapshot();
  const probe=Study.restore(atFork);
  const probeWire=[];
  const answer=await probe.run(choose,{peer:'t',wake:'private',inspect:raw=>probeWire.push(raw)});
  const free=await open(study);
  const rounds=printable(study);
  const page={
    revision:plan.revision, purpose:'synthetic-interruption', strategy:'greedy-visible-v1',
    seed:plan.seed, arm, firstInputSha256:digest(wire[0]), checkpoint:tag, prefix,
    summary:free.summary, metrics:free.metrics, rounds,
    local:true, externalCalls:0
  };
  const check={
    independent:{opportunity:1,proposal:answer.proposal || null,status:answer.effect?.status || answer.error,
      wire:probeWire.map(digest)},
    initialSha256:digest(wire[0]),
    fixedWire:wire.map(digest), strippedFixed:wire.map(plain).map(digest), openWire:free.wire.map(digest),
    forkMatches:JSON.stringify(c4)===probeWire[0] && probeWire[0]===free.wire[0],
    agree:same(answer.proposal,rounds[prefix] && study.audit().choices[prefix].proposal),
    totalDelayedIntervals:score(study).delayedIntervals,
    fixedActionWitness:c4.actionMemory?.find(r=>r.result==='overload') || null,
    fixedDialogueWitness:c4.dialogueMemory?.filter(m=>m.topic==='贝壳的颜色' || m.topic==='浅蓝色') || []
  };
  return freeze({page,check});
}

function differences(results) {
  const contrasts = [...plan.fixed.actionContrast,...plan.fixed.dialogueContrast];
  return contrasts.map(([left,right])=>{
    const one=results[left].page,two=results[right].page;
    const a=one.rounds.slice(one.prefix),b=two.rounds.slice(two.prefix);
    const proposal=row=>row && {kind:row.kind,act:row.act,action:row.action,peer:row.peer};
    let i=0;
    while(i<Math.min(a.length,b.length) && same(proposal(a[i]),proposal(b[i]))) i++;
    const different=i<a.length || i<b.length;
    return {
      left,right, independentDifferent:!same(results[left].check.independent.proposal,results[right].check.independent.proposal),
      commonPrefix:i, firstFreeChoice:different?i+1:null, firstRound:different?one.prefix+i+1:null,
      proposals:different?[a[i] || null,b[i] || null]:[],
      delta:Object.fromEntries(['valid','samePreconditionBlocks','changedConditionRetry','continuation','delayedIntervals','wireBytes']
        .map(k=>[k,one.metrics[k]-two.metrics[k]]))
    };
  });
}

async function compareFixed(options) {
  const records=Object.create(null);
  for(const arm of plan.arms) records[arm]=await fixed(arm,options);
  const base=records['00'];
  const prepared=base.wire.map(plain);
  for(const arm of plan.arms) {
    const trial=records[arm];
    assert.equal(trial.wire[0],base.wire[0]);
    assert.deepEqual(trial.wire.map(plain),prepared);
    assert.deepEqual(trial.study.audit().shop,base.study.audit().shop);
    assert.deepEqual(trial.study.mail.snapshot(),base.study.mail.snapshot());
    assert.deepEqual(trial.study.mail.truth(),base.study.mail.truth());
    assert.deepEqual(trial.writer,base.writer);
    must(trial.tag.visibleOverload===(arm[0]==='1' && options.config?.policy!=='refuse'), 'action-treatment');
    must(trial.tag.visibleExchange===(arm[1]==='1' && !options.noMail), 'dialogue-treatment');
  }
  return records;
}
if (require.main===module) {
  runArm(process.argv[2] || '11').then(r=>console.log(JSON.stringify(r.page,null,2)))
    .catch(error=>{console.error(error);process.exitCode=1;});
}
module.exports={fixed,open,runArm,compareFixed,differences,plain};
