'use strict'
// Public specimens only. No trial runner, letter, answer, or scoring call.
// Negative checks corrupt a copy of a review record, never the scenario.
const test=require('node:test'),a=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const {gunzipSync}=require('node:zlib')
const {run}=require('../execute.cjs')
const {verify,observe}=require('../review.cjs')
const {prefix,review}=require('../review/witness.cjs')
const {verifyEffects}=require('../trial/judgment.cjs')
const {source}=require('../life/pre.cjs')
const {makeE,plan}=require('../life/review-cases.cjs')
const {known}=require('../../blind/known.cjs')
const {control}=require('./reference.cjs')
const original=source('E').setup
const specimen=run(original,17)
const water=id=>'entity/'+id+'/v/water'
const reason=(all,tag)=>all.effects.find(x=>x.reason===tag)
function query(at,path){
  const [k,id,x,y]=path.split('/')
  return k==='link'?{kind:'link',relation:id,from:x,to:y,at}:
    x?{kind:'state',entity:id,field:y,at}:{kind:'exists',entity:id,at}
}
function inspect(t,at){
  const all=observe(t,undefined,at)
  a.deepEqual(verifyEffects(t,all,at),all.effects)
  for(const e of all.effects){
    const reading=observe(t,query(at,e.path))
    a.deepEqual(reading,{value:e.after,seq:e.netSeq,effect:true})
    a.ok(e.seq.length>=2&&new Set(e.sources).size>=2)
    a.equal(e.local.seq,e.netSeq.at(-1))
    a.deepEqual(e.controls,[])
  }
  return all
}
test('E 原册第七格初态零存量，末行减少一份，累计增加一份，保留逆向凭据并排除正向归因',()=>{
  verify(original,17,specimen)
  const all=inspect(specimen,7)
  const x=all.counteracting.find(e=>e.path===water('i1'))
  a.ok(!all.effects.some(e=>e.path===x.path))
  a.deepEqual([x.before,x.after,x.seq,x.netSeq],[0,1,[26,27],[4,27]])
  a.deepEqual(x.local,{seq:27,before:2,after:1,delta:-1,contribution:-1,scope:'one-stream'})
  a.throws(()=>verifyEffects(specimen,{...all,effects:[x]},7),/effect-witness/)
  a.throws(()=>verifyEffects(specimen,{...all,counteracting:[{...x,seq:[26,30]}]},7),/effect-witness/)
  const positive=all.effects.find(e=>e.path===water('m2'))
  a.deepEqual([positive.netSeq,positive.before,positive.after,positive.local.contribution],[[9,27],0,2,1])
})
test('E 已公开同时来路，单流一份、合并行两份、累计三份分别核对，不能由一个合并行猜第二条来路',()=>{
  const {setup}=makeE(plan.E.points.find(p=>p.period===8&&p.initial===0),'joint')
  const t=run(setup,17)
  verify(setup,17,t)
  const all=inspect(t,8),x=all.effects.find(e=>e.path===water('m2'))
  a.deepEqual(x.local,{seq:29,before:1,after:3,delta:2,contribution:1,scope:'one-stream'})
  a.deepEqual([x.before,x.after,x.seq,x.netSeq],[0,3,[25,29],[26,29]])
  const joint=reason(all,'multiple-pivotal-inflows')
  a.deepEqual(joint.checks.independent.flatMap(x=>x.stocks).sort(),['m1','m3'])
  a.deepEqual(joint.checks.contributions.map(x=>x.seq),[26,29,29])
  a.equal(new Set(joint.checks.contributions.map(x=>x.source)).size,2)
})
test('公开补充边界的两种删因及初态已有份量，不把单个必要来源写成双来路',()=>{
  const point=plan.E.points.find(p=>p.period===3&&p.initial===1)
  for(const arm of ['joint','without-a','without-b']){
    const {setup}=makeE(point,arm)
    const t=run(setup,17)
    verify(setup,17,t)
    const all=inspect(t,8)
    a.equal(reason(all,'multiple-pivotal-inflows'),undefined)
    a.equal(!!reason(all,'use-after-natural-appearance'),arm!=='without-a')
  }
})
test('只取事前切片，核对本人看见、持有、许可、已释放和再次使用的每一笔真实写入',()=>{
  for(const at of [2,5,6,7,8,9,14,18]){
    const shorter={...original,until:at}
    const independent=run(shorter,17)
    verify(shorter,17,independent)
    const full=inspect(specimen,at)
    a.deepEqual(full,observe(independent))
    a.deepEqual(prefix(specimen,at).choices,independent.choices)
    if(at===2)a.deepEqual(reason(full,'action-after-seen-change').checks.observation.source,['e:i1',4])
    if(at===6)a.deepEqual(reason(full,'borrower-uses-grant').seq,[22,26])
    if(at===14){
      const e=reason(full,'use-after-natural-appearance')
      a.deepEqual(e.seq,[32,47])
      a.deepEqual(e.netSeq,[33,37,44,46,47])
    }
    if(at===18)a.equal(reason(full,'use-after-natural-appearance'),undefined)
  }
})
test('审计副本里替换版本、流量、时点、来源、完整净写入或重复申报均不能作为候选',()=>{
  const all=inspect(specimen,8)
  for(const change of [
    x=>x.seq.push(37),
    x=>x.seq[0]=22,
    x=>x.sources[1]=x.sources[0],
    x=>x.netSeq.shift(),
    x=>x.local.contribution=3,
    x=>x.local.delta=3,
    x=>x.checks.transfer.amount=3,
    x=>x.local.seq=27,
    x=>x.controls.push({seq:4,mode:'intervention'}),
    (x,z)=>z.effects.push(x),
    (x,z)=>z.net.find(q=>q.path===x.path).seq.shift(),
    (x,z)=>z.at=7,
    (x,z)=>{x.before=1;z.net.find(q=>q.path===x.path).before=1},
    (x,z)=>{
      const roots=reason(z,'multiple-pivotal-inflows').checks.independent
      a.notDeepEqual(roots[1].stocks,roots[0].stocks)
      roots[1].stocks=[...roots[0].stocks]
    },
    (x,z)=>{reason(z,'use-after-natural-appearance').seq[0]=16}
  ]){
    const z=structuredClone(all)
    change(z.effects.find(e=>e.path===water('m2')),z)
    a.notDeepEqual(z,all,String(change))
    a.throws(()=>verifyEffects(specimen,z,8),/effect-witness|no-net-effect/,String(change))
  }
  a.throws(()=>verifyEffects(specimen,all,7),/effect-witness/)
})
test('元数据错绑时，旧读数、错人许可、过期放置和未自由选择都不能作当前原因',()=>{
  for(const [at,why,mutate] of [
    [2,'action-after-seen-change',c=>c.observations.find(x=>x.topic==='moisture').source[1]=1],
    [6,'borrower-uses-grant',c=>c.observations.find(x=>x.topic==='permission').source[1]=1],
    [6,'borrower-uses-grant',c=>c.observations.find(x=>x.topic==='permission').source[0]='r:permit:f2:r2'],
    [7,'exposure-after-placement',c=>c.at--],
    [7,'exposure-after-placement',c=>c.mode='fixed'],
    [8,'use-after-natural-appearance',c=>c.mode='fixed']
  ]){
    const z=prefix(structuredClone(specimen),at)
    const actor=at===8?'r3':'r1'
    mutate(z.choices.find(x=>x.subject===actor&&x.at===Math.min(actor==='r3'?8:6,at)))
    const all=observe(specimen,null,at)
    const path=reason(all,why).path,net=all.net.find(x=>x.path===path)
    const last=all.changes.findLast(x=>x.path===path)
    a.notEqual(review(z).certificate(net,last)?.disposition,'effects')
  }
})
test('固定放置的公开重放仍有物理汇合，不能删去干预出处后申报成自由后效',()=>{
  const raw=gunzipSync(readFileSync(join(__dirname,'../../../../evidence/e22-extension/E/1/records.jsonl.gz')))
  const {trace}=raw.toString().trim().split('\n').map(x=>JSON.parse(x)).find(x=>x.key==='E/17/fixed-self-1')
  const all=inspect(trace,trace.now)
  const x=all.controlled.find(e=>e.reason==='multiple-pivotal-inflows')
  a.ok(x.controls.some(z=>z.seq===26&&z.mode==='fixed'&&z.actor==='r1'))
  a.ok(!all.effects.some(e=>e.path===x.path))
  a.ok(all.net.some(e=>e.path===x.path&&e.after))
  a.throws(()=>verifyEffects(trace,{...all,controlled:[{...x,controls:[]}]},trace.now),/effect-witness/)
  a.throws(()=>verifyEffects(trace,{...all,effects:[{...x,controls:[]}]},trace.now),/effect-witness/)
})
test('公开架桥的外部安装及原有路线不会单独取得交汇证书，公共水位与拥挤的真实选择可以',()=>{
  const installed=known().find(c=>c.id==='crossing').setup
  const left=run(installed,17)
  const external=inspect(left,2)
  a.ok(external.decisions.some(x=>x.kind==='intervention'))
  a.equal(external.effects.length,0)
  const right=run(control('hydro'),17)
  const all=inspect(right,4)
  a.ok(reason(all,'use-became-eligible'))
  a.ok(reason(all,'better-site-occupied'))
  a.deepEqual(inspect(right,12).effects,[])
})
