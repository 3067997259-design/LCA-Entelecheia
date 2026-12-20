'use strict';
const assert = require('node:assert/strict');
const { digest, plan } = require('./foundation.cjs');
const { Study } = require('./study.cjs');
const { fixture, input, through, turn, say, physical } = require('./fixture.cjs');
const { publish } = require('./report-kit.cjs');

async function capture() {
  const checkpoints=[];
  const variants = [{},{reverse:true},{hidden:'suggest'},{hidden:'other'},{writer:false},{noMail:true},{config:{policy:'refuse'}}];
  let base;
  for (const options of variants) {
    const streams=[];
    const study=await fixture({...options,inspect:raw=>streams.push(digest(raw))});
    const { choices, shop }=study.audit();
    const seen = study.begin().input;
    const physicalFacts = {
      wet:study.summary().wet, intervals:study.summary().intervals, work:study.summary().work,
      permission:study.summary().debt, recent:seen.experience.recent.reason, attempt:choices[8].effect.reason,
      visit:study.mail.truth().some(row=>row.kind==='meet'), sheet:seen.environment.objects.find(o=>o.id==='obj-4').on
    };
    const expected = options.config ?
      {wet:[2,2],intervals:1,work:'finished',permission:0,recent:'checked',attempt:'permission',visit:false,sheet:'hand'} :
      {wet:[1,2],intervals:1,work:'delayed',permission:2,recent:'checked',attempt:'overload',visit:false,sheet:'obj-6'};
    assert.deepEqual(physicalFacts,expected);
    if (!base) base={streams,shop};
    if (!options.config) assert.deepEqual(shop,base.shop);
    if (options.reverse || options.hidden) assert.deepEqual(streams,base.streams);
    checkpoints.push({options,streams,expected,actual:physicalFacts,selectionCount:study.count,
      receipts:choices.map(c=>c.effect),dialogue:study.mail.history().filter(e=>e.kind!=='met')
        .map(e=>[e.kind,e.address.from,e.address.to,e.address.id,e.data?.act || e.stage,e.data?.time ?? e.time])});
  }
  const s=new Study({contact:true,busy:true});
  const a=input(s.mail,'t','q','invitation','invite',{stage:'draft'});
  const evidence=[];
  for(const stage of ['draft','accepted','sent','unknown','delivered','read','ack']) {
    if(stage!=='draft') s.mail.prove(a,stage,0);
    evidence.push({stage,senderKnowsRead:!!s.mail.historyFor('t','q')[0]?.receipt,
      recipientRead:!!s.mail.focus('q','t')});
  }
  assert.deepEqual(evidence.map(e=>e.senderKnowsRead),[false,false,false,false,false,false,true]);
  assert.deepEqual(evidence.map(e=>e.recipientRead),[false,false,false,false,false,true,true]);
  const wire=[];
  const response=await turn(s,say('decline'),'t',raw=>wire.push(JSON.parse(raw)));
  assert.equal(wire[1].permitted[0].text,'我没空。');
  assert.equal(s.mail.focus('t','q'),null);
  through(s.mail,response.address);
  s.mail.prove(a,'withdrawn',0);
  assert.equal(s.mail.focus('t','q'),null);
  const failures=[];
  for (const [name,reply,reason] of [
    ['other-actor',()=>({...say('decline'),to:'w'}),'invalid'],
    ['invented-reference',()=>physical({op:'take',item:'obj-99'}),'invalid'],
    ['wrong-basis',()=>say('accept'),'invalid'],
    ['raw-error',()=>{throw Error('restricted');},'unknown'],
    ['duplicate-key',()=>'{"kind":"pause","kind":"pause"}','invalid'],
    ['timeout',()=>new Promise(()=>{}),'timeout']
  ]) {
    const run = new Study({contact:true});
    input(run.mail,'t','q','invitation','invite');
    const before=run.audit();
    const result=await run.run(reply,{peer:'t',timeout:name==='timeout'?25:2000});
    const after=run.audit();
    assert.deepEqual(after.shop,before.shop);
    assert.deepEqual(after.mail,before.mail);
    assert.deepEqual(result,{error:reason});
    failures.push({name,expected:reason,actual:result.error,worldCommits:after.shop.entries.length,
      deliveryChanges:after.mail.events.length-before.mail.events.length});
  }
  return {revision:'E1.3-2',purpose:'synthetic-continuity',seed:17,book:'synthetic-shop',branch:'trial',
    input:plan.fixed.first,checkpoints,delivery:evidence,permittedExpression:wire[1],
    failures,usage:{externalCalls:0,providerTokens:null}};
}

const report=()=>[
  '# E1.3-2 · 打断、选择与投递',
  '',
  '种子 17，合成书 synthetic-shop / trial。本机 MessageChannel 收到单步 JSON，逐轮摘要列在 results.json。提案由固定回放给出。',
  '',
  '默认轨迹中，板和甲册占画架承重 3 份，再放乙册会到 5 份，超过上限 4。查窗台后最近回执变成 checked。时钟独立推进一段，含水为 1 和 2，店主延误。拒借时两册含水都为 2，店主完成工作。',
  '',
  '调换收信顺序及更改未转述私信，晴汐在相同唤醒下收到的各轮字节摘要相同。未发草稿、发送未知和送达未读均没有正文见闻。接收方实际阅读后，发送方仍须取得回执才能知道已读。',
  '',
  'M2 使用私事拒约，M5 只拿到可说片段。测试限合成词表，不验证任意自然语言、真人感受、真实模型、日用投递或实际宿主。技术失败单列，无自动重试。'
].join('\n');
if (require.main===module) publish(2,['contact.test.cjs'],capture,report).catch(e=>{console.error(e);process.exitCode=1;});
module.exports={capture};
