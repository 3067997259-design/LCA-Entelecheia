'use strict'
// These tests read the existing B and F public receipts. They own no
// execution interface, question file, gate or reconstructed world.
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib')
const {pairs,pairReview}=require('./pairing.cjs')
const review=require('../review.cjs')
const {digest,equal}=require('./data.cjs')
const {frame,replay,summary}=require('../public/paired-archive.cjs')
const {size,load}=require('../public/paired-load.cjs')
const archive=path.resolve(__dirname,'../../../../evidence/e22-extension/B/v1')
const registry=require(path.join(archive,'registration.json'))
const readings=require(path.join(archive,'rows.json'))
const published=JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(archive,'archive.json.gz'))))
const original=require(path.join(archive,'sensitivity.json'))
const seeds=[17,43,107]
function inspect({slots,ctx,first},ports=review){
  return pairReview(ports,ctx,first,slots)
}
// The label samples share one real slot per arm/seed. The H01/H05 controls
// include different external deliveries, hence no matched deletion estimate.
function family(name){
  const trials=registry.trials.filter(t=>t.family===name)
  const checks=[{id:'read',kind:'observe',side:'both',query:name==='witness'?
    {kind:'saw',who:'t',mode:'heard',topic:'gathered',subject:'bend',at:796}:
    {kind:'link',relation:'uses',from:'r3',to:'s3',at:4}}]
  const variants=[],programs=new Map(),first=new Map(),slots=[]
  for(const trial of trials.filter(x=>x.seed===17)){
    const key='v00'+(variants.length+1)
    const v={key,values:trial.fields}
    variants.push(v)
    for(const seed of seeds){
      const t=trials.find(x=>x.seed===seed&&equal(x.fields,trial.fields))
      for(const [arm,which] of [['ordinary','base'],['deleted','cut']]){
        const slot=registry.slots.find(s=>s.slot===t.slots[which])
        const setup=registry.setups[slot.setup]
        const trace=published.traces[published.slots[slot.slot].output]
        review.verify(setup,seed,trace)
        if(!programs.has(slot.setup))programs.set(slot.setup,{id:'P00'+(programs.size+1),setup})
        const {id}=programs.get(slot.setup)
        v[arm]=id
        const actual=review.observe(trace,checks[0].query).value
        let result=slots.find(r=>r.id===id&&r.seed===seed)
        if(!result){
          result={slot:slots.length+1,id,seed,verified:true,problem:null,candidates:[],checks:[],
            first:{status:'complete',trace:digest(trace)},scan:digest(review.observe(trace))}
          first.set(slots.length,{reply:{trace}})
          slots.push(result)
        }else assert.equal(result.first.trace,digest(trace))
        result.checks.push({...checks[0],key,arm,actual,passed:true,category:'simulated',status:'ok'})
      }
    }
  }
  const selected={A:[variants[0].key],B:[variants.at(-1).key]}
  const provenance={coverage:{registered:variants.length,exhaustive:true,uncovered:0}}
  return {first,slots,ctx:{world:{variants,programs:[...programs.values()],selected,provenance},checks}}
}

