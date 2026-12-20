'use strict'
const {isDeepStrictEqual:equal}=require('node:util')
const {sha,strict,json,text,validDigest,must}=require('../../blind/bytes.cjs')
const {limits}=require('./limits.cjs')
const object=x=>!!x&&Object.getPrototypeOf(x)===Object.prototype
function shape(x,fields,optional=[],code='shape'){
  must(object(x)&&fields.every(k=>Object.hasOwn(x,k))&&
    Object.keys(x).every(k=>fields.includes(k)||optional.includes(k)),code)
}
const integer=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max
const label=x=>typeof x==='string'&&/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(x)&&!Object.hasOwn(Object.prototype,x)
const visible=(x,max=512)=>typeof x==='string'&&x.trim().length>0&&x.length<=max&&
  !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(x)
function list(xs,max,min=0,code='count'){
  must(Array.isArray(xs)&&integer(xs.length,min,max),code)
}
function distinct(xs,code='duplicate'){must(new Set(xs).size===xs.length,code)}
function plain(bytes,cap=limits.letterBytes){
  must(Buffer.isBuffer(bytes)&&bytes.length<=cap,'letter-size')
  const raw=text(bytes)
  must(raw.trim().length>0&&lines(raw).length<=limits.lines,'letter')
  return raw
}
const lines=s=>s.split(/\r\n|\n|\r/)
function parse(bytes,cap=limits.rulesBytes){
  must(Buffer.isBuffer(bytes)&&bytes.length<=cap,'file-size')
  return strict(bytes)
}
function digest(x){return sha(json(x))}
function canon(x){
  if(Array.isArray(x))return x.map(canon)
  if(!object(x))return x
  return Object.fromEntries(Object.keys(x).sort().map(k=>[k,canon(x[k])]))
}
function pin(actual,expected,reason){
  must(validDigest(expected)&&actual===expected,reason??'pin')
}
function packed(bytes){
  return {sha256:sha(bytes),bytes:bytes.length,base64:bytes.toString('base64')}
}
function unpack(x,cap=limits.letterBytes){
  shape(x,['sha256','bytes','base64'])
  must(integer(x.bytes,1,cap)&&typeof x.base64==='string','payload')
  const b=Buffer.from(x.base64,'base64')
  must(equal(packed(b),x),'payload')
  return b
}
function summaryError(e,known,fallback='fault'){
  const code=e?.message
  return typeof code==='string'&&known.includes(code)?code:fallback
}
module.exports={sha,strict,json,text,validDigest,must,object,shape,integer,label,visible,list,
  distinct,plain,lines,parse,digest,canon,pin,packed,unpack,summaryError,equal}
