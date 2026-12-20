'use strict'
const {createHash}=require('node:crypto')
const must=(ok,reason='invalid')=>{if(!ok)throw new Error(reason)}
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const fingerprint=bytes=>({bytes:bytes.length,sha256:sha(bytes)})
const json=value=>Buffer.from(JSON.stringify(value)+'\n')
const validDigest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
function text(bytes){
  must(Buffer.isBuffer(bytes),'bytes')
  const value=bytes.toString('utf8')
  must(!value.includes('\0')&&Buffer.from(value).equals(bytes),'utf8')
  return value
}
// Reject repeated keys, lossy numbers, non-roundtripping escapes and BOM.
// Exact original prose bytes (including a BOM or CRLF) use text() only.
function strict(bytes){
  const raw=text(bytes)
  let value
  try{value=JSON.parse(raw)}catch{throw Error('json')}
  const compact=raw.replace(/"(?:[^"\\]|\\.)*"|[ \t\r\n]+/g,x=>x[0]==='"'?x:'')
  let spec
  try{spec=JSON.stringify(value)}catch{throw Error('depth')}
  must(compact===spec,'non-canonical-json')
  return value
}
module.exports={must,sha,json,fingerprint,validDigest,strict,text}
