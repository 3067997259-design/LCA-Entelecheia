'use strict'
const fs=require('node:fs'),p=__dirname+'/../',{compile}=require(p+'compile.cjs'),{run}=require(p+'execute.cjs'),review=require(p+'review.cjs'),eq=require('node:util').isDeepStrictEqual
const hydro=fs.readFileSync(p+'public/hydro.txt','utf8'), wide=hydro.replace('s2在yard，可供工作、阅读，开放，可容纳1人','s2在yard，可供工作、阅读，开放，容量未明')+'试验假设s2的容量取1、2、3、4、5、6人。'

const path=require('node:path'),zlib=require('node:zlib'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const [edition='v3',...extras]=process.argv.slice(2)
assert.ok(['v2','v3'].includes(edition)&&!extras.length)
const root=path.resolve(__dirname,'../../../..'),arch=path.join(root,'evidence/e22-extension/C',edition)

const read=f=>fs.readFileSync(path.join(arch,f))
const readJson=f=>JSON.parse(read(f+'.json'))
const readRows=f=>zlib.gunzipSync(read(f+'.jsonl.gz')).toString().trimEnd().split('\n').map(JSON.parse)
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x
const sha=x=>crypto.createHash('sha256').update(x).digest('hex')
const sig=x=>sha(JSON.stringify(canonical(x)))
const summaries=readJson('reports'),rows=readRows('trace'),forms=readRows('transcriptions'),texts=readJson('sources')
const receipts={publicOnly:true,version:process.version,inputs:Object.fromEntries(['reports.json','trace.jsonl.gz','transcriptions.jsonl.gz','sources.json'].map(f=>[f,sha(read(f))])),
  programRevisions:Object.fromEntries(['compile.cjs','capacity/domains.cjs','capacity/prepare.cjs','capacity/graph.cjs','capacity/preflight.cjs','source/index.cjs','source/read.cjs','review.cjs','review/open.cjs','review/witness.cjs','public-seen.json'].map(f=>[f,sha(fs.readFileSync(p+f))])),
  original:{rows:0,eligible:0,kernel:0,transcribed:0,unavailable:0,ref:0,noRef:0,events:0,windows:0,currentTrace:0,known:0},aliases:{},grids:{},counterfactuals:[]}
const a=receipts.original
const compilation=new Map()
for(const {name,form} of forms){
 const now=compile(texts[name])
 assert.deepStrictEqual(now.aliases,form.aliases)
 assert.deepStrictEqual(now.variants,form.variants)
 for(const [k,prefix] of [['entities','e'],['units','u'],['inputs','i']]){
   const reg=form.aliases[k],keys=reg.map(x=>x[0])
   assert.equal(new Set(keys).size,keys.length)
   assert.deepStrictEqual(keys,keys.slice().sort())
   assert.deepStrictEqual(reg.map(x=>x[1]),keys.map((_,i)=>prefix+String(i+1).padStart(3,'0')))
 }
 const aliases=new Map(form.aliases.entities)
 for(const {setup,deleted} of form.variants){
   if(!setup)continue
   for(const row of setup.entities){
      assert([...aliases.values()].includes(row.id))
      assert(!('label' in row))
   }
   if(deleted){
      const removed=setup.entities.filter(e=>!deleted.entities.some(r=>r.id===e.id))
      assert.equal(removed.length,1);assert(removed[0].caps.includes('flow'))
      const id=removed[0].id
      assert.deepStrictEqual(deleted,{...setup,entities:setup.entities.filter(e=>e.id!==id),links:setup.links.filter(l=>l.from!==id&&l.to!==id)})
   }
 }
 receipts.aliases[name]={registered:aliases.size,cells:form.aliases.units.length,inputs:form.aliases.inputs.length,variants:form.variants.length}
 compilation.set(name,now)
}
const distinct=new Set()
assert.equal(summaries.length,rows.length)
for(const [i,x] of rows.entries()){
 const report=summaries[i]
 assert.equal(x.ordinal,i+1);assert.equal(x.ordinal,report.ordinal);a.rows++
 if(report.kind==='transcribed'){
    const v=compilation.get(report.name).variants.find(v=>eq(v.values,report.values))
    assert.deepStrictEqual(x.setup,report.arm==='ordinary'?v.setup:v.deleted)
 }
 if(report.outcome==='pending'){assert(!x.setup&&!x.trace);a.unavailable++;continue}
 assert.equal(report.outcome,'complete');a.eligible++;a[report.kind]++
 assert.equal(sig(x.setup),report.initial);assert.equal(sig(x.trace),report.trace)
 review.verify(x.setup,report.seed,x.trace)
 assert.ok(review.known(x.setup)&&report.public)
 a.known++
 if(report.kind==='transcribed'){
   if(report.ref){
     const same=summaries.filter(t=>t.kind==='kernel'&&t.name===report.ref&&t.arm===report.arm&&eq(t.values,report.values)&&report.seed===t.seed)
     assert.equal(same.length,1)
     const expected=rows[same[0].ordinal-1]
     assert.deepStrictEqual(x.setup,expected.setup);assert.deepStrictEqual(x.trace,expected.trace)
     a.ref++
   }else a.noRef++
 }
 const key=report.initial+'/'+report.seed
 if(!distinct.has(key)){
    distinct.add(key)
    const current=run(x.setup,report.seed)
    assert.deepStrictEqual(current,x.trace);a.currentTrace++
 }
 a.events+=x.trace.events.length
 a.windows+=x.trace.events.reduce((n,r)=>n+(r.audit?.windows?.length??0),0)
}
const D='entity/r2/v/duration',P='entity/r2/v/period',T='entity/r2/v/ticket',S='entity/s2/v/capacity'
function grid(id,text,dims,valid){
 const c=compile(text),g=c.coverage.allocation
 assert(!c.gaps.length)
 assert.deepStrictEqual(Object.fromEntries(c.domains.map(d=>[d.path,d.values])),dims)
 let all=[{}]
 for(const [k,ns] of Object.entries(dims))all=all.flatMap(t=>ns.map(n=>({...t,[k]:n})))
 const legal=all.filter(valid),illegal=all.filter(v=>!valid(v)),keys=new Set(legal.map(sig))
 assert.equal(g.total,all.length)
 assert.deepStrictEqual(g.excluded.map(e=>sig(e.values)).sort(),illegal.map(sig).sort())
 assert.equal(c.variants.length,Math.min(12,legal.length))
 for(const v of c.variants){
   assert(v.setup&&v.deleted)
   assert(keys.delete(sig(v.values)))
   const aliases=new Map(c.aliases.entities)
   for(const [k,value] of Object.entries(v.values)){
      const [,id,,field]=k.split('/')
      for(const setup of [v.setup,v.deleted])assert.equal(setup.entities.find(e=>e.id===aliases.get(id)).v[field],value)
   }
 }
 assert.equal(g.uncovered,keys.size)
 assert.equal(g.exhaustive,keys.size===0)
 const alt=compile(text.trimEnd().split('。').filter(Boolean).reverse().join('。')+'。r2又名晴汐。')
 assert.deepStrictEqual(alt.variants,c.variants)
 receipts.grids[id]={total:g.total,excluded:g.excluded.length,selected:c.variants.length,uncovered:g.uncovered,legal:legal.length,displayAndOrder:'equal'}
}
grid('duration',hydro.replace('取1、2、3格','取0、1、2、3、4、5、6、7格'),{[D]:[0,1,2,3,4,5,6,7]},v=>v[D]>0&&v[D]<=6)
grid('period',hydro.replace('每6格一次','间隔未明')+'试验假设r2的间隔取1、2、3格。',{[D]:[1,2,3],[P]:[1,2,3]},v=>v[D]<=v[P])
grid('tickets',hydro.replace('票号32','票号未明')+'试验假设r2的票号取0、1、21、22、31、32、33、34、81、89。',{[D]:[1,2,3],[T]:[0,1,21,22,31,32,33,34,81,89]},v=>[1,32].includes(v[T]))
grid('capacity',wide,{[D]:[1,2,3],[S]:[1,2,3,4,5,6]},()=>true)
let big=hydro
for(const id of ['r1','r2','r3','r4']){
 big=big.replace(new RegExp('('+id+'是居民[^。]*?)兴趣3点'),'$1兴趣未明')+'试验假设'+id+'的兴趣取0、1、2、3、4、5、6、7点。'
}
const refused=compile(big)
assert.equal(refused.variants.length,0)
assert.equal(refused.coverage.uncovered,3*8**4)
receipts.grids.over={total:refused.coverage.allocation.total,uncovered:refused.coverage.uncovered,selected:refused.variants.length}
const trading=compile(texts.trading.replace('，票号81','').replace('到第12格','到第3格'))
const t=run(trading.variants[0].setup,17);review.verify(trading.variants[0].setup,17,t)
receipts.defer={claimsPending:trading.coverage.pending,components:trading.plan.filter(r=>r.status==='pending').map(r=>r.path),uncovered:trading.coverage.uncovered,gaps:trading.gaps.map(g=>g.path),effects:review.observe(t).effects.map(e=>e.path)}
for(const [before,after] of [['每次消耗兴趣0点','每次消耗兴趣1点'],['质量档3','质量档4']]){
 const A=run(compile(hydro).variants[0].setup,17),B=run(compile(hydro.replace(before,after)).variants[0].setup,17),q=review.compare(A,B)
 receipts.counterfactuals.push({before,after,changed:q.changed,first:q.firstDifference?.kind??null,openEqual:eq(review.observe(A),review.observe(B)),nets:[A,B].map(v=>review.observe(v).net.filter(x=>x.path.endsWith('interest')))})
}

receipts.scarcity=[]
for(const [label,source] of [['original',texts.scarcity],['capacity',texts.scarcity.replace('可容纳1人','可容纳2人')],['equalQuality',texts.scarcity.replace('质量档5','质量档2')]]){
  const form=compile(source),aliases=new Map(form.aliases.entities)
  const setup=form.variants[0].setup
  for(const seed of [17,43,107]){
    const trace=run(setup,seed)
    review.verify(setup,seed,trace)
    const selected=new Set(['r1','r2','r3'].map(id=>aliases.get(id)))
    const tickets=new Map(setup.entities.map(e=>[e.id,e.v.ticket]))
    const rank=(a,b)=>a.rank<b.rank?-1:a.rank>b.rank?1:0
    const occupied=[]
    const report={label,seed,actors:[],claims:[]}
    for(const row of trace.events){
       if(row.action.op!=='window'||row.at>4)continue
       const windows=row.audit.windows.filter(w=>selected.has(w.subject)), requests=new Map()
       for(const w of windows){
          const actorTicket=tickets.get(w.subject)
          const entropy=sha(JSON.stringify([seed,actorTicket,w.ordinal]))
          const ranked=w.input.perceived.filter(s=>s.eligible).map(s=>({...s,value:s.quality-s.distance,rank:sha(JSON.stringify([entropy,s.slot]))})).sort((x,y)=>y.value-x.value||rank(x,y))
          const station=ranked[0]
          assert.equal(tickets.get(w.attempt),station.slot)
          if(!requests.has(station.slot))requests.set(station.slot,[])
          requests.get(station.slot).push({who:actorTicket,rank:sha(JSON.stringify([seed,row.at,actorTicket])),w,station})
       }
       for(const claims of requests.values())for(const [i,{who,w,station}] of claims.sort(rank).entries()){
          const outcome=i<station.free?'used':'contested'
          assert.equal(w.outcome,outcome)
          report.actors.push({at:row.at,who,slot:station.slot,outcome})
          if(outcome==='used'){
             const e=setup.entities.find(e=>e.id===w.subject)
             occupied.push({who:w.subject,target:w.attempt,slot:station.slot,from:row.at,until:row.at+e.v.duration})
          }
       }
    }
    for(const at of [2,3,4,5,6]){
       const open=review.observe(trace,null,at)
       const local=open.effects.filter(e=>e.reason==='better-site-occupied')
       for(const effect of local){
          const [prior,later]=effect.sources.map(x=>x.slice(7))
          const competing=effect.checks.competingSite,actual=effect.checks.chosen
          assert(occupied.some(z=>z.who===prior&&z.target===competing&&z.from<effect.at&&z.until>effect.at))
          assert(occupied.some(z=>z.who===later&&z.target===actual&&z.from===effect.at&&z.until>at))
          report.claims.push({at,prior:tickets.get(prior),later:tickets.get(later),competing:tickets.get(competing),used:tickets.get(actual)})
       }
       if(label==='original')assert.equal(local.length,Number(at>=4&&at<6&&occupied.some(x=>x.from===2&&x.slot===2&&x.until>4)))
       if(label==='capacity')assert.equal(local.length,0)
    }
    receipts.scarcity.push(report)
  }
}
assert.equal(a.rows,141)
assert.equal(a.known,135)
assert.equal(a.currentTrace,33)
assert.equal(a.unavailable,6)
assert.deepEqual(receipts.counterfactuals.map(r=>r.first),['consumption','perceived'])
assert.equal(receipts.scarcity.length,9)
assert.equal(receipts.defer.components.length,3)
console.log(JSON.stringify(receipts,null,2))
