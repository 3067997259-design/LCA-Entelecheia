'use strict';
const assert=require('node:assert/strict');
const { publish }=require('./report-kit.cjs');
const { bookCase,workCase }=require('./host-replay.cjs');
const fixtures=require('./delegation-cases.json');
async function capture(){
  const vectors=[];
  for(const [kind,run] of [['book',bookCase],['work',workCase]]) {
    for(const {id,input,expected} of fixtures[kind].vectors) {
      let calls=0;
      const result=await run(input,{inspect:()=>calls++});
      assert.deepEqual(result.actual,expected,id);
      assert.equal(result.details.externalCalls,0);
      if(kind==='work') assert.equal(result.actual.calls,calls);
      vectors.push({id,kind,input,expected,...result});
    }
  }
  assert.doesNotMatch(JSON.stringify(vectors),/SYNTH-|apiKey|endpoint|rawError|restricted-peer-output/);
  return {revision:fixtures.revision,common:fixtures.common,book:fixtures.book.setup,work:fixtures.work.setup,
    externalCalls:0,vectors};
}
function report() {
  return [
    '# E1.3-5 · 离线委托历史基线',
    '',
    '开发快照。36 个已登记样本在初版通过。独立审查又发现非布尔已读、跨实例投递证明、修改已存回执、旧实例继续执行和归还后重写位置的问题。这些问题在此版未解决，不能据此报告验收。修复证据另存。',
    '',
    '每个样本独立初始化，桃子仍在外出并已读晴汐一条近况。D01–D11 测代还第三册馆藏。W01–W15 测向独立工作会话提交两个合成页面的处理任务。R01–R10 测交付与核查。各样本只将 input 送入相应驱动，expected 留在检查器。',
    '',
    '工作计数是 MessageChannel 实际传入本机替身的请求次数。受理、工作成功、受理交付和交付确认分别记录。无真实任务、文件、账号、网络、日用数据、模型或画室。送达证明及会话在本批均为本机替身，不证明宿主、DSH 或外部系统行为。'
  ].join('\n');
}
if (require.main===module) publish(5,['delegation-cases.json','work-cell.cjs','return-book.cjs','host-replay.cjs',
  'delegation.test.cjs'],capture,report).catch(e=>{console.error(e);process.exitCode=1;});
module.exports={capture};
