'use strict'
// Recreate public historical batches without a checkout. Files come from
// exact Git blobs at the recorded commits, never from the current worktree.
const fs=require('node:fs'),p=require('node:path'),a=require('node:assert/strict')
const {spawnSync}=require('node:child_process'),{createHash}=require('node:crypto')
const sha=(b,alg='sha256')=>createHash(alg).update(b).digest('hex')
const versions={
  A:'d395cbbda087edf99786c7501542da3cbcdb1e59',
  B:'264d109604dc01a9472ced0bda351780ff3b1965',
  C:'8a88fa70a0cd12bf82975dc71bff4c73f307e8f1',
  D:'27fcb5302fdbb9b752088c8c1258df6f84b1b7c1',
  E:'93c09c777540f7342b3654b9e0a5fbecc49135dd'
}
const [name,batches='ACDEB',...rest]=process.argv.slice(2)
a.match(name??'',/^[a-z][a-z0-9-]{0,39}$/)
a.match(batches,/^[ABCDE]{1,5}$/)
a.equal(new Set(batches).size,batches.length)
a.equal(rest.length,0)
const root=p.resolve(__dirname,'..'),destination=p.join(root,'runs','recovery-29','batches-'+name)
function folder(dir){
  if(!fs.existsSync(dir))fs.mkdirSync(dir)
  const stat=fs.lstatSync(dir)
  a.ok(stat.isDirectory()&&!stat.isSymbolicLink())
  a.equal(fs.realpathSync(dir),dir)
  return dir
}
folder(p.join(root,'runs'))
folder(p.dirname(destination))
fs.mkdirSync(destination)
const path='prototype/e2/before/',evidence='evidence/e22-extension/'
const env={SystemRoot:process.env.SystemRoot,TZ:'UTC'}
const read=(d,k)=>fs.readFileSync(p.join(d,k))
const save=(d,k,data)=>fs.writeFileSync(p.join(d,k),data,{flag:'wx'})
const json=x=>JSON.stringify(x,null,2)+'\n'
const base={format:'historical-batches/1',node:{version:process.version,sha256:sha(fs.readFileSync(process.execPath))},
  callsToModels:0,batches:{}}
