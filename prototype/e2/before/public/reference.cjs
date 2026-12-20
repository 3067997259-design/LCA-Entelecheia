'use strict'
// Reference direction is strictly structured -> normalized, independent of
// extraction, materialization and program execution. No text is generated.
const a=require('node:assert/strict')
const fs=require('node:fs'),p=require('node:path')
const raw=k=>fs.readFileSync(p.join(__dirname,k+'.txt'),'utf8')
const refs={hydro:require('../../growth/registry/hydrology.json'),
  trading:require('../../growth/registry/trading.json'),scarcity:require('../../growth/registry/scarcity.json'),
  activity:require('../life/public/E.json')}
const originals=name=>{
  const {start,until=12,entities,links,inputs=[],cells=[],life}=structuredClone(refs[name])
  return {start,until,entities,links,cells,inputs,...(life?{life}:{})}
}
const ord=(a,b)=>a<b?-1:a>b?1:0
function control(name,values={},remove=null){
  const c=originals(name)
  const dict=new Map(c.entities.map(e=>e.id).sort().map((id,i)=>[id,'e'+('00'+(i+1)).slice(-3)]))
  if(remove){
    c.entities=c.entities.filter(e=>e.id!==remove)
    c.links=c.links.filter(e=>e.from!==remove&&e.to!==remove)
  }
  for(const [path,value] of Object.entries(values)){
    const [kind,id,field,prop]=path.split('/')
    a.equal(kind,'entity')
    const x=c.entities.find(z=>z.id===id)
    a.ok(x&&Object.hasOwn(x[field],prop))
    x[field][prop]=value
  }
  for(const e of c.entities)e.id=dict.get(e.id)
  c.entities.sort((a,b)=>ord(a.id,b.id))
  for(const r of c.links)for(const k of ['from','to'])r[k]=dict.get(r[k])
  c.links.sort((a,b)=>ord(a.kind,b.kind)||ord(a.from,b.from)||ord(a.to,b.to))
  for(const [i,cell] of c.cells.entries()){
    cell.unit='u'+('00'+(i+1)).slice(-3)
    cell.source=dict.get(cell.source)
    if(cell.depends)cell.depends=dict.get(cell.depends)
  }
  if(c.life)for(const x of c.life.actors)x.id=dict.get(x.id)
  return c
}
module.exports={raw,control,originals}
