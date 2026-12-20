'use strict'
// Append only. In particular a reservation that outlived its worker remains a
// reservation. The consumer can close the phase, never launch that slot again.
const fs=require('node:fs'),path=require('node:path')
const {plainDir,fileBytes,makeDir}=require('../../../../tools/snapshot/recover.cjs')
const {sha,must,json,strict,equal}=require('./data.cjs')
const {limits}=require('./limits.cjs')
const now=()=>new Date().toISOString()
const num=n=>String(n).padStart(3,'0')
const names=d=>fs.readdirSync(plainDir(d)).sort()
function at(d,n){
  must(typeof n==='string'&&/^[A-Za-z0-9][A-Za-z0-9.-]{0,95}$/.test(n)&&!n.endsWith('.'),'name')
  return path.join(plainDir(d),n)
}
const has=(d,n)=>fs.existsSync(at(d,n))
const dir=(d,n)=>plainDir(at(d,n))
function fresh(d,n){
  const p=at(d,n)
  fs.mkdirSync(p)
  return plainDir(p)
}
function ensure(d,n){at(d,n);return makeDir(d,n)}
function exact(d,expected){
  must(equal(names(d),[...expected].sort()),'membership')
}
function bytes(d,n,cap=limits.slotBytes){return fileBytes(at(d,n),cap)}
function read(d,n,cap){
  const raw=bytes(d,n,cap)
  return {value:strict(raw),pin:sha(raw),bytes:raw.length}
}
function append(d,n,value,cap=limits.slotBytes){
  const raw=json(value)
  must(raw.length<=cap,'record-size')
  const location=at(d,n),fd=fs.openSync(location,'wx',0o600)
  try{
    fs.writeFileSync(fd,raw)
    fs.fsyncSync(fd)
  }finally{fs.closeSync(fd)}
  fs.chmodSync(location,0o400)
  must(bytes(d,n,cap).equals(raw),'write')
  return sha(raw)
}
function amount(d){
  let total=0
  for(const name of names(d)){
    const file=at(d,name)
    const st=fs.lstatSync(file)
    if(st.isDirectory())total+=amount(file)
    else{
      must(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1,'storage')
      total+=st.size
    }
  }
  must(total<=limits.diskBytes,'storage')
  return total
}
module.exports={plainDir,fileBytes,now,num,names,at,has,dir,fresh,ensure,exact,bytes,read,append,amount}
