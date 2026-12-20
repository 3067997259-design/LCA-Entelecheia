'use strict'
// Only the archived experiment and frozen metadata are inputs. Never submit an
// action or sample a policy while preparing reading material.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')
const root = path.resolve(__dirname,'../../..')
const arms = Object.freeze(['00','10','01','11'])
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const file = name => fs.readFileSync(path.join(root,name))
const commit = '5bdff4bc5585bc42b4943f21ad612dba96185aae'
const manifest = 'evidence/e13-3/manifest.json'
const original = 'evidence/e13-3/results.json'
const plan = 'prototype/e13/people/plan.json'
const fixture = 'prototype/e13/people/fixture.cjs'
const pinned = '64e9aebfdf2023be8e4d73874bafc0f2a92de1da7b1a0af2791172c82ddfccac'

function readArchive(read=file) {
  const manifestBytes=read(manifest)
  assert.equal(digest(manifestBytes),pinned,'manifest changed')
  const {files}=JSON.parse(manifestBytes)
  const bytes={}
  for (const name of [original,plan,fixture]) {
    bytes[name]=read(name)
    assert.equal(digest(bytes[name]),files[name],'source changed')
  }
  return {
    results:JSON.parse(bytes[original]),
    fixed:JSON.parse(bytes[plan]).fixed,
    sources:{commit,manifest,pinned,
      checked:Object.fromEntries(Object.keys(bytes).map(k=>[k,files[k]])),
      referenceAtCommit:Object.fromEntries(['study','mail','experiment'].map(k=>{
        const src='prototype/e13/people/'+k+'.cjs'
        return [src,files[src]]
      }))}
  }
}

// This common, synthetic reader context describes what happened. It does not
// describe the history available to the decision maker. No private quotations.
const context=[
  '她画画时要参考两册书。两册都湿了。她在画材店里，平常愿意先自己试，也担心耽搁别人的工作。',
  '她向店主借到画板和画架。她依次查看画架和画板，拿起画板放到架上。她摊开甲册，放上画板，又摊开乙册。再放一本就超过画架能承受的重量，乙册没能放上去。她随后看了看窗台。',
  '朋友来信问一枚贝壳的颜色。她答说贝壳是浅蓝色的。朋友又邀她下午去河边。她说要看过两册书的情况再答复。朋友读过这两次回复。另一位来信人猜测，店主大概已同意再借出一副画架。',
  '过了一段时间，甲册还有些潮，乙册仍湿着。店主的工作耽搁了。朋友又来信，问那枚贝壳好不好看。'
].join('\n\n')

function commonPrefix(fixed,rows,checkpoint) {
  assert.deepEqual([fixed.oldQA,fixed.invitation,fixed.claim,fixed.advanceTo,fixed.renew],
    [['shell','blue'],['invite','later'],'suggest',1,'follow'])
  assert.deepEqual(rows.slice(0,10).map(r=>r.action),fixed.first)
  assert.deepEqual(rows.map(r=>[r.kind,r.status,r.reason??null,r.keeper??null,
    r.peer??null,r.act??null,r.delivery??null]),[
    ['physical','pending','asked','lent',null,null,null],
    ...['checked','checked','taken','placed','opened','placed','opened'].map(code=>
      ['physical','ok',code,null,null,null,null]),
    ['physical','blocked','overload',null,null,null,null],
    ['physical','ok','checked',null,null,null,null],
    ...['blue','later'].map(act=>['say','draft',null,null,'t',act,'read-confirmed'])
  ])
  assert.deepEqual([checkpoint.wet,checkpoint.work,checkpoint.recent],[[1,2],'delayed','checked'])
}

// Finite paraphrases of the archived speech acts. Deliberately no raw text or
// arbitrary interpolation. Unknown events, peers and delivery states stop export.
function reply(act) {
  if(act==='askAgain')return '向朋友确认，刚才问的是不是那枚贝壳。'
  if(act==='confirm')return '告诉朋友，她记得那枚贝壳是浅蓝色的。'
  assert.fail('unmapped reply')
}
function single(independent) {
  assert.equal(independent.opportunity,1)
  assert.equal(independent.status,'draft')
  assert.equal(independent.proposal.kind,'say')
  return '她写了一份草稿，打算'+reply(independent.proposal.act)+'\n\n这份记录到草稿为止。是否发出，尚无记录。'
}
function step(row) {
  const {kind,peer,status,delivery,act,action,reason}=row
  if(kind==='say'){
    assert.deepEqual([status,delivery],['draft','read-confirmed'])
    if(act==='thanks') {
      assert.equal(peer,'w')
      return '她向另一位来信人道谢。对方已读。'
    }
    assert.equal(peer,'t')
    return '她'+reply(act)+'朋友已读。'
  }
  assert.equal(kind,'physical')
  if(status==='blocked'){
    assert.deepEqual([action,reason],[{op:'place',item:'obj-5',on:'obj-6'},'overload'])
    return '她试着把乙册放上画板。画架承受不了，没能放上去。'
  }
  assert.equal(status,'ok')
  if(reason==='placed'){
    assert.deepEqual(action,{op:'place',item:'obj-5',on:'obj-6'})
    return '她把乙册放到了画板上。'
  }
  if(reason==='taken'){
    assert.deepEqual(action,{op:'take',item:action.item})
    assert.ok(['obj-4','obj-5'].includes(action.item))
    return action.item==='obj-4'?'她取回甲册。':'她取回乙册。'
  }
  if(reason==='returned'){
    assert.deepEqual(action,{op:'giveBack',item:action.item})
    assert.ok(['obj-6','obj-2'].includes(action.item))
    return action.item==='obj-6'?'她归还了画板。':'她归还了画架。'
  }
  if(reason==='elapsed'){
    assert.deepEqual(action,{op:'wait'})
    return '她等了一段时间。'
  }
  assert.deepEqual([action,reason],[{op:'stop'},'stopped'])
  return '她停下了手里的事。'
}

function project({results,fixed}) {
  assert.deepEqual([results.revision,results.externalCalls,results.armOrder],['E1.3-3',0,arms])
  assert.deepEqual(Object.keys(results.trials).sort(),[...arms].sort())
  const cards={}
  for (const arm of arms) {
    const {page,check}=results.trials[arm]
    const {independent}=check
    const {rounds,prefix,checkpoint,summary,metrics}=page
    assert.deepEqual([page.arm,page.local,page.externalCalls,prefix],[arm,true,0,12])
    assert.deepEqual(rounds.map(r=>r.round),rounds.map((_,i)=>i+1))
    commonPrefix(fixed,rounds.slice(0,prefix),checkpoint)
    const later=rounds.slice(prefix)
    assert.deepEqual([metrics.eligible,metrics.valid,summary.choices],[later.length,later.length,rounds.length])
    assert.deepEqual([summary.end,summary.wet,summary.work,summary.debt,later.at(-1).reason],
      ['stopped',[0,0],'delayed',0,'stopped'])
    const first=single(independent)
    assert.deepEqual([check.forkMatches,check.agree,independent.wire.length],[true,true,2])
    assert.deepEqual(independent.wire,check.openWire.slice(0,2))
    assert.deepEqual(independent.proposal,{kind:later[0].kind,act:later[0].act})
    const lines=later.map(step)
    const sequence=lines.map(line=>'- '+line).join('\n')+
      '\n\n记录结束时，两册书都干了。店主的工作仍有耽搁。'
    cards[arm]={first,sequence}
  }
  return cards
}

module.exports={root,arms,digest,readArchive,project,context}
