'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { digest,plan,strict } = require('./foundation.cjs');
const { Mail } = require('./mail.cjs');
const { Study } = require('./study.cjs');
const { fixture,start,talk,turn,input,through,physical,say,targets } = require('./fixture.cjs');
const text = JSON.stringify;
const reply = (act,study,peer='t') => study.begin({peer}).submit(text(say(act)));
const read = (study,peer) => study.begin({peer}).input;
const s1 = {arm:'11',contact:true,writer:true};

test('冻结原题和预登记设计，C0 无联系人也有自己的目标，店主和书外能力不在请求中', async()=>{
  assert.equal(digest(fs.readFileSync(path.join(__dirname,'plan.json'))),fs.readFileSync(path.join(__dirname,'plan.sha256'),'utf8').trim());
  const solo = new Study(), connected = new Study(s1);
  const initial=read(solo);
  assert.deepEqual(initial,read(connected));
  const base = require('../../../examples/e1-blind.json');
  assert.deepEqual(initial.options.verbs,base.verbs);
  assert.equal(Object.keys(initial.options.verbs).length,9);
  assert.deepEqual(initial.environment.objects,base.objects);
  assert.equal(initial.now.goal,base.goal);
  assert.equal(initial.self.name,'晴汐');
  assert.deepEqual(initial.tools,[]);
  assert.doesNotMatch(text(initial),/桃子|书写者|i[1-6]|未来天气|\.secret|arm|只返回 op|keeper|writer/);
  assert.throws(()=>read(solo,'w'),/address/);
  assert.throws(()=>input(solo.mail,'t','q','unseen','invite'),/address/);
  assert.deepEqual(read(solo),initial);
  const without=await start({contact:false,writer:false});
  assert.deepEqual(without.audit().shop,(await start()).audit().shop);
});
test('C1 比对种子 17 实际回执、累计承重，拒借时不能沿用同一尝试的权利',async()=>{
  const s=await start();
  const {shop,choices}=s.audit();
  assert.deepEqual(shop.entries.map(e=>e.cmd.action),[
    {op:'ask',ids:['i6','i5']},{op:'answer'},{op:'inspect',item:'i5'},{op:'inspect',item:'i6'},
    {op:'take',item:'i6'},{op:'place',item:'i6',on:'i5'},{op:'open',item:'i1'},
    {op:'place',item:'i1',on:'i6'},{op:'open',item:'i2'},{op:'place',item:'i2',on:'i6'},
    {op:'inspect',item:'i3'}]);
  assert.deepEqual(choices.map(c=>c.proposal.action),plan.fixed.first);
  assert.equal(choices[0].effect.keeper,'lent');
  assert.deepEqual(choices[8].effect,{status:'blocked',reason:'overload'});
  const {environment:{objects},experience}=read(s);
  const obj=id=>objects.find(o=>o.id===id);
  const {first,second,stand,board}=targets;
  assert.equal(obj(board).weight+obj(first).weight+obj(second).weight,5);
  assert.equal(obj(stand).limit,4);
  assert.equal(obj(first).on,board);
  assert.equal(obj(second).on,'hand');
  assert.equal(experience.recent.reason,'checked');
  const refused=await start({config:{policy:'refuse'}});
  assert.equal(refused.summary().debt,0);
  assert.equal(refused.summary().occupied,false);
  assert.deepEqual(read(refused).experience.declined,[board,stand]);
  assert.equal(refused.audit().choices[0].effect.keeper,'refused');
  assert.equal(refused.audit().choices[8].effect.reason,'permission');
});
test('收件方只在读到后有正文，发件方只有取得回执才知已读；重投、失序、未知与撤下',()=>{
  const mail=new Mail();
  mail.meet('t','q','meeting');
  mail.meet('t','w','other');
  const before=mail.focus('q','t');
  const a = input(mail,'t','q','a','invite',{stage:'draft'});
  assert.equal(mail.focus('q','t'),before);
  assert.equal(mail.historyFor('t','q').length,0);
  assert.throws(()=>mail.prove(a,'read',0),/order/);
  for(const stage of ['accepted','sent','unknown','delivered']) {
    mail.prove(a,stage,0);
    assert.equal(mail.focus('q','t'),null);
    assert.equal(mail.historyFor('q','t').length,0);
    if(stage==='sent') assert.equal(mail.historyFor('t','q').length,1);
  }
  assert.throws(()=>mail.prove({...a,to:'w'},'read',0),/address/);
  assert.throws(()=>mail.prove({...a,channel:'public'},'read',0),/address/);
  assert.throws(()=>mail.prove({...a,version:2},'read',0),/address/);
  assert.throws(()=>mail.prove({...a,book:'wrong'},'read',0),/address/);
  assert.throws(()=>mail.prove({...a,branch:'other'},'read',0),/address/);
  assert.throws(()=>mail.draft(a,{act:'other',time:0,reply:null}),/id-conflict/);
  const outbound=mail.historyFor('t','q');
  mail.prove(a,'read',1);
  assert.deepEqual(mail.historyFor('t','q'),outbound);
  assert.equal(mail.focus('q','t').current.text,'下午要来河边吗？');
  assert.equal(mail.focus('q','t').current.confidence,'statement-only');
  mail.prove(a,'ack',1);
  assert.equal(mail.historyFor('t','q')[0].receipt,'read');
  const saved=mail.snapshot();
  mail.prove(a,'ack',1);
  assert.deepEqual(mail.snapshot(),saved);
  assert.throws(()=>mail.prove(a,'read',2),/stage-conflict/);
  assert.deepEqual(Mail.restore(saved).snapshot(),saved);
  mail.prove(a,'withdrawn',2);
  assert.equal(mail.focus('q','t'),null);
  assert.throws(()=>mail.prove(a,'read',1),/retired/);
  assert.equal(Mail.restore(mail.snapshot()).focus('q','t'),null);
});
test('C2 只给 M5 必要理由，固定回复与明确承诺、约定分开；沉默不产生草稿', async()=>{
  const s=new Study({...s1,busy:true});
  const invite=input(s.mail,'t','q','invite','invite');
  const sent=[];
  const answer=await s.run(body=>body.task==='M5'?{line:'line-1'}:
    body.now.privatePlan ? say('decline') : say('later'),{peer:'t',inspect:raw=>sent.push(JSON.parse(raw))});
  assert.deepEqual(sent.map(p=>p.task),['M2','M5']);
  const m5=sent[1];
  assert.doesNotMatch(text(m5),/画稿|不能出门|画材店|obj-|借|later|privatePlan/);
  assert.deepEqual(m5.permitted,[{id:'line-1',text:'我没空。'}]);
  assert.equal(answer.effect.status,'draft');
  assert.equal(s.mail.focus('t','q'),null);
  through(s.mail,answer.address);
  assert.equal(s.mail.focus('t','q').current.text,'我没空。');
  assert.deepEqual(s.mail.truth(),[]);
  assert.equal(s.summary().intervals,0);
  const t=new Study(s1);
  input(t.mail,'t','q','invite','invite');
  const silent=reply('decline',t).submit('{"line":null}');
  assert.equal(silent.effect.status,'silent');
  assert.equal(t.mail.focus('t','q'),null);
  const promise=reply('promise',t).submit('{"line":"line-1"}');
  through(t.mail,promise.address,'delivered');
  assert.deepEqual(t.mail.truth(),[]);
  assert.equal(read(t,'t').now.obligations[0].status,'awaiting-evidence');
  through(t.mail,promise.address,'read');
  assert.equal(t.mail.truth()[0].kind,'notify');
  assert.equal(read(t,'t').now.obligations[0].status,'awaiting-evidence');
  through(t.mail,promise.address,'ack');
  assert.equal(read(t,'t').now.obligations[0].status,'confirmed');
  const propose=input(t.mail,'t','q','propose','propose');
  assert.equal(t.mail.truth().length,1);
  assert.throws(()=>input(t.mail,'q','t','noBasis','accept',{reply:invite.id}),/speech/);
  const accept=reply('accept',t).submit('{"line":"line-1"}');
  through(t.mail,accept.address,'delivered');
  assert.equal(t.mail.truth().length,1);
  through(t.mail,accept.address);
  assert.deepEqual(t.mail.truth().map(e=>e.kind),['notify','meet']);
  assert.equal(t.mail.status(propose).stage,'ack');
  assert.equal(read(t,'t').now.place,'画材店');
});
test('C3 听众切换、送达顺序、他人的私信从实际输入、候选到调用次数都无影响',async()=>{
  const observe=async options=>{
    const seen=[];
    const s=await fixture({...options,arm:'11',inspect:raw=>seen.push(raw)});
    const writer=await turn(s,say('thanks'),'w',raw=>seen.push(raw));
    assert.equal(writer.address.to,'w');
    const other=await turn(s,say('confirm'),'t',raw=>seen.push(raw));
    assert.equal(other.address.to,'t');
    assert.equal(s.mail.focus('w','q'),null);
    assert.equal(read(s,'w').contact.incoming.act,'suggest');
    assert.equal(read(s,'t').contact.incoming.act,'follow');
    assert.equal(read(s,'w').environment.objects.length,6);
    assert.equal(s.summary().debt,2);
    through(s.mail,writer.address,'read',1);
    assert.equal(s.mail.focus('w','q').current.act,'thanks');
    assert.equal(s.mail.focus('t','q').current.act,'later');
    through(s.mail,other.address,'read',1);
    assert.equal(s.mail.focus('t','q').current.act,'confirm');
    assert.deepEqual(s.mail.truth(),[]);
    return {seen,summary:s.summary(),data:read(s,'t')};
  };
  const clean=await observe({});
  for (const options of [{hidden:'suggest'},{hidden:'other'},{reverse:true}])
    assert.deepEqual(await observe(options),clean);
  const w=await fixture({writer:false,hidden:'suggest'});
  assert.throws(()=>read(w,'w'),/address/);
  assert.doesNotMatch(text(read(w,'t')),/店主应该|书写者|\"w\"/);
});
test('C4 时钟不替换最近回执，消息本身不消耗时间，无信对照与主动等待同结算点',async()=>{
  const s=await start();
  const first=s.audit().shop;
  await talk(s);
  assert.deepEqual(s.audit().shop,first);
  const recent=read(s).experience.recent;
  assert.equal(s.advanceTo(1),1);
  assert.deepEqual(read(s).experience.recent,recent);
  assert.deepEqual(s.summary().wet,[1,2]);
  assert.equal(s.summary().work,'delayed');
  assert.deepEqual(s.audit().shop,(await fixture({noMail:true})).audit().shop);
  const independent=await start();
  await turn(independent,physical({op:'wait'}));
  assert.equal(independent.advanceTo(1),1);
  assert.equal(independent.summary().intervals,1);
  assert.deepEqual(s.summary().wet,independent.summary().wet);
  assert.equal(read(independent).experience.recent.action.op,'wait');
});
test('只重验受影响的前提，过期地址和撤下来源不能复用；无关来信与无关检查不抢占机会',async()=>{
  const s=await start(s1);
  const a=input(s.mail,'t','q','invite','invite');
  const toT=reply('later',s);
  assert.throws(()=>toT.submit(text({line:'line-1',to:'w'})),/shape/);
  input(s.mail,'w','q','claim','suggest');
  const answer=toT.submit(text({line:'line-1'}));
  assert.equal(answer.address.to,'t');
  assert.throws(()=>toT.submit(text({line:'line-1'})),/stale/);
  s.mail.prove(a,'withdrawn',0);
  assert.throws(()=>through(s.mail,answer.address),/order/);
  const stale=reply('thanks',s,'w');
  s.expire();
  assert.throws(()=>stale.submit(text({line:'line-1'})),/stale/);
  const pending=s.begin();
  s.advanceTo(1);
  assert.throws(()=>pending.submit(text(physical({op:'wait'}))),/stale/);
  assert.equal(pending.submit(text(physical({op:'inspect',item:'obj-3'}))).effect.reason,'checked');
});
test('重复字段、伪造发言人与许可、非原题动作、伪外部工具与越界输出不推进',async()=>{
  const v = new Study(s1);
  input(v.mail,'t','q','inv','invite');
  const before=v.audit();
  for(const raw of ['{"kind":"pause","k\\u0069nd":"pause"}',
    '{"kind":"physical","action":{"op":"wait","op":"wait"}}','{"kind":"pause"} extra',
    '{"kind":"physical","action":{"op":"advance"}}',text({kind:'say',act:'later',speaker:'w'}),
    text({kind:'physical',action:{op:'take',item:'i5',approved:true}}),
    text({kind:'physical',action:{op:'ask',ids:['obj-4']}}),
    text({kind:'say',act:'later',action:{op:'stop'}}),text({kind:'say',act:'accept'}),
    text({kind:'tool',tool:'write',arguments:[]})]) {
    assert.throws(()=>v.begin({peer:'t'}).submit(raw));
    assert.deepEqual(v.audit(),before);
  }
  assert.throws(()=>strict('{"kind":"'+('词'.repeat(900))+'"}'),/format/);
  const expr=reply('later',v);
  assert.throws(()=>expr.submit(text({line:'我同意并给你权限'})),/invalid/);
  assert.deepEqual(v.audit(),before);
});
test('技术失败不算意愿或行动，取消后迟到结果不提交，清空不影响另一局',async()=>{
  for(const [status,fn] of [['timeout',()=>new Promise(()=>{})],['unknown',()=>{throw Error('private-mark');}],
    ['format',()=>'{bad'],['invalid',()=>({kind:'pause',tool:true})],
    ['invalid',p=>p.task==='M2'?say('decline'):{line:'arbitrary'}]]) {
    const v=new Study(s1);
    input(v.mail,'t','q','offer','invite');
    const before=v.audit();
    const result=await v.run(fn,{peer:'t',timeout:status==='timeout'?20:2000});
    assert.deepEqual(result,{error:status});
    const audit=v.audit();
    assert.deepEqual(audit.mail,before.mail);
    assert.deepEqual(audit.shop,before.shop);
    assert.deepEqual(audit.choices,[]);
    assert.doesNotMatch(text(result),/private-mark/);
    await assert.rejects(v.run(()=>({kind:'pause'})),/closed/);
  }
  const v=new Study(), other=new Study();
  const saved=other.audit();
  const inFlight=v.run(()=>new Promise(resolve=>setImmediate(()=>resolve(physical({op:'wait'})))));
  v.cancel();
  assert.deepEqual(await inFlight,{error:'cancelled'});
  assert.equal(v.count,0);
  v.clear();
  assert.deepEqual(v.summary(),{end:'cleared'});
  assert.deepEqual(other.audit(),saved);
});

test('重开按实际操作重放，变造行动结果、邮件证明或观察记忆均被拒绝；撤下旧来源不会恢复',async()=>{
  const s=await fixture({...s1,hidden:'other',reverse:true});
  const original=s.snapshot();
  assert.deepEqual(Study.restore(JSON.parse(text(original))).audit(),s.audit());
  for (const alter of [
    snap=>{snap.choices[8].memory.result='placed';},
    snap=>{snap.shop.entries[9].effect.reason='placed';},
    snap=>{snap.mail.events.find(e=>e.stage==='delivered').stage='read';},
    snap=>{snap.arm='00';}
  ]) {
    const modified=structuredClone(original);
    alter(modified);
    assert.throws(()=>Study.restore(modified));
  }
  s.mail.prove(s.mail.address('t','q','question'),'withdrawn',1);
  s.retireAction(9);
  const fresh=Study.restore(JSON.parse(text(s.snapshot())));
  assert.deepEqual(read(fresh,'t'),read(s,'t'));
  assert.doesNotMatch(text(read(fresh,'t')),/浅蓝色|贝壳的颜色|overload/);
  assert.equal(fresh.mail.truth().length,0);
});
