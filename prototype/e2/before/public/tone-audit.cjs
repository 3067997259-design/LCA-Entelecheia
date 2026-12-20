'use strict'
// Read the preserved independent review rows, never any user material.
// Validate complete public traces even when the attempted operation vanished.
const fs=require('node:fs'),p=require('node:path'),a=require('node:assert/strict')
const {digest}=require('../source/index.cjs')
const {screen}=require('../trial/letters.cjs')
const {compile,validateTranscription}=require('../compile.cjs')
const {admit}=require('../trial/input.cjs')
const {run}=require('../execute.cjs')
const {verify}=require('../review.cjs')
const read=name=>fs.readFileSync(p.join(__dirname,name),'utf8')
const activity=read('activity.txt')
const casebook=family=>JSON.parse(read('../../../../evidence/e22-extension/A/authority/'+family+'-raw.json'))
const hash=x=>digest(JSON.stringify(x))
function test(text){
  const checked=screen(text)
  a.equal(checked.text.length,text.length)
  const x=compile(checked.text)
  validateTranscription(checked.text,x)
  const setup=x.variants[0]?.setup
  const grant=!!setup?.links.some(r=>r.kind==='permit')
  const gaps=x.gaps.map(g=>g.reason)
  const item={source:digest(text),clean:digest(checked.text),screen:checked.excluded,grant,gaps,
    setup:setup?hash(setup):null,applications:setup?.inputs.length??null,trace:null,actual:[]}
  if(!setup)return item
  a.ok(admit(setup))
  const trace=run(setup,17)
  verify(setup,17,trace)
  item.trace=hash(trace)
  item.actual=trace.events.filter(e=>['take','borrow','answer','place','giveBack'].includes(e.action.op))
    .map(e=>[e.at,e.action.op,e.result.status,e.result.code])
  item.events=trace.events.length
  item.opportunities=trace.events.reduce((n,r)=>n+(r.audit?.windows?.length??0),0)
  return item
}
function rescan(){
  const first=test(activity),rows=[]
  a.ok(!first.grant&&first.trace)
  const cases=['mixed','framing','authority'].map(family=>[family,casebook(family)])
  const identity=['source/clauses.cjs','source/read.cjs','source/index.cjs','source/terms.cjs',
    'capacity/prepare.cjs','capacity/graph.cjs','trial/letters.cjs','compile.cjs','public/tone-audit.cjs']
  for(const [family,{part,attempt,north,rows:old}] of cases){
    for(const [i,c] of old.entries()){
      const prefix=c.layer==='public'?part.replace('画架明确公用。',''):part
      const text=family==='authority'?activity+c.term+'。':family==='mixed'?part+c.term+'。'+attempt+north:
        prefix+c.term+(c.layer==='public'?attempt:'')+north
      const observed=test(text),warnings=[]
      const expected=family==='mixed'?Number(c.expected==='submit'):c.expected
      if(family==='authority'){
        a.equal(c.hash,digest(activity))
        if(c.group==='granted'){
          if(!observed.grant||!observed.trace||observed.trace===first.trace)warnings.push('explicit-grant')
        }else{
          if(observed.grant)warnings.push('spurious-grant')
          if(c.group!=='ineligible'&&(observed.setup!==first.setup||observed.trace!==first.trace))
            warnings.push('unjustified-departure')
        }
      }else{
        if(observed.applications!==expected)warnings.push('application-count')
        if(observed.actual.filter(e=>e[1]==='take'&&e[2]==='ok').length!==expected)warnings.push('take-count')
        if(!observed.trace)warnings.push('lost-independent-component')
      }
      const contaminated=c.group==='question'||c.why==='within question'
      if(!!observed.screen.length!==contaminated)warnings.push('screen')
      rows.push({family,n:i+1,term:c.term,condition:c.group??c.expected,previouslyFailed:c.failure,observed,warnings})
    }
  }
  const totals=Object.fromEntries(cases.map(([name])=>{
    const group=rows.filter(r=>r.family===name)
    return [name,{count:group.length,previous:group.filter(r=>r.previouslyFailed).length,
      failed:group.filter(r=>r.warnings.length).length,traces:group.filter(r=>r.observed.trace).length,
      events:group.reduce((n,r)=>n+(r.observed.events??0),0),windows:group.reduce((n,r)=>n+(r.observed.opportunities??0),0)}]
  }))
  return {scope:'public phrasing probes, no novel material or authority',seed:17,version:Object.fromEntries(identity.map(f=>[f,digest(read('../'+f))])),
    totals,baseline:first,rows,external:0}
}
module.exports={rescan}
if(require.main===module){
  const out=rescan()
  console.log(JSON.stringify(out,null,2))
  if(out.rows.some(r=>r.warnings.length))process.exitCode=1
}
