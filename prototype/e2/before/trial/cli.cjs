'use strict'
// Called by the bundled bootstrap from a newly verified tree. The trusted
// controller owns the logs. No caller-selected module, agent or API is used.
const mod=require('node:module')
const trusted=new Set(['node:crypto','node:assert/strict','node:util','node:fs','node:path','node:child_process'])
mod.registerHooks({resolve(id,ctx,next){
  if(mod.isBuiltin(id)&&!trusted.has(id))throw Error('offline')
  return next(id,ctx)
}})
globalThis.fetch=undefined
globalThis.WebSocket=undefined
const path=require('node:path')
const {verify,verifyTree}=require('../../../../tools/snapshot/recover.cjs')
const {plainDir,fileBytes}=require('./archive.cjs')
const {limits}=require('./limits.cjs')
const {must}=require('./data.cjs')
const {Trial}=require('./session.cjs')

function file(file,cap){
  return ()=>{
    const p=path.resolve(file)
    plainDir(path.dirname(p))
    return fileBytes(p,cap)
  }
}
function action(app,op,args){
  const [a,b,c]=args
  switch(op){
    case 'first-letter':return app.firstLetter(file(a,limits.letterBytes))
    case 'first-kernel':return app.firstKernel(file(a,limits.inputBytes))
    case 'early':return app.early(file(a,limits.descriptorBytes))
    case 'transcribe':return app.transcribe(a,b,file(c,limits.descriptorBytes))
    case 'compare':return app.compare(a,b,c)
    case 'clarify':return app.clarify(a,file(b,limits.letterBytes))
    case 'lock-world':return app.lockWorld(a)
    case 'second-letter':return app.secondLetter(a,file(b,limits.letterBytes))
    case 'criteria':return app.criteria(a,file(b,limits.rulesBytes))
    case 'lock-criteria':return app.lockCriteria(a)
    case 'run':return app.run(a)
    case 'replay':return app.replay(a,b)
    case 'close-run':return app.closeRun(a)
    case 'close-replay':return app.closeReplay(a,b)
    case 'score':{
      const {scorePin,report,details}=app.score(a,b,c)
      const {counts,gates,qualification,resources,firstDifference,transfer,kernelTransfer}=report
      return {scorePin,details,counts,gates,qualification,resources,firstDifference,transfer,kernelTransfer}
    }
    case 'status':return app.status()
    case 'author':return app.author(a,file(b,limits.letterBytes),file(c,limits.rulesBytes))
    default:throw Error('operation')
  }
}
function main(){
  const [folder,edition,name,base,op,...args]=process.argv.slice(2)
  const commands={'first-letter':1,'first-kernel':1,early:1,transcribe:3,compare:3,clarify:2,'lock-world':1,
    'second-letter':2,criteria:2,'lock-criteria':1,run:1,replay:2,score:3,status:0,author:3,
    'close-run':1,'close-replay':2,'self-test':0}
  must(Object.hasOwn(commands,op)&&commands[op]===args.length,'arguments')
  const root=path.resolve(__dirname,'../../../..')
  const parent=plainDir(path.resolve(root,'../../..'))
  must(!process.permission&&process.execArgv.length===1&&process.execArgv[0]==='--no-addons','recorder')
  must(path.dirname(root)===path.join(parent,'runs','snapshots')&&/^next-[0-9]+-[0-9a-f]{10}$/.test(path.basename(root)),'source-root')
  must(process.version===limits.runtime&&process.arch===limits.arch&&process.platform===limits.platform&&
    process.execPath.toLowerCase()===path.join(folder,'node.exe').toLowerCase(),'runtime')
  const mode=op==='self-test'?'public':'author'
  if(mode==='public')must(path.dirname(base)===path.join(parent,'runs','e23-public2')&&
    /^[0-9]+-[0-9a-f]{10}$/.test(path.basename(base)),'public-root')
  else must(name==='e23-2'&&base===path.join(parent,'submissions',name),'official-root')
  const guard=()=>{
    plainDir(base)
    const sealed=verify(folder,edition,name)
    verifyTree(root,sealed.manifest)
    return sealed.pin
  }
  guard()
  const config={base:plainDir(base),mode,edition,guard}
  const value=op==='self-test'?require('./pilot.cjs').pilot(config):action(new Trial(config),op,args)
  guard()
  console.log(JSON.stringify(value))
}
try{main()}catch(e){
  const reason=e?.code??e?.message
  console.error('Trial refused',typeof reason==='string'&&/^[a-zA-Z0-9_-]{1,60}$/.test(reason)?reason:'invalid')
  process.exitCode=1
}
