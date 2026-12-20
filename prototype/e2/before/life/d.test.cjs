'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {run,validate}=require('./runtime.cjs')
const {verify}=require('./verify.cjs')
const {variant}=require('./variants-d.cjs')
const {contrast}=require('./memory.cjs')
const {baseline}=require('./pre.cjs')
const {known}=require('../../blind/known.cjs')
const {measure}=require('../../blind/measure/read.cjs')
const {replay}=require('../../review/ledger.cjs')

function exercise(name='active',options={},change=()=>{}){
  const input=variant(name)
  change(input.setup)
  const controls={...input.options,...options}
  const t=run(input.setup,17,controls)
  verify(input.setup,17,t,controls)
  return t
}
const who=(t,id='r1')=>t.choices.filter(c=>c.subject===id)
const events=(t,op)=>t.events.filter(c=>c.action.op===op)
const at=(t,id,n)=>who(t,id).find(c=>c.ordinal===n)
test('D · 锁定计划与实物基线，旧选择器没有新增保护行为',()=>{
  assert.deepEqual(baseline('D'),require('../../../../evidence/e22-extension/D/1/before.json'))
  const t=exercise('old')
  assert.equal(t.goals.length,0)
  assert.ok(t.choices.every(c=>c.kind==='station'&&c.outcome==='used'))
})

test('D · 严格输入，禁止夹带目的地、姓名、外部工具、拟定反应、赠送的额外时段或含非 JSON 数据的数组',()=>{
  const {setup}=variant('active')
  assert.equal(validate(setup),true)
  for(const mutate of [
    s=>s.life.actors[0].next='take',s=>s.life.actors[0].target='f2',
    s=>s.life.actors[0].care=-1,s=>s.life.actors[0].care=17,s=>s.life.actors[0].care=true,
    s=>s.life.actors[0].share=null,s=>s.life.actors[0].reserve='1',
    s=>s.life.actors[0].id='f2',s=>s.life.actors[0].id='r2',
    s=>s.entities[1].v.cycles=25,s=>s.entities[1].v.onChange=true,
    s=>s.entities[1].label='presentation title',s=>s.life.actors.note='expected',
    s=>s.inputs.push({id:'lc-1-2',kind:'attempt',at:2,actor:'r1',action:{op:'borrow',item:'f2'}}),
    s=>s.life.disclose=['personal agenda'],s=>s.note='expected response'
  ]){
    const copy=structuredClone(setup)
    mutate(copy)
    assert.throws(()=>run(copy,17))
  }
  for(const options of [{strategy:'narrator'},{until:123},{restart:[2,2]},{restart:[13]},
    {fixed:[{subject:'r1',ordinal:1,attempt:null,kind:'physical',action:{op:'install',item:'f2'}}]},
    {fixed:[{subject:'r1',ordinal:1,attempt:null,kind:'physical',action:{op:'work',item:'f2'}}]},
    {fail:{subject:'r2',operation:'answer',reason:'declined'}}])assert.throws(()=>run(setup,17,options))
})

test('D · 相同的时钟和机会。少了见闻、没那项需要或继续阅读，保管目标不能凭隐藏状态强加',()=>{
  const [base,active,withheld,indifferent,low]=['old','active','withheld','no-care','low-priority'].map(s=>exercise(s))
  const times=t=>t.choices.map(c=>[c.subject,c.ordinal,c.at])
  for(const t of [active,withheld,indifferent,low])assert.deepEqual(times(t),times(base))
  for(const t of [withheld,indifferent,low]){
    assert.equal(t.choices.filter(c=>c.action).length,0)
    assert.deepEqual(t.events,base.events)
    assert.equal(replay(t).entity('i1').v.water,2)
  }
  assert.equal(at(withheld,'r1',2).input.local.goods[0].water,null)
  assert.equal(at(indifferent,'r1',2).input.local.goods[0].water,2)
  for(const t of [withheld,indifferent])assert.ok(!t.goals.some(g=>g.kind==='care'))
  assert.ok(low.goals.find(g=>g.kind==='care').history.some(x=>x.state==='deferred'))
  const g=active.goals.find(g=>g.kind==='care')
  const inflow=active.events.find(e=>e.changes.some(([k,b,z])=>k==='e:i1'&&z.v.water-b.v.water===2))
  assert.equal(inflow.result.code,'simultaneous')
  assert.deepEqual(inflow.audit.streams.map(s=>[s.subject,s.result.amount]),[['n1',2],['n2',0]])
  assert.deepEqual(g.trigger.source,['e:i1',inflow.seq])
  assert.equal(g.state,'achieved')
  assert.equal(active.goals.filter(g=>g.kind==='care').length,1)
  assert.deepEqual(at(active,'r1',2).candidates.map(x=>x.kind),['routine','physical','physical'])
  assert.equal(at(active,'r1',2).attempt,null)
  assert.equal(at(active,'r1',2).code,'taken')
})

