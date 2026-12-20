'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const { execFileSync }=require('node:child_process');
const { digest,plan }=require('./foundation.cjs');
const { checks }=require('./repair-cases.cjs');
const { restoreOriginal,revision }=require('./verify-original.cjs');
const root=path.resolve(__dirname,'../../..');
const folder='evidence/e13-fixes/';
const stages=[2,3,4,5];
const tests=['--test','--test-isolation=none','--test-reporter=spec','prototype/e13/continuity.test.cjs'];
const read=p=>fs.readFileSync(path.resolve(root,p));
const data=p=>JSON.parse(read(p));
const json=r=>JSON.stringify(r,null,2)+'\n';
const stable=r=>JSON.parse(JSON.stringify(r,(k,v)=>k==='wallMs'?undefined:v));
const hashes=files=>Object.fromEntries([...new Set(files)].sort().map(p=>[p,digest(read(p))]));
const outputs=['tests.txt','results.json','original.json','report.md'];
const names=[
  'prototype/e13/continuity.test.cjs',folder+'before.json',folder+'derived-reply-before.txt',
  ...fs.readdirSync(__dirname).filter(p=>/\.(cjs|json|sha256)$/.test(p)).map(p=>'prototype/e13/people/'+p),
  ...stages.flatMap(n=>{
    const manifest='evidence/e13-'+n+'/manifest.json';
    return [manifest,...Object.keys(data(manifest).files)];
  })
];
function prior(n) {
  const prefix='evidence/e13-'+n+'/';
  const old=data(prefix+'manifest.json');
  assert.equal(old.seed,plan.seed);
  for(const [p,d] of Object.entries(old.files)) {
    if(!p.startsWith('prototype/e13/people/')) assert.equal(digest(read(p)),d,p);
  }
  return data(prefix+'results.json');
}
async function capture() {
  const before=data(folder+'before.json');
  const after=await checks();
  const spec=r=>r.map(({id,stimulus,expected})=>({id,stimulus,expected}));
  assert.deepEqual(spec(before),spec(after));
  for(const entry of after) assert.deepEqual(entry.actual,entry.expected,entry.id);
  const comparisons=[];
  for(const n of stages) {
    const expected=prior(n);
    const actual=await require('./capture-'+n+'.cjs').capture();
    assert.deepEqual(stable(actual),stable(expected));
    const row={stage:n,registered:digest(stable(expected)),replayed:digest(stable(actual))};
    if(n===3) row.wallMs=Object.fromEntries(plan.arms.map(a=>[a,actual.trials[a].page.metrics.wallMs]));
    comparisons.push(row);
  }
  return {revision:'E1.3-2..5/offline-2',historical:revision,purpose:'synthetic-offline-recheck',
    externalCalls:0,usage:null,seed:plan.seed,comparisons,
    originalFailures:before.filter(r=>!r.pass).length,remaining:after.filter(r=>!r.pass).length,after};
}
function report(r) {
  return [
    '# E1.3-2 至 5 · 独立复核修订',
    '',
    '历史提交 '+revision+' 的四份原回执均可原样复跑。对照新探针，'+r.after.length+' 项中有 '+r.originalFailures+
      ' 项失败，另 1 项是正常的未知后补证。相同输入和预期在修订后仍失败 '+r.remaining+' 项。',
    '',
    'before.json 和 results.json 的 after 逐项给出刺激、预期、观察值。probe 使用和旧版相同的外部意图，原投递证明缺少实例绑定，修订后从同一个发件实例取得该次受理的凭据。检查器不读取材料内容或私人消息原文。',
    '',
    '旧版四个 capture() 在当前代码完整重跑，除预登记单次耗时 wallMs 外，逐字段相等。tests.txt 覆盖四组实际输入、三处 SQLite 子进程中断、分段恢复、改名和同序号换源、早归还和撤销到期、同号异向消息、同产物跨实例和 36 项历史委托样本。original.json 保存旧版独立核验结果。',
    '',
    'derived-reply-before.txt 保留修订过程中旧断言失败。此前撤下已发送答复的间接依据会使原追问重回待答。现在不会补发同一机会。新增一封不同编号的追问后继续检验旧回答不可引用。另将旧实例恢复后仍可执行的断言收紧为拒绝，并保留同实例运行中与未知时的幂等测试。',
    '',
    '本次通过范围限合成题、确定性策略和本机模拟。真实服务、宿主收发、模型质量、人工盲评和连续百日使用均未验证。完整边界与命令见 ../../docs/e13-people.md。'
  ].join('\n')+'\n';
}
async function main(mode) {
  assert.ok(['--record','--verify'].includes(mode));
  const inputs=hashes(names);
  const outputFiles=outputs.map(file=>folder+file);
  if(mode==='--record') {
    for(const p of [...outputFiles,folder+'manifest.json']) assert.equal(fs.existsSync(path.resolve(root,p)),false,p);
  } else {
    const priorManifest=data(folder+'manifest.json');
    assert.deepEqual(priorManifest.files,{...inputs,...hashes(outputFiles)});
  }
  const original=mode==='--record'?restoreOriginal():data(folder+'original.json');
  assert.equal(original.revision,revision);
  assert.equal(original.failures,24);
  assert.equal(original.control,1);
  const log=execFileSync(process.execPath,tests,{cwd:root,encoding:'utf8',windowsHide:true,
    stdio:['ignore','pipe','inherit'],maxBuffer:8*1024*1024});
  const r=await capture();
  assert.deepEqual(inputs,hashes(names));
  if(mode==='--record') {
    const write=(file,body)=>fs.writeFileSync(path.resolve(root,folder+file),body,{flag:'wx'});
    write('tests.txt',log.replaceAll('\r\n','\n'));
    write('results.json',json(r));
    write('report.md',report(r));
    write('original.json',json(original));
    write('manifest.json',json({
      version:r.revision,recordedUTC:new Date().toISOString(),runtime:process.version,platform:process.platform,
      offline:true,externalCalls:0,historical:revision,original:'node prototype/e13/people/verify-original.cjs',
      tests:'node '+tests.join(' '),verify:'node prototype/e13/people/capture-fixes.cjs --verify',
      comparison:'Exact except wallMs measured anew. Original report files including wallMs retain byte hashes.',
      files:{...inputs,...hashes(outputFiles)}
    }));
  } else {
    assert.deepEqual(stable(r),stable(data(folder+'results.json')));
    assert.equal(report(r),read(folder+'report.md').toString('utf8'));
  }
  console.log(r.revision,mode,'PASS',digest(read(folder+'results.json')));
}
if(require.main===module) main(process.argv[2] || '--verify').catch(e=>{console.error(e);process.exitCode=1;});
module.exports={capture};
