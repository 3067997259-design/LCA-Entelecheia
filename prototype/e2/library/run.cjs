'use strict'
// Fixed experiments only. The archived W1 expected fields are first loaded
// by check.cjs after the new run has returned its own receipts.
const {spawnSync}=require('node:child_process')
const assert=require('node:assert/strict')
const {World}=require('../engine.cjs')
const {Pages,Desk,identity,lookup,physical,digest}=require('./projection.cjs')
const f=require('./fixture.json')

function open({swap=false,inattentive,branch}={}){
  const book=structuredClone(f.book)
  const entity=id=>book.entities.find(e=>e.id===id)
  if(branch)book.branch=branch
  if(inattentive)entity(inattentive).v.attention=false
  if(swap){
    const [a,b]=f.catalog.copies
    const shelf=id=>book.links.find(l=>l.kind==='on'&&l.from===id)
    const left=entity(a),right=entity(b)
    ;[left.label,right.label]=[right.label,left.label]
    const x=shelf(a),y=shelf(b)
    ;[x.to,y.to]=[y.to,x.to]
  }
  return new World(book)
}
const restore=w=>World.restore(JSON.parse(JSON.stringify(w.save())))
function attempt(w,step){
  const {at,actor,action,id}=f.agenda[step-1]
  assert.equal(w.now,at)
  const outcome=w.do(actor,structuredClone(action),id)
  assert.equal(outcome.status,'ok',id+': '+JSON.stringify(outcome))
  return outcome
}
function advanceVisit(w,end){
  const receipts=[]
  for(let at=w.now+1;at<=end;at++){
    w.advance(at)
    receipts.push(attempt(w,at))
  }
  return receipts
}
const states=w=>Object.fromEntries(f.catalog.copies.map(id=>[id,physical(w,id)]))
function byIdentity(){
  const w=open(),mirror=open({swap:true})
  const ref=id=>({scope:w.scope,id})
  const a=ref('copy-a'),b=ref('copy-b')
  return {before:states(w),after:states(mirror),compare:[
    identity(w,a,a),identity(w,a,b),identity(w,a,{label:'甲册'}),
    identity(w,a,{...a,scope:{...a.scope,branch:'other'}}),
    identity(w,a,{...a,scope:{...a.scope,book:'other'}})
  ]}
}
function negative(prefix,actor,action,id){
  const w=open()
  advanceVisit(w,prefix)
  w.advance(prefix+1)
  const before=states(w)
  const res=w.do(actor,action,id)
  return {before,after:states(w),status:res.status,code:res.code}
}
function delivery(){
  const w=open()
  const receipts=advanceVisit(w,3)
  w.advance(4)
  // A cold Node process receives just the serialized, committed prefix.
  // Its output is independently reloaded and the same original id is retried.
  const child=spawnSync(process.execPath,[__filename,'--resume'],{
    input:JSON.stringify(w.save()),encoding:'utf8',timeout:15000,maxBuffer:1024*1024
  })
  assert.ifError(child.error)
  assert.equal(child.status,0,child.stderr)
  const recovered=JSON.parse(child.stdout)
  receipts.push(recovered.receipt)
  const current=World.restore(recovered.saved)
  const before=structuredClone(current.save())
  const replayed=attempt(current,4)
  assert.deepEqual(current.save(),before)
  const observers=Object.fromEntries(f.catalog.roles.map(r=>[r,new Pages(current).personal(r,4).observations]))
  const receive={op:'receive',item:'copy-a'}
  return {
    states:[1,2,3,4].map(at=>physical(current,'copy-a',at)),
    second:[1,2,3,4].map(at=>physical(current,'copy-b',at)),
    afterReplay:physical(current,'copy-a'),observers,receipts,replayed,
    events:current.events(),
    rejections:{
      'premature-receive':negative(2,'t',receive,'early'),
      'wrong-item':negative(3,'t',{op:'receive',item:'copy-b'},'substitute'),
      'wrong-recipient':negative(3,'q',receive,'wrong'),
      'reused-id-params':negative(3,'t',receive,'visit-3')
    }
  }
}
function oldPage(){
  const w=open()
  advanceVisit(w,4)
  const p=new Pages(w),desk=new Desk(p)
  const original=p.packet(3,'public')
  desk.submit('original',original)
  advanceVisit(w,5)
  w.advance(6)
  const before=structuredClone(w.save())
  assert.deepEqual(p.packet(3,'public',{asOf:6}),original)
  p.correct('editor',f.correction)
  const amended=p.packet(3,'public',{asOf:6})
  desk.submit('new',amended)
  const resumed=Desk.restore(p,JSON.parse(JSON.stringify(desk.save())))
  const current=resumed.finish('new',amended.snapshot.id)
  const late=resumed.finish('original',original.snapshot.id)
  assert.deepEqual(w.save(),before)
  return {old:original.snapshot,today:physical(w,'copy-a'),other:physical(w,'copy-b'),
    corrected:amended.snapshot,originalAgain:p.packet(3,'public').snapshot,
    next:p.packet(4,'public',{asOf:6}).snapshot,current,late,orders:resumed.save()}
}
function incomplete(){
  const w=open()
  advanceVisit(w,4)
  const before=structuredClone(w.save())
  const hit={outcomes:[lookup(w,'unmapped'),lookup(w,'slot-1'),
    lookup(w,'slot-2',{sources:['copy-a']}),lookup(w,'slot-1',{indexed:1}),
    lookup(w,'slot-1',{indexed:4})],
    known:lookup(w,'slot-2'),before:lookup(w,'slot-1',{at:1})}
  assert.deepEqual(w.save(),before)
  return hit
}
function privacy(){
  const w=open()
  advanceVisit(w,4)
  const before=structuredClone(w.save())
  const variants=f.markerVariants.map(marker=>new Pages(w,marker))
  const cuts=[],snapshots=[]
  for(let at=1;at<=4;at++){
    const own=variants.map(p=>p.personal('q',at))
    const others=variants.map(p=>p.personal('t',at))
    for(const [i,v] of own.entries()){
      assert.equal(v.privateNote,f.markerVariants[i]??undefined)
      assert.deepEqual(v.observations,own[0].observations)
      assert.deepEqual(others[i],others[0])
    }
    const surfaces={}
    for(const who of [...f.catalog.roles,'public']){
      const packets=variants.map(p=>p.packet(at,who))
      for(const bundle of packets)assert.deepEqual(bundle,packets[0])
      snapshots.push(packets[0].snapshot)
      surfaces[who]=Object.fromEntries(Object.keys(packets[0]).map(k=>[k,packets.map(p=>digest(p[k]))]))
    }
    cuts.push({at,ownerHasNote:own.map(x=>Object.hasOwn(x,'privateNote')),
      recipientHashes:others.map(digest),surfaces})
  }
  variants[0].withdrawNote()
  assert.deepEqual(variants[0].personal('q',4),variants[1].personal('q',4))
  assert.deepEqual(w.save(),before)
  return {cuts,snapshots}
}
function visual(mode){
  let w=open(),pages=new Pages(w),desk=new Desk(pages)
  const history=[]
  function step(at){
    advanceVisit(w,at)
    history.push({at,objects:states(w),seen:f.catalog.roles.map(r=>pages.personal(r,at))})
  }
  step(1)
  const packet=pages.packet(1,'t')
  if(mode!=='off')desk.submit('original',packet)
  if(mode==='now')desk.finish('original',packet.snapshot.id)
  step(2)
  step(3)
  if(mode==='late'){
    w=restore(w)
    pages=new Pages(w)
    desk=Desk.restore(pages,JSON.parse(JSON.stringify(desk.save())))
  }
  step(4)
  if(mode==='late')desk.finish('original',packet.snapshot.id)
  return {world:w.events(),states:history,orders:desk.save()}
}
function run(){
  const {cuts,snapshots}=privacy()
  return {format:'library-replay/1',externalCalls:0,clock:f.calendar,
    cases:{E01:byIdentity(),E02:delivery(),E03:oldPage(),E05:incomplete(),E06:{cuts},
      E09:Object.fromEntries(f.deliveryModes.map(k=>[k,visual(k)]))},snapshots}
}
module.exports={open,advanceVisit,attempt,restore,run}
if(require.main===module){
  if(process.argv[2]==='--resume'){
    const w=World.restore(JSON.parse(require('node:fs').readFileSync(0,'utf8')))
    const receipt=attempt(w,4)
    process.stdout.write(JSON.stringify({receipt,saved:w.save()}))
  }else{
    const report=run()
    const comparisons=require('./check.cjs').audit(report)
    process.stdout.write(JSON.stringify({report,comparisons})+'\n')
    if(comparisons.some(x=>!x.match))process.exitCode=1
  }
}
