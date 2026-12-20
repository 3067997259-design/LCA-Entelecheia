'use strict'
const t=require('node:test'),a=require('node:assert/strict')
const {compile,validateTranscription}=require('../compile.cjs')
const {raw}=require('./reference.cjs')
const {screen}=require('../trial/letters.cjs')
const {admit}=require('../trial/input.cjs')
const {run}=require('../execute.cjs')
const {verify}=require('../review.cjs')
const fs=require('node:fs'),p=require('node:path')
const {rows,part,north}=JSON.parse(fs.readFileSync(p.join(__dirname,'../../../../evidence/e22-extension/A/authority/suffix-raw.json')))
const activity=raw('activity'),reference=compile(activity).variants[0].setup
for(const [layer,n] of [['attempt',6],['permit',5]])t('后置限定、条件与独立转述 '+layer,()=>{
  const bad=[],items=rows.filter(x=>x.layer===layer)
  a.equal(items.length,n)
  for(const {term,expected} of items){
    const s=layer==='attempt'?part+term+north:activity+term+'。'
    const {text,excluded}=screen(s)
    a.equal(excluded.length,0)
    const d=compile(text),x=d.variants[0].setup
    validateTranscription(text,d)
    a.ok(admit(x))
    const trace=run(x,17)
    verify(x,17,trace)
    const actual=layer==='attempt'?x.inputs.length:x.links.some(r=>r.kind==='permit')
    if(expected!==actual)bad.push({term,expected,actual})
    else if(layer==='attempt')a.equal(trace.events.filter(e=>e.action.op==='take'&&e.result.code==='taken').length,expected)
    else if(!expected)a.deepEqual(x,reference,term)
  }
  a.deepEqual(bad,[])
})
