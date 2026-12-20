'use strict'
// External, public-only recovery and accounting. The child in an empty
// directory has a copied package and two environment keys. No repository,
// package manager, model, formal submission or pre-existing data is needed.
const fs=require('node:fs'),a=require('node:assert/strict'),p=require('node:path')
const {spawnSync}=require('node:child_process')
const {sha,verify,verifyTree,describe,makeDir,plainDir,label}=require('./recover.cjs')
const [edition,pin,target,...tail]=process.argv.slice(2)
a.equal(tail.length,0)
a.match(label(edition),/^e23-(?:2|pre2\.[1-9][0-9]*)$/)
const project=p.resolve(__dirname,'../..'),source=p.join(project,'sealed/history',edition)
const checked=verify(source,pin,edition)
const root=p.join(makeDir(makeDir(project,'runs'),'recovery-29'),label(target))
fs.mkdirSync(root)
const folder=makeDir(root,'kit'),cwd=makeDir(root,'empty')
const binary=p.join(folder,'node.exe'),recover=p.join(folder,'recover.cjs')
const files=['manifest.json','node.exe','recover.cjs','source.pack']
for(const file of files)fs.copyFileSync(p.join(source,file),p.join(folder,file),fs.constants.COPYFILE_EXCL)
a.deepEqual(fs.readdirSync(cwd),[])
a.deepEqual(describe(verify(folder,pin,edition)),describe(checked))
const started=new Date().toISOString(),operations=[]
function save(name,body){fs.writeFileSync(p.join(root,name),body,{flag:'wx'})}
function call(name,args,expected=null){
  const before=performance.now()
  const r=spawnSync(binary,args,{cwd:plainDir(cwd),env:{SystemRoot:process.env.SystemRoot,TZ:'UTC'},
    windowsHide:true,maxBuffer:32*1024*1024,timeout:1850000})
  if(r.error)throw r.error
  save(name+'.stdout',r.stdout);save(name+'.stderr',r.stderr)
  const item={name,ms:performance.now()-before,exit:r.status,signal:r.signal,stdout:sha(r.stdout),stderr:sha(r.stderr)}
  operations.push(item)
  save(name+'.operation.json',JSON.stringify(item,null,2)+'\n')
  a.equal(r.signal,null)
  if(expected){
    a.equal(r.status,1)
    a.match(r.stderr.toString(),expected)
    return
  }
  a.equal(r.status,0,r.stderr.toString().slice(-1000)||r.stdout.toString().slice(-1000))
  a.equal(r.stderr.length,0)
  return r.stdout.toString()
}
const recovered=JSON.parse(call('recover',[recover,'restore',pin,'recover2']))
a.equal(recovered.manifestSha256,pin)
const tree=p.join(cwd,recovered.directory),entry=p.join(tree,'tools/letters.cjs')
const prefix=[entry,'--package',folder,pin],prior=p.join(cwd,'submissions')
call('exclusive',[recover,'restore',pin,'recover2'],/target-not-empty/)
const wrong=(pin[0]==='1'?'2':'1')+pin.slice(1)
call('pin',[entry,'--package',folder,wrong,'verify'],/external pin/)
call('legacy',[...prefix,'intake'],/arguments/)
call('extra',[...prefix,'first-letter','unused','unused'],/arguments/)
if(edition!=='e23-2')call('draft',[...prefix,'first-letter','unused'],/draft-public-only/)
const validation=JSON.parse(call('verify',[...prefix,'verify']))
a.deepEqual(validation.verified,describe(checked))
const testsInTree=checked.manifest.files.map(x=>x.path).filter(k=>k.endsWith('.test.cjs'))
a.deepEqual(testsInTree,['prototype/e2/before/public/pack.test.cjs'])
const out=call('test',['--test','--test-isolation=none',...testsInTree.map(k=>p.join(tree,k))])
const n=k=>Number(out.match(new RegExp('(?:^|\\s)'+k+' (\\d+)\\s*$','m'))?.[1])
const tests=Object.fromEntries(['tests','pass','skipped','fail','cancelled','todo'].map(k=>[k,n(k)]))
a.ok(tests.tests>=3&&tests.pass===tests.tests&&![tests.skipped,tests.fail,tests.cancelled,tests.todo].some(x=>x!==0))
a.ok(!fs.existsSync(prior))
const calibration=JSON.parse(call('public',[...prefix,'self-test']))
a.deepEqual(calibration.verified,validation.verified)
a.ok(calibration.verifiedAfter)
const {publicRoot,...report}=calibration.result
a.equal(p.dirname(publicRoot),p.join(cwd,'runs/e23-public2'))
a.equal(report.edition,pin)
a.equal(report.mode,'known-public-only')
a.equal(report.matchedTraces,18)
a.equal(report.independentTranscription,'unverified')
a.equal(report.transfer,'unproved')
a.equal(report.external,0)
a.notEqual(report.positive.question,report.negative.question)
a.notEqual(report.positive.criteria,report.negative.criteria)
a.equal(report.positive.executionDigest,report.negative.executionDigest)
a.deepEqual(report.positive.traces,report.negative.traces)
a.deepEqual(report.positive.programs,report.negative.programs)
const digest=value=>sha(Buffer.from(JSON.stringify(value)+'\n'))
const read=(parent,file,expected)=>{
  const raw=fs.readFileSync(p.join(parent,file))
  if(expected)a.equal(sha(raw),expected)
  return JSON.parse(raw)
}
const indices=[]
for(const arm of ['positive','negative','kernel']){
  const proof=report[arm],parent=p.join(publicRoot,arm)
  const plan=read(parent,'world.json',proof.world).plan
  const question=read(parent,'question.json',proof.question)
  const gate=read(parent,'gate.json',proof.criteria)
  const score=read(parent,'score.json',proof.score)
  a.equal(question.worldPin,proof.world)
  a.equal(score.criteria,proof.criteria)
  a.equal(score.run,proof.run);a.equal(score.replay,proof.replay)
  a.equal(score.world,proof.world)
  a.equal(plan.executionDigest,score.executionDigest)
  a.ok(gate&&score.gates.integrity&&score.gates.noErrors&&!score.gates.readyForAuthor)
  a.equal(score.gates.notIndexed,0)
  a.equal(score.transfer,'unproved')
  a.equal(score.kernelTransfer,'unproved')
  a.equal(score.counts.verified,arm==='kernel'?3:18)
  a.equal(plan.tasks.length,score.counts.verified)
  a.ok(score.slots.every(x=>x.known&&x.verified&&!x.problem))
  for(const phase of ['run','replay']){
    const d=p.join(parent,phase)
    const seal=read(d,'seal.json',proof[phase])
    a.equal(seal.interrupted,false)
    a.equal(seal.inventory.length,1+2*plan.tasks.length)
    for(const [file,size,hash] of seal.inventory){
      const b=fs.readFileSync(p.join(d,file))
      a.equal(b.length,size)
      a.equal(sha(b),hash)
    }
  }
  const idMap=new Map(plan.programs.map(x=>[x.id,x.setup]))
  const aliases=new Map(plan.provenance.aliases?.entities??[])
  for(const task of plan.tasks){
    const file=String(task.slot).padStart(3,'0')+'-result.json'
    const first=read(parent,p.join('run',file)).outcome
    const replay=read(parent,p.join('replay',file)).outcome
    a.equal(first.status,'complete')
    a.equal(replay.status,'complete')
    a.deepEqual(first.reply.trace,replay.reply.trace)
    a.equal(digest(first.reply.trace),proof.traces[task.slot-1])
    const s=idMap.get(task.id)
    a.equal(digest({setup:s,seed:task.seed}),task.input)
    a.equal(first.stats.inputSha,task.input)
    a.deepEqual(first.reply.trace.book.entities,s.entities)
    a.equal(first.reply.trace.now,s.until)
    const result=score.slots[task.slot-1]
    read(parent,p.join('observations',result.detail),result.detailSha)
    // Independent relation projection, with no reliance on the grade function.
    const picked=(who,at)=>{
      const id=aliases.get(who),sites=new Set()
      for(const r of first.reply.trace.events)if(r.at<=at)
        for(const [key,b,v] of r.changes)if(key.startsWith('r:uses:')&&(v??b).from===id){
          if(v)sites.add(v.to);else sites.delete(b.to)
        }
      return [...sites]
    }
    if(arm!=='kernel'){
      const b=plan.variants.find(v=>[v.ordinary,v.deleted].includes(task.id))
      const real=b.ordinary===task.id,duration=b.values['entity/r2/v/duration']
      a.deepEqual(picked('r2',3),[aliases.get(real?'s2':'s1')])
      a.deepEqual(picked('r3',4),[aliases.get(real&&duration>1?'s3':'s2')])
    }
    indices.push({arm,slot:task.slot,seed:task.seed,trace:result.first.trace,events:first.reply.trace.events.length})
  }
  a.ok(!fs.existsSync(p.join(parent,'author.json')))
}
a.equal(report.kernel.scope,'kernel-only')
a.equal(report.kernel.independentTranscription,'not-applicable')
a.equal(indices.length,39)
a.ok(!fs.existsSync(prior))
a.deepEqual(fs.readdirSync(cwd),['runs'])
verifyTree(tree,checked.manifest)
verify(folder,pin,edition)
verify(source,pin,edition)
const response={format:'cold-receipt/2',started,finished:new Date().toISOString(),edition:describe(checked),files,
  emptyAtStart:true,environment:['SystemRoot','TZ'],runtime:'kit/node.exe',dependenciesInstalled:0,
  operations,tests,public:report,observed:indices,identicalReplays:indices.length,unchanged:true,
  authorRootCreated:false,external:0}
const body=JSON.stringify(response,null,2)+'\n'
save('receipt.json',body)
console.log(JSON.stringify({target:p.relative(project,root),receipt:sha(Buffer.from(body)),edition:pin,
  tests,replays:indices.length,traceIndex:report.traceIndex,authorRootCreated:false,external:0}))
