'use strict'
// Project-side release check. Independent restoration itself needs no Git or project.
const fs=require('node:fs'),path=require('node:path'),a=require('node:assert/strict')
const {verify,sha,describe,fileBytes,bounds}=require('./recover.cjs')
const {indexFor,choose}=require('./release.cjs')
const root=path.resolve(__dirname,'../..')
a.equal(path.relative(root,process.cwd()),'')
const [mode,pin,...rest]=process.argv.slice(2)
a.ok(['candidate','edition'].includes(mode)&&!rest.length)
a.equal(mode==='candidate',pin===undefined)
const backup='backups/before-e13-20261220T1307Z'
const bytes=fs.readFileSync(backup+'/SHA256SUMS')
const backupPin='0187fa038f8ba8fb8919afe8fd682ed1db1b2c247f4617c0708906a623aa267c'
a.equal(sha(bytes),backupPin)
const lines=bytes.toString('utf8').replace(/^\uFEFF/,'').trim().split(/\r?\n/)
const names=new Set(),changed=[]
let archivedBytes=0
for(const line of lines){
  const [,digest,raw]=line.match(/^([0-9a-fA-F]{64})  (.+)$/)
  const p=raw.replaceAll('\\','/')
  a.ok(!names.has(p.toLowerCase())&&p.split('/').every(c=>c&&c!=='.'&&c!=='..'&&!c.includes(':')))
  names.add(p.toLowerCase())
  const file=fs.readFileSync(path.join(backup,p))
  a.equal(sha(file),digest.toLowerCase(),p)
  archivedBytes+=file.length
  if(!file.equals(fs.readFileSync(p)))changed.push(p)
}
a.equal(names.size,73)
a.deepEqual(changed.filter(x=>x!=='README.md'),[])
const contract='contracts/v1/'
const digest='8a9f1a8fe08ad915a1c44fba95ac3e88077df4cb9e20d3b60168cc90117e02fb'
const m=fs.readFileSync(contract+'manifest.json')
a.equal(sha(m),digest)
const v1=JSON.parse(m)
a.deepEqual(fs.readdirSync(contract).sort(),[...Object.keys(v1.files),'manifest.json'].sort())
for(const [file,d] of Object.entries(v1.files))a.equal(sha(fs.readFileSync(contract+file)),d)
const draft='e23-pre.3',edition='e23-1'
const draftPin='d872f20a9f1bb16497d0fe4c273806d80054a328153377e653f9c35e95f580a8'
const kit=verify(path.resolve('sealed/history',draft),draftPin,draft)
const current=mode==='candidate'?kit:verify(path.resolve('sealed/history',edition),pin,edition)
const ref='defa214d5b98889a1245e6df49aedd97da4c4778'
const index=indexFor(ref)
const allow='tools/snapshot/e23.json'
const selected=choose(index,allow)
const source='463c3769b1e20022d6c6541bc4867b196b1c49e3c3ef8ab94d5fe2f533f1ed0e'
a.equal(kit.manifest.commit,ref)
a.equal(kit.manifest.tree,index.tree)
a.equal(kit.manifest.source.sha256,source)
a.equal(kit.manifest.recover.sha256,'99520b9eb04bc6ddfacec9fda7196c8e58022d4f105bd821a794cfb960eb5468')
a.equal(kit.manifest.node.file.sha256,'63c259c81e5d472b5f11c8d506070130cb04a1ecf84b80377a34ed6ec9048088')
a.deepEqual({...current.manifest,name:draft},kit.manifest)
a.equal(sha(selected.source),source)
a.deepEqual(current.manifest.files,selected.files)
for(const [name,b] of current.files)a.ok(fileBytes(name,bounds.member).equals(b),name)
const graph=require('../prepare23.cjs').plan()
a.deepEqual([...current.files.keys()],[...graph.allow.files,allow].sort())
a.equal(graph.worker.files.length,14)
a.equal(graph.verified.length,11)
a.equal(graph.allow.files.length,58)
const before=!fs.existsSync('submissions')
if(mode==='candidate'){
  a.ok(before)
  a.ok(!fs.existsSync('sealed/history/'+edition)&&!fs.existsSync('evidence/e23/release.json'))
}
console.log(JSON.stringify({mode,original:{backupPin,files:names.size,archivedBytes,changed},
  contract:{digest,version:v1.version,files:Object.keys(v1.files).length},
  snapshot:describe(current),candidatePin:draftPin,source,exactFromGitAndWorkingTree:true,
  open2ByteMatches:graph.verified.length,workerFiles:graph.worker.files.length,authorRootAbsent:before},null,2))
