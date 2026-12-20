'use strict'
// Two independent input routes. Structural references never call the parser.
// Neither the parser nor simulator receives this file or expected results.
const fs=require('node:fs'),p=require('node:path'),a=require('node:assert/strict')
const {gzipSync,gunzipSync}=require('node:zlib')
const {createHash}=require('node:crypto')
const {compile,compareTranscripts,validateTranscription}=require('../compile.cjs')
const {run}=require('../execute.cjs')
const {observe,known,verify}=require('../review.cjs')
const {admit}=require('../trial/input.cjs')
const {raw,control}=require('./reference.cjs')
const {declarations,research}=require('../capacity/catalog.cjs')
const plan=require('./register-C.json')
const {domains}=require('../../../../evidence/e22-extension/A/v1/hydro.json')
const {isDeepStrictEqual:equal}=require('node:util')
const sha=x=>createHash('sha256').update(x).digest('hex')
const canon=x=>Array.isArray(x)?x.map(canon):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canon(x[k])])):x
const digest=x=>sha(JSON.stringify(canon(x)))
const sources=()=>{
  const water=raw('hydro'),cafe=raw('cafe')
  return [
    ['hydro',water,'hydro'],['restated',raw('restated')+'r1又名晴汐。','hydro'],
    ['scarcity',raw('scarcity'),'scarcity'],['trading',raw('trading'),'trading'],
    ['mixed',water+cafe,'hydro'],['cafe',cafe,null],
    ['positive',water+'她肯定成功了吧？','hydro'],['negative',water+'她肯定没有成功吧？','hydro'],
    ['unbounded',water.replace(/^试验假设.+$/m,''),null],
    ['activity',raw('activity'),'activity']
  ]
}
const key=(name,v,arm,seed)=>[name,JSON.stringify(v),arm,seed].join('/')
function units(){
  const slots=[]
  for(const name of ['hydro','scarcity','trading','activity']){
    const remove=name==='hydro'?'channel':name==='activity'?'n3':null
    const probes=name==='hydro'?domains[0].values.map(v=>({[domains[0].path]:v})):[{}]
    for(const v of probes)for(const arm of remove?['ordinary','deleted']:['ordinary'])
      for(const seed of plan.seeds)slots.push({kind:'kernel',name,values:v,arm,seed,ref:null,setup:control(name,v,arm==='ordinary'?null:remove)})
  }
  return slots
}
function getReference(k){
  const {name,values,arm,seed}=k
  return key(name,values,arm,seed)
}
function conduct(){
  const slots=units(),sourcesMap={},forms={},coverage={},results=[],rows=[]
  const track=()=>({registered:0,complete:0,pending:0,failed:0,opportunities:0,events:0,matched:0,withoutReference:0})
  const kernel=track(),transcribed=track(),refs=new Map()
  const byGroup={}
  for(const [name,text,ref] of sources()){
    const form=compile(text)
    validateTranscription(text,form)
    sourcesMap[name]=text
    forms[name]=form
    const {claims,fields,terminals,supportedTerminals,unhandledClaims,distribution,exhaustive}=form.coverage
    coverage[name]={claims,fields,distribution,terminals,supportedTerminals,unhandledClaims,exhaustive,
      gaps:form.gaps.length,variants:form.variants.length,proposals:form.adjustments.length,bytes:Buffer.byteLength(JSON.stringify(form)),
      inputSha:sha(text),semantics:'human review pending'}
    a.equal(terminals,supportedTerminals)
    a.equal(unhandledClaims,0)
    a.equal(form.mode,'program')
    for(const v of form.variants)for(const arm of Object.hasOwn(v,'deleted')?['ordinary','deleted']:['ordinary']){
      for(const seed of plan.seeds)slots.push({kind:'transcribed',name,ref,values:v.values,arm,seed,setup:arm==='ordinary'?v.setup:v.deleted})
    }
  }
  a.equal(coverage.cafe.terminals,0)
  a.ok(coverage.mixed.gaps>0)
  for(const k of ['positive','negative','mixed','restated'])a.deepEqual(forms[k].variants,forms.hydro.variants)
  for(const k of ['hydro','trading','scarcity','activity'])a.equal(coverage[k].gaps,0)
  const formulas=Object.fromEntries(['positive','negative','restated','mixed'].map(k=>[k,compareTranscripts(forms.hydro,forms[k])]))
  for(const [i,slot] of slots.entries()){
    const {kind,name,values,arm,seed,ref,setup}=slot
    const target=kind==='kernel'?kernel:transcribed
    const item={ordinal:i+1,kind,name,arm,values,seed,ref,initial:setup?digest(setup):null}
    const expect=ref?refs.get(key(ref,values,arm,seed)):null
    const group=byGroup[kind+'/'+name]??=track()
    const add=(k,n=1)=>{target[k]+=n;group[k]+=n}
    add('registered')
    let trace=null,step='admission'
    try{
      if(!setup){
        a.ok(name==='cafe'||name==='unbounded'&&arm==='deleted')
        item.outcome='pending'
        item.issue='not-supported'
        add('pending')
      }else{
        admit(setup)
        if(expect){
          step='transcription'
          a.deepEqual(setup,expect.setup)
        }else a.ok(!ref)
        step='execution'
        trace=run(setup,seed)
        item.trace=digest(trace)
        const checked=verify(setup,seed,trace)
        add('opportunities',checked.opportunities)
        add('events',trace.events.length)
        item.checked=checked
        item.public=known(setup)
        if(expect)a.deepEqual(trace,expect.trace)
        step='observation'
        const measured=observe(trace)
        item.view=digest(measured)
        item.changes=measured.changes.length
        item.net=measured.net.length
        item.certificates=measured.effects.map(x=>({path:x.path,reason:x.reason}))
        if(kind==='kernel'){
          refs.set(getReference(slot),{setup,trace,measured})
        }else if(expect){
          a.deepEqual(measured,expect.measured)
          add('matched')
        }else add('withoutReference')
        item.outcome='complete'
        add('complete')
      }
    }catch(e){
      add('failed')
      item.outcome='error'
      item.firstDifference={step,code:e.code??'error',detail:e.message.slice(0,600)}
    }
    results.push(item)
    rows.push(JSON.stringify({ordinal:i+1,setup,trace}))
  }
  return {sourcesMap,forms,formulas,coverage,results,byGroup,kernel,transcribed,rows:rows.join('\n')+'\n'}
}
const format='public-C/1'
function payload(r){
  const json=value=>Buffer.from(JSON.stringify(value,null,2)+'\n')
  return {'sources.json':json(r.sourcesMap),'registrations.json':json(plan),'reports.json':json(r.results),
    'trace.jsonl.gz':gzipSync(r.rows,{level:9}),
    'transcriptions.jsonl.gz':gzipSync(Object.entries(r.forms).map(([name,form])=>JSON.stringify({name,form})).join('\n')+'\n',{level:9}),
    'capability-plan.json':json(Object.fromEntries(Object.entries(r.forms).map(([k,d])=>[k,d.plan]))),
    'gaps.json':json(Object.fromEntries(Object.entries(r.forms).map(([k,d])=>[k,d.gaps]))),
    'vocabulary.json':json({declarations,research}),'comparisons.json':json(r.formulas)}
}
function main(){
  const produce=process.argv[2]==='--capture',arg=process.argv[3]??''
  a.ok(produce||process.argv[2]==='--verify')
  const home=p.resolve(arg)
  if(produce){a.equal(p.dirname(home),p.resolve('runs/29-core'));fs.mkdirSync(home)}
  else a.equal(p.dirname(home),p.resolve('evidence/e22-extension/C'))
  const start=performance.now()
  const r=conduct(),data=payload(r)
  const index={format,tracks:{kernel:r.kernel,transcribed:r.transcribed},groups:r.byGroup,coverage:r.coverage,
    rawBytes:Buffer.byteLength(r.rows),externalCalls:0,files:Object.fromEntries(Object.entries(data).map(([k,b])=>[k,sha(b)]))}
  const io=(k,b)=>{
    const file=p.join(home,k)
    if(produce)fs.writeFileSync(file,b,{flag:'wx'})
    const restored=fs.readFileSync(file)
    if(k.endsWith('.gz'))a.ok(gunzipSync(b).equals(gunzipSync(restored)),k)
    else a.ok(b.equals(restored),k)
  }
  for(const [k,b] of Object.entries(data))io(k,b)
  const cost={ms:performance.now()-start,peakKiB:process.resourceUsage().maxRSS,sourceCount:Object.keys(r.forms).length}
  if(produce)fs.writeFileSync(p.join(home,'index.json'),JSON.stringify({...index,cost},null,2)+'\n',{flag:'wx'})
  const {cost:actual,...saved}=JSON.parse(fs.readFileSync(p.join(home,'index.json')))
  a.ok(equal(index,saved),'index')
  console.log(JSON.stringify({tracks:index.tracks,rawBytes:index.rawBytes,files:index.files,cost},null,2))
  a.equal(r.kernel.registered,30)
  a.equal(r.kernel.complete,r.kernel.registered)
  a.equal(r.transcribed.matched,102)
  a.equal(r.transcribed.pending,6)
  a.equal(r.transcribed.withoutReference,3)
  a.equal(r.transcribed.failed,0)
}
if(require.main===module)main()
module.exports={conduct,units}
