'use strict'
const test=require('node:test'),a=require('node:assert/strict')
const {known,exportKnown,setup,exact}=require('./known.cjs')
const {prepare}=require('./transcript.cjs')
const {compile,limits}=require('./program.cjs')
const {launch}=require('./launch.cjs')
const {verifyResult,compare}=require('./evidence.cjs')
const {gradeSlot,summary}=require('./grading.cjs')
const {strict,json,sha}=require('./bytes.cjs')
const {fishing}=require('../content/local.cjs')
function prepareKnown(books){
  const {raw,parts}=exportKnown(books)
  return prepare(raw,parts)
}
function single(book,seed=17){
  const {worlds:[w],criteria:[c]}=prepareKnown([book]),p=compile(w.setup,seed)
  const r=launch(p),audit=launch(p)
  return {p,w,c,r,audit,res:gradeSlot(w,c,limits.seeds.indexOf(seed),r,audit)}
}
test('原话及评语逐字留存，标注不得漏项、引入答案、改变时点或替换题号',()=>{
  const {raw,parts}=exportKnown()
  const p=prepare(raw,parts)
  a.equal(p.pin.sources.original.sha256,sha(raw.original))
  a.equal(p.preview.lines.original[0].includes('PUBLIC'),true)
  for(const change of [m=>m.rows.pop(),m=>m.rows[0].source='notes',m=>m.rows[0].from=0,
    m=>m.rows[0].to=1e7,m=>m.rows[0].path='S1/extra',m=>m.rows[1].because=' ']){
    const m=strict(parts['mapping.json'])
    change(m)
    a.throws(()=>prepare(raw,{...parts,'mapping.json':json(m)}))
  }
  const c=strict(parts['criteria.json'])
  c.cases.reverse()
  a.throws(()=>prepare(raw,{...parts,'criteria.json':json(c)}))
  a.throws(()=>prepare({...raw,original:Buffer.from([0xc0])},parts))
  a.throws(()=>prepare({...raw,'clarification-2':raw.original},parts))
  a.throws(()=>prepare(raw,{...parts,'prompt.txt':Buffer.from('')}))
  const changed=prepare({...raw,notes:Buffer.concat([raw.notes,Buffer.from('\nchanged')])},parts)
  a.deepEqual(p.pin.programs,changed.pin.programs)
  a.notEqual(p.digest,changed.digest)
})
test('按能力预登记，空值、错误目标、只靠回执、同源两次和缺失种子不能冒充可核验新组合',()=>{
  for(const mutate of [b=>b.checks[0].type='exactly',b=>b.checks[0].query.at=3,
    b=>b.checks[0].query.id='missing',b=>b.checks[0].extra='callback',b=>b.checks[1].expected=null,
    b=>b.checks[1].expected={perSeed:[true]},b=>b.checks[1].query.to='absent',
    b=>b.newEffects.push({claim:'overload',components:['entity/0','entity/1']}),
    b=>b.newEffects.push({claim:'seat',components:['entity/0','entity/0']}),
    b=>b.newEffects.push({claim:'seat',components:['entity/0','link/5000']})]){
    const b=known()[0];mutate(b)
    a.throws(()=>prepareKnown([b]))
  }
})
test('先验指定的受阻可过，对同一受阻作成功判定或改阻碍理由必败，首差异和其余测项都在',()=>{
  const {w,c,r,audit,res}=single(known()[0])
  a.equal(res.verified,true)
  a.deepEqual(res.counts,{simulated:2,blocked:1,pending:0,error:0})
  const c2=structuredClone(c)
  c2.checks[0].type='exact'
  a.equal(gradeSlot(w,c2,0,r,audit).firstDifference.reason,'wrong-status')
  c2.checks[0].expected='permission'
  const bad=gradeSlot(w,c2,0,r,audit)
  a.equal(bad.firstDifference.id,'overload')
  a.equal(bad.checks.length,3)
  a.equal(bad.counts.error,1)
  a.equal(bad.counts.simulated,2)
  a.equal(gradeSlot(w,c,0,r,null).verified,false)
  a.equal(gradeSlot(w,c,0,{status:'error',code:'timeout'},audit).problem,'timeout')
})
test('独立核验拦截篡改原始号、错投、越权补动作、错种子、删见闻或改执行时间',()=>{
  const {p,r,audit,res}=single(known()[2])
  a.equal(res.verified,true)
  a.equal(res.metrics.interventions,p.inputs.length)
  a.equal(res.counts.simulated,5)
  for(const mutate of [x=>x.stats.elapsedMs+=limits.timeoutMs+1,x=>x.stats.inputBytes--,
    x=>x.data.receipts[0].id='changed',x=>x.data.receipts.pop(),x=>x.data.trace.book.seed=107,
    x=>x.data.trace.events.find(r=>r.action.stage==='read').action.to='pilot',
    x=>x.data.trace.views[p.inputs.at(-1).actor].observations=[],x=>x.data.trace.now++,
    x=>x.data.trace.events[0].rule='offline/2.1']){
    const y=structuredClone(r)
    mutate(y)
    const b=json(y.data)
    Object.assign(y.stats,{outputSha256:sha(b),outputBytes:b.length})
    a.throws(()=>verifyResult(p,y))
    a.throws(()=>compare(p,r,y))
  }
})
test('量测不能凭已知题的受阻、待定、范围外和不存在的效果宣称迁移',()=>{
  const b=known()[0]
  b.checks=b.checks.slice(0,1)
  const gap={id:'gap',setup:null,newEffects:[],checks:[{id:'one',type:'gap',reason:'missing-law'}]}
  const outside={...gap,id:'outside',checks:[{id:'two',type:'outside',reason:'unsupported'}]}
  const plan=prepareKnown([b,gap,outside]),slots=[]
  for(const [i,w] of plan.worlds.entries())for(const [j,seed] of limits.seeds.entries()){
    const run=()=>w.setup?launch(compile(w.setup,seed)):{status:'gap'}
    slots.push(gradeSlot(w,plan.criteria[i],j,run(),w.setup?run():null))
  }
  const report=summary(plan,slots)
  a.deepEqual(report.counts.cases,{simulated:0,blocked:1,pending:1,error:1})
  a.equal(report.gates.measurableCandidates,0)
  a.equal(report.awaitingAuthorReview,false)
  a.equal(report.transfer,'unproved')
  a.throws(()=>summary(plan,slots.slice(1)))
})
test('未知库存保留为未知，问不到的事件在同一原账上逐项定位，其他量仍可核',()=>{
  const b=fishing()
  b.entities.find(e=>e.id==='inlet').v.water=null
  const spec={id:'calibration',setup:setup(b,6),checks:[
    {id:'unknown',type:'unknown',query:{kind:'state',entity:'inlet',field:'water',at:6}},
    exact('quantity',{kind:'state',entity:'inlet',field:'water',at:6},0),
    exact('unearned',{kind:'window',subject:'angler',ordinal:5,field:'attempt',at:6},null),
    exact('present',{kind:'exists',entity:'angler',at:6},true)
  ],newEffects:[]}
  // An ordinal beyond the total configured cycles is a transcription
  // error. Keep that rejection, then check a valid ordinal that has not
  // yet occurred, alongside the same three measurements.
  a.throws(()=>prepareKnown([spec]),/window-ordinal/)
  spec.checks[2].query.ordinal=1
  spec.checks[2].query.at=0
  const {res}=single(spec)
  a.deepEqual(res.counts,{simulated:1,blocked:0,pending:2,error:1})
  a.equal(res.checks[2].category,'error')
  a.match(res.checks[2].reason,/missing-window/)
  a.equal(res.firstDifference.id,'quantity')
  a.equal(res.checks[0].passed,false)
  a.equal(res.checks[1].actual,null)
  a.equal(res.checks[3].actual,true)
})
test('仅校准证据链 · 两个可追溯来源与净改变仍须人审，跨种子有一项差异即不合格',()=>{
  const b=known()[1]
  b.newEffects=[{claim:'phase',components:['entity/2','entity/3']},
    {claim:'landing',components:['entity/1','entity/3']}]
  const plan=prepareKnown([b]),w=plan.worlds[0],c=plan.criteria[0]
  const runs=limits.seeds.map(seed=>[launch(compile(w.setup,seed)),launch(compile(w.setup,seed))])
  const score=()=>summary(plan,runs.map(([r,z],i)=>gradeSlot(w,c,i,r,z)))
  const s=score()
  a.equal(s.gates.measurableCandidates,3)
  a.equal(s.transfer,'unproved')
  a.equal(s.gates.witnessedPrograms,1)
  a.equal(s.gates.unmatchedPrograms,0)
  a.equal(s.cases[0].known,true)
  a.equal(s.awaitingAuthorReview,false)
  c.checks[0].expected={perSeed:['ended','ice','ended']}
  const f=score()
  a.equal(f.gates.failed,1)
  a.equal(f.cases[0].firstDifference.seed,43)
  a.equal(f.awaitingAuthorReview,false)
})
