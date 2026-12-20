'use strict'
// Called only in the restored tree with the bundled runtime. This controller
// can read intake data. The worker it spawns has a separate file allowlist.
const mod=require('node:module')
const builtin=new Set(['node:crypto','node:assert/strict','node:util','node:fs','node:path','node:child_process'])
mod.registerHooks({resolve(specifier,ctx,forward){
  if(mod.isBuiltin(specifier)&&!builtin.has(specifier))throw Error('offline')
  return forward(specifier,ctx)
}})
globalThis.fetch=undefined
globalThis.WebSocket=undefined
const path=require('node:path')
const {verify,verifyTree,plainDir,fileBytes}=require('../../../tools/snapshot/recover.cjs')
const {must}=require('./bytes.cjs')
const {limits}=require('./program.cjs')
const {Session}=require('./session.cjs')
const {prose,inspectParts}=require('./intake.cjs')
function main(){
  const [folder,edition,name,base,op,...args]=process.argv.slice(2)
  const root=path.resolve(__dirname,'../../..')
  const parent=plainDir(path.resolve(root,'../../..'))
  must(!process.permission&&process.execArgv.length===1&&process.execArgv[0]==='--no-addons','recorder')
  must(path.dirname(root)===path.join(parent,'runs','snapshots')&&/^e23-[0-9]+-[0-9a-f]{10}$/.test(path.basename(root)),'source-root')
  must(process.version===limits.runtime&&process.arch===limits.arch&&process.platform===limits.platform&&
    process.execPath.toLowerCase()===path.join(folder,'node.exe').toLowerCase(),'runtime')
  const allowed={intake:[1,2],clarify:[2],preview:[1],lock:[1],first:[1],audit:[2],
    score:[3],status:[0],author:[3],'close-first':[1],'close-audit':[2],'self-test':[0]}
  must(Object.hasOwn(allowed,op)&&allowed[op].includes(args.length),'arguments')
  const mode=op==='self-test'?'public':'author'
  must(mode==='public'||/^e23-[1-9][0-9]*$/.test(name),'not-released')
  if(mode==='public')must(path.dirname(base)===path.join(parent,'runs','e23-known')&&
    /^[0-9]+-[0-9a-f]{10}$/.test(path.basename(base)),'public-root')
  else must(base===path.join(parent,'submissions',name),'intake-root')
  const guard=()=>{
    plainDir(base)
    const checked=verify(folder,edition,name)
    verifyTree(root,checked.manifest)
    return checked.pin
  }
  guard()
  const app=new Session({edition,guard,base:plainDir(base),mode})
  function execute(){
    switch(op){
      case 'self-test':return require('./pilot.cjs').pilot(app)
      case 'intake':return app.intake(prose(args[0]),args.length>1?prose(args[1]):undefined)
      case 'clarify':return app.clarify(args[0],prose(args[1]))
      case 'preview':return app.preview(inspectParts(args[0]))
      case 'lock':return app.lock(args[0])
      case 'first':return app.first(args[0])
      case 'close-first':return app.close(args[0],'first')
      case 'close-audit':return app.close(args[0],'audit',args[1])
      case 'audit':return app.audit(...args)
      case 'score':{
        const {report,score}=app.score(...args)
        const {counts,cases,gates,transfer,awaitingAuthorReview,firstOutcomes,auditOutcomes}=report
        return {score,counts,cases,gates,firstOutcomes,auditOutcomes,transfer,awaitingAuthorReview,
          details:path.join(base,'score.json')}
      }
      case 'author':return app.author(args[0],prose(args[1]),fileBytes(args[2],limits.partBytes))
      case 'status':return app.status()
    }
  }
  const result=execute()
  guard()
  console.log(JSON.stringify(result))
}
try{main()}catch(e){console.error('Refused',e.code??String(e.message).slice(0,240));process.exitCode=1}
