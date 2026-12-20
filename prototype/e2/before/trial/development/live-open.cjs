'use strict'
// Reproduce the public scheduling-only counterexample from the pairs review.
// The underlying world, horizon, questions and choices are fixed on both runs.
const fs=require('node:fs')
const path=require('node:path')
const {Trial}=require('../session.cjs')
const {proposal,question,register}=require('../pilot.cjs')
const {digest,sha}=require('../data.cjs')
const root=path.resolve(__dirname,'../..')
const ctrl=()=>digest(['review.cjs','review/open.cjs','review/witness.cjs','trial/pairing.cjs','trial/judgment.cjs',
  'trial/score.cjs','pairs/difference.cjs','pairs/ledger.cjs','public/hydro.txt'].map(name=>[name,sha(fs.readFileSync(path.join(root,name)))]))
const edition=ctrl()
const parent=path.resolve(root,'../../../runs/29-trial')
fs.mkdirSync(parent,{recursive:true})
const base=fs.mkdtempSync(path.join(parent,'open-'))
const t=new Trial({base,edition,mode:'public',guard:ctrl})
const raw=fs.readFileSync(path.join(root,'public/hydro.txt'),'utf8')
const short=raw.replace('到第12格','到第4格')
const {head}=t.firstLetter(Buffer.from(short))
const one=t.transcribe(head,'A',proposal(2)),two=t.transcribe(head,'B',proposal(3))
const compared=t.compare(head,one.seal,two.seal)
const world=t.lockWorld(compared.comparison)
const plan=t.world(world.worldPin)
const q=t.secondLetter(world.worldPin,question(true))
const reg=t.criteria(q.questionPin,register(plan,true))
const gate=t.lockCriteria(reg.digest)
const run=t.run(gate.criteriaPin)
const again=t.replay(gate.criteriaPin,run.pin)
const {report,scorePin}=t.score(gate.criteriaPin,run.pin,again.pin)
const pairs=report.pairing.transcriptions
const reply={edition,base,scope:'published comparison, scheduling only',mode:report.mode,known:report.slots.every(s=>s.known),
  original:sha(Buffer.from(raw)),programs:run.results.map(x=>x.input),traces:run.results.map(x=>x.trace),
  seals:[world.worldPin,gate.criteriaPin,run.pin,again.pin,scorePin],counts:report.counts,
  changed:pairs.different,total:pairs.total,perCheck:pairs.perCheck,
  witnesses:pairs.witnesses,deleted:report.pairing.transcriptionsDeleted??null,
  first:pairs.witnesses.map(x=>x.firstDifference),diagnostics:report.firstDifference,
  isolation:report.methods.scope,transfer:report.transfer,cost:report.resources}
reply.pass=reply.changed===0&&reply.total===3&&reply.first.every(x=>x===null)&&
  Object.values(reply.perCheck).every(x=>x.different===0&&x.comparable===3)&&
  reply.witnesses.every(x=>x.scanChanged===true&&x.schedulingOnly===true)
console.log(JSON.stringify(reply,null,2))
if(!reply.pass)process.exitCode=1
