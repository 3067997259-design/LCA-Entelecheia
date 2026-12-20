'use strict'
// Offline restoration audit. The commits and executable entry points are fixed
// here, never read as commands from the package being verified.
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const {spawnSync}=require('node:child_process')
const {verify,verifyTree,sha,json,runs,plainDir}=require('./recover.cjs')
const root=path.resolve(__dirname,'../..')
const plans=[
  ['e13-1','d637eeaf5ac95b464498d1152e34b9a13c32e6e6'],
  ['e13-2','13e36aa8cd6647d33a9a8e1b52e1300b928b77c4'],
  ['e13-3','5bdff4bc5585bc42b4943f21ad612dba96185aae'],
  ['e13-4','69eb68866f0f7f3962b9d59ea3858716f01b06d3'],
  ['e13-5','cc1b96be945ad83fb380efcc8245641f00a0ebbc'],
  ['e21','3d9bfa7257920b1724e032a68512b862eff16f1e'],
  ['e13-fixed','eaa16c8ba9e9ba99936cd620846ce5022cbfa842']
]
const entries=name=>name==='e13-fixed'?
  [['prototype/e13/people/capture-fixes.cjs','--verify']]:name==='e13-1'?[
  ['tools/j0.cjs'],['prototype/e13/baseline.cjs'],
  ['--test','--test-isolation=none','prototype/e13/contract.test.cjs','prototype/e13/audit.test.cjs']
]:name==='e21'?[['tools/capture21.cjs','--verify']]:
  [['prototype/e13/people/capture-'+name.at(-1)+'.cjs','--verify']]
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'))
const mode=process.argv[2]
const focus=process.argv[3]
assert.ok((process.argv.length===3||process.argv.length===4&&plans.some(([id])=>id===focus))&&
  ['--seal','--verify'].includes(mode))
const published=mode==='--verify'?read(path.join(__dirname,'history.json')):null
const base=runs(root)
const stamp=new Date().toISOString().replace(/\D/g,'')
const log=path.join(base,'history-'+stamp)
fs.mkdirSync(log)
const put=(name,buf)=>fs.writeFileSync(path.join(log,name),buf,{flag:'wx'})
const receipt={format:'restored-history/1',node:process.version,utc:new Date().toISOString(),
  operation:mode,output:'runs/snapshots/history-'+stamp,externalCalls:0,stages:[]}