test('F 配对原档回放只读 24 条既有轨迹，保留四角与每个失败分母',()=>{
  const r=summary()
  assert.deepEqual(r.failed,[])
  assert.equal(r.traces,24)
  assert.equal(r.results.overlap.own.different,3)
  assert.equal(r.results.overlap.ordinary.different,6)
  assert.equal(r.results.same.ordinary.total,12)
})
test('F 枚举所有六项子集，重叠时保留独有与公共解释的对照且两稿对称',()=>{
  const subset=mask=>[0,1,2,3,4,5].filter(n=>mask&(1<<n)).map(n=>'v'+n)
  for(let i=0;i<64;i++)for(let j=0;j<64;j++){
    const a=subset(i),b=subset(j),common=subset(i&j)
    const direct=pairs(a,b),reverse=pairs(b,a)
    assert.equal(direct.length,Math.max(a.length,1)*Math.max(b.length,1)-common.length*(common.length-1))
    assert.deepEqual(direct.map(x=>JSON.stringify(x)).sort(),reverse.map(([x,y])=>JSON.stringify([y,x])).sort())
    assert.equal(new Set(direct.map(x=>JSON.stringify(x))).size,direct.length)
    assert(direct.every(([x,y])=>x===y||!common.includes(x)||!common.includes(y)))
  }
})
test('F 真实登记换锚只影响相对解释，其他起点的完整四角仍可追溯',()=>{
  const sample=frame()
  const old=inspect(sample).dependence[0]
  const {variants}=sample.ctx.world
  const [opposite]=variants.splice(2,1)
  variants.unshift(opposite)
  const next=inspect(sample).dependence[0]
  const a=old.results['deletion-third'],b=next.results['deletion-third']
  assert.equal(old.anchor,'v001')
  assert.equal(next.anchor,'v003')
  assert.equal(a.joint.length,1)
  assert.equal(b.joint.length,0)
  assert.deepEqual(a.within,b.within)
  for(const r of [a,b]){
    assert.equal(r.rectangles.length,3)
    assert.deepEqual(r.minimal.map(x=>x.fields.length),[1,1])
    assert(r.rectangles.every(([start,end,...corners])=>corners.length===2&&
      [end,...corners].every(i=>i%3===start%3)))
  }
})
test('F 缺角只保留已见联合差异，未覆盖不能证明单改无效',()=>{
  const table=replay({omit:'1/1'}).dependence[0],x=table.results['value-third']
  assert.deepEqual(x.fromBaseline[0].fields,['entity/r2/v/duration','entity/s2/v/capacity'])
  assert.equal(x.classification,'undetermined')
  assert.equal(x.inSample,'conditional')
  assert.deepEqual(x.joint,[])
  assert.deepEqual(x.rectangles,[])
  assert.equal(table.population.registeredSlots,9)
  assert.equal(table.population.uncoveredSlots,3)
  assert.equal(table.population.totalSlots,12)
})
test('F 同槽两项观察，只有实际出错的一项未决，侧别不互相泄漏',()=>{
  const sample=frame()
  const c=sample.slots[0].checks.find(x=>x.id==='third')
  Object.assign(c,{passed:false,category:'error',reason:'different-value'})
  const q=inspect(sample),d=q.dependence[0],x=d.results['value-third']
  assert.equal(q.deletion.perCheck.third.undecided,1)
  assert.equal(q.deletion.perCheck.request.undecided,0)
  assert.equal(x.classification,'undetermined')
  assert.equal(x.statuses.error,1)
  assert.equal(x.tested,11)
  assert.equal(x.within.unknown,3)
  assert.equal(x.between.unknown,2)
  assert.equal(d.results['value-request'].tested,12)
  assert.equal(d.deleted.results['value-third'].tested,12)
})
test('F H01/H05 实际外界投递不同，不能合并为同干预的删因结论',()=>{
  const q=inspect(family('witness'))
  assert.equal(q.technical,0)
  assert.equal(q.deletion.total,6)
  assert.equal(q.deletion.undecided,6)
  assert(q.deletion.witnesses.every(x=>x.reason==='different-intervention'))
  assert.equal(q.dependence[0].results.deletionChanged.classification,'undetermined')
  assert.equal(q.dependence[0].sameIntervention,false)
  assert.equal(q.transcriptions.comparable,3)
  assert.equal(q.transcriptionsDeleted.comparable,3)
})
test('F 展示改名的原档实际只执行六槽，重复使用不得假作独立记录',()=>{
  const f=family('rename')
  assert.equal(f.slots.length,6)
  let calls=0
  const q=inspect(f,{compare(a,b){calls++;return review.compare(a,b)}})
  assert.equal(calls,3)
  assert(q.transcriptions.witnesses.every(x=>x.sameProgram&&x.changed===false))
  assert(q.transcriptionsDeleted.witnesses.every(x=>x.sameProgram&&x.changed===false))
  assert.equal(q.deletion.witnesses.filter(x=>x.sharedComparison).length,3)
  // Mask one binding as a failed check; a candidate matched to the other
  // binding in the very same receipt cannot turn this one into a success.
  for(const slot of f.slots.filter(s=>s.checks[0].arm==='ordinary')){
    const effects=review.observe(f.first.get(slot.slot-1).reply.trace,null,4).effects
    assert(effects.some(e=>e.path==='link/uses/r3/s3'))
    slot.candidates=[{checks:[{variant:'v001',check:'read'}]}]
    Object.assign(slot.checks.find(c=>c.key==='v002'),{passed:false,category:'error'})
  }
  const x=inspect(f).dependence[0].results.hasNetWitness
  assert.equal(x.unknown,3)
  assert.equal(x.tested,3)
  assert.equal(x.classification,'undetermined')
})
test('F 竞争旧档的删因结果同时受种子与时长影响，普通和删除臂各自计数',()=>{
  const q=inspect(family('contest')),d=q.dependence[0],r=d.results['deletion-read']
  const expected=original.find(x=>x.family==='contest').results.r3Use
  assert.equal(r.classification,'mixed')
  assert.deepEqual(r.within,expected.within)
  assert.deepEqual(r.between,expected.between)
  assert.equal(d.deleted.results['value-read'].within.different,3)
  assert.equal(d.deleted.results['value-read'].between.different,0)
  assert.equal(d.results['value-read'].between.different,2)
})
test('F 以 B 记录的三个到期时刻核三类读数，差异对只算一遍',()=>{
  const f=family('duration')
  // Raw, already archived release times only. Do not bind them to the
  // relation question used by the branch-count fixture.
  delete f.ctx.checks[0].query
  for(const item of f.slots)for(const c of item.checks){
    delete c.query
    const variant=f.ctx.world.variants.find(x=>x.key===c.key)
    const row=readings.find(x=>x.family==='duration'&&x.seed===item.seed&&equal(x.fields,variant.values))
    const due=row.dependency.find(d=>d.arm===(c.arm==='ordinary'?'base':'cut')).due
    c.actual=due
  }
  const result=inspect(f).dependence[0]
  for(const x of [result.results['value-read'],result.deleted.results['value-read']]){
    assert.equal(x.kind,'observed-value')
    assert.equal(x.within.different,9)
    assert.equal(x.between.different,0)
    assert.equal(x.classification,'conditional')
    assert(x.perSeed.every(p=>p.distinct===3))
  }
})
test('F 公开上限旧档 97 项逐一核数，两臂另列，最大 348 对时不复制轨迹',()=>{
  const r=size(load())
  assert.deepEqual(r.independent.results.primary,{stable:83,conditional:14})
  assert.deepEqual(r.independent.results.deleted,{stable:45,conditional:2})
  assert.equal(r.independent.links,3384)
  assert.equal(r.output.peak.registeredPairs,348)
  assert.equal(r.output.peak.comparisons,324)
  assert(r.output.peak.estimatedScoreBytes<r.limit)
})

