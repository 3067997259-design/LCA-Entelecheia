'use strict'
// External acceptance harness. The recovered test uses only the four copied
// package members. No Git, installer, original source or author data.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {spawnSync}=require('node:child_process')
const {sha,plainDir,makeDir,label,verify,verifyTree,describe}=require('./recover.cjs')
const root=path.resolve(__dirname,'../..')
const [release,pin,destination,...rest]=process.argv.slice(2)
assert.equal(rest.length,0)
assert.match(label(release),/^e23-(pre\.[1-9][0-9]*|[1-9][0-9]*)$/)
const kit=verify(path.join(root,'sealed/history',release),pin,release)
const parent=makeDir(makeDir(root,'runs'),'recovery-23')
const target=path.join(parent,label(destination))
fs.mkdirSync(target)
const folder=makeDir(target,'package'),working=makeDir(target,'empty')
const files=['manifest.json','node.exe','recover.cjs','source.pack']
const binary=path.join(folder,'node.exe')
for(const file of files){
  const from=path.join(root,'sealed/history',release,file)
  fs.copyFileSync(from,path.join(folder,file),fs.constants.COPYFILE_EXCL)
}
const expected={node:'63c259c81e5d472b5f11c8d506070130cb04a1ecf84b80377a34ed6ec9048088',
  helper:'99520b9eb04bc6ddfacec9fda7196c8e58022d4f105bd821a794cfb960eb5468'}
assert.equal(sha(fs.readFileSync(binary)),expected.node)
assert.equal(sha(fs.readFileSync(path.join(folder,'recover.cjs'))),expected.helper)
assert.equal(sha(fs.readFileSync(path.join(folder,'manifest.json'))),pin)
assert.deepEqual(fs.readdirSync(working),[])
assert.deepEqual(fs.readdirSync(folder).sort(),files)
const operations=[]
const save=(name,data)=>fs.writeFileSync(path.join(target,name),data,{flag:'wx',flush:true})
function call(name,args,success=true){
  const result=spawnSync(binary,args,{cwd:plainDir(working),env:{SystemRoot:process.env.SystemRoot,TZ:'UTC'},
    encoding:'utf8',maxBuffer:16*1024*1024,timeout:900000,windowsHide:true})
  if(result.error)throw result.error
  const {status,stdout,stderr,signal}=result
  operations.push({name,status,signal,stdout:sha(Buffer.from(stdout)),stderr:sha(Buffer.from(stderr))})
  save(name+'.stdout',stdout)
  save(name+'.stderr',stderr)
  assert.equal(signal,null)
  if(!success){
    assert.equal(status,1)
    return stderr
  }
  assert.equal(status,0,stderr||stdout.slice(-1200))
  assert.equal(stderr,'')
  return stdout
}
const recovery=path.join(folder,'recover.cjs')
const result=JSON.parse(call('recover',[recovery,'restore',pin,'recovered']))
assert.equal(result.manifestSha256,pin)
const restored=path.join(working,result.directory)
const entry=path.join(restored,'tools/afterrain.cjs')
const prefix=[entry,'--package',folder,pin]
assert.match(call('nonempty',[recovery,'restore',pin,'recovered'],false),/target-not-empty/)
const wrong=(pin[0]==='0'?'1':'0')+pin.slice(1)
assert.match(call('wrong-pin',[entry,'--package',folder,wrong,'verify'],false),/external pin/)
const output=JSON.parse(call('verify',[...prefix,'verify']))
assert.deepEqual(output.verified,describe(kit))
const pilot=JSON.parse(call('calibrate',[...prefix,'self-test']))
const {knownRoot:home,...observed}=pilot.result
assert.equal(pilot.verifiedAfter,true)
assert.equal(path.dirname(home),path.join(working,'runs/e23-known'))
assert.equal(observed.mode,'known-public-only')
assert.equal(observed.external,0)
assert.equal(observed.transfer,'unproved')
assert.equal(observed.spawned,30)
assert.deepEqual([observed.counts.executed,observed.counts.verifiedExecutions],[15,15])
assert.deepEqual(observed.counts.checks,{simulated:48,blocked:3,pending:0,error:0})
assert.ok(observed.blockedDuplicateFirst&&observed.blockedDuplicateAudit)
const initial=fs.readFileSync(path.join(home,'first/seal.json'))
assert.equal(sha(initial),observed.first)
assert.equal(sha(fs.readFileSync(path.join(home,'audit/seal.json'))),observed.audit)
const report=fs.readFileSync(path.join(home,'score.json'))
assert.equal(sha(report),observed.score)
const score=JSON.parse(report)
assert.ok(score.cases.every(c=>c.known)&&score.gates.integrityAndReplay)
const filesForTest=kit.manifest.files.map(f=>f.path).filter(p=>p.endsWith('.test.cjs'))
assert.ok(filesForTest.length>=6)
const testing=call('tests',['--test','--test-isolation=none',...filesForTest.map(p=>path.join(restored,p))])
const count=field=>Number(testing.match(new RegExp('(?:^|\\s)'+field+' (\\d+)\\s*$','m'))?.[1])
const tests=Object.fromEntries(['tests','pass','fail','skipped','cancelled','todo'].map(k=>[k,count(k)]))
assert.ok(tests.tests>0&&tests.pass===tests.tests)
assert.deepEqual([tests.fail,tests.skipped,tests.cancelled,tests.todo],[0,0,0,0])
assert.equal(fs.existsSync(path.join(working,'submissions')),false)
assert.deepEqual(fs.readdirSync(working),['runs'])
verifyTree(restored,kit.manifest)
verify(folder,pin,release)
verify(path.join(root,'sealed/history',release),pin,release)
const receipt={at:new Date().toISOString(),release:output.verified,files,startedEmpty:true,
  suppliedEnvironment:['SystemRoot','TZ'],actualRuntime:'package/node.exe',independentTestFiles:filesForTest,tests,
  calibration:observed,known:score.cases.map(c=>c.id),unchanged:true,authorRootCreated:false,operations}
const body=JSON.stringify(receipt,null,2)+'\n'
save('recovered.json',body)
console.log(JSON.stringify({target:path.relative(root,target),receipt:sha(Buffer.from(body)),release,tests,
  pilot:observed.counts,external:observed.external,unchanged:true}))
