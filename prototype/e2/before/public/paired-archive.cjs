'use strict'
// Read-only inputs: the *already registered* B four-corner study and the F/06
// fault codes. No execution, generation, controller, intake or author entry.
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib')
const assert=require('node:assert/strict')
const {createHash}=require('node:crypto')
const review=require('../review.cjs')
const {pairReview}=require('../trial/pairing.cjs')
const {digest,equal}=require('../trial/data.cjs')
const root=path.resolve(__dirname,'../../../..')
const folder=path.join(root,'evidence/e22-extension/F/pairing')
const registration=require(path.join(folder,'registration.json'))
const hash=x=>createHash('sha256').update(x).digest('hex')
const pairing='prototype/e2/before/trial/pairing.cjs'
const sha=hash(fs.readFileSync(path.join(root,pairing)))
const expected=registration.trialChecks
const fields=expected.relation.fromAnchor
const inputs=new Map()
function read(file){
  if(!inputs.has(file)){
    const buf=fs.readFileSync(path.join(root,file))
    assert.equal(hash(buf),registration.sources[file],file)
    inputs.set(file,JSON.parse(file.endsWith('.gz')?zlib.gunzipSync(buf):buf))
  }
  return inputs.get(file)
}
const old=name=>read('evidence/e22-extension/B/v1/'+name)
const archive=old('archive.json.gz'),plan=old('registration.json'),rows=old('rows.json')
const b=old('sensitivity.json').find(x=>x.family===registration.family).results.r3Use
const fault=read('evidence/e22-extension/F/06/live-faults.json')
const unchanged='prototype/e2/before/pairs/sensitivity.cjs'
assert.equal(hash(fs.readFileSync(path.join(root,unchanged))),registration.sources[unchanged])
const ids=new Map(registration.order.map((x,i)=>[x,'v00'+(i+1)]))
const query=[
  {id:'third',kind:'observe',side:'both',query:{kind:'link',relation:'uses',from:'r3',to:'s3',at:4}},
  {id:'request',kind:'observe',side:'both',query:{kind:'window',subject:'r3',ordinal:1,field:'attempt',at:4}}
]
const original=new Map()
for(const trial of plan.trials.filter(t=>t.family===registration.family)){
  const point=fields.map(p=>trial.fields[p]).join('/')
  const key=ids.get(point)
  assert(key&&registration.seeds.includes(trial.seed))
  const row=rows.find(r=>r.key===trial.key)
  assert.equal(row.status,'ok')
  const outputs=[]
  for(const [i,arm] of registration.arms.entries()){
    const slot=plan.slots.find(s=>s.slot===trial.slots[arm]),record=archive.slots[slot.slot]
    const setup=plan.setups[slot.setup],trace=archive.traces[record.output]
    assert.equal(slot.forced,null)
    assert.equal(slot.seed,trial.seed)
    assert.equal(record.status,'ok')
    review.verify(setup,trial.seed,trace)
    const results=query.map(c=>review.observe(trace,c.query))
    outputs.push(results)
    const coord=[key,i?'deleted':'ordinary',trial.seed].join(':')
    assert(!original.has(coord))
    original.set(coord,{trace,setup,results,values:trial.fields,output:record.output,scan:digest(review.observe(trace))})
  }
  assert.equal(outputs[0][0].value!==outputs[1][0].value,row.checks.r3Use)
  assert.equal(outputs[0][1].value!==outputs[1][1].value,row.checks.r3Request)
}
assert.equal(original.size,registration.slots)
// The adapter only projects the two archived predicates. Failure probes mask
// existing receipts without generating traces, rerunning work or inventing outcomes.
function frame(options={}){
  const {A,B}=options.selection??expected.overlap
  const order=registration.order.filter(k=>k!==options.omit)
  const selected={A:A.filter(k=>order.includes(k)).map(k=>ids.get(k)),B:B.filter(k=>order.includes(k)).map(k=>ids.get(k))}
  const variants=[],programs=[],slots=[],traces=new Map()
  const checks=query.map(c=>({...c,side:options.side??c.side}))
  const arms=['ordinary','deleted']
  for(const point of order){
    const key=ids.get(point),variant={key}
    for(const arm of arms){
      const id='P'+String(programs.length+1).padStart(3,'0')
      variant[arm]=id
      for(const [s,seed] of registration.seeds.entries()){
        const {trace,setup,values,results,scan}=original.get([key,arm,seed].join(':'))
        if(s===0){
          programs.push({id,setup,bindings:[{key,arm}]})
          variant.values=values
        }else assert.deepEqual(programs.at(-1).setup,setup)
        let failure=null
        if(options.failure==='all'||(options.failure==='cut-budget'&&arm==='deleted'))
          failure=fault.budget.measured.firstCodes.find(c=>c==='event-budget')
        if(options.failure==='run'||options.failure==='replay'){
          const codes=fault[options.failure].measured
          const code=options.failure==='run'?codes.firstCodes[s]:codes.coldCodes[s]
          if(code!=='settled')failure=(options.failure==='replay'?'replay-':'')+code
        }
        const slot=slots.length+1,first={status:failure?.startsWith('replay-')||!failure?'complete':'error',trace:digest(trace)}
        const item={id,seed,slot,first,verified:!failure,problem:failure,candidates:[],checks:[],scan}
        for(const [j,c] of checks.entries())if(c.side==='both'||c.side===arm){
          const shared={id:c.id,key,arm,program:id,query:c.query,kind:c.kind,mandatory:true}
          item.checks.push(failure?{...shared,passed:false,category:'error',reason:failure}:
            {...shared,passed:true,status:'ok',category:'simulated',actual:results[j].value,seq:results[j].seq,effect:results[j].effect})
        }
        // Candidates are not inferred from readings in this calibration.
        if(!failure)traces.set(slots.length,{reply:{trace}})
        slots.push(item)
      }
    }
    variants.push(variant)
  }
  const uncovered=registration.order.length-order.length
  const provenance={coverage:{registered:variants.length,uncovered,exhaustive:!uncovered,pending:0}}
  const ctx={world:{variants,programs,selected,provenance},checks}
  return {ctx,slots,first:traces}
}
function replay(options={}){
  const {ctx,slots,first}=frame(options)
  const result=pairReview(review,ctx,first,slots)
  assert.equal(result.technical,0)
  return result
}
const sample=t=>t?{classification:t.classification,inSample:t.inSample??null,statuses:t.statuses,
  tested:t.tested,unknown:t.unknown,within:t.within,between:t.between,minimal:t.minimal.map(x=>x.fields),
  fromBaseline:t.fromBaseline.map(x=>x.fields),joint:t.joint.map(x=>x.fields)}:null
