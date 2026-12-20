'use strict'
const fs=require('node:fs'),path=require('node:path')
const test=require('node:test'),a=require('node:assert/strict')
const {spawnSync,execFile}=require('node:child_process')
const {Session}=require('./session.cjs')
const {known,exportKnown,setup,exact}=require('./known.cjs')
const {catchment}=require('../content/paper.cjs')
const {read,load,child}=require('./intake.cjs')
const {limits}=require('./program.cjs')
const {sha,json}=require('./bytes.cjs')
const root=path.resolve('runs/e23-dev')
fs.mkdirSync(root,{recursive:true})
const edition='0'.repeat(64)
const open=(dir,guard=()=>edition)=>new Session({base:dir,mode:'public',edition,guard})
function init(items=known().slice(1,2)){
  const base=fs.mkdtempSync(path.join(root,'session-')),x=open(base)
  const {raw,parts}=exportKnown(items)
  const initial=x.intake(raw.original,raw.notes)
  const preview=x.preview(parts)
  return {base,x,raw,parts,initial,preview,lock:()=>x.lock(preview.digest).lock}
}
function corrupt(file){
  fs.chmodSync(file,0o600)
  fs.appendFileSync(file,' ')
}
const cli=`
  const {Session}=require(process.argv[1])
  const fs=require('node:fs'),path=require('node:path')
  const [base,mode,lock]=process.argv.slice(2)
  const edition='0'.repeat(64)
  const app=new Session({base,mode:'public',edition,guard:()=>edition})
  if(mode==='interrupt'){
    const original=fs.chmodSync
    fs.chmodSync=(f,mode)=>{
      original(f,mode)
      if(path.basename(f)==='002-ticket.json')process.exit(74)
    }
  }
  try{console.log(JSON.stringify(app.first(lock)))}catch(e){console.error(e.code??e.message);process.exitCode=1}
`
function args(base,mode,lock){return ['-e',cli,require.resolve('./session.cjs'),base,mode,lock]}
const opts={env:{SystemRoot:process.env.SystemRoot,TZ:'UTC'},encoding:'utf8',windowsHide:true,timeout:30000}
test('逐字节核对原稿，明示修订使旧审阅失效，只收一批且不开放覆盖',()=>{
  const {base,raw,parts,initial,preview,x}=init()
  a.deepEqual(x.preview(parts),preview)
  a.equal(sha(read(child(base,'source'),'original.txt')),initial.original.sha256)
  a.throws(()=>x.intake(raw.original))
  a.throws(()=>x.clarify('x',raw.original))
  const more=x.clarify(initial.head,Buffer.from('S5\r\n'))
  a.throws(()=>x.lock(preview.digest))
  const revised=x.preview(parts)
  a.notEqual(revised.digest,preview.digest)
  a.equal(revised.head,more.head)
  a.match(fs.readFileSync(revised.preview,'utf8'),/未引用/)
  const {lock}=x.lock(revised.digest)
  a.equal(x.status().lock,lock)
  a.throws(()=>x.preview(parts))
  a.throws(()=>x.clarify(more.head,raw.original))
  a.throws(()=>x.lock(revised.digest))
  a.throws(()=>x.first('c'.repeat(64)))
  a.throws(()=>open(base,()=>null).first(lock))
  a.equal(fs.existsSync(path.join(base,'first')),false)
  corrupt(path.join(base,'source','original.txt'))
  a.throws(()=>x.first(lock),/source-changed/)
  a.equal(fs.existsSync(path.join(base,'first')),false)
})
test('同一摘要的题面或人读版审签文件被改均先停，禁止重放不同版本',()=>{
  for(const name of ['criteria.json','worlds.json','mapping.json','preview.txt','head.json']){
    const {base,preview,x,lock}=init(),pin=lock()
    const p=path.join(base,'reviews',preview.digest,name)
    if(name==='head.json'){
      fs.chmodSync(p,0o600)
      fs.writeFileSync(p,json({head:edition}))
    }else corrupt(p)
    a.throws(()=>x.first(pin))
    a.equal(fs.existsSync(path.join(base,'first')),false)
  }
})
test('真子进程在第二次占位落盘后退出，重开保留第一局，第二局未知，第三局未运行',()=>{
  const {base,lock}=init(),pin=lock()
  const interrupted=spawnSync(process.execPath,args(base,'interrupt',pin),opts)
  a.equal(interrupted.status,74,interrupted.stderr)
  const x=open(base)
  a.deepEqual(x.status().first,{uncertain:true,noResend:true})
  a.throws(()=>x.first(pin))
  a.throws(()=>x.audit(pin,edition))
  const first=x.close(pin,'first')
  a.equal(first.interrupted,true)
  a.deepEqual(first.results.map(r=>r.code),['settled','unknown-result','not-run'])
  a.throws(()=>x.first(pin))
  a.throws(()=>x.close(pin,'first'))
  const audit=x.audit(pin,first.pin)
  a.deepEqual(audit.results.map(r=>r.status),['complete','ineligible','ineligible'])
  a.throws(()=>x.audit(pin,first.pin))
  const {report}=x.score(pin,first.pin,audit.pin)
  a.deepEqual(report.counts.slots,{simulated:1,blocked:0,pending:0,error:2})
  a.equal(report.cases[0].firstDifference.seed,43)
  a.equal(report.gates.integrityAndReplay,false)
  a.equal(report.transfer,'unproved')
})
test('两个独立进程同时申请首跑，恰一个建册，其余拒绝，复演不能改变原始文件',async()=>{
  const {base,x,lock}=init(),pin=lock()
  const invoke=()=>new Promise(resolve=>execFile(process.execPath,args(base,'start',pin),opts,(err,stdout,stderr)=>
    resolve({code:err?.code??0,stdout,stderr})))
  const results=await Promise.all([invoke(),invoke()])
  a.deepEqual(results.map(x=>x.code).sort(),[0,1])
  a.match(results.find(x=>x.code).stderr,/EEXIST/)
  const first=JSON.parse(results.find(x=>!x.code).stdout)
  a.deepEqual(first.results.map(x=>x.code),['settled','settled','settled'])
  a.throws(()=>x.score(pin,first.pin,edition))
  const audit=x.audit(pin,first.pin)
  a.equal(sha(read(child(base,'first'),'seal.json')),first.pin)
  const g=x.score(pin,first.pin,audit.pin)
  a.deepEqual(g,x.score(pin,first.pin,audit.pin))
  a.equal(g.report.awaitingAuthorReview,false)
  a.throws(()=>x.author(g.score,Buffer.from('x'),Buffer.from('{}')),/author-only/)
  a.equal(x.status().score,g.score)
  corrupt(path.join(base,'first','001-result.json'))
  a.throws(()=>x.score(pin,first.pin,audit.pin),/series-changed/)
  a.throws(()=>x.first(pin))
})
test('超量、无规律和未覆盖保留全部分母，其他完整的局仍有原始轨迹和单独复核',()=>{
  const budget={id:'S3',setup:setup(catchment({cycles:240}),240),checks:[
    exact('stock',{kind:'state',entity:'inside',field:'water',at:240},10)],newEffects:[]}
  const gap={id:'gap',setup:null,newEffects:[],checks:[{id:'why',type:'gap',reason:'missing-law'}]}
  const {x,base,lock}=init([budget,gap,known()[1]]),pin=lock()
  const first=x.first(pin)
  const audit=x.audit(pin,first.pin)
  const {report:r}=x.score(pin,first.pin,audit.pin)
  a.deepEqual(r.counts.slots,{error:3,simulated:3,blocked:0,pending:3})
  a.deepEqual(r.counts.cases,{error:1,simulated:1,blocked:0,pending:1})
  a.equal(r.cases[0].firstDifference.reason,'event-budget')
  a.equal(r.auditOutcomes.notReplayed,3)
  a.equal(r.firstOutcomes.inputGap,3)
  a.equal(load(child(base,'first'),'001-result.json').result.data.trace.events.length,limits.events)
  a.equal(r.gates.failed,3)
  a.equal(r.transfer,'unproved')
})
