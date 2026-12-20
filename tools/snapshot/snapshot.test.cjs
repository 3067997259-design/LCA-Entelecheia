'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {execFileSync}=require('node:child_process')
const {checkPaths,label,allowlist,verify,verifyTree,restore,sha,json,runs,describe}=require('./recover.cjs')
const {assemble,choose,parseSeal,indexFor,readBatch,inspect}=require('./release.cjs')
const root=path.resolve(__dirname,'../..')
const sandbox=fs.mkdtempSync(path.join(runs(root),'test-'))
const dest=()=>fs.mkdtempSync(path.join(sandbox,'local-'))
const allow='tools/include.json'
const spec={version:'snapshot-allow/1',files:['src/a.cjs','docs/约定.md']}
function fixture() {
  const data=new Map([
    [allow,json(spec)],['src/a.cjs',Buffer.from('module.exports = 17\r\n')],
    ['docs/约定.md',Buffer.from('输出\n')],['runs/ignored.txt',Buffer.from('omitted')]
  ])
  const items=new Map([...data.keys()].map(p=>[p,{path:p,mode:'100644'}]))
  const index={commit:'4'.repeat(40),tree:'5'.repeat(40),items}
  const requests=[]
  const load=records=>new Map(records.map(r=>{
    requests.push(r.path)
    return [r.path,data.get(r.path)]
  }))
  const selected=choose(index,allow,load)
  return {data,index,load,requests,selected,...assemble('test',index,selected)}
}
function write(parts) {
  const dir=dest()
  for (const [name,b] of parts) fs.writeFileSync(path.join(dir,name),b,{flag:'wx'})
  return dir
}
function edited(mutator) {
  const {parts}=fixture(), m=JSON.parse(parts.get('manifest.json'))
  mutator(parts,m)
  const manifest=json(m)
  parts.set('manifest.json',manifest)
  return ()=>verify(write(parts),sha(manifest),'test')
}

