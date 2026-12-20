'use strict'
// The only permitted difference inside an event is its rule edition.
// Digest references are translated via a one-to-one correspondence of complete
// objects. No projection, timing reordering, field deletion or tolerance.
const fs=require('node:fs'),a=require('node:assert/strict')
const {sha}=require('./snapshot/recover.cjs')
const {archive}=require('./run22.cjs')
const digest=v=>sha(Buffer.from(JSON.stringify(v)))
function load(name){
  const dir='evidence/e22/'+name+'/'
  const read=n=>JSON.parse(fs.readFileSync(dir+n+'.json','utf8'))
  const lock=read('lock'),manifest=read('deterministic'),cases=read('cases')
  const vault=archive(dir+'evidence.json.gz')
  a.equal(manifest.lock,sha(fs.readFileSync(dir+'lock.json')))
  a.equal(manifest.result,sha(fs.readFileSync(dir+'cases.json')))
  a.deepEqual(manifest.vaultKeys,Object.keys(vault).sort())
  return {manifest,lock,cases,vault,reading:sha(fs.readFileSync(dir+'reading.md'))}
}
const old=load('open-1'),current=load('open-2')
a.deepEqual(old.lock.trials,current.lock.trials)
a.deepEqual(Object.keys(old.lock.files),Object.keys(current.lock.files))
for(const key of ['policy','prompts','models','network','criterion','node'])a.deepEqual(old.lock[key],current.lock[key])
const changed=Object.keys(old.lock.files).filter(k=>old.lock.files[k]!==current.lock.files[k])
a.deepEqual(changed,['prototype/e2/engine.cjs','prototype/e2/kernel/mechanics.cjs',
  ...['community','expansion','ordinary','processes'].map(k=>'prototype/e2/rules/'+k+'.cjs')])
const map=new Map(),versions=new Set(),reviewIDs=new Set(),covered=new Set()
let events=0,bytes=0,total=0
function bind(id,value){
  const prior=digest(value)
  a.deepEqual(value,old.vault[prior],id+' not a byte-identical record')
  a.ok(!map.has(id)&&!new Set(map.values()).has(prior),'one-to-one')
  map.set(id,prior)
}
for(const [id,r] of Object.entries(current.vault)){
  if(!r.events){reviewIDs.add(id);continue}
  const before=structuredClone(r)
  for(const e of before.events){
    a.equal(e.rule,'offline/2.2')
    versions.add(e.rule)
    e.rule='offline/2'
    events++
  }
  bind(id,before)
}
const translate=obj=>JSON.parse(JSON.stringify(obj,(_,value)=>map.get(value)??value))
for(const id of reviewIDs)bind(id,translate(current.vault[id]))
a.deepEqual([...map.values()].sort(),old.manifest.vaultKeys)
const normalized=translate(current.cases)
for(const [i,x] of normalized.rows.entries()){
  const row=current.cases.rows[i]
  a.deepEqual(old.cases.rows[i].id,row.id)
  covered.add(row.review);covered.add(row.trace)
  for(const [j,run] of x.runs.entries()){
    const now=row.runs[j]
    const original=old.cases.rows[i].runs[j]
    a.equal(now.name,original.name)
    a.equal(now.bytes,Buffer.byteLength(JSON.stringify(current.vault[now.id])))
    a.equal(original.bytes,Buffer.byteLength(JSON.stringify(old.vault[original.id])))
    a.equal(now.bytes-original.bytes,2*run.events)
    bytes+=now.bytes-original.bytes
    total++
    covered.add(now.id)
    run.bytes=original.bytes
  }
}
a.deepEqual(normalized,old.cases)
a.deepEqual([...covered].sort(),current.manifest.vaultKeys)
a.equal(current.reading,old.reading)
console.log(JSON.stringify({from:old.manifest.result,to:current.manifest.result,lock:current.manifest.lock,
  trials:normalized.rows.length,executions:total,changed,normalizedOnly:'offline/2.2 → offline/2 on event.rule; verified object digests and byte deltas',
  distinctTrajectories:map.size-reviewIDs.size,eventsInDistinct:events,distinctReviews:reviewIDs.size,extraBytes:bytes,
  allEvidenceMapped:map.size,allTrajectoriesEqual:true,allClaimsEqual:true,reading:current.reading,metrics:current.cases.summary.distinctBase},null,2))
