'use strict'
// Only synthetic, published host handoff receipts are read. No host import,
// daily book or access to any running process. Restore the engine the host used.
const path=require('node:path'),fs=require('node:fs'),a=require('node:assert/strict')
const {verify,restore,verifyTree,sha}=require('./snapshot/recover.cjs')
const root=path.resolve(__dirname,'..')
const read=name=>fs.readFileSync('D:/lca-entelecheia-host/docs/handoff/host-'+name+'.json')
const wireBytes=read('j1-wire'),writeBytes=read('j2')
const wire=JSON.parse(wireBytes),host=JSON.parse(writeBytes),previous=require('../docs/handoff/engine-j1.json')
const pin='af88fb8a8bb1c8374c816d1f2730415ddf155f05ef79ba3182f053d43b2c2646'
const pkg=verify(path.join(root,'sealed/history/e13-fixed'),pin,'e13-fixed')
const hash=x=>sha(Buffer.from(JSON.stringify(x)))
const commit=pkg.manifest.commit
a.equal(commit,'eaa16c8ba9e9ba99936cd620846ce5022cbfa842')
for(const v of [host.commit,wire.commit,previous.commit])a.equal(v,commit)
a.equal(wire.gate,'J1')
a.equal(wire.firstDifference,null)
for(const k of ['contract','source','input','bindingRefusals','pointRefusals'])a.deepEqual(wire[k],previous[k],k)
a.equal(wire.contract,sha(pkg.files.get('contracts/v1/manifest.json')))
a.equal(wire.pages.length,previous.pages.length)
a.ok(wire.engineCursorUnchanged && wire.legacyCursorUnchanged)
a.equal(wire.writer,'legacy')
let same=0,order=0
for(const [i,page] of wire.pages.entries()){
  const original=previous.pages[i]
  a.deepEqual(page.reader,original.reader)
  a.deepEqual(page.cursor,original.cursor)
  a.deepEqual(page.after,original.cursor)
  a.equal(page.frames.length,original.hashes.length)
  for(const [j,frame] of page.frames.entries()){
    const {at,digest,direct}=original.hashes[j]
    a.deepEqual(frame,{at,digest,engineDigest:direct,...(page.reader.book==='spring'?{options:0}:{verbs:9})})
    if(direct===digest)same++
    else order++
  }
}
a.deepEqual([same,order],[48,16])
a.equal(host.gate,'J2')
a.equal(host.domain,'isolated shop/stand')
a.equal(host.digest,previous.source)
a.equal(host.version,'1.0.0')
const dir=restore(pkg,root,'loan-'+Date.now())
const {openLoan,restoreLoan,sample,overload}=require(path.join(dir,'prototype/e2/host/loan.cjs'))
// The host wire.ts schema emits insertion order. Only reorder keys after
// verifying the complete meaning against the published engine sample.
function ordered(obj,keys){return Object.fromEntries(keys.split(' ').map(k=>[k,obj[k]]))}
function pair(epoch) {
  const x=sample(epoch)
  const grant=ordered(x.grant,'scope actor audience channel purpose materials display')
  const request=ordered(x.request,'version actor audience scope at id until op channel purpose expected body')
  request.body=ordered(request.body,'action window owner object')
  a.deepEqual({grant,request},x)
  return {grant,request}
}
function issue(w,epoch,disconnect=false){
  const {grant,request}=pair(epoch)
  return w.issue(grant,request,{disconnect})
}
function blocked(w,epoch){
  const before=w.checkpoint()
  a.equal(issue(w,epoch).code,'scope')
  a.deepEqual(w.checkpoint(),before)
}
const phases=(name,crash)=>{
  const start=['paused','queued'],end=['sealed','returned']
  if(name==='offline')return [...start,'isolated']
  start.push('mounted')
  if(name==='before')return [...start,...end]
  start.push('issued','receipt')
  if(name==='disconnect')start.push(crash?'recovered':'sealed','resumed')
  if(name!=='stale')start.push('verified')
  return [...start,'read-start','read-end',...end]
}
const digestEvents=w=>w.checkpoint().events.map(e=>({ref:e.id??e.seq??null,digest:hash(e)}))
function check(row) {
  const {fixture:name,crash,trail,actions}=row,detached=name==='disconnect'
  const live=!['offline','before'].includes(name)
  a.deepEqual(trail.map(t=>t.kind),phases(name,crash))
  a.equal(trail[0].epoch,1)
  a.equal(row.speakerRequests,live?3:1)
  a.equal(row.speakerTools,0)
  a.equal(row.otherBookUnchanged,true)
  a.equal(row.issued,Number(live))
  a.deepEqual(actions.map(x=>x.kind),live?['open','reserve','respond','decide']:[])
  a.equal(new Set([...trail,...actions].map(x=>x.id)).size,trail.length+actions.length)
  const outcome=name==='stale'?'precondition':name==='refuse'?'refused':'licensed'
  a.equal(row.follow,live?outcome:undefined)
  let w,issued,epoch=2,checks=0,seen=false
  const snapshots=[]
  for(const e of trail) {
    switch(e.kind){
      case 'mounted':
        a.equal(e.oldWriterBlocked,true)
        a.equal(e.staleEpochBlocked,true)
        w=openLoan({epoch,reply:name==='refuse'?'refuse':'lend',revision:name==='stale'?2:1})
        blocked(w,1)
        if(name==='lend')a.deepEqual(e.overload,overload())
        break
      case 'issued':
        a.equal(e.epoch,epoch)
        a.equal(actions.at(-1).result,'requested')
        a.equal(e.decision,actions.at(-1).id)
        issued=e.id
        break
      case 'receipt':
        a.equal(e.issued,issued)
        if(detached)a.throws(()=>issue(w,epoch,true),/after-commit/)
        else a.equal(issue(w,epoch).code,outcome)
        a.equal(e.outcome,detached?'unknown':outcome)
        seen=true
        break
      case 'sealed':case 'recovered':
        w.freeze()
        blocked(w,epoch)
        break
      case 'resumed':{
        const before=w.checkpoint()
        w=restoreLoan(JSON.parse(JSON.stringify(before)))
        blocked(w,epoch)
        a.equal(e.staleEpochBlocked,true)
        a.deepEqual(w.checkpoint().events,before.events)
        epoch++
        break
      }
      case 'verified':{
        a.equal(e.issued,issued)
        const before=w.checkpoint()
        a.equal(before.history.length,1)
        a.equal(issue(w,epoch).code,outcome)
        a.equal(e.outcome,outcome)
        a.deepEqual(w.checkpoint(),before)
        break
      }
      case 'read-start':a.equal(e.issued,issued);break
      case 'returned':a.equal(e.epoch,epoch+1);blocked(w,epoch);break
    }
    if(!['mounted','receipt','verified','sealed','recovered','resumed','returned'].includes(e.kind)){
      a.deepEqual(e.engineFacts,[])
      a.equal(e.digest,undefined)
      continue
    }
    const committed=seen&&name!=='stale'
    a.deepEqual(w.state(),{permission:committed&&outcome==='licensed',occupied:false,holder:null,owner:'k',
      decisions:committed?2:0,windowUsed:committed})
    a.deepEqual(e.view,w.state())
    a.deepEqual(e.engineFacts,digestEvents(w))
    a.equal(e.occupiedEpoch,epoch)
    a.equal(e.digest,hash(w.checkpoint()),name+' '+e.kind)
    checks+=e.engineFacts.length
    snapshots.push({phase:e.kind,epoch,digest:e.digest})
  }
  return {fixture:name,crash,issued:row.issued,follow:row.follow??null,checks,snapshots,
    final:w?{events:digestEvents(w),view:w.state()}:null}
}
a.deepEqual(host.results.map(x=>[x.fixture,x.crash]),[...['before','lend','refuse','stale','disconnect','offline']
  .map(n=>[n,false]),['disconnect',true]])
const results=host.results.map(check)
verifyTree(dir,pkg.manifest)
a.deepEqual(read('j1-wire'),wireBytes)
a.deepEqual(read('j2'),writeBytes)
console.log(JSON.stringify({gate:'J2',commit,source:previous.source,contract:wire.contract,
  j1Wire:{receipt:sha(wireBytes),same,order,matched:same+order},j2Receipt:sha(writeBytes),
  version:host.version,domain:host.domain,issued:results.reduce((s,r)=>s+r.issued,0),
  checkpoints:results.reduce((s,r)=>s+r.snapshots.length,0),eventHashes:results.reduce((s,r)=>s+r.checks,0),
  firstDifference:null,results,
  limitation:'Local replay from published synthetic receipt. Host exclusivity, Electron, DSH and crash are host observations.'},null,2))