test('Exact selection reads no unlisted content, includes the committed list, rejects nonmembers',()=>{
  const {requests,selected,index,load}=fixture()
  assert.deepEqual(requests,[allow,'docs/约定.md','src/a.cjs',allow])
  assert.deepEqual(selected.files.map(f=>f.path),[...spec.files,allow].sort())
  assert.throws(()=>choose(index,null,load),/prohibited-path/)
  assert.throws(()=>choose(index,'tools/not-in-commit.json',load),/allow-file/)
  index.items.delete('src/a.cjs')
  assert.throws(()=>choose(index,allow,load),/missing-member/)
  assert.throws(()=>readBatch([{type:'blob',mode:'120000',bytes:1}]),/unsupported-member/)
  assert.throws(()=>readBatch([{type:'commit',mode:'160000'}]),/unsupported-member/)
})
test('Allowlist has a strict grammar. Duplicates, unknown fields, broad selections and ambiguity fail',()=>{
  for(const text of ['{"version":"snapshot-allow/1","files":["a.js"],"files":["b.js"]}',
    '{"version":"snapshot-allow/1","files":["a.js"],"more":true}',
    '{"version":"snapshot-allow/1","files":["*.js"]}',
    '{"version":"snapshot-allow/1","files":[]}',
    '{"version":"snapshot-allow/2","files":["a.js"]}'])
    assert.throws(()=>allowlist(Buffer.from(text),allow))
  for (const paths of [['src/a.js','src/a.js'],['src/a.js','SRC/A.JS'],['lib/a.js','Lib/b.js'],
    ['docs.md','docs.md/a.js'],['docs.md/a.js','docs.md'],['e\u0301.md']]) {
    assert.throws(()=>checkPaths(paths))
  }
})
test('Only fixed commits, safe relative project paths and explicit eligible runtime labels',()=>{
  for (const path of ['.env','d:/other/a.js','../evil.py','/a.js','a.js:b.js','a\\b.js','x/../x.js',
    'aux.txt','src/NUL.md','bin/node.exe','/','a./s.js','../foo','x/y/','a//b.js',
    'private/any.md','sealed/x.txt','runs/raw.json','node_modules/index.js','notes/credentials.json'])
    assert.throws(()=>checkPaths([path]))
  for (const name of ['../escape','a/b','con','CON','name.','',null]) assert.throws(()=>label(name))
  for (const ref of ['HEAD','--all','abc','master','abc1234~1']) assert.throws(()=>indexFor(ref),/commit-id/)
  for (const name of ['e21','e13-5','e24','e22no'])
    assert.throws(()=>parseSeal([name,'abcdef1','--with-node']),/node-stage/)
  for (const name of ['e22','e23','e2.2','e2.3-r1'])
    assert.equal(parseSeal([name,'abcdef1','--with-node']).withNode,true)
  assert.throws(()=>parseSeal(['e21','abcdef1','--allow','any.json','--allow','x.json']))
  assert.throws(()=>inspect(Buffer.from('sk-'+'X'.repeat(33))),/not-offline-source/)
  assert.throws(()=>inspect(Buffer.from([0,1,2])),/not-offline-source/)
})
test('Portable recovery from a fresh folder is byte exact. Reuse never overwrites',()=>{
  const {data,parts,pin}=fixture(),folder=write(parts)
  const checked=verify(folder,pin,'test')
  const base=dest(),target=path.join(runs(base),'first')
  fs.mkdirSync(target)
  const helper=path.join(folder,'recover.cjs')
  const result=JSON.parse(execFileSync(process.execPath,[helper,'restore',pin,'first'],{cwd:base,encoding:'utf8'}))
  assert.deepEqual(result,{...describe(checked),directory:'runs/snapshots/first'})
  verifyTree(target,checked.manifest)
  for (const file of [...spec.files,allow]) assert.deepEqual(fs.readFileSync(path.join(target,file)),data.get(file))
  assert.equal(fs.existsSync(path.join(target,'runs/ignored.txt')),false)
  assert.throws(()=>restore(checked,base,'../elsewhere'),/label/)
  assert.throws(()=>restore(checked,base,'first'),/target-not-empty/)
  fs.writeFileSync(path.join(target,'extra.txt'),'extra',{flag:'wx'})
  assert.throws(()=>verifyTree(target,checked.manifest),/extra-file/)
  const another=restore(checked,base,'second')
  fs.appendFileSync(path.join(another,'src/a.cjs'),'more')
  assert.throws(()=>verifyTree(another,checked.manifest),/restore-hash/)
})
test('An external manifest pin, exact envelope and member pins are independently enforced',()=>{
  const {parts,pin}=fixture()
  const folder=write(parts)
  assert.throws(()=>verify(folder,'0'.repeat(64)),/manifest-pin/)
  assert.throws(()=>verify(folder,pin,'different'),/wrong-name/)
  fs.writeFileSync(path.join(folder,'extra.json'),'{}',{flag:'wx'})
  assert.throws(()=>verify(folder,pin),/outer-membership/)
  assert.throws(edited(p=>p.get('recover.cjs')[0]^=1),/integrity-recover/)
  assert.throws(edited(p=>p.get('source.pack')[0]^=1),/integrity-source/)
  assert.throws(edited((p,m)=>{
    p.get('source.pack')[0]^=1
    m.source.sha256=sha(p.get('source.pack'))
  }),/member-hash/)
  assert.throws(edited((p,m)=>m.files[0].path='../bad.md'),/path/)
  assert.throws(edited((p,m)=>m.files[0].path='docs/替代.md'),/allow-membership/)
  assert.throws(edited((p,m)=>m.files[0].mode='120000'),/file-metadata/)
  assert.throws(edited((p,m)=>m.extra={}),/shape/)
  assert.throws(edited((p,m)=>{
    const source=Buffer.concat([p.get('source.pack'),Buffer.from('unused')])
    p.set('source.pack',source)
    m.source={bytes:source.length,sha256:sha(source)}
  }),/pack-size/)
})
