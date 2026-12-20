'use strict'
// Before A. Test the historical structural check, never the author workflow.
// These intentionally unfaithful public transcriptions are negative controls.
const assert=require('node:assert/strict')
const {createHash}=require('node:crypto')
const {exportKnown,exact,setup,known}=require('../../blind/known.cjs')
const {prepare}=require('../../blind/transcript.cjs')
const hydro=require('../../growth/registry/hydrology.json')
const sha=b=>createHash('sha256').update(b).digest('hex')
function coarse(){
  const outcomes=[]
  for(const [field,id,label,actual] of [
    ['duration','r2','短暂工作，时长未明',2],
    ['capacity','s2','未说明有几个位置',6],
    ['interest','r2','r1的兴趣为9，未说明r2的兴趣',9],
    ['attention','r2','不注意',true],
    ['active','s1','可能开放',true],
    ['services','s1','可用于清洗',['wash','trade']]
  ]){
    const sample={id:'public',setup:setup(hydro,12),newEffects:[],
      checks:[exact('read',{kind:'link',relation:'uses',from:'r3',to:'s3',at:4},true)]}
    const {raw,parts}=exportKnown([sample])
    const i=sample.setup.entities.findIndex(e=>e.id===id)
    const stanza=sample.setup.entities[i]
    const map=JSON.parse(parts['mapping.json'])
    const row=map.rows.find(x=>x.path==='public/entity/'+i)
    const lines=raw.original.toString().split('\r\n')
    const before=JSON.stringify(stanza.v[field])
    lines[row.from-1]=lines[row.from-1].replace('"'+field+'":'+before,'"'+field+'":'+JSON.stringify(label))
    assert.ok(lines[row.from-1].includes(label))
    raw.original=Buffer.from(lines.join('\r\n'))
    const config=JSON.parse(parts['worlds.json'])
    config.cases[0].setup.entities[i].v[field]=actual
    parts['worlds.json']=Buffer.from(JSON.stringify(config))
    const r=prepare(raw,parts)
    assert.deepEqual(r.worlds[0].setup.entities[i].v[field],actual)
    outcomes.push({id,field,label,actual,structural:'accepted',semantic:'not-supported',raw:sha(raw.original),pin:r.digest})
  }
  const fixture=known()[0]
  for(const [field,label] of [['permit','希望获准借用'],['at','可能在店里'],['time','也许稍后再取用']]){
    const {raw,parts}=exportKnown([fixture])
    const target=field==='time'?'input/0':'link/'+fixture.setup.links.findIndex(x=>x.kind===field)
    const map=JSON.parse(parts['mapping.json'])
    const row=map.rows.find(x=>x.path==='S1/'+target)
    const lines=raw.original.toString().split('\r\n')
    lines[row.from-1]=row.path+' '+label
    raw.original=Buffer.from(lines.join('\r\n'))
    const r=prepare(raw,parts)
    outcomes.push({id:row.path,field,label,actual:field==='time'?0:true,structural:'accepted',semantic:'not-supported',raw:sha(raw.original),pin:r.digest})
  }
  return outcomes
}
if(require.main===module)console.log(JSON.stringify(coarse(),null,2))
module.exports={coarse}
