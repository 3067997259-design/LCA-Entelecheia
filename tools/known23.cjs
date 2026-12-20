'use strict'
// Generate scorer-side exclusions from material already public in this
// project. Identical programs are not new combinations. A non-match never
// certifies novelty. Don't load submissions, scores, answers or model data.
const fs=require('node:fs'),a=require('node:assert/strict')
const {archive}=require('./run22.cjs')
const {known,setup}=require('../prototype/e2/blind/known.cjs')
const {anonymize}=require('../prototype/e2/blind/aliases.cjs')
const {identify}=require('../prototype/e2/blind/fingerprint.cjs')
const {crossing,flowers,fishing}=require('../prototype/e2/content/local.cjs')
const index=new Set(),counts={}
function add(group,s){
  const {w}=anonymize({setup:s},{checks:[]})
  index.add(identify(w.setup).mechanism)
  counts[group]=(counts[group]??0)+1
}
for(const {setup:s} of known())add('pilot',s)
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
for(const trace of Object.values(archive('evidence/e22/open-2/evidence.json.gz'))){
  if(!trace.events)continue
  a.ok(trace.events.every(r=>r.actor==='@nature'||r.actor==='@community'))
  add('open2',setup(trace.book,trace.now))
}
a.deepEqual(counts,{pilot:5,e21:32,local:3,open2:363})
const file='prototype/e2/blind/published.json'
const value={format:'known/1',counts,identities:[...index].sort()}
const b=Buffer.from(JSON.stringify(value,null,2)+'\n')
if(process.argv[2]==='--write')fs.writeFileSync(file,b,{flag:'wx'})
a.ok(fs.readFileSync(file).equals(b))
console.log(JSON.stringify({counts,distinct:index.size}))
