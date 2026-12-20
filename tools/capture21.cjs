'use strict'
// No write in verification mode. This file is also used in recovered releases.
const fs=require('node:fs')
const crypto=require('node:crypto')
const assert=require('node:assert/strict')
const {suite}=require('../prototype/e2/reference/run.cjs')
const {audit}=require('../prototype/e2/reference/check.cjs')
const {run}=require('../prototype/e2/library/run.cjs')
const library=require('../prototype/e2/library/check.cjs')
const {openRead}=require('../prototype/e2/host/read.cjs')
const {sample,openLoan,restoreLoan,overload}=require('../prototype/e2/host/loan.cjs')
const {hash}=require('../prototype/e2/kernel/store.cjs')
const {World,VERSION}=require('../prototype/e2/engine.cjs')
const digest=data=>crypto.createHash('sha256').update(data).digest('hex')
const rehearsal=process.argv[2]==='--rehearse'
const dir=rehearsal?'runs/e21-rehearse-'+Date.now():'evidence/e21'
const args=process.argv.slice(2)
const writing=rehearsal||args.length===1&&args[0]==='--create'
assert.ok(args.length===1&&(writing||args[0]==='--verify'),'--create or --verify or --rehearse')
const index={}
function output(name,data,mode='json'){
  const file=dir+'/'+name
  const raw=(mode==='json'?JSON.stringify(data,null,2):mode==='compact'?JSON.stringify(data):data)+'\n'
  if(writing){
    fs.mkdirSync(require('node:path').dirname(file),{recursive:true})
    fs.writeFileSync(file,raw,{flag:'wx'})
  }else assert.equal(digest(fs.readFileSync(file)),digest(raw),file)
  index[file]=digest(raw)
}
function replay(t){
  const w=new World(t.book)
  for(const c of t.commands){
    if('advance' in c)w.advance(c.advance)
    else if('proof' in c)w.confirm(w.scope,c.proof,c.id)
    else w.do(c.actor,c.action,c.id)
  }
  assert.deepEqual(w.events(),t.events)
  assert.equal(w.now,t.now)
  assert.equal(w.next,t.next)
  return Object.fromEntries(t.book.entities.filter(e=>e.caps.includes('person')).map(e=>[e.id,w.view(e.id)]))
}
async function issue(){
  const modes=['base','rename','renumber','permute','restart','split']
  const metrics={}
  for(const mode of modes){
    const {actual,expected,traces}=suite(mode)
    assert.deepEqual(actual,expected)
    for(const trace of traces)for(const row of trace.events)assert.equal(row.rule,VERSION,'unexpected rule on replay')
    const raw=traces.map(t=>({...audit(t),digest:hash(t.events)}))
    if(mode==='base'){
      output('cases/inputs.json',traces.map(({book,commands})=>({book,commands})),'compact')
      output('decisions.jsonl',traces.flatMap((t,trial)=>t.events.map(row=>JSON.stringify({trial,row}))).join('\n'),'raw')
      output('views/people.json',traces.map(replay))
      output('comparisons.json',{expected,actual,differences:[]})
    }
    metrics[mode]={trials:raw.length,events:traces.reduce((s,t)=>s+t.events.length,0),fields:hash(actual),raw}
  }
  const report=run()
  const comparisons=library.audit(report)
  assert.ok(comparisons.every(x=>x.match))
  output('cases/library.json',{report,comparisons},'compact')
  metrics.library={comparisons:comparisons.length,mismatch:comparisons.filter(x=>!x.match)}
  const views=[]
  const ranges={spring:['H01','H05','unread'],shop:['lend','refuse']}
  for(const [book,variants] of Object.entries(ranges))for(const variant of variants){
    const times=book==='spring'?[780,790,792,794,796,800,805,810]:['C1','C2','C3','C4']
    for(const audience of book==='spring'?[{subject:'q'},{subject:'t'}]:[{subject:'q',peer:'w'},{subject:'q',peer:'t'}]){
      const setup={book,variant,...audience}
      const reader=await openRead(setup)
      const cursor=reader.position()
      const frames=times.map(at=>[at,reader.read(at)])
      for(const [at,frame] of frames)assert.deepEqual(frame,reader.read(at))
      assert.deepEqual(reader.position(),cursor)
      views.push({setup,cursor,frames})
    }
  }
  output('views/read.json',views)
  const loan={}
  for(const reply of ['lend','refuse']){
    const h=openLoan({reply}),x=sample()
    assert.throws(()=>h.issue(x.grant,x.request,{disconnect:true}),/after-commit/)
    const first=h.issue(x.grant,x.request)
    const prior=h.freeze(),restored=restoreLoan(prior),fresh=sample(2)
    const rejected=restored.issue(x.grant,x.request)
    assert.equal(rejected.code,'scope')
    assert.deepEqual(first,restored.issue(fresh.grant,fresh.request))
    loan[reply]={x,first,prior,state:h.state(),rejected,after:restored.state()}
    assert.deepEqual(loan[reply].state,loan[reply].after)
  }
  loan.overload=overload()
  output('cases/loan.json',loan)
  output('metrics.json',metrics)
  const summary={version:rehearsal?'E2.1/rehearsal':'E2.1',node:process.version,clock:'public discrete steps and local minute cuts',
    seed:17,policy:'daily-2',rules:VERSION,modelCalls:0,externalCalls:0,
    replay:rehearsal?'node tools/capture21.cjs --rehearse':'node tools/capture21.cjs --verify',criteria:['docs/17-minimal-physics.md','docs/19-open-actions.md','docs/25-e2-plan.md'],
    files:{...index}}
  for(const file of ['tools/capture21.cjs','prototype/e2/engine.cjs','examples/hanaikada-cases.json','contracts/v1/manifest.json',
    ...['kernel','rules','content','reference','host','library','policy'].flatMap(d=>fs.readdirSync('prototype/e2/'+d).sort().map(x=>'prototype/e2/'+d+'/'+x))]){
    if(fs.statSync(file).isFile())summary.files[file]=digest(fs.readFileSync(file))
  }
  if(writing)output('manifest.json',summary)
  else {
    const prior=JSON.parse(fs.readFileSync(dir+'/manifest.json','utf8'))
    assert.deepEqual(prior.files&&Object.fromEntries(Object.keys(index).map(k=>[k,prior.files[k]])),index)
    for(const [k,v] of Object.entries(prior.files))assert.equal(digest(fs.readFileSync(k)),v,k+' changed since E2.1, use archived version')
  }
  console.log({dir,rules:VERSION,cases:metrics.base.trials,events:metrics.base.events,fields:metrics.base.fields,
    modes:modes.length,library:comparisons.length,readViews:views.length,sha256:digest(fs.readFileSync(dir+'/manifest.json'))})
}
issue().catch(e=>{console.error(e);process.exitCode=1})
