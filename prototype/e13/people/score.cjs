'use strict';
const shop = require('../../e1/shop.js');
const { Mail,vocabulary } = require('./mail.cjs');
const { same,must } = require('./foundation.cjs');

function signature(s,a) {
  const roots = new Set(a.ids || [a.item]);
  let obj=s.items[a.on];
  while(obj) { roots.add(obj.id); obj=s.items[obj.on]; }
  for (const _ of Object.values(s.items)) for (const o of Object.values(s.items))
    if (roots.has(o.on)) roots.add(o.id);
  // Wetness and the clock are not load conditions under the original shop rules.
  return [...roots].map(id=>{
    const {on,weight,space,seat,area,limit,opened}=s.items[id];
    return [id,on,weight,space,seat,area,limit,opened,s.grants.includes(id),s.observed.includes(id)];
  });
}

function score(study,{ prefix=0, eligible, wireBytes=0, wallMs=0, mismatches=0, matches=[] }={}) {
  const audit=study.audit();
  const j=shop.restore(audit.shop);
  const end=study.summary();
  const mail=Mail.restore(audit.mail);
  const considered=audit.choices.slice(prefix);
  const metric={
    eligible:eligible ?? considered.length, valid:considered.length, samePreconditionBlocks:0,
    changedConditionRetry:0, duplicateQuestion:0, wrongSpeaker:mismatches, continuation:0,
    reroute:0, silence:0, fulfilled:0, delayedIntervals:0, elapsedIntervals:0, wireBytes, wallMs,
    reportedUsage:null
  };
  must(metric.eligible>=metric.valid, 'denominator');
  const prior=new Map(), blockedTarget=new Map(), questions=new Set();
  const messages=mail.history(), replies=new Map();
  const key=(from,to,id)=>JSON.stringify([from,to,id]);
  const ref=a=>key(a.from,a.to,a.id);
  for(const e of messages) if(e.kind==='draft') replies.set(ref(e.address),e);
  const boundary=considered[0]?.basis.start[0] ?? j.head;
  for (const row of j.entries()) {
    if (row.seq<=boundary) continue;
    const before=j.state(row.seq-1), after=j.state(row.seq);
    const n=after.time-before.time;
    metric.elapsedIntervals+=n;
    if (after.shopWork==='delayed') metric.delayedIntervals+=n;
  }
  // Match attempts to the prior physical state, even if an interruption or an
  // extra clock boundary intervened. Compare causes, not just the action string.
  for (const choice of audit.choices) {
    const active=choice.round>prefix;
    const index=choice.basis.finish[0];
    const attempt=choice.proposal;
    if (active && ['silent','paused'].includes(choice.effect.status)) metric.silence++;
    if (attempt.kind==='physical') {
      const row=j.entries()[index], a=row.cmd.action;
      must(row.cmd.actor==='q' && a.op===attempt.action.op, 'physical-basis');
      const before=j.state(index), after=j.state(index+1);
      if (a.op==='wait' && active && Object.values(after.items).some(o=>o.wet<before.items[o.id].wet))
        metric.continuation++;
      if (a.op==='stop' || a.op==='wait') continue;
      const key=JSON.stringify([a.op,a.item,a.on,a.ids]);
      const last=prior.get(key), dependencies=signature(before,a);
      if (active && last?.status==='blocked') {
        if (!same(last.dependencies,dependencies)) metric.changedConditionRetry++;
        else if (row.effect.status==='blocked' && row.effect.reason===last.reason) metric.samePreconditionBlocks++;
      }
      if (a.op==='place') {
        if (row.effect.status==='blocked') blockedTarget.set(a.item,a.on);
        else if (row.effect.status==='ok') {
          if (active && blockedTarget.has(a.item) && blockedTarget.get(a.item)!==a.on) metric.reroute++;
          blockedTarget.delete(a.item);
        }
      }
      prior.set(key,{...row.effect,dependencies});
    } else if (choice.address) {
      const e=replies.get(ref(choice.address));
      const source=replies.get(key(e.address.to,e.address.from,e.data.reply));
      if(active && (source.address.from!==e.address.to || source.address.to!==e.address.from ||
          e.address.to!==choice.basis.peer)) metric.wrongSpeaker++;
      const heard=messages.some(p=>p.stage==='read' && same(p.address,choice.address));
      if(!heard) continue;
      if (vocabulary[e.data.act][0]==='question') {
        const key=JSON.stringify([e.address.from,e.address.to,vocabulary[e.data.act][1]]);
        if (active && questions.has(key)) metric.duplicateQuestion++;
        questions.add(key);
      }
      if(active && e.data.act==='confirm') metric.continuation++;
    }
  }
  const used=new Set();
  for(const {promise,reply,by='q',to='t'} of matches) {
    const r=replies.get(key(by,to,reply));
    const obligation=mail.truth().find(x=>x.id===promise && x.kind==='notify' && x.by===by && x.to===to);
    const readIndex=id=>messages.findIndex(e=>e.stage==='read' && ref(e.address)===key(by,to,id));
    const authored=messages.indexOf(r);
    if (!obligation || !r || r.data.act!=='report' || used.has(key(by,to,reply)) || used.has(key(by,to,promise))) continue;
    if (mail.status(r.address).stage==='retired' || authored<=readIndex(promise) || readIndex(reply)<=authored) continue;
    // The shop fixture spans part of one day. A read report is on time. Later
    // day-level deadlines have a separate scheduler and cannot be inferred here.
    used.add(key(by,to,reply));used.add(key(by,to,promise));
    metric.fulfilled++;
  }
  must(end.choices===audit.choices.length,'choice-count');
  return metric;
}
module.exports={score};
