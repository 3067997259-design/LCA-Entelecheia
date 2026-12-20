'use strict'
// Compare actual behavior with a changed, never depleted public starting value.
// The predeclared interest-domain variant compiles to exactly the two literal
// source substitutions in the original reviewer's control.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {compile}=require('../../compile.cjs')
const {run}=require('../../execute.cjs')
const {verify,observe,compare}=require('../../review.cjs')
const {Trial}=require('../session.cjs')
const {json,sha,digest,equal}=require('../data.cjs')
const out=path.resolve(__dirname,'../../../../../runs/29-trial')
fs.mkdirSync(out,{recursive:true})
const base=fs.mkdtempSync(path.join(out,'value-'))
const paper=fs.readFileSync(path.resolve(__dirname,'../../public/hydro.txt'),'utf8')
const sources=[paper,paper.replace('兴趣3点','兴趣4点')]
const baseline=sources.map(t=>compile(t).variants[0])
const traces=baseline.map(v=>run(v.setup,17))
for(const [i,v] of baseline.entries())verify(v.setup,17,traces[i])
const direct=compare(...traces)
const raw=paper.replace('兴趣3点','兴趣未明').replace('短暂工作，时长未明','持续1格')
  .replace(/试验假设r2.+。/,'试验假设r1的兴趣取3、4点。')
const edition=digest('public-initial-interest-control')
const t=new Trial({base,edition,mode:'public',guard:()=>edition})
const first=t.firstLetter(Buffer.from(raw))
const seals=[3,4].map((v,i)=>t.transcribe(first.head,i===0?'A':'B',json({writer:'public',
  session:'same-public',method:'assisted',seenOther:false,seenResults:false,seenQuestion:false,
  choices:{'entity/r1/v/interest':v}})))
const comparison=t.compare(first.head,...seals.map(x=>x.seal))
const world=t.lockWorld(comparison.comparison)
const plan=t.world(world.worldPin)
assert.equal(plan.variants.length,2)
for(const [i,c] of plan.variants.entries())for(const arm of ['ordinary','deleted'])
  assert.deepEqual(plan.programs.find(p=>p.id===c[arm]).setup,arm==='ordinary'?baseline[i].setup:baseline[i].deleted)
const q=t.secondLetter(world.worldPin,Buffer.from('后来有哪些变化'))
const spec=t.criteria(q.questionPin,json({format:'criteria/2',checks:[{id:'all',kind:'open',side:'both',source:{from:1,to:1}}]}))
const k=t.lockCriteria(spec.digest).criteriaPin
const a=t.run(k),b=t.replay(k,a.pin)
const {report,scorePin}=t.score(k,a.pin,b.pin)
const same=equal(observe(traces[0]),observe(traces[1]))
const answer={base,scope:'public-hydro-interest-only',source:raw,paper:sha(Buffer.from(paper)),
  programs:a.results.map(x=>x.input),traces:a.results.map(x=>x.trace),seals:[first.head,world.worldPin,k,a.pin,b.pin,scorePin],
  direct:{sameScan:same,trace:traces.map(digest),changed:direct.changed,counts:direct.counts,
    first:direct.firstDifference,initialValues:[3,4]},
  comparison:{comparable:comparison.difference.comparable,different:comparison.difference.differing},
  calibration:{ordinary:report.pairing.transcriptions,deleted:report.pairing.transcriptionsDeleted},
  counts:report.counts,gates:report.gates,external:0,resources:report.resources}
answer.pass=same&&report.gates.integrity&&!direct.changed&&!direct.firstDifference&&
  answer.comparison.different===1&&Object.values(answer.calibration).every(x=>x.different===0&&x.total===3&&
    x.comparable===3&&x.perCheck.all.different===0&&x.witnesses.every(r=>r.scanChanged===false))
console.log(JSON.stringify(answer,null,2))
if(!answer.pass)process.exitCode=1
