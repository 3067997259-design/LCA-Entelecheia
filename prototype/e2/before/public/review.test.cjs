'use strict'
const t=require('node:test'),a=require('node:assert/strict')
const {control,raw}=require('./reference.cjs')
const {compile}=require('../compile.cjs')
const {run}=require('../execute.cjs')
const {observe,compare,verify,known}=require('../review.cjs')
const {signature}=require('../review/novelty.cjs')
const {hash}=require('../../review/ledger.cjs')
const life=control('activity'),base=control('hydro')
const trace=run(life,17),left=run(base,17)
t('公开册的实名、别名、不同顺序、数值改写或延长时限均不能作为新组合身份',()=>{
  for(const key of ['hydro','trading','scarcity','activity']){
    const s=control(key)
    a.ok(known(s))
    const changed=structuredClone(s)
    changed.until++
    changed.entities.reverse();changed.links.reverse()
    for(const e of changed.entities)if(e.caps.includes('routine'))e.v.interest=1
    a.equal(signature(changed,true),signature(s,true))
    a.ok(known(changed))
  }
})
t('核验重算最终视图、每次真实动作、来源、截止、事件记录和申请',()=>{
  a.equal(verify(life,17,trace).opportunities,26)
  a.equal(verify(base,17,left).opportunities,7)
  a.throws(()=>verify(base,43,left))
  for(const mutation of [r=>r.events.shift(),r=>r.views.fake=[],r=>r.requests.pop(),r=>r.now--,
    r=>r.events[0].reads[0][1]++,r=>r.note='hidden',r=>r.receipts.push({})]){
    for(const [c,s] of [[trace,life],[left,base]]){
      const x=structuredClone(c)
      mutation(x)
      a.throws(()=>verify(s,17,x))
    }
  }
})
t('公开观察既列出借还和释放，也不在当时尚未归还时预见后来的清账',()=>{
  const digest=hash(trace)
  const read=n=>observe(trace,undefined,n)
  a.equal(read(4).outstanding.length,0)
  for(const n of [5,6,7,8]){
    const r=read(n)
    a.equal(r.outstanding.length,1)
    a.equal(r.outstanding[0].occupied.length,+(n>=6))
    a.equal(r.outstanding[0].released.length,+(n>=8))
    a.ok(!Object.hasOwn(r.outstanding[0],'returned'))
    a.ok(r.observations.every(o=>o.at<=n))
    a.ok(r.decisions.every(o=>o.at<=n))
  }
  a.equal(read(9).outstanding.length,0)
  const result=read(18)
  a.ok(result.returned.some(x=>x.path.startsWith('link/permit/')))
  a.ok(!result.net.some(x=>x.path.startsWith('link/permit/')))
  a.ok(read(6).effects.some(x=>x.reason==='borrower-uses-grant'))
  a.ok(!read(5).effects.some(x=>x.reason==='borrower-uses-grant'))
  a.equal(hash(trace),digest)
  a.throws(()=>read(19))
})
t('挂起与出现分开计，变化须有独立读写凭证，删掉一个必要来路就失去交汇',()=>{
  const at=n=>observe(trace,undefined,n)
  const before=at(7),after=at(8),end=at(18)
  a.ok(!before.changes.some(x=>x.path.startsWith('entity/x-')))
  const witness=after.effects.find(x=>x.reason==='multiple-pivotal-inflows')
  a.ok(witness)
  a.equal(witness.checks.minimum,3)
  a.equal(witness.checks.origins.length,2)
  a.ok(after.effects.some(x=>x.reason==='use-after-natural-appearance'))
  a.ok(end.effects.every(x=>x.reason!=='use-after-natural-appearance'))
  const no=control('activity',{},'n3')
  const deleted=run(no,17)
  verify(no,17,deleted)
  a.ok(!observe(deleted).effects.some(x=>x.reason==='multiple-pivotal-inflows'))
  a.equal(observe(deleted,{kind:'exists',entity:witness.path.slice(7),at:18}).value,false)
  a.ok(compare(trace,deleted).changed)
  a.equal(compare(trace,trace).changed,false)
  a.ok(end.effects.every(e=>new Set(e.sources).size>=2&&e.seq.length>=2))
})
t('按时钟核对交汇，不把同批旁观者、技术失败、过期或无人使用的空位记作后效',()=>{
  const draft=compile(raw('hydro'))
  const names=new Map(draft.aliases.entities)
  const direct=observe(left,undefined,4)
  const ended=observe(left)
  a.ok(direct.effects.some(x=>x.reason==='use-became-eligible'))
  a.ok(direct.effects.some(x=>x.reason==='better-site-occupied'))
  a.ok(!direct.effects.some(x=>x.path.includes(names.get('r8'))))
  a.equal(ended.effects.length,0)
  a.ok(ended.returned.some(x=>x.path.includes(names.get('r3'))))
  const falseHope=run(control('activity',{'entity/r3/v/interest':0}),43)
  a.ok(!observe(falseHope,undefined,8).effects.some(x=>x.reason==='use-after-natural-appearance'))
})
t('一个从未使用的数值不会制造输出差异或后果',()=>{
  const right=run(control('hydro',{'entity/basin/v/water':1}),17)
  a.equal(compare(left,right).changed,false)
  a.deepEqual(observe(left),observe(right))
})
