'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {fixture,proposal,note,variant,worldText,criteria,stage}=require('./development/fixture.cjs')
const {json,strict}=require('./data.cjs')

function finish(t,world){
  const q=t.secondLetter(world.worldPin,note())
  const c=strict(criteria())
  c.checks[0].side=world.route==='kernel'?'ordinary':'both'
  const g=t.lockCriteria(t.criteria(q.questionPin,json(c)).digest).criteriaPin
  const a=t.run(g),b=t.replay(g,a.pin)
  return t.score(g,a.pin,b.pin).report
}
function declarations(t,a,b){
  const s=t.firstLetter(worldText())
  const A=t.transcribe(s.head,'A',a),B=t.transcribe(s.head,'B',b)
  return t.compare(s.head,A.seal,B.seal)
}
test('F17 两个空提议均靠共同程序，代号和自报辅助不足以取得独立资格',()=>{
  for(const pair of [[null,null],[null,3],[1,null],[1,3]]){
    const t=fixture().trial
    const args=pair.map((n,i)=>{
      const p=strict(proposal(n??1,'public'+i))
      if(n===null)p.choices={}
      return json(p)
    })
    const c=declarations(t,...args)
    assert.equal(c.independence.level,pair.includes(null)?'repeatability-only':'distinct-proposals-unverified')
    assert.equal(c.independence.qualified,false)
    assert.equal(c.independence.sharedDefaults,true)
  }
})
test('F18 同题同种子分别比较两稿原组、两稿删因组与每稿自己的删因对照',()=>{
  const {trial:t,world}=stage()
  const r=finish(t,world)
  assert.equal(r.pairing.transcriptions.total,3)
  assert.equal(r.pairing.deletion.total,9)
  assert.equal(r.pairing.transcriptionsDeleted.total,3)
  assert.equal(r.pairing.transcriptionsDeleted.comparable,3)
  assert.equal(r.pairing.transcriptionsDeleted.undecided,0)
  for(const w of r.pairing.transcriptionsDeleted.witnesses){
    assert.equal(w.firstKey,'v001')
    assert.equal(w.secondKey,'v003')
    assert.ok(w.slots.every(slot=>r.slots[slot-1].checks.every(c=>c.arm==='deleted')))
    assert.ok(w.slots.every(slot=>r.slots[slot-1].seed===w.seed))
    assert.deepEqual(w.changedFields,['entity/r2/v/duration'])
  }
})
test('F19 首末轮所有转录成本与来源记录分开，内核组为零',()=>{
  const f=fixture()
  const t=f.trial
  const cmp=declarations(t,proposal(1),proposal(3))
  const s=t.clarify(cmp.comparison,Buffer.from('短暂工作，时长未明'))
  const latest=t.compare(s.head,t.transcribe(s.head,'A',proposal(2)).seal,t.transcribe(s.head,'B',proposal(2)).seal)
  const world=t.lockWorld(latest.comparison)
  const r=finish(t,world)
  assert.equal(r.resources.transcription.launched,6)
  assert.equal(r.resources.transcription.measuredWorkers,6)
  assert.equal(r.resources.transcription.rounds.length,2)
  assert.equal(r.resources.transcription.complete,6)
  assert.equal(r.resources.transcription.external,0)
  assert.equal(r.resources.first.returnedEvents,r.counts.events)
  assert.equal(r.resources.replay.returnedOpportunities,r.counts.opportunities)
  const direct=fixture().trial
  const d=finish(direct,direct.lockWorld(direct.firstKernel(json(variant(2))).head))
  assert.equal(d.resources.transcription.launched,0)
  assert.deepEqual(d.resources.transcription.rounds,[])
  assert.equal(d.pairing.transcriptionsDeleted,null)
})
