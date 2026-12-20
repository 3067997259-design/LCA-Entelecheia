'use strict'
// Portable bootstrap. The short form takes its external pin from the published
// receipt. The long form works from an independent copy without a repository.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {createHash,randomBytes}=require('node:crypto')
const {spawnSync}=require('node:child_process')
const helper='99520b9eb04bc6ddfacec9fda7196c8e58022d4f105bd821a794cfb960eb5468'
const runtime='63c259c81e5d472b5f11c8d506070130cb04a1ecf84b80377a34ed6ec9048088'
const sha=b=>createHash('sha256').update(b).digest('hex')
const id=()=>Date.now()+'-'+randomBytes(5).toString('hex')
function locate(argv){
  if(argv[0]==='--package'){
    const [,folder,edition,op,...params]=argv
    return {folder:path.resolve(folder),edition,op,params,base:process.cwd()}
  }
  const base=path.resolve(__dirname,'..')
  const release=JSON.parse(fs.readFileSync(path.join(base,'evidence/e23/release.json')))
  assert.equal(release.state,'published','unpublished')
  assert.match(release.name,/^e23-[1-9][0-9]*$/)
  return {folder:path.join(base,'sealed/history',release.name),edition:release.manifestSha256,op:argv[0],params:argv.slice(1),base}
}
function freeze(folder,edition){
  assert.match(edition,/^[a-f0-9]{64}$/)
  const recovery=path.join(folder,'recover.cjs')
  assert.equal(sha(fs.readFileSync(recovery)),helper,'recovery pin')
  assert.equal(sha(fs.readFileSync(path.join(folder,'manifest.json'))),edition,'external pin')
  const kit=require(recovery)
  const bundle=kit.verify(folder,edition)
  assert.equal(bundle.manifest.recover.sha256,helper)
  assert.equal(bundle.manifest.node.file.sha256,runtime)
  assert.equal(bundle.manifest.node.version,'v24.14.0')
  assert.equal(bundle.manifest.node.arch,'x64')
  assert.equal(bundle.manifest.node.platform,'win32')
  assert.ok(bundle.files.get('tools/afterrain.cjs')?.equals(fs.readFileSync(__filename)),'bootstrap changed')
  const release=kit.describe(bundle)
  return {kit,release,bundle}
}
function invoke(argv){
  const {folder,edition,base,op,params}=locate(argv)
  const {kit,release,bundle}=freeze(folder,edition)
  const name=release.name
  if(op==='verify'){
    assert.equal(params.length,0)
    return {verified:release}
  }
  if(op==='restore'){
    assert.equal(params.length,1)
    return {verified:release,restored:kit.restore(bundle,base,params[0])}
  }
  const routes={intake:[0,1],clarify:[1],preview:[0],lock:[],first:[],audit:[],
    score:[],status:[],author:[1,2],'close-first':[],'close-audit':[],'self-test':[]}
  assert.ok(Object.hasOwn(routes,op),'unknown operation')
  const pilot=op==='self-test'
  if(!pilot)assert.match(name,/^e23-[1-9][0-9]*$/)
  const access=new Set()
  for(const index of routes[op]){
    if(op==='intake'&&index===1&&params.length===1)continue
    const full=path.resolve(params[index])
    const external=op==='preview'?full:path.dirname(full)
    const component=kit.plainDir(external)
    if(op!=='preview')kit.fileBytes(full,1024*1024)
    params[index]=full
    access.add(component)
  }
  // A fresh restored tree per operation. No package, Git or existing worktree
  // directory is within the controller's write grant.
  const dir=kit.restore(bundle,base,'e23-'+id())
  const home=pilot?kit.makeDir(kit.makeDir(kit.makeDir(base,'runs'),'e23-known'),id()):
    op==='intake'?kit.makeDir(kit.makeDir(base,'submissions'),name):
      kit.plainDir(path.join(base,'submissions',name))
  const root=path.join(dir,'prototype/e2/blind/cli.cjs')
  const flags=['--permission','--allow-child-process','--no-addons',
    ...[dir,folder,home,...access].map(x=>'--allow-fs-read='+x),'--allow-fs-write='+home]
  const child=spawnSync(path.join(folder,'node.exe'),[...flags,root,folder,edition,name,home,op,...params],{
    cwd:dir,env:{SystemRoot:process.env.SystemRoot,TZ:'UTC'},windowsHide:true,timeout:900000,
    maxBuffer:8*1024*1024,encoding:'utf8'})
  kit.verifyTree(dir,bundle.manifest)
  kit.verify(folder,edition,name)
  if(child.error)throw child.error
  if(child.status!==0||child.signal)throw Error(child.stderr.trim().slice(0,1200)||'incomplete operation, inspect status')
  if(child.stderr)process.stderr.write(child.stderr)
  return {verified:release,result:JSON.parse(child.stdout),verifiedAfter:true}
}
if(require.main===module){
  try{console.log(JSON.stringify(invoke(process.argv.slice(2)),null,2))}
  catch(e){console.error('HELDOUT REFUSED',e.message);process.exitCode=1}
}
module.exports={freeze,invoke}
