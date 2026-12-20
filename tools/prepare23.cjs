'use strict'
// Compute an exact, sorted file list from literal imports. The launcher's
// external recovery helper is checked separately. No dynamic plugin loading.
const fs=require('node:fs'),path=require('node:path').posix,a=require('node:assert/strict')
const {dependencies}=require('../prototype/e2/blind/launch.cjs')
const {allowlist,sha,json}=require('./snapshot/recover.cjs')
const base='prototype/e2/blind/'
const allowed=['assert/strict','crypto','fs','child_process','util','module','path','test']
function graph(start){
  const visited=new Set(),builtins=new Set()
  function visit(file){
    if(visited.has(file))return
    visited.add(file)
    const s=fs.readFileSync(file,'utf8')
    if(file.endsWith('.json'))return
    const calls=[...s.matchAll(/(?<![.\w$])require\(([^)]*)\)(?!\s*\{)/g)].map(m=>m[1])
    for(const v of calls){
      if(v==='recovery'&&file==='tools/afterrain.cjs')continue
      if(v==='process.argv[1]'&&file===base+'session.test.cjs'){
        a.ok(s.includes("require.resolve('./session.cjs')"))
        visit(base+'session.cjs')
        continue
      }
      a.match(v,/^'[^']+'$/)
      const dep=v.slice(1,-1)
      if(dep.startsWith('node:')){
        a.ok(allowed.includes(dep.slice(5)),dep)
        builtins.add(dep)
      }else{
        a.match(dep,/^\.\.?\//)
        const next=path.normalize(path.join(path.dirname(file),dep))
        a.ok(!next.startsWith('../')&&!next.startsWith('/'))
        visit(next)
      }
    }
  }
  for(const p of start)visit(p)
  return {files:[...visited].sort(),builtins:[...builtins].sort()}
}
function plan(){
  const worker=graph([base+'worker.cjs'])
  a.deepEqual(worker.files,[...dependencies].sort())
  a.deepEqual(worker.builtins,['node:crypto','node:fs','node:module','node:util'])
  const controller=graph([base+'cli.cjs','tools/afterrain.cjs'])
  const tests=fs.readdirSync(base).filter(x=>x.endsWith('.test.cjs')).map(f=>base+f)
  const check=graph(tests)
  const notes=['protocol.md','measure/boundary.md','submit.md','capabilities.md','manual.md'].map(k=>base+k)
  const files=[...new Set([...worker.files,...controller.files,...check.files,...notes])].sort()
  const lock=require('../evidence/e22/open-2/lock.json')
  const verified=[]
  for(const name of files){
    const bytes=fs.readFileSync(name)
    if(name.startsWith('prototype/e2/')&&!name.startsWith(base)&&!name.startsWith('prototype/e2/content/')){
      a.equal(sha(bytes),lock.files[name],name+' diverged from public regression')
      verified.push(name)
    }
  }
  const version='snapshot-allow/1'
  allowlist(json({version,files}),'tools/snapshot/e23.json')
  return {worker,controller,check,verified,notes,allow:{version,files}}
}
if(require.main===module){
  const result=plan(),file='tools/snapshot/e23.json'
  if(process.argv[2]==='--write')fs.writeFileSync(file,json(result.allow),{flag:'wx'})
  a.ok(fs.readFileSync(file).equals(json(result.allow)))
  console.log(JSON.stringify(result,null,2))
}
module.exports={graph,plan}
