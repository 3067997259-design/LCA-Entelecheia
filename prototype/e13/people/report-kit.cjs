'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { digest, plan, must } = require('./foundation.cjs');

const root = path.resolve(__dirname, '../../..');
const relative = p => path.relative(root,p).replaceAll('\\','/');
const json = data => JSON.stringify(data,null,2)+'\n';
const load = p => JSON.parse(fs.readFileSync(p,'utf8'));
const original = ['shop.js','blind.js','resident.cjs','journal.js','rejection.cjs'].map(f=>'prototype/e1/'+f);
const shared = ['plan.json','plan.sha256','foundation.cjs','local-call.cjs','mail.cjs','study.cjs','fixture.cjs','report-kit.cjs'];
const artifacts = (stage,names) => [...original,'examples/e1-blind.json',
  ...[...shared,...names,'capture-'+stage+'.cjs'].map(f=>'prototype/e13/people/'+f)];
const stable = data => JSON.parse(JSON.stringify(data,(k,v)=>k==='wallMs' ? undefined : v));

// Reproduce offline from scratch. Runtime is a measurement, never a threshold or an
// input to comparison. On verify, byte hashes protect even the original timing fields.
async function publish(stage,names,run,report) {
  must(Number.isSafeInteger(stage) && stage>=2 && stage<=5,'stage');
  const folder = path.join(root,'evidence','e13-'+stage);
  const command = 'node prototype/e13/people/capture-'+stage+'.cjs';
  const mode = process.argv[2] || '--verify';
  must(['--record','--verify'].includes(mode),'mode');
  const items = artifacts(stage,names);
  const file = n=>path.join(folder,n);
  const hashes = paths=>Object.fromEntries(paths.map(p=>[relative(p),digest(fs.readFileSync(p))]));
  const originals = hashes(items.map(p=>path.join(root,p)));
  const tests = names.filter(n=>n.endsWith('.test.cjs')).map(n=>'prototype/e13/people/'+n);
  const testArgs=['--test','--test-isolation=none','--test-reporter=spec',...tests];
  const testResult=execFileSync(process.execPath,testArgs,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','inherit']});
  const results = await run();
  assert.deepEqual(originals,hashes(items.map(p=>path.join(root,p))));
  const output = json(results);
  const summary = report(results).trim()+'\n';
  if (mode==='--record') {
    fs.mkdirSync(path.dirname(folder),{recursive:true});
    fs.mkdirSync(folder);
    const write=(n,v)=>fs.writeFileSync(file(n),v,{flag:'wx'});
    write('results.json',output);
    write('report.md',summary);
    write('tests.txt',testResult);
    write('manifest.json',json({
      revision:'E1.3-'+stage, basis:plan.basis, seed:plan.seed, clock:'synthetic',
      offlineTransport:'node:worker_threads MessageChannel', externalCalls:0,
      recordedUTC:new Date().toISOString(), runtime:process.version, os:process.platform, arch:process.arch,
      reproduce:command+' --verify', tests:'node '+testArgs.join(' '),
      comparison:'Deep exact except wallMs. Original timing protected by file hash.',
      files:{...originals,...hashes(['results.json','tests.txt','report.md'].map(file))}
    }));
  } else {
    const recorded=load(file('manifest.json'));
    assert.deepEqual(recorded.files,{...originals,...hashes(['results.json','tests.txt','report.md'].map(file))});
    assert.deepEqual(stable(results),stable(load(file('results.json'))));
    assert.equal(summary,fs.readFileSync(file('report.md'),'utf8'));
  }
  console.log(command,mode,'PASS',digest(fs.readFileSync(file('results.json'))));
}
module.exports={publish};