function git(args,input){
  const r=spawnSync('git',['--no-replace-objects',...args],{cwd:root,input,maxBuffer:64*1024**2,windowsHide:true})
  if(r.error)throw r.error
  a.equal(r.status,0,r.stderr.toString())
  return r.stdout
}
function extract(batch,commit,dir){
  const allow=['prototype/e2','docs/29-before-blind-trial.md',evidence+batch]
  if(batch==='E')allow.push(evidence+'B/calibration/shared-v1.json')
  if(batch==='D')allow.push('prototype/e1','prototype/e13/people')
  if(batch==='C'||batch==='B')allow.push(evidence+'A/v1/hydro.json')
  if(batch==='B')allow.push('evidence/e22/open-2/cases.json','evidence/e22/open-2/evidence.json.gz')
  const tree=git(['ls-tree','-r','-z',commit,'--',...allow]).toString().split('\0').filter(Boolean).map(x=>{
    const [,id,file]=/^100(?:644|755) blob ([0-9a-f]{40})\t([^\0\t]+)$/u.exec(x)
    a.ok(allow.some(f=>file===f||file.startsWith(f+'/')))
    a.ok(!file.split('/').some(k=>!k||/^\./.test(k)||/[:\\]/.test(k)))
    a.ok(p.resolve(dir,file).startsWith(dir+p.sep))
    return {file,id}
  })
  a.ok(tree.length)
  const pack=git(['cat-file','--batch'],Buffer.from(tree.map(t=>t.id+'\n').join('')))
  let bytes=0,cursor=0
  for(const {file,id} of tree){
    const end=pack.indexOf(10,cursor)
    a.ok(end>cursor)
    const [oid,kind,amount]=pack.toString('ascii',cursor,end).split(' ')
    a.equal(id,oid)
    a.equal(kind,'blob')
    const body=pack.subarray(end+1,end+1+Number(amount))
    a.equal(sha(Buffer.concat([Buffer.from('blob '+amount+'\0'),body]),'sha1'),id)
    cursor=end+body.length+2
    a.equal(pack[cursor-1],10)
    fs.mkdirSync(p.dirname(p.join(dir,file)),{recursive:true})
    save(dir,file,body)
    a.ok(body.equals(read(dir,file)))
    bytes+=body.length
  }
  a.equal(cursor,pack.length)
  return {commit,files:tree.length,bytes,tree:sha(json(tree)),calls:[]}
}
function run(batch){
  const dir=p.join(destination,batch)
  fs.mkdirSync(dir)
  const out=base.batches[batch]=extract(batch,versions[batch],dir)
  function invoke(args){
    const start=performance.now()
    const options=['--permission','--allow-fs-read=.','--max-old-space-size=192']
    if(batch==='A')options.push('--allow-fs-write=runs/29-core')
    if(batch==='B')options.push('--allow-fs-read='+process.execPath,'--allow-child-process')
    const r=spawnSync(process.execPath,[...options,...args],{
      cwd:dir,env,windowsHide:true,maxBuffer:8*1024**2,timeout:600000
    })
    if(r.error)throw r.error
    const row={args,code:r.status,elapsedMs:Math.round(performance.now()-start),
      stdout:sha(r.stdout),stderr:sha(r.stderr)}
    out.calls.push(row)
    for(const k of ['stdout','stderr'])save(destination,batch+'-'+out.calls.length+'-'+k+'.txt',r[k])
    if(r.status!==0)throw Error(batch+' '+r.stderr.toString().slice(0,1000))
    return r.stdout
  }
  if(batch==='A'){
    const target='runs/29-core/probe',orig=evidence+'A/v1/'
    fs.mkdirSync(p.join(dir,'runs/29-core'),{recursive:true})
    invoke([path+'public/audit-A.cjs',target])
    const ref=JSON.parse(read(dir,orig+'index.json')),next=JSON.parse(read(dir,target+'/index.json'))
    a.deepEqual(ref.hashes,next.hashes)
    for(const [file,hash] of Object.entries(ref.hashes)){
      a.equal(sha(read(dir,orig+file)),hash)
      a.ok(read(dir,orig+file).equals(read(dir,target+'/'+file)))
    }
    a.equal(next.rejected,22)
    out.result={rejected:next.rejected,files:Object.keys(ref.hashes).length,payload:sha(json(ref.hashes))}
  }else if(batch==='B'){
    const rows=[['lock','verify'],['campaign','verify'],['audit'],['campaign','replay']]
    for(const [entry,action] of rows){
      const bytes=invoke([path+'pairs/'+entry+'.cjs',...[action].filter(Boolean),'v1'])
      if(action==='replay'){
        const {accepted,checked,different,expected,actual,lock}=JSON.parse(bytes)
        a.ok(accepted&&checked===234&&different===0&&expected===actual)
        out.result={accepted,checked,different,expected,actual,lock}
      }
    }
  }else if(batch==='C'){
    const {tracks,rawBytes,files}=JSON.parse(invoke([path+'public/study-C.cjs','--verify',evidence+'C/v1']))
    a.equal(tracks.kernel.complete,30);a.equal(tracks.transcribed.complete,105)
    out.result={tracks,rawBytes,files}
  }else{
    const d=JSON.parse(invoke([path+'life/capture.cjs',batch,'--verify']))
    a.equal(d.checked,batch==='D'?36:75)
    a.equal(d.records,JSON.parse(read(dir,evidence+batch+'/1/manifest.json')).fullRecordsSha256)
    out.result={checked:d.checked,records:d.records}
  }
  console.log(batch,'OK',out.commit,out.calls.map(x=>x.elapsedMs))
}
for(const batch of batches){
  try{run(batch)}
  catch(e){base.error={batch,reason:e.message};console.error(e);process.exitCode=1;break}
}
save(destination,'receipt.json',json(base))
