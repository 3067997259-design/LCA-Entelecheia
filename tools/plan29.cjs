'use strict'
// Generate the two file-capability lists from literal imports. Publication
// pins the resolved list and every byte, not a glob or local node_modules.
const fs=require('node:fs'),p=require('node:path').posix,a=require('node:assert/strict')
const base='prototype/e2/before/'
const {isolationMap}=require('../prototype/e2/before/trial/isolate.cjs')
function graph(starts){
  const files=new Set(),builtins=new Set()
  function visit(file){
    if(files.has(file))return
    a.match(file,/^(prototype\/e2|tools)\//)
    a.ok(!file.includes('..')&&fs.lstatSync(file).isFile(),file)
    files.add(file)
    if(file.endsWith('.json'))return
    const text=fs.readFileSync(file,'utf8')
    for(const [_,name] of text.matchAll(/(?<![.\w$])require\s*\(([^)]*)\)(?!\s*\{)/g)){
      if(file==='tools/letters.cjs'&&name==='recovery')continue
      a.match(name,/^'[^']+'$/,file)
      const path=name.slice(1,-1)
      if(path.startsWith('node:'))builtins.add(path)
      else{
        a.match(path,/^\.\.?\//,file)
        visit(p.normalize(p.join(p.dirname(file),path)))
      }
    }
  }
  for(const path of starts)visit(path)
  return {files:[...files].sort(),builtins:[...builtins].sort()}
}
function workers(){
  const map={format:'isolation/2'}
  for(const role of ['transcription','execution']){
    const entry=base+'trial/'+role+'-worker.cjs'
    const {files,builtins}=graph([entry])
    for(const builtin of builtins)a.ok(['node:crypto','node:fs','node:module','node:util','node:path','node:assert/strict'].includes(builtin),builtin)
    for(const name of files){
      if(name.startsWith(base+'trial/'))a.ok([entry,base+'trial/limits.cjs',base+'trial/child.cjs',base+'trial/data.cjs',base+'trial/input.cjs'].includes(name),name)
      a.doesNotMatch(name,/\/(?:content|growth|evidence|public|development|review|bench|host|library|reference)\//)
      if(role==='execution')a.doesNotMatch(name,/\/(?:source|capacity)\/|\/compile\.cjs$/)
      else a.doesNotMatch(name,/\/(?:life|pairs|policy)\/|\/(?:engine|execute|pilot)\.cjs$/)
    }
    map[role]=files
  }
  return isolationMap(map)
}
function save(file,value,write){
  const bytes=Buffer.from(JSON.stringify(value,null,2)+'\n')
  if(write&&!fs.existsSync(file))fs.writeFileSync(file,bytes,{flag:'wx'})
  a.ok(bytes.equals(fs.readFileSync(file)),file+' changed, review the dependency delta')
}
function specification(){
  const {limits,cost}=require('../prototype/e2/before/trial/limits.cjs')
  const physical=require('../prototype/e2/blind/limits.json')
  a.deepEqual(limits.seeds,physical.seeds)
  for(const k of ['inputBytes','outputBytes','elapsedSteps','events','opportunities','runtime','arch','platform','heapMiB','timeoutMs'])
    a.equal(limits[k],physical[k],k)
  const {caps}=require('../prototype/e2/before/life/shape.cjs')
  const size=keys=>Object.fromEntries(keys.map(k=>[k,physical[k]]))
  return {format:'freeze/2',protocol:'two letters and three locks; choose language or kernel once',
    base:'0e689548e934ee82ca163e2051d5ac8dedd7fc00',historical:'e23-1',
    scope:'anonymous short offline synthetic book; no LCA production, external calls or Atelier',
    dependencies:{runtime:'bundled node.exe',builtinsOnly:true,network:false,promptTemplates:[],models:[],
      classical:'local-utility/1',goals:'care/1',world:'offline/2.2',policy:'daily-2',ceiling:'L2',
      translation:'compile.cjs and the literal transcription import closure',observation:'review.cjs and trial/criteria.cjs'},
    limits,physical:size(['entities','links','cells','interventions','sourceBytes','events','elapsedSteps','opportunities']),
    personal:caps,candidates:{dimensions:16,declaredLevels:16,enumerateUpTo:4096,programs:12,
      order:'boundary-pairwise/1',method:'capacity/domains.cjs',draw:'existing expansion/1 per registered unit, once'},
    maximum:{language:cost(limits.maxPrograms,limits.maxVariants),kernel:cost(1,1,true)},
    input:'manual.md',protocolManual:'trial/README.md',separation:'worker-files.json',
    evaluation:{hardViolationAllowance:0,required:'all applicable mandatory checks pass',
      attempts:'one per program and seed; no retry; one independent cold replay only for complete traces',
      source:'no untraced terminal or unhandled claim; shared compiler and defaults disclosed',
      observation:'read-only full scan at endpoint; exact measures only at locked instants; predeclared comparisons',
      novelty:'exclude public material; unmatched signatures alone do not establish novelty',
      transfer:'requires unchanged edition, verified facts, scope, new net effect and independent author assessment',
      language:'requires independent transcription and faithfulness; reports semantic review and proposal sensitivity separately',
      author:'AfterRain only',literaryQuality:'unassessed',autonomy:'separate author review',
      exposed:'disclosed early questions become public practice only; no post-reveal changes to this edition'}}
}
function plan(){
  const {allowlist,sha,json}=require('./snapshot/recover.cjs')
  const map=workers()
  const controller=graph([base+'trial/cli.cjs','tools/letters.cjs'])
  const checks=graph([base+'public/pack.test.cjs'])
  const builtins=[...new Set([...controller.builtins,...checks.builtins])].sort()
  for(const k of builtins)a.ok(['node:crypto','node:fs','node:module','node:util','node:path','node:assert/strict','node:test','node:child_process'].includes(k))
  const notes=['manual.md','trial/README.md','trial/first-letter.md','public/hydro.txt','worker-files.json','frozen.json'].map(k=>base+k)
  const files=[...new Set([...map.transcription,...map.execution,...controller.files,...checks.files,...notes])].sort()
  const old=new Map(require('../evidence/e23/manifest.json').files.map(f=>[f.path,f.sha256]))
  const baseline={}
  for(const name of files){
    a.doesNotMatch(name,/\/(?:development|submissions?|runs|private|evidence|backups)\//)
    const b=fs.readFileSync(name)
    if(name.startsWith(base)||name==='tools/letters.cjs')continue
    a.equal(sha(b),old.get(name),name+' differs from e23-1')
    baseline[name]=sha(b)
  }
  const allow={version:'snapshot-allow/1',files}
  allowlist(json(allow),'tools/snapshot/e23-2.json')
  return {baseline,builtins,workerCounts:{transcription:map.transcription.length,execution:map.execution.length},notes,allow}
}
if(require.main===module){
  const mode=process.argv[2]??'--check'
  a.ok(['--workers','--allow','--check'].includes(mode))
  const map=workers()
  save(base+'worker-files.json',map,mode==='--workers')
  if(mode==='--workers')console.log(JSON.stringify(map,null,2))
  else{
    save(base+'frozen.json',specification(),mode==='--allow')
    const result=plan()
    save('tools/snapshot/e23-2.json',result.allow,mode==='--allow')
    console.log(JSON.stringify(result,null,2))
  }
}
module.exports={graph,workers,save,specification,plan}
