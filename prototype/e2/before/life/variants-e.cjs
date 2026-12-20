'use strict'
// Registration-side composition. Neither the experiment names nor the
// sensitivity path enter the selector, physics or local projection.
const assert=require('node:assert/strict')
const {variants}=require('../pairs/index.cjs')
const {source}=require('./pre.cjs')
function remove(world,ids){
  const gone=new Set(ids)
  world.entities=world.entities.filter(x=>!gone.has(x.id))
  world.links=world.links.filter(x=>!gone.has(x.from)&&!gone.has(x.to))
  if(world.life){
    world.life.actors=world.life.actors.filter(x=>!gone.has(x.id))
    if(!world.life.actors.length)delete world.life
  }
}
function grid(){
  const {setup,plan:{E}}=source('E')
  const points=variants(setup,[{path:E.path,values:E.values}],{limit:3})
  assert.deepEqual(points.cases.map(c=>c.fields[E.path]),E.values)
  assert.equal(points.total,3)
  assert.equal(points.uncovered.length+points.excluded.length+points.pending.length,0)
  return points.cases
}
function variant(name,request,value=1){
  const {setup:initial,plan:{E}}=source('E')
  const options={}
  if(E.grid.includes(name)){
    const point=grid().find(row=>row.fields[E.path]===value)
    const setup=point.setup
    if(name.endsWith('without-a'))remove(setup,['n1'])
    if(name.endsWith('without-b'))remove(setup,['n3'])
    if(name.startsWith('fixed-')){
      assert.ok(Array.isArray(request),'missing-original')
      options.fixed=structuredClone(request)
    }
    return {setup,options}
  }
  assert.equal(value,1)
  switch(name){
    case 'supply-a-only':remove(initial,['n3','m3','r3']);break
    case 'supply-b-only':remove(initial,initial.entities.map(e=>e.id)
      .filter(id=>!['p1','s1','m2','m3','n3','r3'].includes(id)));break
    case 'calm':initial.life.actors.find(x=>x.id==='r1').care=1;break
    case 'unused':initial.entities.find(x=>x.id==='r3').v.interest=0;break
    case 'fault':options.fail={subject:'r2',operation:'answer'};break
    case 'restart':options.restart=[1,4,12,15];break
    case 'old':options.strategy='local-utility/1';break
    default:throw Error('variant')
  }
  return {setup:initial,options}
}
module.exports={grid,variant}