console.log(receipt.output)
let counter=0
function run(row,cwd,args) {
  const key=row.name+'-'+(++counter)
  const child=spawnSync(process.execPath,args,{cwd,timeout:180000,
    windowsHide:true,maxBuffer:16*1024*1024,stdio:['ignore','pipe','pipe'],
    env:{PATH:cwd===root?process.env.PATH:path.dirname(process.execPath),
      ...(cwd===root?{}:{GIT_CEILING_DIRECTORIES:path.dirname(cwd),GIT_DIR:path.join(cwd,'.git')}),
      SystemRoot:process.env.SystemRoot,TEMP:log,TMP:log}})
  const out=child.stdout??Buffer.alloc(0),err=child.stderr??Buffer.alloc(0)
  put(key+'.out',out)
  put(key+'.err',err)
  const record={cwd:path.relative(root,cwd).replaceAll('\\','/')||'.',
    command:'node '+args.join(' '),code:child.status,stdout:sha(out),stderr:sha(err),log:key}
  row.commands.push(record)
  if (child.error||child.status!==0) throw Error('command failed '+key)
  return out.toString('utf8')
}
function verifyStage(row) {
  const {name,commit}=row
  const runner='tools/snapshot/release.cjs'
  const pkg=path.join(root,'sealed','history',name)
  const call=(...args)=>JSON.parse(run(row,root,[runner,...args]))
  if (mode==='--seal') {
    row.seal=call('seal',name,commit)
    put(name+'-pin.json',json(row.seal))
  } else {
    const stage=published.stages.find(s=>s.name===name)
    assert.equal(stage.commit,commit)
    row.seal=stage.seal
  }
  const pin=row.seal.manifestSha256
  assert.equal(row.seal.commit,commit)
  assert.equal(row.seal.node,null)
  assert.deepEqual(call('verify',name,pin),row.seal)
  const verified=verify(pkg,pin,name)
  for (const file of fs.readdirSync(pkg)) {
    assert.equal(fs.statSync(path.join(pkg,file)).mode&0o222,0,'read-only '+file)
  }
  // Run the archived standalone helper only after checking against a trusted pin.
  const standalone=JSON.parse(run(row,root,['sealed/history/'+name+'/recover.cjs','verify',pin]))
  assert.deepEqual(standalone,row.seal)
  const target='replay-'+stamp+'-'+name
  const restored=path.join(base,target)
  fs.mkdirSync(restored)
  assert.deepEqual(fs.readdirSync(restored),[])
  const result=call('restore',name,pin,target)
  assert.deepEqual(result,{...row.seal,directory:'runs/snapshots/'+target})
  verifyTree(restored,verified.manifest)
  row.emptyBefore=true
  assert.equal(fs.existsSync(path.join(restored,'.git')),false)
  row.withoutGit=true
  const evidence=name==='e13-fixed'?'e13-fixes':name
  const manifest='evidence/'+evidence+'/manifest.json'
  row.evidenceManifestSha256=sha(fs.readFileSync(path.join(restored,manifest)))
  const existing=read(path.join(restored,manifest))
  for (const [file,hash] of Object.entries(existing.files)) {
    assert.ok(verified.files.has(file),file)
    assert.equal(sha(verified.files.get(file)),hash,file)
  }
  row.evidenceFiles=Object.keys(existing.files).length
  for (const args of entries(name)) {
    const raw=run(row,restored,args)
    if (args[0]==='tools/j0.cjs') {
      const vectors=JSON.parse(raw)
      assert.deepEqual(vectors,read(path.join(restored,'evidence/e13-1/actual.json')))
      row.vectors=vectors.length
    } else if (args[0]==='prototype/e13/baseline.cjs') {
      const report=JSON.parse(raw)
      const clean=({ms,...data})=>data
      assert.deepEqual(report.runs.map(x=>clean(x.summary)),existing.results.map(clean))
      row.legacy=report.runs.map(x=>({arm:x.summary.arm,actions:x.summary.validActions,
        water:x.summary.wet,loans:x.summary.loans,outcome:x.summary.outcome}))
    } else if (args[0]==='--test') {
      row.tests=Number(raw.match(/\bpass (\d+)/)?.[1])
      assert.ok(row.tests>0)
      assert.match(raw,/\bfail 0\b/)
    } else {
      row.capture=raw.trim().split(/\r?\n/)
      if (name==='e21') assert.ok(raw.includes(row.evidenceManifestSha256))
      else assert.ok(raw.includes(' PASS '+existing.files['evidence/'+evidence+'/results.json']))
    }
  }
  if (name==='e13-fixed') {
    const results=read(path.join(restored,'evidence/e13-fixes/results.json'))
    assert.equal(results.originalFailures,24)
    assert.equal(results.remaining,0)
    assert.equal(results.after.length,25)
    assert.ok(results.comparisons.every(c=>c.registered===c.replayed))
    row.repaired={before:results.originalFailures,remaining:results.remaining,
      inputs:results.after.length,compared:results.comparisons.map(c=>c.stage)}
  }
  // The archival C5 checkpoint tests remove their databases but leave two
  // empty parent directories. Verify and set aside just that empty structure,
  // retaining the original exact-tree assertion on every restored source file.
  if (name==='e13-4'||name==='e13-fixed') {
    const scratch=plainDir(path.join(restored,'runs'))
    const empty=plainDir(path.join(scratch,'people'))
    const archive=path.join(plainDir(log),name+'-checkpoint-output')
    assert.equal(path.dirname(plainDir(restored)),base)
    assert.equal(path.dirname(scratch),restored)
    assert.equal(path.dirname(archive),log)
    assert.equal(fs.existsSync(archive),false)
    assert.deepEqual(fs.readdirSync(scratch),['people'])
    assert.deepEqual(fs.readdirSync(empty),[])
    fs.renameSync(scratch,archive)
    row.checkpointOutput={path:'runs/people',members:0,preserved:name+'-checkpoint-output/people'}
  }
  verifyTree(restored,verified.manifest)
  verify(pkg,pin,name)
  row.unchangedAfter=true
  row.classification=name==='e13-5'?'development-only, unresolved issues retained':'historical-reproduction'
}
for (const [name,commit] of plans) {
  if (focus&&name!==focus) continue
  const row={name,commit,commands:[]}
  receipt.stages.push(row)
  try {
    verifyStage(row)
    row.ok=true
  } catch (e) {
    row.ok=false
    put(name+'-failure.txt',Buffer.from(String(e.stack)+'\n'))
    console.error(name,e.message.slice(0,240))
    process.exitCode=1
  }
  put(name+'-result.json',json(row))
  console.log(name,row.ok?'REPRODUCED':'INCOMPLETE',row.seal?.manifestSha256||'no-package')
}
put('history.json',json(receipt))
