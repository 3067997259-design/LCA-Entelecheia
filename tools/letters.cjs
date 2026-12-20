'use strict'
// Offline bootstrap for the second edition. Verification precedes reading
// either letter. Only the verified controller may request a source file,
// and only after its stage and prior receipt have been validated.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {createHash,randomBytes}=require('node:crypto')
const {spawnSync}=require('node:child_process')
const helper='99520b9eb04bc6ddfacec9fda7196c8e58022d4f105bd821a794cfb960eb5468'
const runtime='63c259c81e5d472b5f11c8d506070130cb04a1ecf84b80377a34ed6ec9048088'
const sha=b=>createHash('sha256').update(b).digest('hex')
const fresh=()=>Date.now()+'-'+randomBytes(5).toString('hex')
const routes={
  verify:[],restore:['target'],'self-test':[],status:[],
  'first-letter':['file'],'first-kernel':['file'],early:['file'],transcribe:['pin','lane','file'],
  compare:['pin','pin','pin'],clarify:['pin','file'],'lock-world':['pin'],'second-letter':['pin','file'],
  criteria:['pin','file'],'lock-criteria':['pin'],run:['pin'],replay:['pin','pin'],
  'close-run':['pin'],'close-replay':['pin','pin'],score:['pin','pin','pin'],author:['pin','file','file']
}
const isPin=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
function locate(argv){
  if(argv[0]==='--package'){
    const [,folder,edition,op,...params]=argv
    return {folder:path.resolve(folder),edition,op,params,base:process.cwd()}
  }
  const base=path.resolve(__dirname,'..')
  const receipt=path.join(base,'evidence/e23-2/release.json')
  assert.ok(fs.existsSync(receipt),'unpublished')
  const release=JSON.parse(fs.readFileSync(receipt))
  assert.equal(release.state,'published','unpublished')
  assert.equal(release.name,'e23-2','edition')
  return {folder:path.join(base,'sealed/history',release.name),edition:release.manifestSha256,op:argv[0],params:argv.slice(1),base}
}
function freeze(folder,edition){
  assert.ok(isPin(edition),'pin')
  const recovery=path.join(folder,'recover.cjs')
  assert.equal(sha(fs.readFileSync(recovery)),helper,'recovery pin')
  assert.equal(sha(fs.readFileSync(path.join(folder,'manifest.json'))),edition,'external pin')
  const kit=require(recovery)
  const bundle=kit.verify(folder,edition)
  assert.match(bundle.manifest.name,/^e23-(?:2|pre2\.[1-9][0-9]*)$/,'edition')
  assert.equal(bundle.manifest.allow,'tools/snapshot/e23-2.json')
  assert.equal(bundle.manifest.recover.sha256,helper)
  assert.equal(bundle.manifest.node.file.sha256,runtime)
  assert.equal(bundle.manifest.node.version,'v24.14.0')
  assert.equal(bundle.manifest.node.arch,'x64')
  assert.equal(bundle.manifest.node.platform,'win32')
  assert.ok(bundle.files.get('tools/letters.cjs')?.equals(fs.readFileSync(__filename)),'bootstrap changed')
  assert.ok(bundle.files.get('tools/snapshot/recover.cjs')?.equals(fs.readFileSync(recovery)),'source helper changed')
  return {kit,release:kit.describe(bundle),bundle}
}
function parameters(op,params){
  assert.ok(Object.hasOwn(routes,op)&&routes[op].length===params.length,'arguments')
  return params.map((value,i)=>{
    const type=routes[op][i]
    assert.ok(typeof value==='string'&&value.length>0,'arguments')
    if(type==='file')return path.resolve(value)
    if(type==='pin')assert.ok(isPin(value),'previous receipt')
    if(type==='lane')assert.ok(['A','B'].includes(value),'lane')
    return value
  })
}
function invoke(argv){
  const {folder,edition,base,op,params}=locate(argv)
  const args=parameters(op,params)
  const {kit,release,bundle}=freeze(folder,edition)
  const name=release.name
  if(op==='verify')return {verified:release}
  if(op==='restore')return {verified:release,restored:kit.restore(bundle,base,args[0])}
  const publicTest=op==='self-test'
  assert.ok(publicTest||name==='e23-2','draft-public-only')
  const inbox=path.join(base,'submissions',name)
  if(op==='status'&&!fs.existsSync(inbox))
    return {verified:release,result:{edition,state:'awaiting-first-letter',authorRootCreated:false}}
  const dir=kit.restore(bundle,base,'next-'+fresh())
  const home=publicTest?kit.makeDir(kit.makeDir(kit.makeDir(base,'runs'),'e23-public2'),fresh()):
    ['first-letter','first-kernel','early'].includes(op)?kit.makeDir(kit.makeDir(base,'submissions'),name):kit.plainDir(inbox)
  const main=path.join(dir,'prototype/e2/before/trial/cli.cjs')
  const child=spawnSync(path.join(folder,'node.exe'),['--no-addons',main,folder,edition,name,home,op,...args],{
    cwd:dir,env:{SystemRoot:process.env.SystemRoot,TZ:'UTC'},windowsHide:true,timeout:1800000,
    maxBuffer:32*1024*1024,encoding:'utf8'})
  kit.verifyTree(dir,bundle.manifest)
  kit.verify(folder,edition,name)
  if(child.error)throw child.error
  if(child.status!==0||child.signal)throw Error(child.stderr.trim().slice(0,160)||'incomplete operation, inspect status')
  assert.equal(child.stderr,'','controller diagnostics')
  return {verified:release,result:JSON.parse(child.stdout),verifiedAfter:true}
}
if(require.main===module){
  try{console.log(JSON.stringify(invoke(process.argv.slice(2)),null,2))}
  catch(e){console.error('TRIAL REFUSED',e.message.slice(0,180));process.exitCode=1}
}
module.exports={freeze,invoke,parameters}
