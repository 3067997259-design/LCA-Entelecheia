'use strict';
const assert=require('node:assert/strict');
const { publish }=require('./report-kit.cjs');
const { plan,digest }=require('./foundation.cjs');
const { controls }=require('./controls.cjs');
const { runArm,differences,compareFixed,plain }=require('./experiment.cjs');

async function capture() {
  const diagnostics=await controls();
  const fixed=[];
  const variants=[{}, {reverse:true}, {hidden:'suggest'}, {hidden:'other'}, {writer:false,hidden:'suggest'},
    {noMail:true}, {config:{policy:'refuse'}}, {name:'同名者'}];
  let baseline;
  for(const variant of variants) {
    const matrix=await compareFixed(variant);
    baseline ||= matrix;
    const rows=plan.arms.map(arm=>{
      const {wire,tag,study}=matrix[arm];
      if (variant.reverse || (variant.hidden && variant.writer!==false)) assert.deepEqual(wire,baseline[arm].wire);
      const expected={
        wet:variant.config?[2,2]:[1,2], work:variant.config?'finished':'delayed', recent:'checked',
        visibleOverload:arm[0]==='1' && !variant.config,visibleExchange:arm[1]==='1' && !variant.noMail
      };
      assert.deepEqual(tag,expected);
      return {arm,expected,actual:tag,requests:wire.length,
        original:digest(wire),withoutMemories:digest(wire.map(plain)),first:digest(wire[0]),
        physics:digest(study.audit().shop),due:study.mail.truth()};
    });
    fixed.push({variant,rows});
  }
  const trials={};
  for(const arm of plan.arms) {
    const result = trials[arm] = await runArm(arm);
    assert.equal(result.check.forkMatches,true);
    assert.equal(result.check.agree,true);
    assert.deepEqual(result.check.fixedWire,baseline[arm].wire.map(digest));
  }
  return {revision:'E1.3-3',scope:'synthetic-shop/trial',purpose:'two-memory-ablation',armOrder:plan.arms,
    plan:digest(plan),seed:plan.seed,externalCalls:0,diagnostics,fixed,trials,contrasts:differences(trials)};
}
function report(r) {
  return [
    '# E1.3-3 · 两种记忆的四组对照',
    '',
    '每组固定前缀包含十次物理选择及两次通信。店主另行表态。C4 由时钟单独推进一段，甲微潮，乙湿，店主延误，最近回执为检查窗台。下表前两列表示 C4 的历史材料是否可见。',
    '',
    '|组|乙册超载|旧问答|有效 / 机会|同条件重复受阻|变更后重试|重复问|错人|接续|改道|沉默|履行|延误段|经过段|输入字节|停止|',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...r.armOrder.map(arm=>{
      const {page}=r.trials[arm], m=page.metrics, c=page.checkpoint;
      return '|'+[arm,c.visibleOverload?'有':'无',c.visibleExchange?'有':'无',m.valid+' / '+m.eligible,
        m.samePreconditionBlocks,m.changedConditionRetry,m.duplicateQuestion,m.wrongSpeaker,m.continuation,
        m.reroute,m.silence,m.fulfilled,m.delayedIntervals,m.elapsedIntervals,m.wireBytes,page.summary.end].join('|')+'|';
    }),
    '',
    '八种固定条件各做四组。逐一比较首次实际请求以及移除两种记忆后的完整字节、物理账本和期限。换听众重建表达输入。每个 C4 另用独立副本作答，输出与各自完整轨迹第一步一致。',
    '',
    ...r.contrasts.map(c=>'- '+c.left+' 对 '+c.right+'，独立作答'+(c.independentDifferent?'不同':'相同')+
      '。整轨首个不同选择在第 '+c.firstRound+' 轮，开放部分第 '+c.firstFreeChoice+' 步。'),
    '',
    '开放部分从 C4 后开始计数。接续包括有可见改善的主动等待，以及有已答话题依据的接话。重复问按同一说话者、同一听众、同一已读问题去重后再出现计数。追问旧话题本身不等于自己重复发问。四组都无已到期履约机会。加上前缀，四组各延误四段，归还后没有再走到店主复工的下一段。',
    '',
    '配对仅为离线个案。策略刻意在遇到旧失败时复查承重，并按可见的旧答复决定是否接话。差异只验证材料可被策略使用。输入字节是接收端实际收到的 M2 与 M5 合计，wallMs 为开放部分单次耗时，见 results.json。无真实供应商用量，缺报为 null。人工盲评、自然度与真实模型效果未验。',
    '',
    '诊断另含同条件受阻、改道、沉默、送达未读、履约、错人、未知、格式失败与超时，不混入四组主轨迹。每个技术失败计一次机会和零次有效行动。'
  ].join('\n');
}
if (require.main===module) publish(3,['actor-policy.cjs','score.cjs','controls.cjs','experiment.cjs',
  'contact.test.cjs','memory.test.cjs'],capture,report).catch(e=>{console.error(e);process.exitCode=1;});
module.exports={capture};
