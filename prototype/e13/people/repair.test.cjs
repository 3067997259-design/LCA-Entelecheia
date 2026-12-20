'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const { checks,step,finish,delivered,proof,send }=require('./repair-cases.cjs');
const { WorkCell,access,assignment }=require('./work-cell.cjs');
const { Outing }=require('./return-book.cjs');
const { Study }=require('./study.cjs');
const { Days,command }=require('./seasons.cjs');
const { score }=require('./score.cjs');
const { plan }=require('./foundation.cjs');
const { depart,stimuli,travel }=require('./day-fixture.cjs');
const { input,through,turn,say,start }=require('./fixture.cjs');
const { projectExchange,inferExchange }=require('./linkage.cjs');
const before=require('../../../evidence/e13-fixes/before.json');
const reload=s=>Study.restore(JSON.parse(JSON.stringify(s.snapshot())));
const privateTurn=s=>s.begin({peer:'t',wake:'private'});

test('逐项复核原 24 个失败和 1 个正确对照，沿用相同刺激与预期',async()=>{
  const actual=await checks();
  assert.equal(before.length,25);
  assert.equal(before.filter(r=>!r.pass).length,24);
  assert.equal(new Set(actual.map(r=>r.id)).size,25);
  const signature=rows=>rows.map(({id,stimulus,expected})=>({id,stimulus,expected}));
  assert.deepEqual(signature(actual),signature(before));
  for(const check of actual) assert.deepEqual(check.actual,check.expected,check.id);
});

test('同序号对话换了真实依据，重建后输入相同也要拒绝 M2 和 M5 旧提交',async()=>{
  for(const arm of plan.arms) {
    const s=new Study({contact:true,writer:true,arm});
    const source=input(s.mail,'w','q','first','invite');
    input(s.mail,'q','w','accepted','promise',{reply:'first'});
    input(s.mail,'t','q','invite','invite');
    const old=privateTurn(s);
    const reply=old.submit(JSON.stringify(say('later')));
    s.mail.prove(source,'withdrawn',0);
    input(s.mail,'w','q','second','invite');
    input(s.mail,'q','w','new-promise','promise',{reply:'second'});
    const fresh=privateTurn(s);
    assert.deepEqual(fresh.input,old.input);
    assert.throws(()=>old.submit('{"kind":"pause"}'),/stale/);
    assert.throws(()=>reply.submit('{"line":"line-1"}'),/stale/);
    assert.equal(s.count,0);
    assert.equal(fresh.submit('{"kind":"pause"}').effect.status,'paused');
    assert.deepEqual(reload(s).snapshot(),s.snapshot());
    const physically=await start({arm});
    const inFlight=physically.begin();
    assert.equal(inFlight.input.experience.recent.reason,'checked');
    physically.retireAction(10);
    assert.throws(()=>inFlight.submit('{"kind":"pause"}'),/stale/);
    assert.equal(reload(physically).begin().input.experience.recent,null);
    assert.deepEqual(physically.summary().wet,[2,2]);
  }
});

test('对向信件及隐藏地址可以同号，核对、旧问续答和履行计分按双方与内容来源分别绑定',async()=>{
  const s=new Study({contact:true,writer:true,arm:'11'});
  s.mail.meet('t','w','prior');
  input(s.mail,'w','t','reply-1','other');
  const question=input(s.mail,'t','q','reply-1','shell');
  const answer=(await turn(s,say('blue'),'t')).address;
  assert.equal(answer.id,question.id);
  through(s.mail,answer);
  input(s.mail,'t','q','again','follow');
  assert.equal(inferExchange(projectExchange(s.mail,'q','t',question)).intent,'continue');
  assert.deepEqual(privateTurn(s).input.dialogueMemory.map(m=>m.kind),['question','answer']);
  const response=await turn(s,say('confirm'),'t');
  through(s.mail,response.address);
  input(s.mail,'t','q','later','invite');
  const promise=(await turn(s,say('promise'),'t')).address;
  through(s.mail,promise);
  const match={promise:promise.id,reply:'result'};
  input(s.mail,'w','t','result','report');
  assert.equal(score(s,{matches:[match]}).fulfilled,0);
  const report=input(s.mail,'q','t','result','report',{stage:'delivered'});
  assert.equal(score(s,{matches:[match]}).fulfilled,0);
  through(s.mail,report);
  assert.equal(score(s,{matches:[match,match]}).fulfilled,1);
  s.mail.prove(report,'withdrawn',0);
  assert.equal(score(reload(s),{matches:[match]}).fulfilled,0);
  assert.equal(score(reload(s)).wrongSpeaker,0);
});

