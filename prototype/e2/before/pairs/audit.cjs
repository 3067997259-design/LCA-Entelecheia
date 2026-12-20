'use strict'
// Independent read-only audit. Deliberately imports no local modules,
// settings, selectors, driver, analysis, truth helper or scoring code.
const fs=require('node:fs')
const path=require('node:path')
const {gunzipSync}=require('node:zlib')
const {createHash}=require('node:crypto')
const {isDeepStrictEqual:same}=require('node:util')
const assert=require('node:assert/strict')
const eq=assert.deepEqual
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const encode=x=>JSON.stringify(x)
function read(version){
  assert.match(version,/^v[1-9][0-9]{0,2}$/)
  const base=path.resolve(__dirname,'../../../../evidence/e22-extension/B')
  const dir=path.join(base,version)
  const bytes=name=>{
    assert.match(name,/^[A-Za-z0-9][A-Za-z0-9.-]*$/)
    const p=path.join(dir,name)
    assert.ok(fs.lstatSync(p).isFile())
    return fs.readFileSync(p)
  }
  const load=name=>JSON.parse(name.endsWith('.gz')?gunzipSync(bytes(name)):bytes(name))
  const id=hash(bytes('manifest.json'))
  eq(bytes('manifest.sha256').toString(),id+'\n')
  const m=load('manifest.json')
  eq(m.version,version)
  eq(m.lock,hash(bytes('lock.json')))
  eq(bytes('lock.sha256').toString(),m.lock+'\n')
  for(const [name,record] of Object.entries(m.files)){
    const b=bytes(name)
    eq(hash(b),record.sha256,name+' hash')
    eq(b.length,record.bytes,name+' size')
  }
  eq(hash(bytes('registration.json')),load('lock.json').registration)
  const archive=load('archive.json.gz')
  eq(archive.lock,m.lock)
  const cold=load('cold.json.gz')
  eq(cold.actual,hash(gunzipSync(bytes('archive.json.gz'))))
  eq(cold.expected,cold.actual)
  eq(cold.different,[])
  eq(cold.checked,234)
  return {id,version,archive,reg:load('registration.json'),claims:load('rows.json'),
    summary:load('summary.json').summary,studies:load('sensitivity.json'),
    comparisons:load('comparisons.json.gz'),
    previous:fs.readFileSync(path.join(base,'legacy/observed.txt'),'utf8')}
}
function timeline(t){
  const actors=new Set(t.book.entities.map(x=>x.id))
  const opening=t.book.links.filter(r=>r.kind==='uses')
  const use=new Map(opening.map(r=>[r.from,r.to]))
  const frames=new Map(),windows=new Map(),firstUse=new Map(),reads=new Set()
  let i=0
  for(let at=t.book.start;at<=t.now;at++){
    const facts=[],transfers=[],observations=[]
    while(i<t.events.length&&t.events[i].at===at){
      const event=t.events[i++]
      eq(event.seq,i+1,'sequence')
      for(const [key] of event.reads)reads.add(key)
      for(const w of event.audit?.windows??[]){
        const k=w.subject+'/'+w.ordinal
        assert.ok(!windows.has(k))
        windows.set(k,{at,w})
      }
      for(const [key,a,b] of event.changes){
        if(key.startsWith('r:uses:')){
          if(a){
            eq(use.get(a.from),a.to,'released absent use')
            use.delete(a.from)
          }
          if(b){
            assert.ok(!use.has(b.from),'double-use')
            use.set(b.from,b.to)
            if(!firstUse.has(b.from))firstUse.set(b.from,[at,b.to])
          }
        }
        if(key.startsWith('o:'))observations.push(encode([key,b]))
        if(key.startsWith('r:')&&!['owner','permit','requested','offered'].includes((b||a).kind)){
          facts.push(encode([key,!!a,!!b]))
          if(['inside','held'].includes((b||a).kind))transfers.push(encode([key,!!a,!!b]))
        }
        if(key.startsWith('e:')){
          if(!a||!b)facts.push(encode([key,!!a,!!b]))
          else for(const k of ['water','units','solute']){
            if(a.v[k]!==b.v[k]){
              const item=encode([key,k,b.v[k]-a.v[k]])
              facts.push(item)
              transfers.push(item)
            }
          }
        }
      }
    }
    frames.set(at,{uses:Object.fromEntries(use),physical:facts.sort(),transfer:transfers.sort(),observations:observations.sort()})
  }
  eq(i,t.events.length,'incomplete-time-horizon')
  return {actors,frames,windows,reads,firstUse}
}
function inspect(reg,archive){
  eq(reg.slots.length,234)
  eq(reg.trials.length,45)
  eq(new Set(reg.trials.map(t=>t.key)).size,45)
  eq(new Set(reg.slots.map(s=>s.slot)).size,234)
  eq(reg.slots.map(s=>s.slot).sort(),Object.keys(archive.slots).sort(),'complete-denominator')
  const slots=new Map(),models=new Map(),inputs=new Set(),events=new Set()
  let opportunities=0,physicalUses=0,totalEvents=0
  for(const s of reg.slots){
    const row=archive.slots[s.slot]
    eq(row.status,'ok','failed-slot')
    const t=archive.traces[row.output],setup=reg.setups[s.setup]
    eq(hash(encode(t)),row.output,'raw-hash')
    const packet={setup,seed:s.seed}
    if(s.forced)packet.fixed=slots.get(s.forced).t.requests
    else inputs.add(row.input)
    eq(hash(encode(packet)),row.input,'input-binding')
    eq(t.book.seed,s.seed)
    eq(t.book.start,setup.start);eq(t.now,setup.until)
    eq(t.book.entities,setup.entities);eq(t.book.links,setup.links)
    eq(t.events.filter(e=>!e.id.startsWith('@')).map(e=>[e.id,e.at]),setup.inputs.map(x=>[x.id,x.at]))
    if(!models.has(row.output))models.set(row.output,timeline(t))
    const context=models.get(row.output)
    const proposed=[]
    for(const {w,at} of context.windows.values()){
      eq(w.mode,s.forced?'fixed':'free')
      proposed.push({subject:w.subject,ordinal:w.ordinal,attempt:w.attempt})
      if(s.forced){
        const src=packet.fixed.find(x=>x.subject===w.subject&&x.ordinal===w.ordinal)
        assert.ok(src,'no-recorded-request')
        eq(w.attempt,src.attempt,'proposal-changed')
        if(w.attempt&&!w.available.includes(w.attempt))eq(w.outcome,'blocked')
      }
      const actual=context.frames.get(at).uses[w.subject]??null
      eq(actual,w.outcome==='used'?w.attempt:null,'request-is-not-occupation')
      if(actual)physicalUses++
      opportunities++
    }
    eq(t.requests,proposed)
    slots.set(s.slot,{t,...context})
    totalEvents+=t.events.length
    events.add(hash(encode(t.events)))
  }
  eq(inputs.size,60)
  eq(models.size,Object.keys(archive.traces).length)
  return {slots,report:{events:totalEvents,opportunities,physicalUses,uniqueFreeInputs:inputs.size,
    uniqueTraces:models.size,uniqueEventLists:events.size}}
}
function earliest(a,b){
  const first={input:null,feasible:null,attempt:null,outcome:null,uses:null,observations:null,transfer:null,physical:null}
  for(const [at,x] of a.frames){
    const y=b.frames.get(at)
    for(const k of ['uses','observations','transfer','physical'])
      if(first[k]===null&&!same(x[k],y[k]))first[k]=at
  }
  for(const [key,x] of a.windows){
    if(!b.actors.has(x.w.subject))continue
    const y=b.windows.get(key)
    eq(x.at,y.at,'unpaired opportunity')
    for(const k of ['input','feasible','attempt','outcome']){
      const value=w=>k==='feasible'?[...w.available].sort():w[k]
      if(!same(value(x.w),value(y.w)))first[k]=Math.min(first[k]??Infinity,x.at)
    }
  }
  return first
}
function crossCheck(comparisons,slots){
  eq(comparisons.contrasts.length,267)
  const seen=new Set()
  for(const x of comparisons.contrasts){
    const k=[x.kind,x.left,x.right].join('/')
    assert.ok(!seen.has(k),'duplicate contrast')
    seen.add(k)
    eq(x.status,'ok','missing contrast')
    const p=earliest(slots.get(x.left),slots.get(x.right))
    const raw=comparisons.deltas[x.id]
    for(const layer of Object.keys(p)){
      eq(x.first[layer],p[layer],'summary first '+k+' '+layer)
      eq(raw.first[layer]?.at??null,p[layer],'stored first '+k+' '+layer)
    }
  }
  return seen.size
}
function auditClaims(reg,slots,claims,old){
  const oldRows=old.trim().split(/\r?\n/).map(r=>r.match(/true|false|s\d|\d+/g))
  const again=[],joint={},summary={}
  eq(claims.length,45)
  for(const t of reg.trials){
    const row=claims.find(r=>r.key===t.key)
    assert.ok(row)
    eq(row.status,'ok')
    eq(row.fields,t.fields)
    eq(row.seed,t.seed)
    const [a,b,f]=['base','cut','fixed'].map(k=>slots.get(t.slots[k]))
    const actual=(s,at,k)=>s.frames.get(at).uses[k]??null
    const changed=(x,y,at,k)=>actual(x,at,k)!==actual(y,at,k)
    const group=summary[t.family]??={n:0,r3Use:0}
    group.n++
    if(t.family==='witness'){
      const notice=(s,mode,topic)=>s.t.views.t.observations.some(o=>o.subject==='bend'&&o.mode===mode&&o.topic===topic)
      eq(notice(a,'heard','gathered'),true)
      eq(notice(b,'heard','gathered'),false)
      eq(notice(a,'seen','dispersed'),t.fields['entity/t/v/attention'])
      eq(notice(a,'seen','dispersed'),row.checks.tSawDispersal)
      eq(earliest(a,b).physical,null)
      continue
    }
    const u=changed(a,b,4,'r3')
    eq(u,row.checks.r3Use)
    eq(changed(a,f,4,'r3'),false)
    if(u)group.r3Use++
    if(t.family==='duration'){
      for(const [flag,p] of [[true,a],[false,b]])
        again.push([String(flag),String(t.fields['entity/r2/v/duration']),String(t.seed),actual(p,3,'r2'),actual(p,4,'r3')])
      eq(u,t.fields['entity/r2/v/duration']>=2)
    }
    if(t.family==='joint'){
      const key=[t.fields['entity/r2/v/duration'],t.fields['entity/s2/v/capacity']].join(',')
      const corners=joint[t.seed]??={}
      assert.ok(!Object.hasOwn(corners,key))
      corners[key]=u
    }
    if(t.family==='unused')assert.ok(!a.reads.has('e:basin')&&!b.reads.has('e:basin'))
    if(t.family==='rename'){
      const ref=reg.trials.find(x=>x.key===t.anchor)
      eq(a.t,slots.get(ref.slots.base).t)
      eq(b.t,slots.get(ref.slots.cut).t)
    }
    if(t.family==='contest'){
      const r1=hash(encode([t.seed,2,72]))<hash(encode([t.seed,2,43]))
      eq(actual(a,2,'r1')==='s1',r1)
      eq(u,r1&&t.fields['entity/r2/v/duration']===1)
    }
  }
  eq(again.sort(),oldRows.sort(),'old18')
  for(const seed of [17,43,107])eq(joint[seed],{'1,2':false,'2,2':false,'1,1':false,'2,1':true})
  return summary
}
function checkPairs(rows,studies){
  let checks=0,flips=0,draws=0,pairedWithin=0,pairedBetween=0
  for(const study of studies){
    const a=rows.filter(r=>r.family===study.family)
    for(const [name,proof] of Object.entries(study.results)){
      checks++
      const counts={within:[0,0],between:[0,0]}
      for(const [i,x] of a.entries())for(const y of a.slice(i+1)){
        const layer=x.seed===y.seed?'within':same(x.fields,y.fields)?'between':null
        if(!layer)continue
        counts[layer][0]++
        if(x.checks[name]!==y.checks[name])counts[layer][1]++
      }
      for(const [layer,[total,different]] of Object.entries(counts))
        eq(proof[layer],{total,comparable:total,different,unknown:0},'isolated denominator')
      pairedWithin+=counts.within[0];pairedBetween+=counts.between[0]
      if(counts.within[1])flips++
      if(counts.between[1])draws++
    }
  }
  eq(checks,31)
  return {checks,flips,draws,pairedWithin,pairedBetween}
}
function inspectBundle(bundle){
  const {reg,archive,comparisons,claims,previous,summary,studies}=bundle
  const {slots,report}=inspect(reg,archive)
  eq(summary.events,report.events)
  eq(summary.opportunities,report.opportunities)
  eq(summary.uses,report.physicalUses)
  const contrasts=crossCheck(comparisons,slots)
  const groups=auditClaims(reg,slots,claims,previous)
  const predicates=checkPairs(claims,studies)
  eq(summary.accepted,true)
  // In-memory damage controls. Never edit the archived specimen.
  const fake={...comparisons,contrasts:[...comparisons.contrasts]}
  const first=fake.contrasts[0]
  fake.contrasts[0]={...first,first:{...first.first,uses:-1}}
  assert.throws(()=>crossCheck(fake,slots),/summary first/)
  assert.throws(()=>inspect(reg,{...archive,slots:{...archive.slots,extra:{}}}),/complete-denominator/)
  const corrupt=structuredClone(claims)
  const trial=corrupt.find(x=>x.family==='duration')
  trial.checks.r3Use=!trial.checks.r3Use
  assert.throws(()=>auditClaims(reg,slots,corrupt,previous))
  const wrong=structuredClone(studies)
  Object.values(wrong[0].results)[0].within.total++
  assert.throws(()=>checkPairs(claims,wrong),/isolated denominator/)
  return {version:bundle.version,manifest:bundle.id,independent:true,falsificationsRejected:4,
    ...report,contrasts,layers:8,groups,predicates}
}
if(require.main===module){
  assert.equal(process.argv.length,3)
  console.log(encode(inspectBundle(read(process.argv[2]))))
}
module.exports={timeline,earliest}
