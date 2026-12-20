'use strict'
// Repository-wide checks stay independent from the four-file delivery.
// No access to letters. Peer commands read only published synthetic receipts.
const fs=require('node:fs'),p=require('node:path'),a=require('node:assert/strict')
const {spawnSync}=require('node:child_process'),{createHash}=require('node:crypto')
const sha=data=>createHash('sha256').update(data).digest('hex')
const [mode,name,py,...extra]=process.argv.slice(2)
a.ok(['original','added','legacy','extension'].includes(mode))
a.match(name??'',/^[a-z0-9][a-z0-9-]{0,40}$/)
a.ok(!extra.length)
a.equal(mode==='legacy',!!py)
const root=p.resolve(__dirname,'..'),home=p.join(root,'runs/29-regression')
if(!fs.existsSync(home))fs.mkdirSync(home,{recursive:true})
a.equal(fs.realpathSync(home),home)
const dir=p.join(home,name)
fs.mkdirSync(dir)
const prefix='prototype/e2/before/'
const receipt={format:'repo-checks/2',mode,start:new Date().toISOString(),node:process.version,
  executable:sha(fs.readFileSync(process.execPath)),steps:[],externalCalls:0}
const save=(name,b)=>fs.writeFileSync(p.join(dir,name),b,{flag:'wx'})
const env={SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,TZ:'UTC',NO_COLOR:'1'}
for(const k of ['TEMP','TMP','COMSPEC','PATHEXT'])if(process.env[k])env[k]=process.env[k]
function run(key,cmd,options={}){
  const begin=performance.now(),entry={key,command:(options.python?'python':'node')+' '+cmd}
  receipt.steps.push(entry)
  console.log(key)
  const args=cmd.split(' ')
  // The frozen B lock also verifies the running Node executable itself.
  if(key.startsWith('B-')){
    args.splice(1,0,'--allow-fs-read='+process.execPath)
    entry.extraRead='running node binary for its recorded checksum'
  }
  const r=spawnSync(options.python?py:process.execPath,args,{cwd:root,env,
    timeout:900000,maxBuffer:32*1024**2,windowsHide:true})
  if(r.error)throw r.error
  const {stdout,stderr,status,signal}=r
  Object.assign(entry,{status,signal,ms:Math.round(performance.now()-begin),log:sha(stdout),bytes:stdout.length,
    diagnostics:stderr.length?sha(stderr):null})
  save(key+'.txt',stdout)
  if(stderr.length)save(key+'-stderr.txt',stderr)
  if(status!==0){
    console.error((stderr.length?stderr:stdout).toString().slice(-1200))
    throw Error(key+' failed')
  }
  if(options.equals){
    a.deepEqual(JSON.parse(stdout),JSON.parse(fs.readFileSync(p.join(root,options.equals))))
    entry.reconstructed=options.equals
  }
  if(options.tests){
    const s=stdout.toString()
    entry.tests={}
    for(const field of ['tests','pass','fail','cancelled','skipped','todo']){
      const m=new RegExp('^.*?\\b'+field+'\\s+(\\d+)\\s*$','m').exec(s)
      a.ok(m,'missing-'+field)
      entry.tests[field]=Number(m[1])
    }
    const t=entry.tests
    if(mode==='original')a.equal(t.tests,381)
    a.ok(t.tests>0&&t.pass===t.tests&&t.fail+t.cancelled+t.skipped+t.todo===0)
  }
  return stdout.toString()
}
const suiteOld='--test --test-isolation=none prototype/engine.test.cjs prototype/e1/e1.test.cjs prototype/e1/blind.test.cjs prototype/e1/handoff.test.cjs prototype/e1/bench.test.cjs prototype/e1/e12.test.cjs prototype/e13/*.test.cjs prototype/e13/desk/desk.test.cjs prototype/e2/reference/*.test.cjs prototype/e2/library/*.test.cjs prototype/e2/host/*.test.cjs prototype/e2/growth/*.test.cjs prototype/e2/review/*.test.cjs prototype/e13/isolation/*.test.cjs tools/snapshot/snapshot.test.cjs prototype/e13/reading/*.test.cjs prototype/e2/reader/*.test.cjs prototype/e2/blind/*.test.cjs prototype/e2/blind/measure/*.test.cjs prototype/e2/blind/validation/*.test.cjs'
const suiteNew='--test --test-isolation=none '+['source','public','pairs','life','trial'].map(n=>prefix+n+'/*.test.cjs').join(' ')
function legacy(){
  a.match(py,/python(?:3(?:\.\d+)?)?(?:\.exe)?$/i)
  run('python','-I -B -X utf8 --version',{python:true})
  run('fixed','tools/snapshot/history.cjs --verify')
  run('e13-current','tools/check13-current.cjs',{equals:'evidence/e13-revocation/recheck.json'})
  run('e21','tools/capture21.cjs --rehearse')
  run('e21-independent','-I -B -X utf8 prototype/e2/compare/diff.py',{python:true})
  run('contracts','-I -B -X utf8 tools/check-contract.py',{python:true})
  run('open-2','tools/run22.cjs open-2 --verify')
  run('cross','tools/compare22.cjs')
  run('ledger','tools/postaudit/verify-open.cjs --dir evidence/e22/open-2')
  run('strict','tools/strict22.cjs')
  run('reader','prototype/e2/reader/build.cjs --verify')
  run('paired','tools/postaudit/paired.cjs --verify evidence/e22/checks/paired.json')
  run('j0','tools/j0.cjs')
  for(const [key,cli] of [['j1','read'],['j2','write'],['j2-time','time'],['open-2','open']])
    run('peer-'+key,'tools/peer-'+cli+'.cjs',{equals:'docs/handoff/engine-'+key+'.json'})
  run('known','tools/known23.cjs')
  run('graph','tools/prepare23.cjs')
  run('previous-controls','tools/postaudit/check23.cjs')
  const old='de5a86536e22c94e98c56d7303082362ecd9bf85eda9806c2f3a41e0cf76f04c'
  run('baseline','tools/snapshot/final-check.cjs edition '+old)
  run('frozen','tools/afterrain.cjs verify')
  run('public-only','tools/afterrain.cjs self-test')
}
function extension(){
  run('source-closure','tools/plan29.cjs --check')
  run('published','tools/known29.cjs')
  const ro='--permission --allow-fs-read=. --max-old-space-size=192 '+prefix
  const dest='runs/29-core/rescan-'+name
  fs.mkdirSync(p.join(root,'runs/29-core'),{recursive:true})
  run('A',prefix+'public/audit-A.cjs '+dest)
  const src='evidence/e22-extension/A/v1/'
  const prior=JSON.parse(fs.readFileSync(p.join(root,src,'index.json')))
  const current=JSON.parse(fs.readFileSync(p.join(root,dest,'index.json')))
  a.deepEqual(current.hashes,prior.hashes)
  for(const file of Object.keys(prior.hashes))
    a.ok(fs.readFileSync(p.join(root,dest,file)).equals(fs.readFileSync(p.join(root,src,file))))
  for(const [entry,op] of [['lock','verify '],['campaign','verify '],['audit','']])
    run('B-'+entry,ro+'pairs/'+entry+'.cjs '+op+'v1')
  const ext='evidence/e22-extension/'
  run('C',ro+'public/study-C.cjs --verify '+ext+'C/v3')
  for(const [key,command,expected] of [
    ['cross-C','cross-check','C/review-3/cross'],
    ['perception','pair-audit','C/review-3/paired'],
    ['restrictions','interventions','C/permissions/interventions-after'],
    ['permissions','permissions','F/lineage/permissions'],
    ['authority','tone-audit','F/lineage/tone'],
    ['admission','admission-audit','C/admission/after'],
    ['known-variants','derivative-check','F/disclosures/after'],
    ['cuts','effects','F/effect/after'],
    ['fixed-origin','origins','F/effect/controls-after'],
    ['net-ledger','effect-ledger','F/effect/ledger']
  ])run(key,ro+'public/'+command+'.cjs',{equals:ext+expected+'.json'})
  run('C-versions','--permission --allow-fs-read=. tools/check-extension29.cjs',{equals:ext+'C/v3/revision.json'})
  const intake=require('./check-intake29.cjs')
  const checked=JSON.parse(run('receipt-history','--permission --allow-fs-read=. tools/check-intake29.cjs',
    {equals:ext+'A/authority/dispatch-verified.json'}))
  run('receipt-current','--permission --allow-fs-read=. tools/check-intake29.cjs chain',
    {equals:ext+'F/lineage/checked.json'})
  run('cross-round',prefix+'public/round-scope.cjs',{equals:ext+'F/lineage/after.json'})
  const base=p.join(root,'runs/29-trial')
  const before=new Set(fs.existsSync(base)?fs.readdirSync(base):[])
  const scan=JSON.parse(run('first-dispatch',prefix+'public/dispatch-audit.cjs'))
  const created=fs.readdirSync(base).filter(n=>n.startsWith('public-scope-')&&!before.has(n))
    .map(n=>p.join(base,n)).filter(d=>{
      const f=p.join(d,'1/source-001.json')
      return fs.existsSync(f)&&sha(fs.readFileSync(f))===scan.rows[0].head
    })
  a.equal(created.length,1)
  const fresh=intake.live(scan,created[0])
  a.deepEqual(fresh.content,checked.content)
  a.equal(fresh.whole,checked.whole)
  receipt.steps.at(-1).independent=fresh
  for(const file of ['paired-archive','paired-load'])run(file,ro+'public/'+file+'.cjs --verify')
  run('DE',ro+'life/review-de.cjs --verify')
}
try{
  if(mode==='legacy')legacy()
  else if(mode==='extension')extension()
  else run(mode,mode==='added'?suiteNew:suiteOld,{tests:true})
  receipt.completed=true
}catch(e){
  receipt.completed=false
  receipt.failed=receipt.steps.at(-1)?.key
  console.error(e.message.slice(0,800))
  process.exitCode=1
}finally{
  receipt.end=new Date().toISOString()
  save('receipt.json',JSON.stringify(receipt,null,2)+'\n')
  console.log({mode,steps:receipt.steps.length,completed:receipt.completed,tests:receipt.steps.at(-1)?.tests})
}
