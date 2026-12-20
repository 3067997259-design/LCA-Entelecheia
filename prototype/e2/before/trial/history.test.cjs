'use strict'
// Prior public H01 withdrawal and D/E physical activity regressions.
// This edition alone changes the interpretation. Do not edit the old reader.
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {run}=require('../execute.cjs')
const {verify,observe}=require('../review.cjs')
const {compile}=require('../compile.cjs')
const {known}=require('../../blind/known.cjs')
const {measure:legacy}=require('../../blind/measure/read.cjs')
const {fixture,variant}=require('./development/fixture.cjs')
const {digest,json}=require('./data.cjs')
const {register}=require('./criteria.cjs')
const {directProgram}=require('./world.cjs')
const {limits}=require('./limits.cjs')
const {Trial}=require('./session.cjs')

test('F20 第796格历史见闻不引用809格撤下。保留旧读数、原始收件与撤下的两处证据',()=>{
  const setup=known().find(s=>s.id==='H01').setup
  const changed={...setup,inputs:[...setup.inputs,{kind:'receipt',at:809,id:'withdraw',message:'d1',to:'t',stage:'withdrawn'}]}
  const q={kind:'saw',who:'t',mode:'heard',topic:'gathered',subject:'bend',at:796}
  for(const seed of limits.seeds){
    const a=run(setup,seed),b=run(changed,seed)
    const before=digest(b)
    verify(setup,seed,a)
    verify(changed,seed,b)
    assert.equal(legacy(b,q).value,false)
    for(const at of [795,796,804,805,808]){
      const x=observe(a,{...q,at}),y=observe(b,{...q,at})
      assert.deepEqual(x,y)
      assert.equal(y.value,at>=796)
      assert.ok(y.seq.every(n=>b.events.find(e=>e.seq===n).at<=at))
      assert.deepEqual(observe(a,undefined,at),observe(b,undefined,at))
    }
    for(const at of [809,810]){
      const active=observe(b,{...q,at})
      assert.equal(active.value,false)
      const old=observe(b,undefined,at).observations.find(o=>o.mode==='heard'&&o.who==='t')
      assert.equal(old.present,false)
      assert.equal(old.retiredAt,809)
      assert.deepEqual(active.seq,[old.seq,old.retiredSeq])
      assert.equal(observe(a,{...q,at}).value,true)
    }
    assert.equal(digest(b),before)
    assert.throws(()=>observe(b,q,809),/conflicting-cut/)
    assert.throws(()=>observe(b,{...q,at:811}),/measure-time/)
  }
})
for(const [name,setup] of [['D',require('../life/public/D.json')],['E',require('../life/public/E.json')]]){
  test('F21 '+name+' 每次实物选择对齐真实行动，同时保留场地未申请事实',()=>{
    for(const seed of limits.seeds){
      const trace=run(setup,seed)
      verify(setup,seed,trace)
      const digestBefore=digest(trace)
      const choices=trace.choices.filter(c=>c.kind==='physical')
      assert.ok(choices.length>0)
      const scan=observe(trace)
      for(const c of choices){
        const {subject,ordinal,at}=c
        const q={kind:'window',subject,ordinal,at,field:'outcome'}
        const physical=trace.events.find(e=>e.seq===c.outcomeSeq)
        assert.equal(legacy(trace,q).value,'wait')
        assert.deepEqual(observe(trace,q),{value:physical.result.status,seq:[c.seq,c.outcomeSeq],effect:false})
        assert.equal(observe(trace,{...q,field:'resolution'}).value,physical.result.code)
        assert.equal(observe(trace,{...q,field:'attempt'}).value,physical.action.op)
        assert.deepEqual(observe(trace,{...q,field:'available'}).value,c.available)
        const view=scan.decisions.find(x=>x.subject===subject&&x.ordinal===ordinal)
        assert.equal(view.stationOutcome,'wait')
        assert.equal(view.stationAttempt,null)
        assert.equal(view.outcome,physical.result.status)
        assert.equal(view.attempt,physical.action.op)
        assert.equal(view.resolution,physical.result.code)
        assert.equal(view.actual,c.outcomeSeq)
        assert.throws(()=>observe(trace,{...q,at:at-1}),/missing-window/)
      }
      assert.equal(digest(trace),digestBefore)
    }
  })
}
test('F22 第29篇活动册用真实内核、机会与实物裁决作同一证据，不把场地等待当成已执行',()=>{
  const old=fs.readFileSync(path.resolve(__dirname,'../public/activity.txt'),'utf8')
  const draft=compile(old),setup=draft.variants[0].setup
  const initial=new Map(draft.aliases.entities)
  const q={kind:'window',subject:initial.get('r1'),ordinal:2,at:2}
  const specs=['attempt','outcome','resolution'].map((field,i)=>({id:field,kind:'exact',source:{from:1,to:1},
    query:{...q,field},expected:['take','ok','taken'][i],
    basis:{method:'public-calibration',evidence:'D/E 已登记公开动作及第 2 格真实裁决'}}))
  const body={format:'criteria/2',checks:specs}
  assert.ok(register(body,'公开活动册',directProgram(setup),'public').every(x=>!x.reason))
  const {base}=fixture()
  const edition=digest('public controls')
  const t=new Trial({base,mode:'public',edition,guard:()=>edition})
  const world=t.lockWorld(t.firstKernel(json(setup)).head)
  const prompt=t.secondLetter(world.worldPin,Buffer.from('公开活动册 第 2 格实际动作和裁决'))
  const k=t.lockCriteria(t.criteria(prompt.questionPin,json(body)).digest).criteriaPin
  const a=t.run(k),b=t.replay(k,a.pin),score=t.score(k,a.pin,b.pin).report
  assert.equal(score.gates.integrity,true)
  assert.equal(score.gates.failed,0)
  assert.equal(score.counts.checks.simulated,9)
  for(const row of score.slots){
    assert.deepEqual(row.checks.map(c=>c.actual),['take','ok','taken'])
    assert.ok(row.checks.every(c=>c.seq.length===2&&c.passed))
  }
})
test('F23 结构直输含明确泄题键或无法辨认的 JSON，拒收后仍保留接触，正常重交只能练习',()=>{
  for(const data of [Buffer.from('{"answer":"她肯定成功了吧"'),Buffer.from('{'),
    json({...variant(2),checks:[]}),json({...variant(2),title:'她肯定没有成功吧'}),
    json({...variant(2),notes:{answer:'她肯定成功了吧'}})]){
    const t=fixture().trial
    assert.throws(()=>t.firstKernel(data))
    assert.equal(t.status().head,undefined)
    assert.ok(t.disclosures().seenBy.includes('intake-controller'))
    const head=t.firstKernel(json(variant(2))).head
    const world=t.lockWorld(head)
    assert.equal(t.status().qualification,'practice-only')
    assert.ok(t.status().exposure)
    assert.ok(world.secondLetterForm)
  }
})
test('F24 公开活动册加入孤立地点不改变实际交汇分量的排重，包含展开实例与关系两端',()=>{
  const old=fs.readFileSync(path.resolve(__dirname,'../public/activity.txt'),'utf8')
  const setup=structuredClone(compile(old).variants[0].setup)
  setup.entities.push({id:'e900',caps:['place'],v:{}})
  const {base}=fixture()
  const edition=digest('public component calibration')
  const t=new Trial({base,mode:'public',edition,guard:()=>edition})
  const world=t.lockWorld(t.firstKernel(json(setup)).head)
  const prompt=t.secondLetter(world.worldPin,Buffer.from('后来有哪些变化'))
  const body={format:'criteria/2',checks:[{id:'all',kind:'open',source:{from:1,to:1}}]}
  const k=t.lockCriteria(t.criteria(prompt.questionPin,json(body)).digest).criteriaPin
  const a=t.run(k),b=t.replay(k,a.pin),score=t.score(k,a.pin,b.pin).report
  assert.ok(score.slots.every(x=>x.verified&&!x.known))
  assert.ok(score.candidates.length>0)
  assert.equal(score.gates.notIndexed,0)
  assert.ok(score.candidates.every(c=>c.known&&c.publicEntities.length>0))
  assert.ok(score.candidates.some(c=>c.path.startsWith('entity/x-')&&c.publicEntities[0]===c.path.slice(7)))
  for(const c of score.candidates.filter(c=>c.path.startsWith('link/')))
    assert.deepEqual(c.publicEntities,c.path.split('/').slice(2))
})
