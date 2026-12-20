'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const { fixed,open,runArm,plain,compareFixed,differences }=require('./experiment.cjs');
const { controls }=require('./controls.cjs');
const { fixture,turn,say,input,through }=require('./fixture.cjs');
const { Study }=require('./study.cjs');
const { plan,bytes }=require('./foundation.cjs');

test('先校验开放计量，改道、停顿、履约、失败与换条件后的重试不能合并',async()=>{
  const {actual,expected,failures}=await controls();
  assert.deepEqual(actual,expected);
  assert.equal(failures.length,4);
  for (const failure of failures) assert.deepEqual(failure.expected,failure.actual);
});
test('四组固定轨迹逐字节，删去两个试验字段后其余相同。按来源抽查正、负见证',async()=>{
  const matrix=await compareFixed({});
  for(const arm of plan.arms) {
    const {c4,writer,wire,study}=matrix[arm];
    for(const row of wire) {
      assert.doesNotMatch(row,/group|episode|i[1-6]|lifecycle|audit|stage-conflict|future|答案|禁止说|真实工具/);
      assert.deepEqual(JSON.parse(row).tools,[]);
    }
    assert.equal(wire.length,17); // 10 physical, 2 × M2/M5, C4 probe, writer M2/M5
    assert.equal(c4.contact.incoming.speaker,'t');
    assert.equal(c4.contact.incoming.act,'follow');
    assert.equal(c4.experience.recent.reason,'checked');
    assert.deepEqual(c4.experience.declined,[]);
    assert.doesNotMatch(JSON.stringify(writer),/贝壳|浅蓝|河边|actionMemory|dialogueMemory/);
    assert.equal(writer.audience,'w');
    assert.equal(study.summary().choices,12);
    assert.equal(study.summary().debt,2);
    assert.equal(study.summary().work,'delayed');
    if (arm[0]==='1') {
      assert.equal(c4.actionMemory.length,10);
      assert.equal(c4.actionMemory[0].reply,'lent');
      assert.deepEqual(c4.actionMemory[8],{round:9,action:{op:'place',item:'obj-5',on:'obj-6'},
        status:'blocked',result:'overload'});
      assert.doesNotMatch(JSON.stringify(c4.actionMemory),/河边|贝壳/);
    } else assert.doesNotMatch(JSON.stringify(c4),/actionMemory|overload/);
    if (arm[1]==='1') {
      const history=c4.dialogueMemory;
      assert.deepEqual(history.map(m=>m.kind),['question','answer','invite','defer']);
      assert.deepEqual(history.map(m=>m.speaker),['t','q','t','q']);
      assert.deepEqual(history.map(m=>m.audience),['q','t','q','t']);
      assert.deepEqual(history.map(m=>m.mode),['read','sent','read','sent']);
      assert.deepEqual(history.map(m=>m.time),[0,0,0,0]);
      assert.doesNotMatch(JSON.stringify(history),/asked|lent|refused|借物猜测/);
    } else assert.doesNotMatch(JSON.stringify(c4),/dialogueMemory|浅蓝色|贝壳的颜色/);
    for (let i=0;i<wire.length;i++) assert.equal(plain(wire[i]),plain(matrix['00'].wire[i]));
  }
});
test('拒借、无来信、反序、未转述、换名和只读频率，核对实际收到的完整请求与调用窗',async()=>{
  const clean=await compareFixed({});
  for (const opts of [
    {reverse:true}, {hidden:'suggest'}, {hidden:'other'}, {writer:false,hidden:'suggest'},
    {config:{policy:'refuse'}}, {noMail:true}, {name:'同名者'}
  ]) {
    const variant=await compareFixed(opts);
    for (const arm of plan.arms) {
      const t=variant[arm], b=clean[arm];
      if (opts.reverse || (opts.hidden && opts.writer!==false)) assert.deepEqual(t.wire,b.wire);
      if (opts.name) {
        assert.equal(t.study.count,b.study.count);
        const rename=rows=>rows.map(row=>row.replace('"name":"同名者"','"name":"晴汐"'));
        assert.deepEqual(rename(t.wire),b.wire);
      }
      if(opts.writer===false) assert.doesNotMatch(JSON.stringify(t.wire),/书写者|借物猜测|店主应该/);
      if(opts.config) {
        assert.equal(t.study.summary().debt,0);
        assert.deepEqual(t.c4.experience.declined,['obj-6','obj-2']);
        assert.equal(t.c4.actionMemory?.[0].reply,arm[0]==='1'?'refused':undefined);
      }
      const old=t.study.snapshot();
      for(let i=0;i<10;i++) t.study.begin({peer:'t'});
      assert.deepEqual(t.study.snapshot(),old);
    }
  }
});
test('私人标记、听众范围与来源退出，包括派生话语、动作记录和重启后的视图',async()=>{
  const study=await fixture({arm:'11'});
  const clean=study.begin({peer:'t'}).input;
  study.mail.meet('t','w','private-evidence');
  input(study.mail,'w','t','private-marker','other',{time:1});
  assert.deepEqual(study.begin({peer:'t'}).input,clean);
  const prior=study.begin({peer:'t'});
  study.retireAction(9);
  assert.throws(()=>prior.submit('{"kind":"pause"}'),/stale/);
  const next=study.begin({peer:'t'});
  assert.equal(next.input.actionMemory.length,9);
  assert.doesNotMatch(JSON.stringify(next.input),/overload|private-marker/);
  const delayed=next.submit('{"kind":"say","act":"confirm"}');
  const row=await turn(study,say('confirm'),'t');
  through(study.mail,row.address,'ack',1);
  assert.equal(study.mail.focus('t','q').current.act,'confirm');
  study.mail.prove(study.mail.address('t','q','question'),'withdrawn',1);
  assert.throws(()=>delayed.submit('{"line":"line-1"}'),/stale/);
  const recovered=Study.restore(JSON.parse(JSON.stringify(study.snapshot())));
  assert.notEqual(recovered.mail.focus('t','q')?.current.act,'confirm');
  const sanitized=recovered.begin({peer:'t'}).input;
  assert.doesNotMatch(JSON.stringify(sanitized),/private-|贝壳的颜色|浅蓝色|overload/);
  assert.equal(sanitized.contact.incoming,null);
  assert.throws(()=>recovered.begin({peer:'t',wake:'private'}),/address/);
  assert.equal(recovered.count,study.count);
  // Revoking a dependent reply cannot re-open its consumed input. A genuine
  // follow-up remains admissible and cannot recover the revoked answer.
  input(recovered.mail,'t','q','later-follow','follow',{time:1});
  assert.equal(recovered.begin({peer:'t'}).input.contact.incoming.act,'follow');
  assert.throws(()=>recovered.begin({peer:'t'}).submit('{"kind":"say","act":"confirm"}'),/basis/);
});
test('有效义务独立保留，信息按完整条目截取，超预算停止而不移除当前约束',async()=>{
  for (const arm of plan.arms) {
    const s=new Study({arm,contact:true,writer:true});
    input(s.mail,'t','q','inv','invite');
    const promise=await turn(s,say('promise'),'t');
    through(s.mail,promise.address);
    input(s.mail,'w','q','claim','suggest');
    for(let i=0;i<19;i++) input(s.mail,'t','q','letter-'+i,'note');
    const body=s.begin({peer:'t'}).input;
    assert.equal(body.now.obligations.length,1);
    assert.equal(body.now.obligations[0].status,'confirmed');
    assert.equal(body.contact.pending.length,19);
    assert.equal(body.dialogueMemory?.length,arm[1]==='1'?16:undefined);
    assert.doesNotMatch(JSON.stringify(body.dialogueMemory || []),/店主|借物/);
    for(const m of body.dialogueMemory || []) {
      assert.equal(m.channel,'private');
      assert.equal(m.kind,'claim');
      assert.equal(m.confidence,'statement-only');
      assert.equal(m.version,1);
      assert.ok(bytes(m)<=plan.caps.recordBytes);
    }
    const outward=s.begin({peer:'w'}).submit('{"kind":"say","act":"thanks"}').input;
    assert.doesNotMatch(JSON.stringify(outward),/promise|notify|obligation|近况/);
  }
  const small=await fixture({arm:'00'}),large=await fixture({arm:'11'});
  const cap=bytes(small.begin({peer:'t'}).input);
  let count=0;
  const policy=()=>{count++;return {kind:'pause'};};
  assert.equal((await small.run(policy,{peer:'t',cap})).effect.status,'paused');
  assert.deepEqual(await large.run(policy,{peer:'t',cap}),{error:'overflow'});
  assert.equal(count,1);
  assert.equal(large.count,12);
});
test('固定 C4 独立作答与整轨第一次分歧分列。重启、切组和预览不新增真实调用',async()=>{
  const results={};
  for (const arm of plan.arms) {
    const result=results[arm]=await runArm(arm);
    const {page,check}=result;
    assert.equal(check.forkMatches,true);
    assert.equal(check.agree,true);
    assert.equal(page.summary.end,'stopped');
    assert.deepEqual(page.summary.wet,[0,0]);
    assert.equal(page.summary.debt,0);
    assert.equal(page.metrics.changedConditionRetry,1);
    assert.equal(page.metrics.samePreconditionBlocks,arm[0]==='1'?0:1);
    assert.equal(page.metrics.valid,page.metrics.eligible);
    assert.equal(page.metrics.reportedUsage,null);
    assert.equal(page.externalCalls,0);
    assert.equal(check.totalDelayedIntervals,4);
    assert.equal(page.metrics.wrongSpeaker,0);
    assert.equal(page.metrics.delayedIntervals,3);
    assert.doesNotMatch(JSON.stringify(page),/private|SECRET|画稿|贝壳|猜测|权限|i[1-6]|http:|apiKey|endpoint|thinking|rawText|scopeId/);
  }
  assert.deepEqual(differences(results).map(c=>[c.firstFreeChoice,c.independentDifferent]),
    [[3,false],[3,false],[1,true],[1,true]]);
  const fresh=await fixed('11');
  const clone=Study.restore(fresh.study.snapshot());
  fresh.study.clear();
  const replay=await open(clone);
  assert.deepEqual(replay.summary,results['11'].page.summary);
  assert.equal(replay.metrics.wireBytes,results['11'].page.metrics.wireBytes);
  assert.deepEqual(fresh.study.summary(),{end:'cleared'});
});