test('D · 受理许可、放置、取回、归还独立成立。先占用，不能提前当作归还',()=>{
  const held=exercise('short-horizon')
  const t=exercise()
  const receipt=t.obligations[0]
  const positions=[events(t,'borrow')[0].seq,receipt.grant,receipt.occupied[0].seq,receipt.released[0].seq,receipt.returned]
  assert.ok(positions.every((seq,i)=>!i||positions[i-1]<seq))
  assert.deepEqual(held.events,t.events.slice(0,held.events.length))
  assert.equal(held.openObligations[0].phase,'in-use')
  assert.equal(replay(held).first('permit','f2'),'r1')
  assert.equal(replay(held).first('on','i1'),'f2')
  assert.equal(t.openObligations.length,0)
  assert.ok(t.choices.some(c=>c.subject==='r1'&&c.seq>receipt.returned&&c.outcome==='used'))
  assert.equal(replay(t).first('permit','f2'),null)
  assert.equal(replay(t).first('held','i1'),'r1')
  assert.equal(replay(t).entity('i1').v.water,0)
})

test('D · 不泄露拒绝理由，不能重复刷求助。撤掉私有支撑后可自行发现公用替代',()=>{
  const accepted=exercise(),denied=exercise('decline')
  const reply=events(denied,'answer')[0]
  assert.equal(reply.actor,'r2')
  assert.equal(reply.result.code,'refused')
  for(const c of who(denied).filter(c=>c.seq<reply.seq))
    assert.deepEqual(c.input,at(accepted,'r1',c.ordinal).input)
  assert.equal(events(denied,'borrow').length,1)
  assert.equal(denied.goals.find(g=>g.kind==='care').state,'abandoned')
  assert.deepEqual(denied.views.r1.observations.filter(o=>o.mode==='heard').map(x=>x.topic),['refused'])
  assert.deepEqual(denied.obligations,[])
  const changed=exercise('public-alternative')
  assert.ok(who(changed,'r4').some(c=>c.code==='stable'&&c.action.item==='i7'&&c.action.on==='f7'))
  assert.equal(events(changed,'borrow').length,0)
  assert.equal(events(changed,'open').length,0)
  assert.equal(replay(changed).entity('i7').v.water,0)
})

test('D · 当前负载上限未知。实际受阻以前两支材料一致，仍在的许可不因放弃或技术中断自动解除',()=>{
  const active=exercise(),hidden=exercise('hidden-limit')
  const failed=hidden.choices.find(c=>c.code==='overload')
  for(const c of hidden.choices.filter(c=>c.seq<=failed.seq)){
    const previous=at(active,c.subject,c.ordinal)
    assert.deepEqual(c.input,previous.input)
    assert.deepEqual(c.candidates,previous.candidates)
    assert.deepEqual(c.action,previous.action)
  }
  assert.equal(events(hidden,'place').length,1)
  assert.equal(events(hidden,'giveBack').length,1)
  const interrupted=exercise('hidden-limit',{fail:{subject:'r1',operation:'giveBack'},restart:[6,7,8,10]})
  assert.equal(interrupted.openObligations.length,1)
  assert.equal(interrupted.technical,1)
  assert.equal(replay(interrupted).first('permit','f2'),'r1')
  assert.equal(events(interrupted,'giveBack').length,0)
  const goal=interrupted.goals.find(x=>x.kind==='care')
  assert.equal(goal.state,'abandoned')
  assert.deepEqual(goal.responsibilities,['f2'])
})

test('D · 技术未完成保留原请求，换读档不会代替主人回答',()=>{
  const t=exercise('answer-fault',{restart:[3,4,5,6,11]})
  assert.equal(t.technical,1)
  assert.equal(events(t,'answer').length,0)
  assert.equal(events(t,'borrow').length,1)
  assert.equal(replay(t).first('requested','f2'),'r1')
  assert.equal(replay(t).first('permit','f2'),null)
  assert.equal(t.views.r1.observations.filter(x=>x.mode==='heard').length,0)
})

