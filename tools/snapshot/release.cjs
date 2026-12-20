'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {execFileSync}=require('node:child_process')
const {createHash}=require('node:crypto')
const {label,decode,sha,json,bounds,checkPaths,sourceFile,allowlist,requireOK,localRuntime,
  makeDir,plainDir,fileBytes,verify,invoke,describe}=require('./recover.cjs')
const root=path.resolve(__dirname,'../..')
const oid=s=>/^[0-9a-f]{40}$/.test(s)
const gitEnv={
  PATH:process.env.PATH,
  SystemRoot:process.env.SystemRoot,
  GIT_CONFIG_NOSYSTEM:'1',
  GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',
  GIT_TERMINAL_PROMPT:'0',
  GIT_OPTIONAL_LOCKS:'0',
  GIT_ALLOW_PROTOCOL:''
}
function git(args,input,maxBuffer=16*1024*1024) {
  try {
    return execFileSync('git',['--no-replace-objects','--no-lazy-fetch',...args],
      {cwd:root,env:gitEnv,input,maxBuffer,stdio:['pipe','pipe','pipe'],windowsHide:true})
  } catch {
    throw Error('local-git-'+args[0])
  }
}
function indexFor(ref) {
  requireOK(typeof ref==='string'&&/^[0-9a-f]{7,40}$/.test(ref),'commit-id')
  const resolve=value=>decode(git(['rev-parse','--verify',value])).trim()
  const commit=resolve(ref+'^{commit}')
  requireOK(oid(commit)&&commit.startsWith(ref),'commit-id')
  const tree=resolve(commit+'^{tree}')
  requireOK(oid(tree),'tree-id')
  const items=new Map()
  const records=decode(git(['ls-tree','-r','-l','-z',tree])).split('\0')
  requireOK(records.pop()==='','tree-end')
  for (const row of records) {
    const tab=row.indexOf('\t'),p=row.slice(tab+1)
    const [mode,type,id,bytes]=row.slice(0,tab).split(/\s+/)
    requireOK(tab>0&&!items.has(p)&&oid(id),'git-tree')
    items.set(p,{mode,type,id,path:p,bytes:Number(bytes)})
  }
  return {commit,tree,items}
}
function inspect(bytes) {
  // Only textual project sources and synthetic records are eligible. This catches
  // common mistakes. A release still requires a human-reviewed source commit.
  const s=decode(bytes)
  requireOK(!s.includes('\0')&&
    !/-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|\bsk-[A-Za-z0-9_-]{24,}\b|\bgh[pousr]_[A-Za-z0-9]{24,}\b|\bAKIA[0-9A-Z]{16}\b/.test(s),
    'not-offline-source')
}
function readBatch(entries) {
  let n=0
  for (const x of entries) {
    requireOK(x&&x.type==='blob'&&['100644','100755'].includes(x.mode)&&Number.isSafeInteger(x.bytes)&&
      x.bytes>=0&&x.bytes<=bounds.member,'unsupported-member')
    n+=x.bytes
  }
  requireOK(n<=bounds.source,'source-size')
  const input=entries.map(x=>x.id+'\n').join('')
  const all=git(['cat-file','--batch'],input,n+entries.length*128+8192)
  let pos=0
  const selected=new Map()
  for (const x of entries) {
    const newline=all.indexOf(10,pos)
    requireOK(newline>=pos&&all.toString('ascii',pos,newline)===x.id+' blob '+x.bytes,'blob-header')
    const bytes=all.subarray(newline+1,newline+1+x.bytes)
    pos=newline+1+x.bytes
    requireOK(bytes.length===x.bytes&&all[pos++]===10,'blob-size')
    // Verify Git's own object identity in addition to our independent SHA-256 pin.
    const actual=createHash('sha1').update('blob '+x.bytes+'\0').update(bytes).digest('hex')
    requireOK(actual===x.id,'blob-id')
    inspect(bytes)
    selected.set(x.path,bytes)
  }
  requireOK(pos===all.length,'extra-objects')
  return selected
}
function choose(index,allow,load=readBatch) {
  const {items}=index
  let names
  if (allow!==null) {
    sourceFile(allow)
    requireOK(allow.endsWith('.json')&&items.has(allow),'allow-file')
    const bytes=load([items.get(allow)]).get(allow)
    names=allowlist(bytes,allow)
  } else names=[...items.keys()].sort()
  checkPaths(names)
  requireOK(names.every(p=>items.has(p)),'missing-member')
  const loaded=load(names.map(p=>items.get(p)))
  const parts=[],files=[]
  for (const p of names) {
    const data=loaded.get(p)
    parts.push(data)
    files.push({path:p,mode:items.get(p).mode,bytes:data.length,sha256:sha(data)})
  }
  return {allow,files,source:Buffer.concat(parts)}
}
const info=b=>({bytes:b.length,sha256:sha(b)})
function attachRuntime(name) {
  localRuntime(name)
  requireOK(process.platform==='win32'&&process.versions.node.startsWith('24.'),'node-runtime')
  const file=fs.realpathSync.native(process.execPath)
  requireOK(path.basename(file).toLowerCase()==='node.exe','node-executable')
  return fileBytes(file,bounds.node)
}
function assemble(name,index,selected,exe=null) {
  label(name)
  if (exe!==null) localRuntime(name)
  const recover=fileBytes(path.join(__dirname,'recover.cjs'),bounds.helper)
  const {allow,files,source}=selected
  const manifest=json({format:'offline-source/1',name,commit:index.commit,tree:index.tree,allow,
    node:exe===null?null:{version:process.version,arch:process.arch,platform:process.platform,file:info(exe)},
    recover:info(recover),source:info(source),files})
  requireOK(manifest.length<=bounds.manifest,'manifest-size')
  const parts=new Map([['source.pack',source],['recover.cjs',recover]])
  if (exe!==null) parts.set('node.exe',exe)
  parts.set('manifest.json',manifest)
  return {parts,pin:sha(manifest)}
}
function parseSeal(argv) {
  const [name,ref,...opts]=argv
  label(name)
  let allow=null,withNode=false
  for (let i=0;i<opts.length;i++) {
    if (opts[i]==='--allow'&&allow===null) allow=sourceFile(opts[++i])
    else if (opts[i]==='--with-node'&&!withNode) {localRuntime(name);withNode=true}
    else throw Error('option')
  }
  return {name,ref,allow,withNode}
}
function seal(args) {
  const {name,ref,allow,withNode}=parseSeal(args)
  const rel='sealed/history/'+name
  // No worktree files ever enter the source pack, even with unstaged changes.
  git(['check-ignore','--quiet','--',rel+'/manifest.json'])
  requireOK(git(['ls-files','-z','--cached','--',rel+'/']).length===0,'tracked-output')
  const folder=path.join(root,rel)
  requireOK(!fs.existsSync(folder),'name-taken')
  const index=indexFor(ref)
  const selection=choose(index,allow)
  const {parts,pin}=assemble(name,index,selection,withNode?attachRuntime(name):null)
  makeDir(makeDir(plainDir(root),'sealed'),'history')
  // Exclusive mkdir reserves the name. A partial seal lacks its final manifest
  // and is never reused. A retry needs a new name, including after an I/O error.
  fs.mkdirSync(folder)
  plainDir(folder)
  for (const [filename,data] of parts) {
    const target=path.join(folder,filename)
    const mode=filename==='node.exe'?0o555:0o444
    fs.writeFileSync(target,data,{flag:'wx',mode,flush:true})
    fs.chmodSync(target,mode)
  }
  const proof=describe(verify(folder,pin,name))
  fs.chmodSync(folder,0o555)
  return proof
}
function cli(args) {
  const [op,...rest]=args
  if (op==='seal') return seal(rest)
  const [name,pin,target,...extra]=rest
  requireOK(!extra.length,'arguments')
  const base=plainDir(path.join(plainDir(path.join(root,'sealed')),'history'))
  return invoke(op,path.join(base,label(name)),pin,target,root,name)
}
module.exports={cli,indexFor,choose,assemble,parseSeal,readBatch,inspect}
if (require.main===module) {
  try { console.log(JSON.stringify(cli(process.argv.slice(2)))) }
  catch (e) { console.error('RELEASE REFUSED',e.message);process.exitCode=1 }
}