test('F 有未定字段时保留样本内判断，不能据已登记的子域下全域结论',()=>{
  const f=frame()
  // Scope guard only. These markers never reach a world, and no result
  // or slot is replaced. The sampling grid itself is complete.
  f.ctx.world.provenance.coverage.pending=1
  const pending=inspect(f).dependence[0]
  f.ctx.world.provenance.coverage.pending=0
  f.ctx.world.provenance.gaps=[{reason:'not-specified'}]
  const gap=inspect(f).dependence[0]
  for(const t of [pending,gap]){
    assert.equal(t.coverage.exhaustive,true)
    assert.equal(t.results['value-third'].classification,'undetermined')
    assert.equal(t.results['value-third'].inSample,'conditional')
    assert.equal(t.deleted.results['value-third'].classification,'undetermined')
    assert.equal(t.deleted.results['value-third'].inSample,'stable')
  }
})
test('F 域未能展开时保留三条占位，不把占位当可执行域，也不丢大整数分母',()=>{
  const uncovered=16n**16n
  const coverage={registered:0,exhaustive:false,uncovered:String(uncovered)}
  const checks=[{id:'all',kind:'open'}],selected={A:[],B:[]}
  const variants=[{key:'v000',values:{},ordinary:'P001'}]
  const programs=[{id:'P001',setup:null}]
  const slots=seeds.map((seed,i)=>({seed,slot:i+1,id:'P001',first:{status:'gap'},verified:false,
    checks:[{...checks[0],key:'v000',arm:'ordinary',passed:false,category:'pending'}],candidates:[]}))
  const result=pairReview({}, {world:{variants,selected,programs,provenance:{coverage}},checks},null,slots)
  assert.equal(result.technical,0)
  assert.equal(result.transcriptions.undecided,3)
  assert.equal(result.transcriptions.comparable,0)
  const t=result.dependence[0]
  assert.equal(t.population.totalSlots,String(3n*uncovered))
  assert.equal(t.population.registeredSlots,0)
  assert.equal(t.population.placeholderSlots,3)
  assert.equal(t.results.hasNetWitness.classification,'undetermined')
  assert.equal(t.results.hasNetWitness.unknown,3)
})
test('F 比较缺结果时不声称相同。大段差异只保留原始回执位置及摘要',()=>{
  const f=frame()
  const failed=inspect(f,{compare(){throw Error('comparison-fault')}})
  assert.equal(failed.deletion.undecided,12)
  assert(failed.technical>0)
  assert.equal(failed.dependence[0].results.deletionChanged.statuses.error,12)
  assert.equal(failed.dependence[0].results['value-third'].tested,12)
  const bulky=inspect(f,{compare(x,y){
    const r=review.compare(x,y)
    if(r.firstDifference)r.firstDifference.rows=x.events
    return r
  }})
  for(const w of bulky.deletion.witnesses){
    assert.equal(w.firstDifference.inline,false)
    assert.deepEqual(w.firstDifference.rawTraceSlots,w.slots)
    assert.match(w.firstDifference.sha256,/^[0-9a-f]{64}$/)
    assert(!Object.hasOwn(w.firstDifference,'rows'))
  }
})
