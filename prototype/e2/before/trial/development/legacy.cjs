'use strict'
// Reproduce §1.1 against the prior read-only parser without opening a session.
// This is a contrast in what the intake contract can express, not a claim
// about any previous author's conduct.
const assert=require('node:assert/strict')
const {prepare}=require('../../../blind/transcript.cjs')
const {exportKnown,setup,exact}=require('../../../blind/known.cjs')
const {compile,limits}=require('../../../blind/program.cjs')
const {World}=require('../../../engine.cjs')
const {json,sha}=require('../data.cjs')
const base=require('../../../growth/registry/hydrology.json')
const rows=[]
for(const water of [true,false]){
  const b=structuredClone(base)
  if(!water){
    b.entities=b.entities.filter(e=>e.id!=='channel')
    b.links=b.links.filter(r=>r.from!=='channel'&&r.to!=='channel')
  }
  const index=b.entities.findIndex(x=>x.id==='r2')
  const check=exact('test',{kind:'link',relation:'uses',from:'r3',to:'s3',at:4},true)
  const {raw,parts}=exportKnown([{id:'public',setup:setup(b,12),checks:[check],newEffects:[]}])
  const mapping=JSON.parse(parts['mapping.json'])
  const ref=mapping.rows.find(r=>r.path==='public/entity/'+index)
  const lines=raw.original.toString().split('\r\n'),offset=ref.from-1
  lines[offset]=lines[offset].replace('"duration":3','"duration":"短暂工作，时长未明"')
  assert.ok(lines[offset].includes('时长未明'))
  raw.original=Buffer.from(lines.join('\r\n'))
  for(const duration of [1,2,3]){
    const data=JSON.parse(parts['worlds.json'])
    data.cases[0].setup.entities[index].v.duration=duration
    ref.because='公开样本敏感性分析，时长尚未确定，假设 '+duration+' 格'
    const p=prepare(raw,{...parts,'worlds.json':json(data),'mapping.json':json(mapping)})
    const s=p.worlds[0].setup
    const id=name=>s.entities[b.entities.findIndex(x=>x.id===name)].id
    for(const seed of limits.seeds){
      const w=new World(compile(s,seed).book)
      w.advance(12,{limit:limits.events})
      const used=(actor,at)=>w.links('uses',id(actor),null,at).map(r=>
        b.entities[s.entities.findIndex(e=>e.id===r.to)].id)
      const observed=[used('r2',3),used('r3',4)]
      const expected=[[water?'s2':'s1'],[water&&duration>1?'s3':'s2']]
      assert.deepEqual(observed,expected)
      rows.push({water,duration,seed,original:sha(raw.original),legacyAccepted:true,
        observed,expected,events:w.head,deadline:w.settled})
    }
  }
}
assert.equal(rows.length,18)
console.log(JSON.stringify({format:'legacy-hydrology-control/1',scope:'published-only',
  observation:'same ambiguous source admits different program inputs, conditional R3 change',rows},null,2))
