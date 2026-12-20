'use strict'
// Only the registered waterway, its duration hypotheses and public refusal
// probes are used. No author session or simulated author judgment.
const test=require('node:test'),assert=require('node:assert/strict')
const path=require('node:path')
const {spawnSync}=require('node:child_process')
const {fixture,stage,worldText,note,proposal,criteria,names}=require('./development/fixture.cjs')
const {json,strict,equal}=require('./data.cjs')
const {screen}=require('./letters.cjs')
const source={from:1,to:1}
function setup(options={},body=criteria()){
  const f=stage(options)
  const q=f.trial.secondLetter(f.world.worldPin,note())
  const {digest}=f.trial.criteria(q.questionPin,body)
  const {criteriaPin}=f.trial.lockCriteria(digest)
  return {...f,criteriaPin}
}
function complete(f){
  const {trial:t,criteriaPin:k}=f
  const a=t.run(k),b=t.replay(k,a.pin)
  return t.score(k,a.pin,b.pin).report
}
for(const phase of ['run','replay'])test('F07 '+phase+' 第 2 号占位后真实退出，不补发、保留每一号',()=>{
  const {trial:t,base,criteriaPin:k}=setup()
  const first=phase==='run'?null:t.run(k)
  const args=[require.resolve('./development/interruption.cjs'),base,k,...(first?[first.pin]:[])]
  const r=spawnSync(process.execPath,args,{windowsHide:true,encoding:'utf8',
    env:{SystemRoot:process.env.SystemRoot,TZ:'UTC'},timeout:60000})
  assert.equal(r.status,73,r.stderr)
  const {trial:restored,spy}=fixture({base})
  assert.deepEqual(restored.status()[phase],{uncertain:true,noResend:true,registered:18,tickets:2})
  const retry=()=>first?restored.replay(k,first.pin):restored.run(k)
  assert.throws(retry)
  const closed=first?restored.closeReplay(k,first.pin):restored.closeRun(k)
  assert.equal(closed.results.length,18)
  assert.deepEqual(closed.results.slice(0,3).map(s=>s.code),['settled','unknown-result','not-run'])
  assert.ok(closed.results.slice(2).every(x=>x.code==='not-run'))
  assert.throws(retry)
  const runPin=first?.pin??closed.pin
  const review=first?closed:restored.replay(k,runPin)
  const result=restored.score(k,runPin,review.pin)
  assert.equal(result.report.gates.integrity,false)
  assert.equal(result.report.counts.slots,18)
  assert.equal(result.report.counts.verified,1)
  assert.equal(result.report.transfer,'unproved')
  assert.equal(spy.calls,first?0:1)
})
test('F08 样本不覆盖第二稿选择，全部可执行分支保留，未覆盖不能计同意',()=>{
  const r=complete(setup({limit:2}))
  assert.deepEqual(r.selection.A,['v001'])
  assert.deepEqual(r.selection.B,[])
  assert.equal(r.coverage.uncovered,1)
  assert.equal(r.counts.slots,12)
  assert.equal(r.pairing.transcriptions.undecided,3)
  assert.equal(r.pairing.transcriptions.comparable,0)
  assert.equal(r.pairing.transcriptions.total,3)
  assert.equal(r.pairing.dependence[0].results.hasNetWitness.classification,'undetermined')
  assert.equal(r.transfer,'unproved')
})
test('F09 题面增加三天及额外干预均在原范围外，不延长世界，不增加干预',()=>{
  const {trial:t,world}=stage()
  const q=t.secondLetter(world.worldPin,Buffer.from('问题要求多模拟三天，或要求发生初态之外的干预'))
  const spec=strict(criteria('range'))
  spec.checks.push({id:'outside',kind:'outside',source,reason:'extra-intervention'})
  const reg=t.criteria(q.questionPin,json(spec))
  assert.ok(reg.index.every(x=>['outside-horizon','extra-intervention'].includes(x.reason)))
  const locked=t.lockCriteria(reg.digest)
  assert.equal(locked.executionDigest,world.executionDigest)
  const subjects=t.locked(locked.criteriaPin).world.programs
  assert.ok(subjects.every(x=>x.setup.until===12&&x.setup.inputs.length===0))
})
test('F10 预登记拒绝无独立依据的精确答案、同一谓词换号、半封问题与隐式世界修改',()=>{
  const {trial:t,world}=stage()
  const q=t.secondLetter(world.worldPin,Buffer.from('她肯定成功了吧\n后来有哪些变化'))
  const b=strict(criteria())
  assert.throws(()=>t.criteria(q.questionPin,json(b)),/uncovered-question/)
  b.checks[0].source.to=2
  const bad={...b,checks:[{id:'answer',kind:'exact',source:{from:1,to:2},
    query:{kind:'exists',entity:names.get('s2'),at:4},expected:true}]}
  assert.throws(()=>t.criteria(q.questionPin,json(bad)))
  bad.checks[0].basis={method:'expectation',evidence:'她肯定成功了吧'}
  assert.throws(()=>t.criteria(q.questionPin,json(bad)),/independent-basis/)
  assert.throws(()=>t.criteria(q.questionPin,json({...b,checks:[...b.checks,{...b.checks[0],id:'new'}]})),/duplicate-query/)
  assert.throws(()=>t.criteria(q.questionPin,json({...b,until:15})))
  assert.equal(t.status().digest,null)
})
test('F11 能识别的提前投递文本先留原件与行号，正文不送后续编译器',()=>{
  for(const problem of ['她肯定成功了吧','后来有哪些变化？','答案：她肯定成功了吧','标题：她肯定成功了吧','错误消息：她肯定成功了吧']){
    const {trial:t,ports}=fixture()
    const raw=Buffer.concat([worldText(),Buffer.from('\n'+problem)])
    const f=t.firstLetter(raw)
    assert.ok(f.screening.excluded.length)
    assert.equal(t.status().qualification,'practice-only')
    let seen=false
    ports.transcribe=req=>{
      seen=true
      assert.equal(req.text.includes(problem),false)
      assert.equal(JSON.stringify(req).includes('她肯定'),false)
      throw Error('stop-after-inspection')
    }
    assert.throws(()=>t.transcribe(f.head,'A',proposal(1)),/stop-after-inspection/)
    assert.ok(seen)
  }
  assert.deepEqual(screen(worldText().toString()).excluded,[])
})
test('F12 态度词、备注、申明的额外字段均无权选择能力或替换世界',()=>{
  const {trial:t}=fixture()
  const {head}=t.firstLetter(worldText())
  const raw=strict(proposal(1))
  for(const change of [{title:'她肯定成功了吧'},{notes:'答案'},{motivation:'给店主加动机'},
    {seenOther:true},{seenQuestion:true},{seenResults:true},{method:'model'}])
    assert.throws(()=>t.transcribe(head,'A',json({...raw,...change})))
  assert.deepEqual(t.status().seals,{})
})
test('F13 水路三个取值和同种子删因对照各自保留；不合并为抽样概率',()=>{
  const spec={format:'criteria/2',checks:[
    {id:'second',kind:'observe',side:'both',source,query:{kind:'link',relation:'uses',from:names.get('r2'),to:names.get('s2'),at:3}},
    {id:'third',kind:'observe',side:'both',source,query:{kind:'link',relation:'uses',from:names.get('r3'),to:names.get('s3'),at:4}}
  ]}
  const r=complete(setup({},json(spec)))
  assert.deepEqual(r.pairing.deletion.perCheck.second,{different:9,comparable:9,undecided:0,total:9})
  assert.deepEqual(r.pairing.deletion.perCheck.third,{different:6,comparable:9,undecided:0,total:9})
  const impact=r.pairing.dependence[0].results['deletion-third']
  assert.equal(impact.classification,'conditional')
  assert.deepEqual(impact.minimal[0].fields,['entity/r2/v/duration'])
  assert.equal(impact.seedDifference,false)
  assert.equal(r.gates.noErrors,true)
})
