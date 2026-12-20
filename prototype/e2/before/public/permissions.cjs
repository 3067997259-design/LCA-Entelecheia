'use strict'
// Apply explicit permission/denial scope changes only to the intervention
// from public/compiler.test.cjs. Retain the unrelated section from hydro.txt.
// Compile only. No event loop, grading material, external input or new world.
const fs=require('node:fs'),path=require('node:path')
const root=path.join(__dirname,'..')
const {compile,validateTranscription}=require('../compile.cjs')
const {screen}=require('../trial/letters.cjs')
const {digest}=require('../source/index.cjs')
const {part,attempt,north}=JSON.parse(fs.readFileSync(path.join(root,
  '../../../evidence/e22-extension/C/review/interventions-current.json')))
const tests=[]
function add(group,prefix,expected='held',order='before'){
  const original=part+(['before','none'].includes(order)?prefix:'')+(order==='none'?'':attempt)+(order==='after'?prefix:'')+north
  const clarifications=order==='clarify'?[prefix]:[]
  tests.push({group,prefix,expected,order,original,clarifications})
}
// A conflict is unresolved even if one sentence or an earlier clause granted
// some kind of permission. Free text outside the exact grammar cannot be
// used to decide which stronger constraint to ignore.
const direct=['禁止外界干预','不许外界干预','无外界干预','不得在第3格拿取画架','严禁任何干预',
  '不可以干预','不可以在第3格干预','不可外界干预','未授权外界干预','未允许外界干预','禁止一切外界干预',
  '没有外界干预','没有安排任何外界干预','外界干预为零','外界干预：无','不安排干预','不干预',
  '只允许在第2格干预','仅允许在第2格干预','外界只可以在第2格干预','干预仅限第2格','不得干预',
  '外界干预没有获得许可','外界干预不被允许','第3格不能进行外界干预','外界干预不可以发生在第3格']
const joined=['允许外界干预，禁止外界干预','允许外界干预，但禁止在第3格拿取画架','允许外界干预,但禁止在第3格拿取画架',
  '允许外界干预，不过不能在第3格干预','允许外界干预，但仅限第2格','允许干预，但不包括第3格',
  '外界可以干预，但不能在第3格干预','外界可以干预，第3格除外','禁止在第3格拿取画架，但允许外界干预',
  '仅允许在第2格干预，允许拿取画架','希望有干预，但禁止第3格干预','允许外界干预；但禁止在第3格拿取画架',
  '外界干预，限于第2格','可以在第2格干预，不能在第3格干预','禁止第3格干预，其他时间允许']
for(const [k,items] of Object.entries({direct,joined}))for(const term of items)
  for(const order of ['before','after','clarify'])add(k,term+'。','held',order)
for(const prefix of ['','允许外界干预。','准许外界干预。','店主说：“禁止外界干预”。','听说禁止外界干预。',
  '如果禁止外界干预，画架明确公用。','希望禁止外界干预。','可能禁止外界干预。','允许外界干预，允许拿取画架。'])
  add('positive',prefix,'present')
for(const prefix of ['允许外界干预。','准许外界干预。','允许'+attempt,'希望'+attempt,
  '如果'+attempt,'店主说：“'+attempt+'”。','可能'+attempt,'没有安排干预。'])
  add('no-instruction',prefix,'absent','none')
function execute(){
  const rows=tests.map(({group,prefix,order,expected,original,clarifications})=>{
    const notes=[original,...clarifications].map(screen)
    const evidence={group,prefix,order,expected,sha256:digest(JSON.stringify([original,...clarifications]))}
    try{
      const options={clarifications:notes.slice(1).map(v=>v.text)}
      const result=compile(notes[0].text,options)
      validateTranscription(notes[0].text,result,options)
      const names=new Map(result.aliases.entities)
      const setup=result.variants[0]?.setup
      const independent=['north','s8','r8'].every(k=>setup?.entities.some(e=>e.id===names.get(k)))
      const submitted=setup?.inputs?.map(x=>[x.at,x.action?.op])??[]
      const gaps=result.gaps.filter(g=>['unresolved-restriction','forbidden-intervention'].includes(g.reason))
      const sources=new Set(gaps.flatMap(g=>g.claims))
      const cites=result.claims.filter(c=>sources.has(c.id)).map(c=>[c.document,c.start,c.end,c.quote])
      const clean=notes.every(v=>!v.excluded.length)
      const exact=submitted.length===1&&submitted[0][0]===3&&submitted[0][1]==='take'
      const valid=expected==='present'?exact:!submitted.length&&(expected==='absent'||cites.length>0)
      const phantom=result.fields.filter(f=>f.path.startsWith('link/at/')&&f.path.includes('干预')).map(f=>f.path)
      const ok=Boolean(clean&&valid&&independent&&!phantom.length)
      return {...evidence,ok,independent,submitted,cites,clean,phantom,
        ...(!ok?{gaps:result.gaps.map(x=>x.reason),source:result.claims.filter(c=>prefix.includes(c.quote)).map(c=>[c.quote,c.certainty,c.disposition])}:{})}
    }catch(e){return {...evidence,ok:false,error:String(e.message)}}
  })
  const files=['source/clauses.cjs','source/read.cjs','source/terms.cjs','source/index.cjs','capacity/prepare.cjs',
    'capacity/graph.cjs','compile.cjs','trial/letters.cjs','public/permissions.cjs']
  return {subject:'public only, compile without simulation',version:Object.fromEntries(files.map(f=>[f,digest(fs.readFileSync(path.join(root,f),'utf8'))])),
    attempts:rows.length,failed:rows.filter(r=>!r.ok).length,actualCalls:0,rows}
}
module.exports={execute}
if(require.main===module){
  const result=execute()
  console.log(JSON.stringify(result,null,2))
  if(result.failed)process.exitCode=1
}
