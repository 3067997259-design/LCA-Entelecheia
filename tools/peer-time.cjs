'use strict'
// The engine tick and the host lease in ms have independent upper bounds.
// Re-create the two observations from the hash-pinned version. No host code
// runs on this side. The host evidence itself is read only.
const a=require('node:assert/strict'),fs=require('node:fs'),p=require('node:path')
const {sha,verify,restore,verifyTree}=require('./snapshot/recover.cjs')
const root=p.resolve(__dirname,'..')
const input='D:/lca-entelecheia-host/docs/handoff/host-j2-time.json'
const prior=require('../docs/handoff/engine-j2.json')
const bytes=fs.readFileSync(input),report=JSON.parse(bytes)
const hash=x=>sha(Buffer.from(JSON.stringify(x)))
const packed=verify(p.join(root,'sealed/history/e13-fixed'),
  'af88fb8a8bb1c8374c816d1f2730415ddf155f05ef79ba3182f053d43b2c2646','e13-fixed')
a.equal(report.engine,packed.manifest.commit)
a.equal(report.engine,prior.commit)
a.equal(report.digest,prior.source)
a.equal(sha(packed.files.get('contracts/v1/manifest.json')),prior.contract)
const dir=restore(packed,root,'lease-time-'+Date.now())
const {TrialHost}=require(p.join(dir,'prototype/e13/host.cjs'))
const {openLoan,restoreLoan,sample}=require(p.join(dir,'prototype/e2/host/loan.cjs'))
const {grant,request}=sample(2),scope=grant.scope
function advance(next){
  // Preserve the key order used to encode the synthetic checkpoint as well
  // as matching the content. A ready process must stop the clock.
  const h=new TrialHost({scope,now:0,next,indexed:true,address:1,sources:[],observations:[],
    items:[{ref:'u1',owner:'k',revision:1,reply:'lend',licensedTo:null}],
    windows:[{ref:'w1',actor:'q',from:0,until:request.until,objects:['u1']}]})
  const binding={actor:'clock',scope,channel:'clock',audience:[],purpose:'settle'}
  const r={...binding,version:request.version,op:'advance',at:0,until:2,id:'at-2',
    expected:{cursor:0},body:{from:0,to:2,paused:false,continuity:'trusted'}}
  const g={...binding,display:false,materials:[]}
  const answer=h.issue(g,r)
  a.equal(answer.status,'ok')
  const state=h.snapshot()
  a.equal(state.now,next??2)
  a.deepEqual(h.issue(g,r),answer)
  a.deepEqual(h.snapshot(),state)
  return {h,data:answer.data,state}
}
function clock(){
  const {h,data:reached,state}=advance(null)
  const at=state.now,until=request.until
  const expired={...request,at}
  const denied=h.issue(grant,expired)
  a.deepEqual(denied,{version:request.version,op:'attempt',status:'rejected',code:'expired',data:null})
  a.deepEqual(h.issue(grant,request),denied)
  a.deepEqual(h.snapshot(),state)
  const cut=advance(1)
  a.deepEqual(cut.data.remaining,{from:1,to:2})
  const onBoundary=cut.h.issue(grant,{...request,at:cut.state.now})
  a.equal(onBoundary.code,'licensed')
  const w=openLoan({epoch:2}),before=w.checkpoint()
  const badTime=w.issue(grant,expired)
  a.deepEqual(badTime,denied)
  a.deepEqual(w.checkpoint(),before)
  return {reached,until,at,response:denied.code,before:hash(state),after:hash(h.snapshot()),
    due:cut.data,onBoundary:onBoundary.code,fixedDriver:{reason:badTime.code,unchanged:hash(before),advanced:false}}
}
const clockGate=clock()
a.deepEqual(clockGate,report.clockGate)
const order=(x,keys)=>Object.fromEntries(keys.split(' ').map(k=>[k,x[k]]))
function encode(n){
  const x=sample(n)
  const g=order(x.grant,'scope actor audience channel purpose materials display')
  const r=order(x.request,'version actor audience scope at id until op channel purpose expected body')
  r.body=order(r.body,'action window owner object')
  const pair={grant:g,request:r}
  a.deepEqual(pair,x)
  return pair
}
function submit(w,n,disconnect=false){
  const x=encode(n)
  return w.issue(x.grant,x.request,{disconnect})
}
function refuse(w,n){
  const x=w.checkpoint()
  a.equal(submit(w,n).code,'scope')
  a.deepEqual(w.checkpoint(),x)
}
const seen=new Set()
function verifyRow(row,i){
  const {at,until,allowedAt,staleRefusedAt,restartedAt,timeline,decision,sent,checks,controls}=row
  a.ok(Number.isSafeInteger(at)&&at>=0)
  a.deepEqual([until-at,allowedAt-until,staleRefusedAt-until,restartedAt-until],[120000,-1,0,1])
  a.equal(sent.length,i)
  a.equal(checks,i)
  a.deepEqual(controls,[i?'核对原号':'核对增量并交还'])
  const sequence=[...['paused','queued','mounted'].map(k=>[k,at]),
    ...(i?[['issued',allowedAt],['receipt',allowedAt]]:[]),
    ...['sealed','resumed',...(i?['verified']:[]),'sealed','returned'].map(k=>[k,restartedAt])]
  a.deepEqual(timeline.map(([,k,t])=>[k,t]),sequence)
  for(const id of [...timeline.map(x=>x[0]),decision]){
    a.match(id,/^[a-f0-9-]{36}$/)
    a.ok(!seen.has(id))
    seen.add(id)
  }
  let w=openLoan({epoch:2})
  refuse(w,1)
  if(i){
    a.deepEqual(sent[0],{id:timeline[3][0],operation:request.id,at:allowedAt,requestHash:hash(encode(2))})
    a.throws(()=>submit(w,2,true),/after-commit/)
  }
  const saved=w.freeze()
  refuse(w,2)
  w=restoreLoan(JSON.parse(JSON.stringify(saved)))
  refuse(w,2)
  const restored=w.checkpoint()
  a.deepEqual(restored.events,saved.events)
  a.equal(restored.epoch,3)
  a.equal(restored.history.length,i)
  if(i){
    a.deepEqual(restored.history[0],encode(3))
    a.equal(submit(w,3).code,'licensed')
    a.deepEqual(w.checkpoint(),restored)
  }
  const raw=w.freeze(),view=w.state()
  refuse(w,3)
  a.deepEqual(view,{permission:!!i,occupied:false,holder:null,owner:'k',decisions:i*2,windowUsed:!!i})
  a.deepEqual(view,row.restored)
  // The host stores the serialized checkpoint with a separate view and digest.
  const checkpoint=hash({epoch:raw.epoch,payload:JSON.stringify(raw),digest:hash(raw),view})
  a.equal(checkpoint,row.checkpoint)
  return {at,until,allowedAt,staleRefusedAt,restartedAt,phases:timeline.length,
    issued:sent.length,checks,controls,checkpoint,events:raw.events.length,view}
}
a.equal(report.host.length,2)
const rows=report.host.map(verifyRow)
verifyTree(dir,packed.manifest)
a.deepEqual(fs.readFileSync(input),bytes)
console.log(JSON.stringify({gate:'J2-time',commit:report.engine,source:report.digest,contract:prior.contract,
  hostReceipt:sha(bytes),clockGate,rows,firstDifference:null,
  scope:'Engine replay from host receipt. Host ms upper bound exclusive. TrialHost tick inclusive. No advancing clock on the fixed loan handle.'},null,2))
