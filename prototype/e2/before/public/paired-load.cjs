'use strict'
// Public, post-run sizing and independent count reconciliation only.
// The optional import is pinned to the existing pre2-2 public load archive.
// No argument can supply another source, a question, a setup or a data root.
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib')
const assert=require('node:assert/strict')
const {digest,sha,json,equal}=require('../trial/data.cjs')
const {limits}=require('../trial/limits.cjs')
const {pairReview,pairs}=require('../trial/pairing.cjs')
const review=require('../review.cjs')
const root=path.resolve(__dirname,'../../../..')
const base=path.join(root,'evidence/e22-extension/F')
const folder=path.join(base,'pairing')
const pack=path.join(folder,'load-input.json.gz')
const archived=require(path.join(base,'limits/pre2-2/observed.json'))
const pin='2b1eebfe49ca1e3b2a46eaafaf80fab9b2ec3fc5ed91668a43625df98689d3b6'
assert.equal(archived.score,pin)
assert.equal(archived.mode,'public')
assert.equal(archived.calibration,'hydro-wide')
assert.equal(archived.indexSha256,digest(archived.index))
function verify(data){
  const {score,world,criteria,traces}=data
  assert.equal(digest(score),pin)
  assert.equal(digest(world),archived.world)
  assert.equal(digest(criteria),archived.revisions.at(-1))
  assert.equal(score.mode,'public')
  assert.equal(world.mode,'public')
  assert.equal(score.slots.length,72)
  assert.equal(traces.length,score.slots.length)
  for(const [i,trace] of traces.entries()){
    const slot=score.slots[i],reference=archived.index[i]
    assert.equal(slot.slot,i+1)
    assert.equal(slot.seed,reference.seed)
    assert.equal(slot.checks.length,48)
    assert(slot.verified&&slot.checks.every(c=>c.passed))
    assert.equal(digest(trace),reference.trace)
    assert.equal(slot.first.trace,reference.trace)
    assert.equal(slot.replay.trace,reference.trace)
    assert.equal(slot.observation,reference.observation)
    const setup=world.plan.programs.find(s=>s.id===slot.id).setup
    assert.equal(digest({setup,seed:slot.seed}),reference.input)
    review.verify(setup,slot.seed,trace)
  }
}
function capture(){
  const from=path.join(root,'runs/29-load/a')
  const load=name=>JSON.parse(fs.readFileSync(path.join(from,name+'.json')))
  assert.equal(digest(load('registration')),digest(require(path.join(base,'limits/pre2-2/registration.json'))))
  const score=load('score')
  assert.equal(digest(score),pin)
  const data={score,world:load('world'),criteria:load('criteria-008'),
    traces:archived.index.map(x=>load('run/'+String(x.slot).padStart(3,'0')+'-result').outcome.reply.trace)}
  verify(data)
  fs.writeFileSync(pack,zlib.gzipSync(json(data),{level:9}),{flag:'wx'})
}
function load(){
  const data=JSON.parse(zlib.gunzipSync(fs.readFileSync(pack),{maxOutputLength:5*1024*1024}))
  verify(data)
  return data
}
function tally(values){
  const count=()=>({total:0,comparable:0,different:0,unknown:0})
  const within=count(),between=count()
  for(const [i,a] of values.entries())for(const b of values.slice(i+1)){
    const sameSeed=a.seed===b.seed,samePoint=a.key===b.key
    if(sameSeed===samePoint)continue
    const part=sameSeed?within:between
    part.total++
    part.comparable++
    if(!equal(a.value,b.value))part.different++
  }
  return {within,between}
}
// All 47 predicates point to real recorded relation states. Obtain each
// answer directly from the initial links and the committed deltas instead
// of a second call to the production query or sensitivity functions.
function relation(trace,q){
  assert.equal(q.kind,'link')
  const {relation,from,to}=q
  let present=trace.book.links.some(x=>x.kind===relation&&x.from===from&&x.to===to)
  const tag=['r',relation,from,to].join(':')
  for(const e of trace.events){
    if(e.at>q.at)break
    for(const [key,b,a] of e.changes)if(key===tag){
      assert.equal(present,!!b)
      present=!!a
    }
  }
  return present
}
function reconcile(data,t){
  const {score,traces}=data
  const predicates={primary:{},deleted:{}}
  const append=(part,id,key,seed,value)=>{
    const item=predicates[part]
    if(!item[id])item[id]=[]
    item[id].push({key,seed,value})
  }
  let links=0
  for(const w of score.pairing.deletion.witnesses){
    const [first,second]=w.slots.map(n=>score.slots[n-1])
    const key=w.firstKey,seed=w.seed
    assert.equal(key,w.secondKey)
    assert.equal(seed,first.seed)
    assert.equal(seed,second.seed)
    append('primary','hasNetWitness',key,seed,first.candidates.length>0)
    append('primary','deletionChanged',key,seed,w.changed)
    for(const a of first.checks){
      const b=second.checks.find(x=>x.id===a.id)
      assert.equal(a.arm,'ordinary')
      assert.equal(b.arm,'deleted')
      if(a.kind==='open'){
        append('primary','deletion-'+a.id,key,seed,w.changed)
        continue
      }
      assert.deepEqual(a.query,b.query)
      const x=relation(traces[first.slot-1],a.query),y=relation(traces[second.slot-1],b.query)
      assert.equal(x,a.actual)
      assert.equal(y,b.actual)
      links+=2
      append('primary','value-'+a.id,key,seed,x)
      append('deleted','value-'+a.id,key,seed,y)
      append('primary','deletion-'+a.id,key,seed,x!==y)
    }
  }
  const results={}
  for(const [arm,columns] of Object.entries(predicates)){
    const table=arm==='primary'?t:t.deleted
    assert.deepEqual(Object.keys(columns).sort(),table.checks)
    results[arm]={}
    for(const [id,values] of Object.entries(columns)){
      const m=tally(values),r=table.results[id]
      assert.equal(values.length,36)
      assert.equal(r.classification,'undetermined')
      assert.equal(r.tested,36)
      assert.equal(r.unknown,0)
      assert.deepEqual(r.within,m.within)
      assert.deepEqual(r.between,m.between)
      const group=r.inSample
      results[arm][group]=(results[arm][group]??0)+1
    }
  }
  const expected=Object.fromEntries(archived.dependence[0].results.map(([name,all,sample])=>[name,[all,sample]]))
  assert.equal(t.checks.length,97)
  assert.equal(t.deleted.checks.length,47)
  assert.deepEqual(Object.fromEntries(t.checks.map(name=>[name,[t.results[name].classification,t.results[name].inSample]])),expected)
  return {links,primaryChecked:t.checks.length,deletedChecked:t.deleted.checks.length,results,
    semanticReference:'archived deletion/open flags; candidate counts from archived checks',
    relationReference:'initial links and committed deltas on each recorded arm at each registered cut'}
}
function maximum(keys){
  let largest=0,selection
  for(let common=0;common<=keys.length;common++)for(let left=0;left<=keys.length-common;left++){
    const a=keys.slice(0,common+left),b=keys.slice(0,common).concat(keys.slice(common+left))
    const x=pairs(a,b)
    if(x.length>largest){largest=x.length;selection={A:a,B:b}}
  }
  assert.equal(largest,52)
  return selection
}
function size(data){
  const {score,world,criteria,traces}=data
  const checks=JSON.parse(Buffer.from(criteria.body.base64,'base64')).checks
  const keys=world.plan.variants.map(r=>r.key)
  const peak=maximum(keys)
  const profiles={original:world.plan.selected,identical:{A:keys,B:keys},peak,swapped:{A:peak.B,B:peak.A}}
  let primary,independent
  const output={}
  for(const [name,selected] of Object.entries(profiles)){
    const ctx={checks,world:{...world.plan,selected}}
    let reads=0,comparisons=0
    const first={get(i){reads++;return {reply:{trace:traces[i]}}}}
    const ports={compare(x,y){comparisons++;return review.compare(x,y)}}
    const q=pairReview(ports,ctx,first,score.slots)
    assert.equal(q.technical,0)
    assert.equal(q.dependence.length,1)
    if(!primary){
      primary=q.dependence
      independent=reconcile(data,primary[0])
    }else assert.deepEqual(q.dependence,primary)
    const records=[q.transcriptions,q.transcriptionsDeleted,q.deletion]
    const howMany=records.reduce((s,x)=>s+x.total,0)
    assert.equal(howMany,({original:42,identical:108,peak:348,swapped:348})[name])
    assert(records.every(x=>!x.undecided&&Object.values(x.perCheck).every(c=>!c.undecided&&c.total===x.total)))
    const bytes=json({...score,selection:selected,pairing:q}).length
    assert(bytes<limits.scoreBytes)
    assert.equal(reads,comparisons*2)
    output[name]={registeredPairs:howMany,comparisons,reads,pairingBytes:json(q).length,estimatedScoreBytes:bytes,
      maxSlotBytes:Math.max(...score.slots.map(s=>json(s).length)),
      maxPairBytes:Math.max(...records.flatMap(r=>r.witnesses.map(w=>json(w).length))),
      totals:records.map(({total,different,comparable,undecided,perCheck})=>({total,different,comparable,undecided,byCheck:digest(perCheck)}))}
  }
  assert.deepEqual(output.peak.totals,output.swapped.totals)
  return {format:'F/public-pair-load/1',runtime:process.version,source:archived.score,sourcePack:sha(fs.readFileSync(pack)),
    mode:'read-only estimate using 72 committed public traces and 48 locked readings; no new execution or score',
    peak:'combinatorial pairing bound only, not a claim that arbitrary subsets are expressible proposals',
    limit:limits.scoreBytes,originalReportBytes:json(score).length,sourceSelection:world.plan.selected,
    independent,output}
}
if(require.main===module){
  if(process.argv[2]==='--capture')capture()
  else{
    const result=size(load())
    const target=path.join(folder,'load-summary.json')
    if(process.argv[2]==='--record')fs.writeFileSync(target,JSON.stringify(result,null,2)+'\n',{flag:'wx'})
    else if(process.argv[2]==='--verify')assert.deepEqual(result,JSON.parse(fs.readFileSync(target)))
    else assert.equal(process.argv.length,2)
    console.log(JSON.stringify({independent:result.independent,output:result.output.peak,original:result.originalReportBytes}))
  }
}
module.exports={load,size}