function digestReport(r){
  const t=r.dependence[0]
  return {
    ordinary:r.transcriptions.perCheck.third,deleted:r.transcriptionsDeleted.perCheck.third,
    request:r.transcriptions.perCheck.request,own:r.deletion.perCheck.third,
    pairs:r.transcriptions.witnesses.filter(w=>w.seed===17).map(w=>[w.firstKey,w.secondKey]),
    primary:sample(t.results['value-third']),ask:sample(t.results['value-request']),
    cut:sample(t.deleted?.results['value-third']),deletion:sample(t.results['deletion-third']),
    coverage:t.coverage,denominator:t.population??null
  }
}
function summary(){
  const raw={
    overlap:replay(),swapped:replay({selection:{A:expected.overlap.B,B:expected.overlap.A}}),
    same:replay({selection:{A:registration.order,B:registration.order}}),
    opposite:replay({selection:expected.flip}),cutOnly:replay({side:'deleted'}),
    missing:replay({selection:expected.flip,omit:'2/1'}),allFailures:replay({failure:'all'}),
    budget:replay({failure:'cut-budget'}),interruption:replay({failure:'run'}),cold:replay({failure:'replay'})
  }
  const results=Object.fromEntries(Object.entries(raw).map(([k,x])=>[k,digestReport(x)]))
  const {overlap:a,swapped:z,same,cold,opposite,cutOnly,missing,budget,interruption,allFailures}=results
  const full=(v,d,t)=>v.different===d&&v.total===t&&v.comparable===t&&v.undecided===0
  const partial=(v,t)=>v.undecided===t&&v.total===t&&!v.comparable&&!v.different
  const joint=q=>!!q&&equal(q.fromBaseline,[fields])&&equal(q.joint,[fields])&&
    equal(q.within,b.within)&&equal(q.between,b.between)
  const checks={
    overlap:full(a.ordinary,6,12)&&full(a.deleted,0,12)&&full(a.request,6,12),
    reversed:equal(a.ordinary,z.ordinary)&&equal(a.deleted,z.deleted)&&equal(a.deletion,z.deletion)&&
      equal(a.primary,z.primary)&&equal(a.ask,z.ask)&&equal(a.cut,z.cut),
    same:full(same.ordinary,0,12)&&full(same.deleted,0,12),
    opposed:full(opposite.ordinary,3,3)&&full(opposite.deleted,0,3),
    allCorners:joint(a.deletion)&&joint(a.primary),
    nominal:joint(a.ask),
    deletedOnly:cutOnly.cut?.classification==='stable'&&cutOnly.cut.tested===12,
    unresolved:partial(missing.ordinary,3)&&missing.primary?.classification==='undetermined'&&
      missing.primary?.inSample==='stable'&&missing.denominator?.uncoveredSlots===3,
    cutFailure:partial(budget.own,12)&&budget.deletion?.statuses.budget===12&&budget.cut?.statuses.budget===12,
    allFailed:allFailures.primary?.statuses.budget===12&&allFailures.ask?.statuses.budget===12&&
      allFailures.cut?.statuses.budget===12&&allFailures.deletion?.classification==='undetermined',
    interrupted:interruption.primary?.statuses.interrupted===8&&interruption.primary?.tested===4,
    coldInterrupted:cold.primary?.statuses.interrupted===8&&cold.primary?.tested===4
  }
  const failed=Object.keys(checks).filter(k=>!checks[k])
  return {format:'paired-projection/1',runtime:process.version,hash:sha,source:registration.source,
    adapter:hash(fs.readFileSync(__filename)),traces:original.size,checks,failed,results}
}
if(require.main===module){
  const report=summary()
  const state=sha===registration.sources[pairing]?'before':'after'
  const file=path.join(folder,state+'.json')
  if(process.argv[2]==='--record')fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
  else if(process.argv[2]==='--verify')assert.deepEqual(report,JSON.parse(fs.readFileSync(file)))
  else assert.equal(process.argv.length,2)
  console.log(JSON.stringify({state,sha,traces:report.traces,checks:report.checks,failed:report.failed}))
  if(report.failed.length&&process.argv[2]!=='--verify')process.exitCode=1
}
module.exports={frame,replay,summary}
