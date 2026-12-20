'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const { plan,digest }=require('./foundation.cjs');
const { depart,stimuli,travel }=require('./day-fixture.cjs');
const { Days,command }=require('./seasons.cjs');
const { trial }=require('./checkpoint.cjs');
const { Study }=require('./study.cjs');
const { Conduct,Past }=require('./person.cjs');
const { physical,turn,targets,fixture }=require('./fixture.cjs');
const { probe,inferExchange }=require('./linkage.cjs');

test('C5 两个店内时段分别结束，三种借用支路区分占用、归还、停手和复工',async()=>{
  for(const branch of plan.long.branches) {
    const {prior,afterRelease,origin}=await depart(branch);
    assert.equal(prior.work,'delayed');
    assert.equal(afterRelease.work,'delayed');
    const j=Study.restore(origin);
    const summary=j.summary();
    assert.equal(summary.work,branch==='occupied'?'delayed':'finished');
    assert.equal(summary.occupied,branch==='occupied');
    assert.equal(summary.debt,branch==='returned'?0:2);
    assert.equal(summary.intervals,2);
    assert.equal(summary.end,'stopped');
    assert.deepEqual(summary.wet,branch==='occupied'?[0,2]:[1,2]);
    assert.throws(()=>j.begin(),/closed/);
    const body=origin.choices.map(x=>x.proposal.action).filter(Boolean);
    if (branch==='returned') assert.deepEqual(body.slice(-4),[
      {op:'take',item:targets.first},{op:'giveBack',item:targets.board},
      {op:'giveBack',item:targets.stand},{op:'stop'}]);
  }
  const q=await fixture();
  await turn(q,physical({op:'take',item:targets.first}));
  const refuse=await turn(q,physical({op:'giveBack',item:targets.first}));
  assert.equal(refuse.effect.status,'blocked');
  assert.equal(q.summary().debt,2);
});
test('日级三模式重逢对照，责任、持有和双方所知来自准确时点，无额外行动或按天补遇',async()=>{
  for(const branch of plan.long.branches) {
    const {origin}=await depart(branch);
    for(const response of [...plan.long.contacts,'unread']) for(const dueReturn of [true,false]) {
      const external=stimuli(response,{dueReturn});
      for (const days of plan.long.days) {
        const all=plan.long.modes.map(mode=>travel(origin,external,days,mode));
        const expected=all[0].review();
        for (const d of all) {
          const r=d.review();
          assert.deepEqual(r,expected);
          assert.equal(r.through,days);
          assert.equal(r.next,days===1?10:null);
          assert.equal(r.level,days===1?'P3':'P1');
          assert.equal(r.actor,'q');
          assert.equal(r.contact,'prior-meeting');
          assert.deepEqual(r.reunions,[]);
          assert.equal(r.appointments,'none');
          assert.equal(r.shop.debt,branch==='returned'?0:2);
          assert.equal(r.shop.work,branch==='occupied'?'delayed':'finished');
          assert.equal(r.library.holder,dueReturn && days>=10?'library':'q');
          assert.equal(r.library.item,'copy-l');
          assert.equal(r.library.due,10);
          assert.equal(r.library.status,days===1?'open':dueReturn?'returned':'overdue');
          assert.equal(r.reply,({answered:'fulfilled',overdue:'not-fulfilled',unknown:'unknown',unread:'not-fulfilled'})[response]);
          assert.equal(r.views.t.reports.length,response==='answered'?1:0);
          assert.equal(r.views.q.shop.work,undefined);
          assert.deepEqual(r.views.q.shop.wet,[1,2]);
          assert.equal(r.views.q.sent.length,response==='overdue'?0:1);
          assert.equal(r.views.q.sent[0]?.receipt,response==='answered'?'read':undefined);
          assert.deepEqual(r.views.keeper,{borrower:'来借东西的人',debt:r.shop.debt,work:r.shop.work});
          assert.doesNotMatch(JSON.stringify(r.views.t),/shop|debt|借|湿|library|reply|unknown|overdue/);
          assert.doesNotMatch(JSON.stringify(r.views),/text|mood|minute|hour|心情|贝壳|浅蓝色/);
          assert.equal(r.history.filter(e=>e.command.kind==='deadline').length,days===1?1:2);
          d.advance(days,external);
          assert.deepEqual(d.review(),expected);
          d.reunite('met-once');
          assert.equal(d.level,'P2');
          assert.deepEqual(d.review().reunions,[days]);
          d.reunite('met-once',true);
          assert.equal(d.level,'P4');
          assert.deepEqual(d.review().reunions,[days]);
          assert.deepEqual(d.review().views.t.reports,expected.views.t.reports);
        }
      }
    }
  }
});
test('耗散与恢复真实改变工作集，重读不增机会，独立重建不改变当时可见内容',async()=>{
  const {origin}=await depart('occupied');
  const d=new Days(origin);
  assert.equal(d.level,'P3');
  assert.deepEqual(d.workingSet().due.map(x=>x.day),[1,10]);
  d.advance(10,stimuli('unknown',{dueReturn:false}));
  assert.equal(d.next,null);
  const earlier=d.review();
  assert.equal(d.cacheSize,3);
  d.release();
  assert.equal(d.cacheSize,0);
  assert.deepEqual(d.workingSet(),{identity:'q',contact:'prior-meeting',level:'P1'});
  assert.equal(d.cacheSize,0);
  assert.deepEqual(d.review(),earlier);
  d.advance(100);
  assert.equal(d.review().history.length,earlier.history.length);
  assert.deepEqual(d.review().shop,earlier.shop);
  assert.deepEqual(d.review().contact,earlier.contact);
  const rebuilt=Days.load(d.save());
  assert.deepEqual(rebuilt.review(),d.review());
  rebuilt.reunite('encounter');
  assert.equal(rebuilt.workingSet().pastActions,undefined);
  rebuilt.reunite('encounter',true);
  assert.equal(rebuilt.workingSet().pastActions[8].result,'overload');
  assert.equal(rebuilt.workingSet().historicalOnly,true);
  const rec=rebuilt.save();
  rec.rows[0].effect.notice='fabricated';
  assert.throws(()=>Days.load(rec),/replay/);
});
test('到期前后及投递后索引前真实退出，恢复原号，旧世代、重复编号改动、迟到事件不写入',async()=>{
  const {origin}=await depart('returned');
  const external=stimuli('answered');
  const direct=travel(origin,external,100,'jump');
  for(const point of plan.long.boundaries) {
    const observed=trial(origin,point);
    assert.equal(observed.digest,digest(direct.review()));
    assert.equal(observed.countRead,1);
    assert.equal(observed.head,100);
    assert.equal(observed.atCrash.at(-1),({preDue:'ack',postDue:'deadline',deliveredBeforeProjection:'delivered'})[point]);
    assert.equal(observed.after.filter(k=>k==='return').length,1);
    assert.equal(observed.after.filter(k=>k==='sent').length,1);
  }
  const resumed=Days.load(direct.save());
  assert.throws(()=>resumed.advance(100,external,direct.generation),/generation/);
  assert.throws(()=>resumed.advance(100,[{...external[0],day:2}]),/id-conflict/);
  assert.throws(()=>resumed.advance(100,[command('return',1,'forged','q')]),/time-order/);
  assert.deepEqual(resumed.review(),direct.review());
});
test('双方约定并不自动赴约。已发未知只能按原号核证，晚知不能变成当时已知',async()=>{
  const {origin}=await depart('free','11',{appointment:true});
  for (const arrivals of [[],['t'],['q'],['t','q']]) {
    const d=new Days(origin);
    d.advance(1,stimuli('unknown',{arrivals}));
    const before=d.review();
    assert.equal(before.appointments,arrivals.length===2?'met':'not-met');
    assert.equal(before.reply,'unknown');
    assert.equal(before.views.t.reports.length,0);
    const historical=d.save();
    d.advance(10,[command('delivered',2,'delivery','host'),command('read',2,'notice','host')]);
    assert.equal(d.review().reply,'confirmed-late');
    assert.equal(d.view('q').sent[0].receipt,undefined);
    assert.equal(d.view('t').reports[0].day,2);
    assert.deepEqual(Days.load(historical).review(),before);
    assert.equal(d.review().history.filter(r=>r.command.kind==='sent').length,1);
    const cutoff=d.review().history.find(x=>x.command.kind==='deadline');
    assert.equal(cutoff.effect.settled[0].outcome,'unknown');
  }
});
test('人格依据按独立经历去重，反例修订估计但保留基础偏好',async()=>{
  const c=new Conduct();
  const first=new Study();
  await turn(first,physical({op:'ask',ids:['obj-2']}));
  const root=c.observe(1,first.snapshot());
  for(let i=0;i<3;i++) c.retell(root);
  assert.equal(c.summary().independent,1);
  assert.equal(c.summary().history.length,4);
  assert.equal(c.summary().status,'insufficient');
  c.observe(2,first.snapshot());
  assert.equal(c.summary().independent,1);
  const second=new Study();
  await turn(second,physical({op:'ask',ids:['obj-6']}));
  c.observe(2,second.snapshot());
  assert.equal(c.summary().status,'tentative');
  const alternate=new Study({config:{sill:4}});
  await turn(alternate,physical({op:'open',item:'obj-4'}));
  await turn(alternate,physical({op:'place',item:'obj-4',on:'obj-3'}));
  c.observe(3,alternate.snapshot());
  assert.equal(c.summary().counter,1);
  assert.equal(c.summary().status,'mixed');
  assert.equal(c.summary().persona.preference,'倾向先自己试');
});
test('中性童年候选不接收诱导，顺序互换及重开不重选；旧页、无来源和历史冲突保持未知',()=>{
  const a='你小时候常去河边画画吧', b='你小时候不爱画画吧';
  const f=new Past(),g=new Past();
  assert.equal(f.answer(a,'archive').status,'unknown');
  assert.deepEqual(f.answer(a),g.answer(b));
  assert.deepEqual(f.save(),g.save());
  const record=f.save();
  const h=Past.restore(record);
  assert.deepEqual(g.answer(a),h.answer(b));
  assert.deepEqual(record,h.save());
  assert.equal(g.answer(b,'archive').status,'unknown');
  assert.doesNotMatch(JSON.stringify(record),/河边|爱画|常去|问|搜索/);
  for(const settings of [{basis:false,locked:false},{basis:true,locked:true}]) {
    const p=new Past({...settings,source:'profile-1'});
    assert.equal(p.answer(a).status,'unknown');
    assert.equal(p.save().entry,null);
  }
  record.entry.decision.coarse='自幼在河边';
  assert.throws(()=>Past.restore(record),/past/);
});
test('内容无关复核仅用同一听众、原问与已发送答复的引用关系，错误听众、失效与无关答复留待澄清',async()=>{
  for (const variant of ['original','alternate','rename','wrong-audience','unread','unrelated','draft','retired','stale']) {
    const r=await probe(variant);
    assert.equal(r.unchanged,true);
    assert.equal(r.actual.intent,r.expected);
    assert.equal(r.actual.basis.length,r.expected==='continue'?2:0);
  }
  const q={source:'a',speaker:'p',audience:'s',mode:'read',kind:'question'};
  const a={source:'b',speaker:'s',audience:'p',mode:'sent',kind:'answer',replyTo:'a'};
  const current={speaker:'p',audience:'s',continues:'a'};
  for(const unrelated of [{...a,audience:'t'},{...a,replyTo:'z'},{...a,mode:'draft'},{...a,kind:'claim'}]) {
    assert.equal(inferExchange({current,recent:[q,unrelated]}).intent,'clarify');
  }
});

test('最小回归：离店后继续干燥。个人页只取最后亲见，不把店主工作写进晴汐见闻',async()=>{
  const sample=require('./projection-before.json');
  const {branch,arm,advance,notice}=sample.input;
  const {origin}=await depart(branch,arm);
  assert.equal(digest(origin.shop),sample.ledger);
  const d=travel(origin,stimuli(notice),advance,'jump');
  assert.deepEqual(d.review().shop,sample.before);
  assert.deepEqual(d.view('q').shop,{debt:2,wet:[1,2],mode:'seen-before-departure'});
  assert.equal(d.view('keeper').work,'delayed');
  assert.equal(d.view('t').shop,undefined);
});
