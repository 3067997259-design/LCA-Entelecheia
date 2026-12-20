'use strict'
// Read only the published J1 receipt and peer manifest. Never invoke the host
// code or access its cache, logs, processes or books.
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict')
const {createHash}=require('node:crypto')
const {verify,verifyTree,restore,sha}=require('./snapshot/recover.cjs')
const root='D:/lca-entelecheia-host'
const json=v=>sha(Buffer.from(JSON.stringify(v)))
const commit='eaa16c8ba9e9ba99936cd620846ce5022cbfa842'
const sign='af88fb8a8bb1c8374c816d1f2730415ddf155f05ef79ba3182f053d43b2c2646'
const blocked=[
  {book:'spring',variant:'H01',subject:'writer'},
  {book:'spring',variant:'H01',subject:'q',peer:'t'},
  {book:'shop',variant:'lend',subject:'t',peer:'w'},
  {book:'shop',variant:'lend',subject:'q',peer:'other'},
  {book:'shop',variant:'unknown',subject:'q',peer:'t'}]
const spec=[]
for(const variant of ['H01','H05','unread'])for(const subject of ['q','t'])
  spec.push({book:'spring',variant,subject})
for(const variant of ['lend','refuse'])for(const peer of ['t','w'])
  spec.push({book:'shop',variant,subject:'q',peer})
// Host used sha(JSON.stringify(expected)). Property order does not affect
// object equality, but it affects the wire digest. Never reorder arrays or
// replace values. Require strict object equality before using the digest.
function hostOrder(v){
  const view=structuredClone(v)
  if(view.actions){
    view.actions=view.actions.map(x=>{
      if(x.status==='pending'||!(x.objects||x.status==='blocked'))return x
      const {round,action,result,status,...rest}=x
      return {round,action,result,status,...rest}
    })
    if(view.incoming){
      const {speaker,source,time,act,text,channel,...rest}=view.incoming
      view.incoming={speaker,source,time,act,text,channel,...rest}
    }
  }
  assert.deepEqual(view,v)
  return view
}
function inputs(s){
  const {C1,spring}=s
  const variants=Object.fromEntries(Object.entries(spring.variants).map(([k,v])=>[k,{at796:v.at796}]))
  return {C1:{actions:C1.actions,config:{frame:C1.config.frame,sill:C1.config.sill}},
    spring:{timeline:spring.timeline,variants}}
}
async function run(){
  const bytes=fs.readFileSync(path.join(root,'docs/handoff/host-j1.json'))
  const receipt=JSON.parse(bytes)
  const release=JSON.parse(fs.readFileSync(path.join(root,'src/main/developer/engine-release.json')))
  const pkg=verify(path.resolve('sealed/history/e13-fixed'),sign,'e13-fixed')
  for(const rev of [receipt.commit,pkg.manifest.commit,release.commit])assert.equal(rev,commit)
  assert.equal(receipt.contract,sha(pkg.files.get('contracts/v1/manifest.json')))
  const source=createHash('sha256')
  assert.deepEqual(release.files,[...new Set(release.files)].sort())
  for(const name of release.files)source.update(name+'\0').update(pkg.files.get(name)).update('\0')
  assert.equal(source.digest('hex'),receipt.source)
  assert.equal(release.digest,receipt.source)
  const input=json(inputs(JSON.parse(pkg.files.get('contracts/v1/synthetic.json'))))
  assert.equal(input,receipt.input)
  assert.equal(receipt.gate,'J1')
  assert.equal(receipt.writer,'legacy')
  assert.equal(receipt.kind,'ready')
  for(const k of ['retainedDraft','legacyCursorUnchanged','engineCursorUnchanged'])assert.equal(receipt[k],true)
  assert.equal(receipt.firstDifference,null)
  assert.deepEqual(receipt.pages.map(x=>x.reader),spec)
  const dir=restore(pkg,process.cwd(),'peer-'+Date.now())
  const fixed=require(path.join(dir,'prototype/e2/host/read.cjs'))
  const revision=require('../prototype/e2/host/read.cjs')
  let frames=0,bindingRefusals=0,pointRefusals=0
  const pages=[]
  for(let round=0;round<2;round++){
    for(const x of blocked){
      await assert.rejects(fixed.openRead(x),{message:'binding'})
      bindingRefusals++
    }
    for(const {reader,cursor,frames:points} of receipt.pages){
      const handle=await fixed.openRead(reader),current=await revision.openRead(reader)
      const stable=current.position()
      for(const key of ['now','next','head'])assert.equal(cursor[key],stable[key])
      assert.deepEqual(handle.position(),cursor)
      const spring=reader.book==='spring'
      assert.deepEqual(points.map(p=>p.at),spring?[780,790,792,794,796,800,805,810]:['C1','C2','C3','C4'])
      for(const at of spring?[791,811,'792']:['C0','C5',0]){
        assert.throws(()=>handle.read(at),{message:'unavailable'})
        assert.throws(()=>current.read(at),{message:'unavailable'})
        pointRefusals++
      }
      const hashes=[]
      for(const order of [points,points.toReversed()])for(const {at,digest} of order){
        assert.deepEqual(handle.position(),cursor)
        const actual=handle.read(at)
        assert.deepEqual(current.read(at),actual)
        assert.equal(json(hostOrder(actual)),digest,JSON.stringify([reader,at]))
        if(order===points)hashes.push({at,digest,direct:json(actual)})
        frames++
        assert.deepEqual(handle.position(),cursor)
        assert.deepEqual(current.position(),stable)
      }
      if(!round)pages.push({reader,cursor,hashes})
    }
  }
  for(const [key,v] of Object.entries({frames,bindingRefusals,pointRefusals,independentReaders:spec.length,boots:2}))
    assert.equal(receipt[key],v)
  verifyTree(dir,pkg.manifest)
  const result={gate:'J1',commit,peerReceipt:sha(bytes),contract:receipt.contract,input,source:receipt.source,
    files:release.files.length,hostWriterReported:receipt.writer,engineReads:frames,bindingRefusals,pointRefusals,
    unique:pages.flatMap(p=>p.hashes).length,keyOrderDiff:pages.flatMap(p=>p.hashes).filter(p=>p.digest!==p.direct).length,
    firstDifference:null,companionProjection:require('../prototype/e2/engine.cjs').VERSION,
    note:'Reconstructed in engine. Host Electron and legacy-state verification by host only. Companion views checked separately, no companion J1 claim.',
    pages}
  console.log(JSON.stringify(result,null,2))
}
if(require.main===module)run().catch(e=>{console.error(e);process.exitCode=1})
module.exports={hostOrder}
