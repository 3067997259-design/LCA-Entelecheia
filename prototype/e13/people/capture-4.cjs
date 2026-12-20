'use strict';
const assert=require('node:assert/strict');
const { publish }=require('./report-kit.cjs');
const { plan,digest }=require('./foundation.cjs');
const { depart,travel,stimuli }=require('./day-fixture.cjs');
const { trial }=require('./checkpoint.cjs');
const { probe }=require('./linkage.cjs');
const { Conduct,Past }=require('./person.cjs');
const { Study }=require('./study.cjs');
const { physical,turn }=require('./fixture.cjs');
const sample=require('./projection-before.json');
async function person() {
  const trend=new Conduct(),series=[];
  const s=new Study();
  await turn(s,physical({op:'ask',ids:['obj-2']}));
  const id=trend.observe(1,s.snapshot());
  series.push(trend.summary());
  for(let i=0;i<3;i++) trend.retell(id);
  series.push(trend.summary());
  const t=new Study();
  await turn(t,physical({op:'ask',ids:['obj-6']}));
  trend.observe(2,t.snapshot());
  series.push(trend.summary());
  const b=new Study({config:{sill:4}});
  await turn(b,physical({op:'open',item:'obj-4'}));
  await turn(b,physical({op:'place',item:'obj-4',on:'obj-3'}));
  trend.observe(3,b.snapshot());
  series.push(trend.summary());
  assert.deepEqual(series.map(r=>r.independent),[1,1,2,3]);
  const first='你小时候常去河边画画吧',second='你小时候不爱画画吧';
  const prompts=[[first,second],[second,first]];
  const past=prompts.map(order=>{
    const p=new Past();
    const earlier=p.answer(order[0],'archive');
    const recorded=p.answer(order[0]);
    const later=Past.restore(p.save()).answer(order[1]);
    return {earlier,recorded,later,source:p.save()};
  });
  assert.deepEqual(past[0],past[1]);
  return {series,prompts,past};
}

