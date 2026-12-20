'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {root,arms,readArchive,project,context}=require('./project.cjs')
const {draw,build,verify}=require('./prepare.cjs')
const {vocabulary}=require('../people/mail.cjs')
const assignment=JSON.parse(fs.readFileSync(path.join(root,'evidence/e13-reading-key/key.json'),'utf8'))

test('原存档和清单按字节固定，调换实验或改变前情须中止',()=>{
  for(const changed of ['manifest.json','results.json','fixture.cjs','plan.json']){
    assert.throws(()=>readArchive(name=>{
      const raw=fs.readFileSync(path.join(root,name))
      return name.endsWith('/'+changed)?Buffer.concat([raw,Buffer.from('\n')]):raw
    }),/changed/)
  }
  const a=readArchive()
  a.results.trials['10'].page.rounds[0].keeper='refused'
  assert.throws(()=>project(a))
})

test('交付目录逐字节复建，无额外文件，空白项未作评分',()=>{
  assert.deepEqual(verify(),{cards:8,blankForms:2,distinctPromptedReplies:2,
    completeSequences:4,externalCalls:0,humanRatings:null})
  const {reader}=build(assignment)
  for(const deck of ['first','sequence']){
    const form=reader[deck+'/form.md']
    const rows=[...form.matchAll(/^\| ([A-Z]{4}) \|  \|  \|  \|  \|$/gm)]
    assert.deepEqual(rows.map(x=>x[1]),assignment[deck].map(x=>x.code))
    for(const label of ['人物连贯','自己的理由','自然留白','材料不足'])
      assert.ok(form.includes(label))
  }
})

test('抽签独立于行为。两个读本均收全四份，拒重复、漏项、共用卡号和路径',()=>{
  const a=draw()
  const b=structuredClone(a)
  for(const row of b.first){
    const previous=row.code
    const target=b.sequence.find(x=>x.arm===row.arm)
    row.code=target.code
    target.code=previous
  }
  const one=build(a).reader,two=build(b).reader
  for(const deck of ['first','sequence']){
    for(const {code,arm} of a[deck]){
      const other=b[deck].find(x=>x.arm===arm).code
      assert.equal(one[deck+'/'+code+'.md'].replace(code,other),two[deck+'/'+other+'.md'])
    }
  }
  for(const alter of [x=>x.first.pop(),x=>{x.first[0].arm=x.first[1].arm},
    x=>{x.sequence[2].code=x.first[1].code},x=>{x.first[2].code='../A'},
    x=>{x.first[2].extra=true}]){
    const z=draw()
    alter(z)
    assert.throws(()=>build(z))
  }
})

test('匿名件隔绝发言原句、身份、技术条件、策略、原始回执和评语',()=>{
  const {reader}=build(assignment)
  const values=Object.values(reader)
  for(const body of values)assert.doesNotMatch(body,/[a-z0-9]|晴汐|桃子|书写者|模型|记忆|策略|组别|清单|通过|密钥|“[^”]*色|「|http|<!--/)
  const collision=Object.entries(vocabulary).map(([act,row])=>
    [act,values.filter(x=>x.includes(row[2])).length]).filter(([,count])=>count)
  assert.deepEqual(collision,[])
  const extra=readArchive()
  for(const {page,check} of Object.values(extra.results.trials)){
    const privateMark='不得展示的测试标记'
    page.privatePlan=privateMark
    page.strategy=privateMark
    page.metrics.wallMs=99999
    page.metrics.reportedUsage=privateMark
    page.checkpoint.visibleOverload=!page.checkpoint.visibleOverload
    check.fixedDialogueWitness=privateMark
    check.fixedActionWitness=privateMark
    check.independent.raw=privateMark
    for(const x of page.rounds)x.private=privateMark
  }
  assert.deepEqual(build(assignment,extra).reader,reader)
})

test('同一前情，独立提案保留草稿，两对相同答复都在。整轨逐步对应，不漏重复等待或受阻',()=>{
  const {reader}=build(assignment)
  const {results}=readArchive()
  const answers=[]
  let total=0
  for(const arm of arms){
    const {page,check}=results.trials[arm]
    const read=deck=>reader[deck+'/'+assignment[deck].find(x=>x.arm===arm).code+'.md']
    for(const deck of ['first','sequence'])assert.equal(read(deck).split('## 前情\n\n')[1].split('\n\n## ')[0],context)
    const draft=read('first').split('## 她拟好的回复\n\n')[1]
    assert.match(draft,/草稿/)
    assert.match(draft,/是否发出，尚无记录/)
    assert.doesNotMatch(draft,/已读|店主|归还|等了一段/)
    assert.equal(draft.includes('是不是那枚贝壳'),check.independent.proposal.act==='askAgain')
    assert.equal(draft.includes('浅蓝色'),check.independent.proposal.act==='confirm')
    answers.push(draft)
    const lines=read('sequence').split('\n').filter(x=>x.startsWith('- '))
    const decisions=page.rounds.slice(page.prefix)
    total+=lines.length
    assert.equal(lines.length,decisions.length)
    for(const [i,row] of decisions.entries()){
      const s=lines[i]
      assert.equal(s.includes('已读'),row.delivery==='read-confirmed')
      assert.equal(s.includes('朋友已读'),row.peer==='t')
      assert.equal(s.includes('道谢'),row.peer==='w')
      assert.equal(s.includes('没能放上去'),row.status==='blocked')
      assert.equal(s.includes('等了一段'),row.reason==='elapsed')
      assert.equal(s.includes('归还'),row.reason==='returned')
      assert.equal(s.includes('取回'),row.reason==='taken')
      assert.equal(s.includes('停下'),row.reason==='stopped')
    }
  }
  assert.equal(total,46)
  assert.deepEqual([...new Set(answers)].map(a=>answers.filter(s=>s===a).length),[2,2])
})

test('独立首答和续行分别核验，改回执、改发言对象、丢动作、独答变已读均拒绝制卡',()=>{
  for(const alter of [
    t=>{t.check.independent.status='read-confirmed'},
    t=>{t.check.independent.proposal.act='confirm'},
    t=>{t.check.independent.wire[1]='unbound'},
    t=>{t.page.rounds[12].peer='w'},
    t=>{t.page.rounds[13].delivery='unconfirmed'},
    t=>{t.page.rounds[14].action.on='obj-3'},
    t=>{t.page.rounds.splice(14,1)},
    t=>{t.page.summary.wet[0]=1}]){
    const a=readArchive()
    alter(a.results.trials['00'])
    assert.throws(()=>build(assignment,a))
  }
})
