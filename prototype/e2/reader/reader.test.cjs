'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {createHash}=require('node:crypto')
const {compile,readSource,simplifyTrace,projectProof}=require('./data.cjs')
const {build,target}=require('./build.cjs')
const source=readSource()
const data=compile(source)
const eq=assert.deepEqual
const ordinary=(domain,seed)=>data.items.find(r=>r.domain===domain&&r.seed===seed&&r.kind==='ordinary'&&r.change==='none')
const at=(trace,key)=>data.pages[trace].events.flatMap(e=>e.wins||[]).find(d=>d.id===key)

test('the shipped offline page is byte-for-byte reproducible, bounded and self-contained',()=>{
  const built=build()
  assert.ok(built.bytes.equals(readFileSync(target)))
  const html=built.bytes.toString()
  const script=html.match(/<script>([\s\S]+?)<\/script>/)[1]
  const hash=createHash('sha256').update(script).digest('base64')
  assert.ok(html.includes("script-src 'sha256-"+hash+"'"))
  assert.ok(html.includes("connect-src 'none'"))
  eq([...html.matchAll(/href="([^"]+)"/g)].map(x=>x[1]),['#choose','../../../evidence/e22/open-1/reading.md'])
  assert.doesNotMatch(html,/\bsrc=|https?:|fetch\(|XMLHttpRequest|WebSocket|\.innerHTML|indexedDB|navigator\.|localStorage|postMessage/)
  eq(JSON.parse(html.match(/id="records">(.+?)<\/script>/)[1]),data)
  eq([built.receipt.archiveObjects,built.receipt.executions,built.receipt.registrations],[444,1809,252])
})

test('only typed public fields reach the page, no private notes, source audits, prompts or reading keys',()=>{
  const encoded=JSON.stringify(data)
  assert.doesNotMatch(encoded,/"(?:audit|self|input|perceived|notes|private|ledger|payload|policy|prompt|full|observed|ticket|book|vaultKeys)"|private-|[a-f0-9]{10}/i)
  const poisoned=structuredClone(source.raw[source.rows[0].trace])
  const sample=poisoned.events.find(e=>e.audit?.windows?.length)
  sample.audit.memo='UNEXPORTED_NOTE'
  sample.audit.windows[0].input.self.personal='UNEXPORTED_NOTE'
  sample.audit.windows[0].input.perceived[0].memo='UNEXPORTED_NOTE'
  const page=simplifyTrace(poisoned).page
  eq(page,data.pages[data.items[0].trace])
  assert.doesNotMatch(JSON.stringify(page),/UNEXPORTED_NOTE/)
  for(const p of data.pages)for(const e of p.events)for(const d of e.wins||[]){
    eq(Object.keys(d).sort(),['at','attempt','id','need','options','outcome','who',...(d.outcome==='used'?['end']:[])].sort())
  }
})

test('all assigned groups, overlays and exceptions survive projection',()=>{
  const {all,primary,distinctBooks,distinctBase}=data.stats
  eq([all.runs,primary.runs,distinctBooks.runs,distinctBase.runs],[252,36,54,27])
  eq([all.effect,all.registeredEffects,all.alsoFixed,all.interaction,all.quiet],[98,84,56,91,63])
  eq([all.opportunities,all.used,all.wait,all.contested],[1773,1647,42,84])
  const reasons=new Set()
  const seen=new Set()
  for(const r of data.items){
    const v=data.reviews[r.review]
    seen.add(r.trace)
    for(const [reason] of v.excluded)reasons.add(reason)
    for(const p of v.proofs){
      for(const field of ['free','fixed','solo'])seen.add(p[field])
      for(const x of p.results)if(x.exception)reasons.add(x.exception)
    }
    const restore=r.kind==='restore'
    if(restore)eq(r.trace,data.items.find(x=>x.id===r.id.replace(/restore$/,'ordinary')).trace)
    if(r.kind==='quiet')eq([v.proofs.length,v.edges.length],[0,0])
    if(r.kind==='ordinary'||restore)eq(v.proofs.find(p=>p.primary).removed,r.removed)
  }
  eq(seen.size,data.pages.length)
  assert.ok(reasons.has('spare-capacity'))
  assert.ok(reasons.has('same-process'))
  assert.ok(reasons.has('no-later-mediated-change'))
  assert.ok(reasons.has('not-reproduced-at-crossing'))
})

test('the prespecified competition deletion never scores, 107 has a supplementary effect only',()=>{
  for(const seed of [17,43,107]){
    const row=ordinary('scarcity',seed)
    const v=data.reviews[row.review]
    const planned=v.proofs.find(p=>p.primary)
    eq([planned.removed,row.registered,row.later],['r1',false,Number(seed===107)])
    assert.ok(!planned.results.some(x=>x.later))
    if(seed!==107)continue
    const alt=v.proofs.find(p=>p.removed==='r2')
    eq(alt.primary,false)
    const key=alt.results.find(x=>x.later).later[0].id
    eq(key,'r3#1')
    eq(at(row.trace,'r1#1').outcome,'contested')
    eq(at(alt.free,'r1#1').outcome,'used')
    eq(at(row.trace,key).attempt,'s1')
    assert.notEqual(at(alt.free,key).attempt,'s1')
    eq(at(alt.fixed,key).attempt,'s1')
    eq(at(alt.fixed,key).outcome,'blocked')
  }
})
test('same proposal with different choices is visible and distinguished from changed actions',()=>{
  const r=ordinary('hydrology',17)
  const p=data.reviews[r.review].proofs.find(x=>x.primary)
  const key='r2#1'
  const x=at(r.trace,key),f=at(p.free,key),h=at(p.fixed,key)
  eq([x.attempt,f.attempt,h.attempt],['s2','s1','s2'])
  assert.notDeepEqual(x.options,h.options)
  eq(p.results.find(x=>x.later).later.map(x=>x.id),[key,'r3#1'])
  eq(p.results.find(x=>x.later).again.map(x=>x.id),[key])
  const trading=ordinary('trading',17)
  const trade=data.reviews[trading.review].proofs.find(x=>x.primary)
  eq(trade.results.find(x=>x.later).again,[])
})

test('negative controls reject missing, reordered or relabeled registrations and changed totals',()=>{
  assert.throws(()=>compile({...source,rows:source.rows.slice(1)}))
  assert.throws(()=>compile({...source,rows:[...source.rows].reverse()}))
  const rows=[...source.rows]
  rows[0]={...rows[0],label:'quiet'}
  assert.throws(()=>compile({...source,rows}))
  const summary=structuredClone(source.summary)
  summary.all.registeredEffects++
  assert.throws(()=>compile({...source,summary}))
})
test('independent seat, water, option and fixed-intent checks catch mutated traces',()=>{
  const row=source.rows[0],ordinary=source.raw[row.trace]
  const simulateTamper=fn=>{
    const copy=structuredClone(ordinary)
    fn(copy)
    assert.throws(()=>simplifyTrace(copy))
  }
  simulateTamper(x=>x.events.find(e=>e.action.op==='flow').result.amount++)
  simulateTamper(x=>x.events.find(e=>e.action.op==='release').at++)
  simulateTamper(x=>x.events.find(e=>e.action.op==='window').audit.windows[0].available.splice(0))
  simulateTamper(x=>x.events.find(e=>e.action.op==='window').audit.windows[0].input.perceived[0].free++)
  const review=source.raw[row.review],p=review.proofs.find(x=>x.prescribed)
  const controls={free:simplifyTrace(source.raw[p.deleted]),fixed:simplifyTrace(source.raw[p.fixed]),solo:simplifyTrace(source.raw[p.alone])}
  controls.fixed.decisions.get('r2#1').d.attempt='s1'
  assert.throws(()=>projectProof(p,simplifyTrace(ordinary),controls,review.interactions))
})
