'use strict'
// Portable verifier/restorer. This is copied with each seal and uses only Node core.
// Before invoking a copied verifier or runtime, check their external SHA-256 pins.
const fs=require('node:fs')
const path=require('node:path')
const {createHash}=require('node:crypto')
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const json=data=>Buffer.from(JSON.stringify(data,null,2)+'\n')
const hex=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)
const mib=1024*1024
const bounds={files:12000,member:32*mib,source:256*mib,manifest:6*mib,node:256*mib,helper:1*mib}
function requireOK(test,code) { if (!test) throw new Error(code) }
function exact(value,keys) {
  requireOK(value&&Object.getPrototypeOf(value)===Object.prototype&&Object.keys(value).length===keys.length&&
    keys.every(k=>Object.hasOwn(value,k)),'shape')
}
function decode(bytes) {
  const text=bytes.toString('utf8')
  requireOK(Buffer.from(text).equals(bytes),'utf8')
  return text
}
function strictJSON(bytes) {
  const text=decode(bytes),value=JSON.parse(text)
  // Accept indentation, never duplicate properties or alternative escapes.
  const compact=text.replace(/"(?:[^"\\]|\\.)*"|[ \t\r\n]+/g,s=>s[0]==='"'?s:'')
  requireOK(compact===JSON.stringify(value),'non-canonical-json')
  return value
}
const device=/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i
function label(s) {
  requireOK(typeof s==='string' && /^[a-z0-9][a-z0-9_.-]{0,62}$/.test(s) &&
    !s.endsWith('.')&&!device.test(s),'label')
  return s
}
function sourceFile(s) {
  requireOK(typeof s==='string'&&s.length<=400&&s.normalize('NFC')===s,'path')
  if (s==='.gitignore'||s==='.gitattributes') return s
  const parts=s.split('/')
  for (const p of parts) {
    requireOK(/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,119}$/u.test(p)&&
      !/[. ]$/.test(p)&&!device.test(p),'path')
    requireOK(!/^(private|backups?|sealed|submissions?|runs|scratch|node_modules|tmp|__pycache__|user-data|profiles?|secrets?|credentials?|tokens?|password|api[-_]?key)(\.|$)/i.test(p),'prohibited-path')
  }
  requireOK(/\.(?:cjs|mjs|js|ts|json|jsonl|md|txt|css|html|py|cmd|ps1|sha256|svg|toml|yaml|yml|csv)$/i.test(s),'extension')
  return s
}
function checkPaths(paths) {
  requireOK(Array.isArray(paths)&&paths.length>0&&paths.length<=bounds.files,'file-count')
  const files=new Set(),dirs=new Map()
  for (const p of paths) {
    const components=sourceFile(p).split('/')
    const base=p.toUpperCase()
    requireOK(!files.has(base)&&!dirs.has(base),'duplicate-file')
    files.add(base)
    components.pop()
    let part=''
    for (const dir of components) {
      part=part?part+'/'+dir:dir
      const key=part.toUpperCase()
      requireOK(!files.has(key)&&(!dirs.has(key)||dirs.get(key)===part),'ambiguous-directory')
      dirs.set(key,part)
    }
  }
  return new Set(dirs.values())
}
function allowlist(bytes,filename) {
  const spec=strictJSON(bytes)
  exact(spec,['version','files'])
  requireOK(spec.version==='snapshot-allow/1','allow-version')
  checkPaths(spec.files)
  const paths=spec.files.includes(filename)?[...spec.files]:[...spec.files,filename]
  checkPaths(paths)
  return paths.sort()
}
function localRuntime(name) {
  requireOK(/^e2[.-]?[23](?:[.-][a-z0-9][a-z0-9.-]*)?$/.test(label(name)),'node-stage')
}
function plainDir(p) {
  const stat=fs.lstatSync(p)
  requireOK(stat.isDirectory()&&!stat.isSymbolicLink()&&
    path.relative(path.resolve(p),fs.realpathSync.native(p))==='','directory')
  return p
}
function makeDir(root,part) {
  const full=path.join(plainDir(root),part)
  requireOK(!part.includes('/')&&!part.includes('\\')&&part!=='.'&&part!=='..','directory-name')
  try { fs.mkdirSync(full) } catch (err) { if (err.code!=='EEXIST') throw err }
  return plainDir(full)
}
function runs(root) {
  return makeDir(makeDir(plainDir(root),'runs'),'snapshots')
}
function fileBytes(p,cap) {
  const info=fs.lstatSync(p)
  requireOK(info.isFile()&&info.nlink===1&&!info.isSymbolicLink()&&info.size<=cap,'ordinary-file')
  const bytes=fs.readFileSync(p)
  requireOK(bytes.length===info.size,'file-size')
  return bytes
}
function part(root,name,data,cap) {
  exact(data,['bytes','sha256'])
  const bytes=fileBytes(path.join(root,name),cap)
  requireOK(hex(data.sha256)&&bytes.length===data.bytes&&sha(bytes)===data.sha256,'integrity-'+name)
  return bytes
}
function decodePack(manifest,bytes) {
  requireOK(Array.isArray(manifest.files),'manifest-files')
  const listed=manifest.files.map(f=>f.path)
  checkPaths(listed)
  requireOK(JSON.stringify(listed)===JSON.stringify([...listed].sort()),'file-order')
  const files=new Map()
  let at=0
  for (const f of manifest.files) {
    exact(f,['path','mode','bytes','sha256'])
    requireOK(['100644','100755'].includes(f.mode)&&Number.isSafeInteger(f.bytes)&&
      f.bytes>=0&&f.bytes<=bounds.member&&hex(f.sha256),'file-metadata')
    const data=bytes.subarray(at,at+f.bytes)
    requireOK(data.length===f.bytes&&sha(data)===f.sha256,'member-hash')
    files.set(f.path,data)
    at+=f.bytes
  }
  requireOK(at===bytes.length,'pack-size')
  if (manifest.allow!==null) {
    requireOK(files.has(manifest.allow),'allow-file')
    const exactList=allowlist(files.get(manifest.allow),manifest.allow)
    requireOK(JSON.stringify(exactList)===JSON.stringify(listed),'allow-membership')
  }
  return files
}
function verify(folder,pin,name=null) {
  requireOK(hex(pin),'external-pin')
  plainDir(folder)
  const bytes=fileBytes(path.join(folder,'manifest.json'),bounds.manifest)
  requireOK(sha(bytes)===pin,'manifest-pin')
  const m=strictJSON(bytes)
  exact(m,['format','name','commit','tree','allow','node','recover','source','files'])
  requireOK(m.format==='offline-source/1'&&typeof m.commit==='string'&&typeof m.tree==='string'&&
    /^[a-f0-9]{40}$/.test(m.commit)&&/^[a-f0-9]{40}$/.test(m.tree),'source-version')
  requireOK(label(m.name)===(name??m.name),'wrong-name')
  const entries=['manifest.json','source.pack','recover.cjs']
  if (m.node!==null) {
    localRuntime(m.name)
    exact(m.node,['version','arch','platform','file'])
    requireOK(typeof m.node.version==='string'&&/^v24\.\d+\.\d+$/.test(m.node.version)&&
      ['x64','arm64'].includes(m.node.arch)&&m.node.platform==='win32','node-runtime')
    entries.push('node.exe')
    const exe=part(folder,'node.exe',m.node.file,bounds.node)
    requireOK(exe.length>2&&exe[0]===77&&exe[1]===90,'runtime-format')
  }
  requireOK(JSON.stringify(fs.readdirSync(folder).sort())===JSON.stringify(entries.sort()),'outer-membership')
  part(folder,'recover.cjs',m.recover,bounds.helper)
  const source=part(folder,'source.pack',m.source,bounds.source)
  const files=decodePack(m,source)
  return {manifest:m,files,pin}
}
function describe({manifest:m,pin}) {
  return {name:m.name,commit:m.commit,files:m.files.length,bytes:m.source.bytes,manifestSha256:pin,
    recoverSha256:m.recover.sha256,node:m.node}
}
function verifyTree(root,m) {
  const expected=new Map(m.files.map(f=>[f.path,f]))
  const dirs=checkPaths([...expected.keys()])
  function visit(folder,prior='') {
    for (const part of fs.readdirSync(plainDir(folder))) {
      const p=prior+part,full=path.join(folder,part)
      if (dirs.has(p)) {
        visit(full,p+'/')
        dirs.delete(p)
      } else {
        requireOK(expected.has(p),'extra-file')
        const f=expected.get(p),b=fileBytes(full,bounds.member)
        requireOK(b.length===f.bytes&&sha(b)===f.sha256,'restore-hash')
        expected.delete(p)
      }
    }
  }
  visit(root)
  requireOK(!expected.size&&!dirs.size,'missing-file')
}
function restore(verified,root,target) {
  label(target)
  const out=makeDir(runs(root),target)
  requireOK(!fs.readdirSync(out).length,'target-not-empty')
  const {manifest:m,files}=verified
  for (const file of m.files) {
    const parts=file.path.split('/')
    const base=parts.pop()
    let parent=out
    for (const segment of parts) parent=makeDir(parent,segment)
    fs.writeFileSync(path.join(parent,base),files.get(file.path),
      {flag:'wx',mode:file.mode==='100755'?0o755:0o644})
  }
  verifyTree(out,m)
  return out
}
function invoke(op,folder,pin,target,root,name) {
  requireOK(op==='verify'&&target===undefined||op==='restore'&&target!==undefined,'operation')
  const checked=verify(folder,pin,name)
  const result=describe(checked)
  if (op==='restore') {
    restore(checked,root,target)
    result.directory='runs/snapshots/'+target
  }
  return result
}
module.exports={checkPaths,sourceFile,verify,verifyTree,restore,invoke,label,runs,allowlist,
  localRuntime,bounds,decode,sha,json,plainDir,makeDir,fileBytes,requireOK,describe}
if (require.main===module) {
  try {
    const [op,pin,target,...extra]=process.argv.slice(2)
    requireOK(!extra.length,'arguments')
    console.log(JSON.stringify(invoke(op,__dirname,pin,target,process.cwd())))
  } catch (e) {
    console.error('RECOVERY REFUSED',e.message)
    process.exitCode=1
  }
}