test('每对联系人有独立预算，每封可完整容纳未知、后补证明及撤下，额度用完仍能保存恢复',()=>{
  const s=new Study({contact:true,writer:true});
  s.mail.meet('w','t','prior');
  const base=s.begin().input;
  for (const [from,to] of [['w','t'],['w','q'],['t','q']]) {
    for(let i=0;i<170;i++) {
      const a=input(s.mail,from,to,'id-'+i,'note',{stage:'sent'});
      s.mail.prove(a,'unknown',0);
      through(s.mail,a);
      s.mail.prove(a,'withdrawn',0);
    }
    const n=s.mail.length;
    assert.throws(()=>input(s.mail,from,to,'excess','note'),/limit/);
    assert.equal(s.mail.length,n);
    assert.deepEqual(s.begin().input,base);
  }
  assert.equal(s.mail.length,4083);
  assert.deepEqual(reload(s).snapshot(),s.snapshot());
});

test('收件与证明必须在已结算时刻内，重开需要原地址重绑，单次发送只能消费一份原问',async()=>{
  const s=new Study({contact:true,arm:'11'});
  const a=input(s.mail,'t','q','request','invite',{stage:'delivered'});
  assert.throws(()=>s.mail.prove(a,'read',1),/future/);
  assert.equal(s.mail.focus('q','t'),null);
  s.advanceTo(1);
  const resumed=reload(s);
  assert.throws(()=>resumed.mail.prove(a,'read',1),/address/);
  assert.throws(()=>resumed.mail.prove(structuredClone(a),'read',1),/address/);
  const current=resumed.mail.address('t','q','request');
  resumed.mail.prove(current,'read',1);
  const one=(await turn(resumed,say('promise'),'t')).address;
  const two=(await turn(resumed,say('later'),'t')).address;
  through(resumed.mail,one,'accepted',1);
  through(resumed.mail,two,'accepted',1);
  through(resumed.mail,one,'ack',1);
  assert.throws(()=>through(resumed.mail,two,'sent',1),/answered/);
  resumed.mail.prove(one,'withdrawn',1);
  assert.throws(()=>through(resumed.mail,two,'sent',1),/answered/);
  assert.equal(resumed.mail.truth().length,0);
  assert.equal(reload(resumed).mail.focus('q','t'),null);
});

test('重逢恢复本人依据，记忆仍按组与听众分开，释放和跨日都回到必要精度',async()=>{
  for(const arm of plan.arms) {
    const {origin}=await depart('free',arm,{name:'换名的旅人'});
    const d=new Days(origin);
    d.advance(1,stimuli('unread'));
    d.reunite('m1');
    const p2=d.workingSet();
    assert.equal(p2.self.name,'换名的旅人');
    assert.equal(p2.self.reason,'画稿需要参考两册书');
    assert.equal(p2.self.shop.debt,2);
    assert.equal(p2.self.obligations[0].progress,'due-without-confirmation');
    assert.equal(p2.pastActions,undefined);
    assert.equal(p2.pastDialogue,undefined);
    assert.doesNotMatch(JSON.stringify([d.view('keeper'),d.view('t')]),/旅人|画稿|画袋|贝壳|浅蓝色/);
    d.reunite('m1',true);
    const p4=d.workingSet();
    assert.deepEqual(p4.self,p2.self);
    assert.equal(!!p4.pastActions,arm[0]==='1');
    assert.equal(!!p4.pastDialogue,arm[1]==='1');
    if (p4.pastDialogue) {
      assert.ok(p4.pastDialogue.some(m=>m.topic==='浅蓝色'));
      assert.ok(p4.pastDialogue.every(m=>[m.speaker,m.audience].sort().join(',')==='q,t'));
    }
    assert.deepEqual(Days.load(d.save()).workingSet(),p4);
    d.release();
    assert.equal(d.level,'P3');
    assert.equal(d.cacheSize,0);
    d.advance(2,[command('read',2,'read','host')]);
    d.reunite('m2',true);
    assert.equal(d.workingSet().self.obligations.length,1);
    d.advance(3,[command('ack',3,'ack','host')]);
    assert.equal(d.level,'P3');
    d.reunite('m3',true);
    assert.equal(d.workingSet().self.obligations.length,0);
    d.advance(100);
    assert.equal(d.level,'P1');
    assert.equal(d.workingSet().pastDialogue,undefined);
    assert.deepEqual(Days.load(d.save()).review(),d.review());
  }
});

test('期限只保留有依据的一方，已退休的来信和承诺分别退出，提前结清在三种推进方式一致',async()=>{
  const {origin}=await depart('returned','11',{appointment:true});
  for (const act of ['accept','promise','propose']) {
    const s=Study.restore(origin);
    const row=s.mail.history().find(e=>e.kind==='draft' && e.data.act===act);
    s.mail.prove(row.address,'withdrawn',2);
    const d=new Days(s.snapshot());
    const retained=act==='promise'?'appointment':'reply';
    assert.deepEqual(d.workingSet().due.map(x=>x.kind),[retained,'library']);
    if(retained==='appointment') {
      assert.throws(()=>d.advance(1,stimuli('answered')),/delivery/);
      assert.deepEqual(d.save().rows,[]);
    }
    const arrivals=retained==='appointment'?['q','t']:[];
    const events=stimuli(retained==='appointment'?'overdue':'answered',{arrivals,dueReturn:false});
    events.push(command('return',1,'early','q'));
    const runs=plan.long.modes.map(mode=>travel(s.snapshot(),events,100,mode).review());
    for(const r of runs) {
      assert.deepEqual(r,runs[0]);
      assert.equal(r.reply,retained==='reply'?'fulfilled':'none');
      assert.equal(r.appointments,retained==='appointment'?'met':'none');
      assert.equal(r.history.filter(x=>x.command.kind==='deadline').length,1);
      assert.equal(r.next,null);
      assert.equal(r.level,'P1');
    }
  }
});

