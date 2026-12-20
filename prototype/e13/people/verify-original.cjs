'use strict';
// Historical verification is optional and requires the local Git object store.
// No checkout, stash, index updates or mutation of the active experiment.
const assert=require('node:assert/strict');
const { execFileSync }=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const { digest }=require('./foundation.cjs');
const revision='cc1b96be945ad83fb380efcc8245641f00a0ebbc';
const root=path.resolve(__dirname,'../../..');
const scratch=path.resolve(root,'runs/people');
const stages=[2,3,4,5];
const gitRead=p=>execFileSync('git',['show',revision+':'+p],
  {cwd:root,windowsHide:true,stdio:['ignore','pipe','inherit'],maxBuffer:8*1024*1024});
function restoreOriginal() {
  fs.mkdirSync(scratch,{recursive:true});
  const folder=fs.mkdtempSync(path.join(scratch,'original-'));
  const write=(p,data)=>{
    assert.match(p,/^(prototype\/e1\/|prototype\/e13\/people\/|examples\/|evidence\/e13-[2-5]\/)[a-zA-Z0-9][a-zA-Z0-9.-]*$/);
    const target=path.resolve(folder,p);
    assert.ok(target.startsWith(folder+path.sep));
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(target,data,{flag:'wx'});
  };
  const files=new Map();
  for(const n of stages) {
    const p='evidence/e13-'+n+'/manifest.json';
    const manifest=gitRead(p);
    assert.deepEqual(manifest,fs.readFileSync(path.resolve(root,p)));
    write(p,manifest);
    for(const [name,hash] of Object.entries(JSON.parse(manifest).files)) {
      if(files.has(name)) assert.equal(hash,files.get(name));
      files.set(name,hash);
    }
  }
  for(const [name,hash] of files) {
    const bytes=gitRead(name);
    assert.equal(digest(bytes),hash,name);
    write(name,bytes);
  }
  const run=(name,...args)=>execFileSync(process.execPath,['prototype/e13/people/'+name,...args],
    {cwd:folder,encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','inherit'],maxBuffer:8*1024*1024});
  const captures=stages.map(n=>run('capture-'+n+'.cjs','--verify').trim());
  const probe='repair-cases.cjs';
  write('prototype/e13/people/'+probe,fs.readFileSync(path.join(__dirname,probe)));
  const before=JSON.parse(run(probe));
  assert.deepEqual(before,require('../../../evidence/e13-fixes/before.json'));
  const failures=before.filter(r=>!r.pass).length;
  return {revision,files:files.size,captures,probes:before.length,failures,control:before.length-failures};
}
if(require.main===module) console.log(JSON.stringify(restoreOriginal(),null,2));
module.exports={restoreOriginal,revision};
