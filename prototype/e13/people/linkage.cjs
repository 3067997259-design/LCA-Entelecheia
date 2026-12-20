'use strict';
// Additional diagnostic, deliberately separate from the frozen E1.3-3 policy.
// A topic continuation is a host-attested reference, not a keyword match.
const { Mail,vocabulary }=require('./mail.cjs');
const { pack,same,digest,plan }=require('./foundation.cjs');
const { localCall }=require('./local-call.cjs');
const { input }=require('./fixture.cjs');

function projectExchange(mail,who,peer,continuation,{label,display}={}) {
  const active=mail.focus(who,peer);
  if(!active) return pack({current:null,recent:[]});
  const pair=mail.history().filter(e=>e.address &&
    ((e.address.from===who && e.address.to===peer) || (e.address.from===peer && e.address.to===who)));
  const sent=pair.filter(e=>e.kind==='draft' && mail.status(e.address).stage!=='retired');
  const items=[];
  for (const e of pair) {
    if (!(e.address.from===who ? e.stage==='sent' : e.stage==='read')) continue;
    const d=sent.find(x=>same(x.address,e.address));
    if (d) items.push(d);
  }
  const allowed=items.filter(m=>m.address.to!==who || m.address.id!==active.id).slice(-plan.caps.dialogue);
  const key = row=>{
    const n=allowed.indexOf(row);
    return n<0?null:'r'+(n+1);
  };
  const previous=allowed.find(m=>same(m.address,continuation));
  const current={ speaker:peer,audience:who,kind:vocabulary[active.current.act][0],mode:'read',
    label:label || peer,continues:key(previous),topic:display?.current || vocabulary[active.current.act][1] };
  const recent=allowed.map(d=>{
    const from=d.address.from;
    const kind=vocabulary[d.data.act][0];
    return {source:key(d),speaker:from,audience:d.address.to,kind,
      mode:from===who?'sent':'read',replyTo:key(allowed.find(x=>x.address.to===from && x.address.id===d.data.reply)),
      topic:display?.[kind] || vocabulary[d.data.act][1]};
  });
  return pack({current,recent});
}

function inferExchange({current,recent}) {
  const question=recent.find(x=>x.source===current?.continues && x.kind==='question' &&
    x.mode==='read' && x.speaker===current.speaker && x.audience===current.audience);
  const answer=question && recent.find(x=>x.kind==='answer' && x.mode==='sent' &&
    x.speaker===current.audience && x.audience===current.speaker && x.replyTo===question.source);
  return answer ? {intent:'continue',basis:[question.source,answer.source]} : {intent:'clarify',basis:[]};
}

async function probe(variant) {
  const mail=new Mail();
  mail.meet('t','q','prior-id');
  mail.meet('w','q','second-id');
  const a=input(mail,'t','q','question','shell',{stage:variant==='unread'?'delivered':'read'});
  if(variant==='unrelated') {
    input(mail,'t','q','second','shell');
    input(mail,'q','t','answer','blue',{reply:'second'});
  } else if (variant!=='unread') input(mail,'q','t','answer','blue',{reply:'question',
    stage:variant==='draft'?'draft':'sent'});
  if (variant==='retired') mail.prove(a,'withdrawn',0);
  const peer=variant==='wrong-audience'?'w':'t';
  input(mail,peer,'q','follow','follow');
  const ref=variant==='stale'?{...a,version:2}:a;
  const display=variant==='alternate'?{current:'形状还记得吗',question:'纽扣的样式',answer:'方的'}:undefined;
  const opts={label:variant==='rename'?'交换后的称呼':undefined,display};
  const before=projectExchange(mail,'q',peer,ref,opts);
  const after=projectExchange(Mail.restore(mail.snapshot()),'q',peer,ref,opts);
  let observed;
  const res=JSON.parse(await localCall(after,inferExchange,{inspect:raw=>observed=JSON.parse(raw)}));
  return {variant,expected:['original','alternate','rename'].includes(variant)?'continue':'clarify',
    actual:res,unchanged:same(before,observed),projection:digest(observed)};
}
module.exports={projectExchange,inferExchange,probe};
