'use strict'
// Common deterministic, data-only helpers. No runtime, files or assessments.
const {isDeepStrictEqual:equal}=require('node:util')
function requireValue(condition,code){if(!condition)throw Error(code)}
const plain=x=>!!x&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype
const name=x=>typeof x==='string'&&/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(x)&&!Object.hasOwn(Object.prototype,x)
const smallInt=(v,max=1e9)=>Number.isSafeInteger(v)&&v>=0&&!Object.is(v,-0)&&v<=max
const asc=(a,b)=>a<b?-1:a>b?1:0
function order(value){
  if(Array.isArray(value))return value.map(order)
  if(plain(value))return Object.fromEntries(Object.keys(value).sort().map(k=>[k,order(value[k])]))
  requireValue(value===null||typeof value==='boolean'||typeof value==='string'||
    typeof value==='number'&&Number.isFinite(value)&&!Object.is(value,-0),'not-json')
  return value
}
const stable=x=>JSON.stringify(order(x))
const canonical=x=>[...x].sort((a,b)=>asc(stable(a),stable(b)))
function address(path){
  requireValue(typeof path==='string'&&path.length<=180,'field-path')
  const [area,id,head,tail,...extra]=path.split('/')
  requireValue(name(id)&&name(head)&&!extra.length,'field-path')
  const valid=area==='entity'&&['v','limits'].includes(head)&&name(tail)||
    area==='input'&&head==='at'&&tail===undefined||
    area==='life'&&['care','share','reserve'].includes(head)&&tail===undefined||
    area==='cell'&&head==='minimum'&&tail===undefined
  requireValue(valid,'field-path')
  return {path,area,id,part:tail?head:null,field:tail??head}
}
function reference(setup,path){
  const {area,id,part,field}=address(path)
  const list=area==='entity'?setup.entities:area==='life'?setup.life?.actors:area==='input'?setup.inputs:setup.cells
  requireValue(Array.isArray(list),'missing-collection')
  const matches=list.filter(r=>(area==='cell'?r.unit:r.id)===id)
  requireValue(matches.length===1,'field-owner')
  const owner=part?matches[0][part]:matches[0]
  requireValue(plain(owner)&&Object.hasOwn(owner,field),'missing-field')
  return {owner,field}
}
module.exports={requireValue,plain,name,smallInt,asc,order,stable,canonical,equal,address,reference}
