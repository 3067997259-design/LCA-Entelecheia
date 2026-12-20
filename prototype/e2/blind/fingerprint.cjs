'use strict'
const {sha,json}=require('./bytes.cjs')
// We compare the anonymous forms, excluding human IDs, labels and criteria.
// Object field order, services and capability set order carry no novelty.
// Array ordinals of entities, inputs and candidate variants remain material.
function shape(value,field){
  if(Array.isArray(value))return ['services','caps'].includes(field)?[...value].sort():value.map(x=>shape(x))
  if(!value||typeof value!=='object')return value
  return Object.fromEntries(Object.keys(value).sort().map(k=>[k,shape(value[k],k)]))
}
function identify(setup){
  if(!setup)return {program:null,mechanism:null}
  const clean=shape(setup)
  const {until,...mechanism}=clean
  return {program:sha(json(clean)),mechanism:sha(json(mechanism))}
}
module.exports={identify}