test('D · 六次实际重开无额外申请，固定尝试重放不强写结果，缺申请不冒充本人等待',()=>{
  const t=exercise()
  const {checkpoints,...reopened}=exercise('restart')
  assert.equal(checkpoints.length,6)
  for(const cut of checkpoints)assert.deepEqual(cut.before,cut.after)
  const {checkpoints:discard,...normal}=t
  assert.deepEqual(reopened,normal)
  const replayed=exercise('active',{fixed:t.requests})
  assert.deepEqual(replayed.events.map(e=>e.changes),t.events.map(e=>e.changes))
  const blocked=exercise('hidden-limit',{fixed:t.requests})
  assert.ok(blocked.choices.some(c=>c.code==='overload'))
  const truncated=structuredClone(t.requests)
  const [lost]=truncated.splice(2,1)
  const missing=exercise('active',{fixed:truncated})
  const c=at(missing,lost.subject,lost.ordinal)
  assert.deepEqual([c.mode,c.outcome,c.code],['unmatched','technical','unpaired'])
  assert.equal(c.action,null)
  assert.equal(missing.choices.length,t.choices.length)
  assert.throws(()=>exercise('active',{fixed:t.requests.concat(t.requests[0])}))
})

test('D · 不能从无人注意或闭合容器读出目标，不得在旧检查点重新出现',()=>{
  const absent=exercise('active',{},s=>{s.entities.find(e=>e.id==='r1').v.attention=false})
  assert.equal(absent.goals.filter(g=>g.kind==='care').length,0)
  assert.ok(who(absent).every(c=>c.input.local.goods.length===0))
  const hidden=exercise('active',{restart:[2,5]},s=>{
    s.links=s.links.filter(x=>x.kind!=='on')
    s.entities.push({id:'cover',caps:['material'],v:{opened:false}})
    s.links.push({kind:'at',from:'cover',to:'p1'},{kind:'inside',from:'i1',to:'cover'})
  })
  assert.equal(hidden.goals.filter(g=>g.kind==='care').length,0)
  assert.ok(who(hidden).every(c=>!c.observations.some(o=>o.topic==='moisture')))
})

test('D · 每一次目的、初见来源、选择依据、债务与实物写入都可独立核对，不能只看汇总',()=>{
  const {setup,options}=variant('restart'),original=run(setup,17,options)
  verify(setup,17,original,options)
  for(const tamper of [
    t=>t.choices[0].input.local.memo='expected', t=>t.choices[0].input.local.surfaces[0].limit=99,
    t=>t.choices[2].candidates.pop(), t=>t.choices[2].candidates[1].score++,
    t=>t.choices[2].outcomeSeq++,t=>t.choices[2].action.op='open',
    t=>t.goals[1].trigger.source[1]--,t=>t.goals[1].history.pop(),
    t=>t.openObligations.push(t.obligations[0]), t=>t.obligations[0].released=[],
    t=>t.events.find(e=>e.result.code==='lent').actor='r1',
    t=>t.checkpoints[3].before.head++, t=>{t.checkpoints[3].before.memory=t.checkpoints[3].after.memory='equal-but-wrong'},
    t=>t.requests.pop(),t=>t.choices.push(t.choices[0]),t=>t.views.r1.observations.pop(),
    t=>t.technical++,t=>t.book.entities[1].v.interest++,
    t=>t.receipts.push({id:'forged'}), t=>t.privateAuthority=true
  ]){
    const changed=structuredClone(original)
    tamper(changed)
    assert.throws(()=>verify(setup,17,changed,options))
  }
})

test('D · 原题、额外时钟、消息与历史操作继续由旧事实核验器和独立查询器核对',()=>{
  for(const sample of known()){
    const controls={restart:[sample.setup.until]}
    const trace=run(sample.setup,17,controls)
    verify(sample.setup,17,trace,controls)
    for(const criterion of sample.checks)
      assert.deepEqual(measure(trace,criterion.query).value,criterion.expected,sample.id+'/'+criterion.id)
  }
})

test('D · E1.3 真正的四组收包受众与私人拒绝，表达层无私因、额外工具或义务',async()=>{
  const evidence=await contrast()
  assert.deepEqual(evidence.receipts.map(x=>[x.action,x.dialogue]),[[false,false],[true,false],[false,true],[true,true]])
  assert.equal(new Set(evidence.receipts.map(x=>x.withoutTreatment)).size,1)
  for(const r of evidence.receipts)assert.deepEqual(r.cases.map(x=>x.audience),['t','w'])
})
