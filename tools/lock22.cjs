'use strict'
// Lock the public experiment before any policy can choose during the trials.
const fs=require('node:fs'),path=require('node:path')
const {execFileSync}=require('node:child_process')
const {createHash}=require('node:crypto'),assert=require('node:assert/strict')
const digest=b=>createHash('sha256').update(b).digest('hex')
const bytes=p=>digest(fs.readFileSync(p))
const filename=version=>{
  assert.match(version,/^open-[1-9][0-9]?$/)
  return 'evidence/e22/'+version+'/lock.json'
}
const paths=()=>{
  const files=['tools/lock22.cjs','tools/run22.cjs','prototype/e2/engine.cjs']
  for(const dir of ['kernel','policy','rules','growth','review']){
    const base='prototype/e2/'+dir
    for(const entry of fs.readdirSync(base,{recursive:true})){
      const p=base+'/'+entry.replaceAll('\\','/')
      if(fs.statSync(p).isFile()&&!p.endsWith('.test.cjs')&&!p.endsWith('/hand.cjs')&&!p.endsWith('/calibrate.cjs'))files.push(p)
    }
  }
  return files.sort()
}
function verify(file){
  const locked=JSON.parse(fs.readFileSync(file,'utf8'))
  assert.equal(locked.node,process.version)
  for(const [name,sha] of Object.entries(locked.files))assert.equal(bytes(name),sha,name)
  return locked
}
function inputs(){
  const {register}=require('../prototype/e2/growth/experiment.cjs')
  const {World}=require('../prototype/e2/engine.cjs')
  return register().map(({id,book,input,overlay})=>{
    const world=new World(book)
    assert.equal(world.head,0)
    return {id,input,overlay}
  })
}
function seal(version){
  const file=filename(version)
  assert.ok(!fs.existsSync(file),'already locked')
  const git=(...a)=>execFileSync('git',a,{windowsHide:true,maxBuffer:16e6})
  const revision=git('rev-parse','HEAD').toString().trim()
  const files={}
  for(const name of paths()){
    const working=bytes(name)
    assert.equal(working,digest(git('show',revision+':'+name)),name+' not committed')
    files[name]=working
  }
  const trials=inputs()
  const data={version,revision,node:process.version,sealedAt:new Date().toISOString(),files,trials,
    policy:'prototype/e2/policy/local.cjs',prompts:[],models:[],network:false,
    criterion:'prototype/e2/growth/protocol.md + preregistration.md',
    command:'node tools/run22.cjs '+version+' --run'}
  fs.mkdirSync(path.dirname(file),{recursive:true})
  fs.writeFileSync(file,JSON.stringify(data,null,2)+'\n',{flag:'wx'})
  verify(file)
  console.log({version,revision,trials:trials.length,digest:bytes(file)})
}
if(require.main===module)seal(process.argv[2])
module.exports={verify,filename,inputs,digest,bytes}
