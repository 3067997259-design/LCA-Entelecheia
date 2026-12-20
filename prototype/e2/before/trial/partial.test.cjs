'use strict'
// A scope test only. Never create a judgment or call the author interface.
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {compile}=require('../compile.cjs')
const {Trial}=require('./session.cjs')
const {conditional}=require('./assessment.cjs')
const {json,digest}=require('./data.cjs')
const original=fs.readFileSync(path.resolve(__dirname,'../public/trading.txt'),'utf8')
const out=path.resolve(__dirname,'../../../../runs/29-trial')
const proposal=json({writer:'public',session:'same',method:'program',choices:{},
  seenOther:false,seenQuestion:false,seenResults:false})
function report(text){
  fs.mkdirSync(out,{recursive:true})
  const base=fs.mkdtempSync(path.join(out,'partial-'))
  const edition=digest('public trading constraints')
  const t=new Trial({base,mode:'public',guard:()=>edition,edition})
  const f=t.firstLetter(Buffer.from(text))
  const A=t.transcribe(f.head,'A',proposal)
  const B=t.transcribe(f.head,'B',proposal)
  const compare=t.compare(f.head,A.seal,B.seal)
  const lock=t.lockWorld(compare.comparison)
  const q=t.secondLetter(lock.worldPin,Buffer.from('后来有哪些变化'))
  const registration=t.criteria(q.questionPin,json({format:'criteria/2',checks:[{id:'all',kind:'open',source:{from:1,to:1}}]}))
  const k=t.lockCriteria(registration.digest).criteriaPin
  const a=t.run(k),b=t.replay(k,a.pin)
  const {scorePin,report}=t.score(k,a.pin,b.pin)
  assert.equal(report.transfer,'unproved')
  assert.equal(report.gates.readyForAuthor,false)
  assert.equal(report.counts.verified,3)
  console.log(JSON.stringify({base,source:digest(text),scorePin,slots:report.counts.slots,verified:report.counts.verified,
    fieldsMissing:report.counts.gaps,variants:report.counts.variants,exhaustive:report.coverage.exhaustive,
    uncovered:report.coverage.uncovered,pending:report.coverage.pending}))
  return report
}
for(const [id,ticket] of [['r8',81],['s8',89]]){
  test('F25 交易册 '+id+' 缺票，保留当前八个可运行实体。抽样穷尽不抹去暂停区',()=>{
    const text=original.replace('，票号'+ticket+'。','。')
    const draft=compile(text)
    assert.equal(draft.variants[0].setup.entities.length,8)
    assert.deepEqual(draft.gaps.map(x=>x.path),['entity/'+id+'/v/ticket'])
    const r=report(text)
    assert.equal(r.counts.gaps,1)
    assert.equal(r.coverage.pending,0)
    assert.equal(r.coverage.uncovered,0)
    assert.equal(r.coverage.exhaustive,true)
    assert.equal(r.counts.variants,1)
    assert.equal(conditional(r),true)
  })
}
test('F26 交易册经过完整对照，单个已知结构不会凭空获得字段缺口',()=>{
  const r=report(original)
  assert.equal(r.counts.gaps,0)
  assert.equal(r.counts.variants,1)
  assert.equal(conditional(r),false)
})
