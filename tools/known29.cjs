'use strict'
// The publication list is built only from explicitly public development
// inputs. Its hashes are loaded just by the reviewer.
const fs=require('node:fs'),a=require('node:assert/strict')
const {archive}=require('./run22.cjs')
const {known,setup}=require('../prototype/e2/blind/known.cjs')
const {crossing,flowers,fishing}=require('../prototype/e2/content/local.cjs')
const {signature,components}=require('../prototype/e2/before/review/novelty.cjs')
const {compile}=require('../prototype/e2/before/compile.cjs')
const {raw}=require('../prototype/e2/before/public/reference.cjs')
const list=new Set(),patterns=new Set(),subsets=new Set(),counts={}
function add(k,s){
  if(!s)return
  list.add(signature(s))
  patterns.add(signature(s,true))
  for(const {pattern} of components(s))subsets.add(pattern)
  counts[k]=(counts[k]??0)+1
}
for(const c of known())add('legacy',c.setup)
for(const {book,commands} of require('../evidence/e21/cases/inputs.json')){
  let at=book.start
  const inputs=[]
  for(const x of commands){
    if(x.advance!==undefined){at=x.advance;continue}
    if(x.proof)inputs.push({at,id:x.id,kind:'receipt',...x.proof})
    else inputs.push({at,id:x.id,actor:x.actor,kind:'attempt',action:x.action})
  }
  add('e21',setup(book,at,inputs))
}
for(const b of [crossing(),flowers(),fishing()])add('local',setup(b,b.start+6))
for(const t of Object.values(archive('evidence/e22/open-2/evidence.json.gz')))if(t.events)add('open',setup(t.book,t.now))
for(const n of ['hydro','restated','trading','scarcity','activity','cafe']){
  for(const v of compile(raw(n)).variants){
    add('transcribed',v.setup)
    add('transcribed',v.deleted)
  }
}
for(const x of ['D','E'])add('goals',JSON.parse(fs.readFileSync('prototype/e2/before/life/public/'+x+'.json')))
const area='evidence/e22-extension/'
const registration=JSON.parse(fs.readFileSync(area+'B/v1/registration.json'))
for(const s of Object.values(registration.setups))add('paired',s)
const {gunzipSync}=require('node:zlib')
for(const [family,name] of [['C','C/v1/trace.jsonl.gz'],['D','D/1/records.jsonl.gz'],['E','E/1/records.jsonl.gz']]){
  const rows=gunzipSync(fs.readFileSync(area+name)).toString('utf8').trim().split('\n')
  for(const row of rows)add(family,JSON.parse(row).setup)
}
// The diagnostics were added after the first archives. Include their initial
// programs even when a run stopped early, was fixed, or had no new outcome.
const {makeD,makeE,plan}=require('../prototype/e2/before/life/review-cases.cjs')
for(const name of plan.D.variants)add('supplement',makeD(name).setup)
for(const point of plan.E.points)for(const arm of ['joint','without-a','without-b'])
  add('supplement',makeE(point,arm).setup)
const previous=known(),initial=previous.find(x=>x.id==='S1').setup
for(const n of [0,1])add('prefix',{...initial,until:0,inputs:initial.inputs.slice(0,n)})
const story=previous.find(x=>x.id==='H01').setup
add('withdrawal',{...story,inputs:[...story.inputs,
  {at:809,id:'withdraw',kind:'receipt',message:'d1',to:'t',stage:'withdrawn'}]})
const fragments=[raw('trading').replace('，票号81','').replace('到第12格','到第3格'),
  '从第0格到第4格。yard是地点。r1是外控人，在yard，注意四周。画架是便携物，在yard，面积1方，质量1重。画架明确公用。干预i001在第3格由r1尝试拿取画架。']
for(const text of fragments)for(const v of compile(text).variants)add('fragments',v.setup)
for(const [group,items] of Object.entries(require('../prototype/e2/before/public/derivative-check.cjs').disclosed()))
  for(const s of items)add(group,s)
const out={format:'public-mechanisms/2',counts,components:[...subsets].sort(),programs:[...list].sort(),patterns:[...patterns].sort(),
  limitation:'structural filter only; prior disclosure, meanings and actual novelty require independent review'}
const file='prototype/e2/before/public-seen.json',bytes=Buffer.from(JSON.stringify(out,null,2)+'\n')
if(process.argv[2]==='--write')fs.writeFileSync(file,bytes,{flag:'wx'})
else if(process.argv[2]==='--review'){
  const prior=JSON.parse(fs.readFileSync(file))
  for(const group of ['patterns','programs','components'])for(const sha of (prior[group]??[]))a.ok(out[group].includes(sha),group)
  const target='runs/29-core/known-'+require('node:crypto').createHash('sha256').update(bytes).digest('hex').slice(0,12)+'.json'
  if(!fs.existsSync(target))fs.writeFileSync(target,bytes,{flag:'wx'})
  a.ok(bytes.equals(fs.readFileSync(target)))
  console.log(target)
  console.log({prior:prior.counts,after:out.counts,programs:list.size,patterns:patterns.size,components:subsets.size})
  process.exit(0)
}
a.ok(fs.readFileSync(file).equals(bytes))
console.log({counts,programs:list.size,patterns:patterns.size,components:subsets.size})