test('日历输入和重逢预检不写半条，冲突编号与非布尔精度不会挡住后来归还',async()=>{
  const {origin}=await depart('returned');
  const d=new Days(origin);
  const prior=d.save();
  for(const bad of [command('ack',1,'early','host'),command('delivered',1,'draft','host'),
    command(['read'],1,'read','host'),command('draft',1,'clock-due-10','host')]) {
    assert.throws(()=>d.advance(1,[command('draft',1,'draft','host'),bad]));
    assert.deepEqual(d.save(),prior);
  }
  d.advance(1,stimuli('answered'));
  const after=d.save();
  for(const flag of [0,1,'false',[],{},null]) {
    assert.throws(()=>d.reunite('x',flag),/precision/);
    assert.deepEqual(d.save(),after);
  }
  d.reunite('x',true);
  const met=d.save();
  d.reunite('x',true);
  assert.deepEqual(d.save(),met);
  d.advance(10,stimuli('answered'));
  assert.equal(d.review().library.status,'returned');
});

test('代还双方分别核布尔凭据，错类型和并发重入不争用第二次决定，归还后位置封闭',async()=>{
  for(const value of ['false','true',null,[],{},0,1,undefined]) {
    const s=new Outing();
    const before=s.review();
    let calls=0;
    const options={read:value,inspect:()=>calls++};
    await assert.rejects(s.ask(options),/proof/);
    assert.deepEqual(s.review(),before);
    await s.ask();
    const requested=s.review();
    await assert.rejects(s.reply('willing',options),/proof/);
    assert.deepEqual(s.review(),requested);
    assert.equal(calls,0);
  }
  const s=new Outing();
  let calls=0;
  const inspect=()=>calls++;
  const first=s.ask({inspect});
  await assert.rejects(s.ask({inspect}),/busy/);
  await first;
  const reply=s.reply('willing',{inspect});
  await assert.rejects(s.reply('decline',{inspect}),/busy/);
  await reply;
  assert.equal(calls,2);
  const receipts=finish(s);
  const done=s.physical();
  for(const [action,actor] of [['meet','host'],['offer','t'],['receive','q'],['arrive','q'],['return','q']])
    assert.equal(step(s,action,actor,'again-'+action).reason,'closed');
  assert.deepEqual(s.physical(),done);
  assert.deepEqual(s.apply({action:'return',actor:'q',id:'do-return',version:done.version-1,item:'copy-l'}),receipts.at(-1));
});

test('工作证明绑定实例和交付，原材料相同仍不能串用，恢复前后的可执行世代互斥',async()=>{
  const a=await delivered('a'),b=await delivered('a');
  const first=proof(a),second=proof(b);
  assert.notEqual(first.binding,second.binding);
  assert.equal(a.bind('t').receiptRef,undefined);
  assert.throws(()=>b.prove(first),/receipt/);
  assert.equal(b.inspect().receipt,'accepted');
  assert.equal(b.prove(second).delivered,true);
  a.prove({...first,status:'unknown'});
  const saved=JSON.parse(JSON.stringify(a.snapshot()));
  for(const change of [
    x=>x.events.at(-1).result='confirmed',x=>x.events.pop(),
    x=>x.epoch++,x=>x.events.find(r=>r.event==='finish').result.product='0'.repeat(64)
  ]) {
    const altered=structuredClone(saved);
    change(altered);
    assert.throws(()=>WorkCell.restore(altered),/checkpoint/);
    assert.equal(a.inspect().receipt,'unknown');
  }
  const loaded=WorkCell.restore(saved);
  assert.throws(()=>WorkCell.restore(saved),/checkpoint/);
  assert.throws(()=>a.prove(first),/generation/);
  assert.throws(()=>a.snapshot(),/generation/);
  assert.deepEqual(a.bind('t').context(),{tools:[]});
  assert.equal(loaded.prove(first).delivered,true);
  assert.equal(loaded.inspect().transmissions,1);
  assert.equal(loaded.inspect().calls,1);
  assert.equal(loaded.bind('t').deliver(send).error,'denied');
  const prior=new WorkCell({grant:access});
  const old=prior.snapshot();
  prior.bind('t').submit(assignment);
  assert.throws(()=>WorkCell.restore(old),/checkpoint/);
  const running=prior.execute({outcome:'succeeded'});
  const restored=WorkCell.restore(prior.snapshot());
  assert.deepEqual(await running,{error:'denied'});
  assert.equal(restored.inspect().state,'unknown');
  assert.equal(restored.inspect().calls,1);
  assert.equal(restored.inspect().transmissions,0);
  assert.deepEqual(await restored.execute(),{error:'denied'});
});