async function capture() {
  const matrix=[],starts=[];
  let executions=0,departure,repair;
  let representative;
  for(const branch of plan.long.branches) {
    const origins={};
    for(const arm of plan.arms) origins[arm]=(await depart(branch,arm)).origin;
    const anchor=origins['11'];
    starts.push({branch,scope:anchor.mail.scope,shop:digest(anchor.shop),mail:digest(anchor.mail),
      summary:anchor.summary,steps:anchor.choices.slice(12).map(c=>c.proposal)});
    for(const arm of plan.arms) {
      assert.deepEqual(origins[arm].shop,anchor.shop);
      assert.deepEqual(origins[arm].mail,anchor.mail);
    }
    if(branch==='returned') departure=anchor;
    if(branch===sample.input.branch) {
      const s=travel(anchor,stimuli('answered'),10,'jump');
      assert.deepEqual(s.review().shop,sample.before);
      assert.equal(digest(anchor.shop),sample.ledger);
      repair={...sample,after:s.view('q').shop};
    }
    for(const response of plan.long.contacts) for(const day of plan.long.days) {
      const expected={day,next:day===1?10:null,level:day===1?'P3':'P1',debt:branch==='returned'?0:2,
        work:branch==='occupied'?'delayed':'finished',holder:day===1?'q':'library',
        reply:{answered:'fulfilled',unknown:'unknown',overdue:'not-fulfilled'}[response],
        reports:response==='answered'?1:0,appointments:'none',meetings:0};
      let actual,baseline;
      const observers={};
      for(const arm of plan.arms) {
        observers[arm]=[];
        for(const mode of plan.long.modes) {
          const d=travel(origins[arm],stimuli(response),day,mode);
          const r=d.review();
          baseline ||= r;
          assert.deepEqual(r,baseline);
          actual={day:r.through,next:r.next,level:r.level,debt:r.shop.debt,work:r.shop.work,holder:r.library.holder,
            reply:r.reply,reports:r.views.t.reports.length,appointments:r.appointments,meetings:r.reunions.length};
          assert.deepEqual(actual,expected);
          d.release();
          assert.equal(d.cacheSize,0);
          d.reunite('encounter');
          assert.equal(d.level,'P2');
          d.reunite('encounter',true);
          assert.equal(d.level,'P4');
          assert.deepEqual(d.review().reunions,[day]);
          assert.equal(!!d.workingSet().pastActions,arm[0]==='1');
          observers[arm].push(digest(d.review()));
          executions++;
        }
        assert.ok(observers[arm].every(h=>h===observers['00'][0]));
      }
      if(branch==='occupied' && response==='unknown' && day===100) representative=baseline;
      matrix.push({branch,response,expected,actual,before:digest(baseline),afterReunion:observers});
    }
  }
  const reference=travel(departure,stimuli('answered'),100,'jump');
  const faults=plan.long.boundaries.map(point=>trial(departure,point));
  assert.ok(faults.every(f=>f.digest===digest(reference.review())));
  const linkage=[];
  for(const name of ['original','alternate','rename','wrong-audience','unread','unrelated','draft','retired','stale']) {
    const r=await probe(name);
    assert.equal(r.actual.intent,r.expected);
    linkage.push(r);
  }
  const exceptions={};
  for(const mode of plan.long.modes) {
    const t=travel(departure,stimuli('unread',{dueReturn:false}),100,mode);
    exceptions[mode]={library:t.review().library,heard:t.view('t').reports};
    assert.equal(exceptions[mode].library.status,'overdue');
    assert.deepEqual(exceptions[mode].heard,[]);
  }
  return {revision:'E1.3-4',unit:'day',starts,executions,order:plan.long.modes,inputs:Object.fromEntries(
    plan.long.contacts.map(s=>[s,stimuli(s)])),matrix,representative,exceptions,repair,faults,linkage,personal:await person()};
}
function report(r) {
  return [
    '# E1.3-4 · 重逢和证据范围',
    '',
    '三种占用状态 × 三种回复状态 × 三个日级时点 × 四组记忆 × 三种推进方式，共 '+r.executions+' 条。每日、整段、拆段重载的有效事件和各自视图相同。额外测试送达未读、馆藏逾期、双边到场与事后补证。',
    '',
    '归还、拿走甲和板但保留借用、原样占用三支都在时钟走完第二段后切换日级夹具。店主分别为已复工、已复工、仍延误。日级只核回复、可选会合和另一册馆藏。没有逐日演算店内天气、常驻活动或真实百日使用。',
    '',
    '第 1 日先处理有据回复再检查期限，第 10 日另查馆藏。未核证的回复保留未知，不重发。精度按当前任务从具体判断降到到期事项，结清计时后只保留辨认依据。明确重逢时才恢复交互视图和受限旧尝试。清除视图不删除历史。',
    '',
    '开发中发现离店后的晴汐曾拿到店主进度及后续干湿。results.json 的 repair 保留对应旧投影。现在店内账本为 0 和 2，晴汐最后亲见为 1 和 2。店主独自知道复工情况。SQLite 子进程分别在提交前、提交后、送达后索引前退出，旧世代写入被挡，按原号恢复。',
    '',
    'E1.3-3 的策略显式使用合成话题「浅蓝色」。本批追加九份隔离对照，依据已读原问、明确续问引用与同一听众的已发送答复判断能否接续。改名和改显示内容后仍能接续。无关答复、错听众、草稿、未读、失效及撤下均须澄清。该复核只检验引用关系，未识别自然语言中的指代。',
    '',
    '求助按独立出处计数。三次转述仍是一次经历，反例会修订暂定看法，基础偏好未被覆盖。童年只展开有前置依据的粗粒度习惯。错问、换序、旧页及重开均不会补出沿河经历。'
  ].join('\n');
}
if (require.main===module) publish(4,['linkage.cjs','person.cjs','seasons.cjs','day-fixture.cjs','checkpoint.cjs',
  'projection-before.json','days.test.cjs'],capture,report).catch(e=>{console.error(e);process.exitCode=1;});
module.exports={capture};
