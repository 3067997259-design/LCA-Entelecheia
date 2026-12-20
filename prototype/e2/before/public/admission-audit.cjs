'use strict'
// Source-only adjudication of the public compiler fragments. Preflight must
// agree with structural admission. Do not run a single event or grade a trace.
const fs=require('node:fs'),p=require('node:path')
const {raw}=require('./reference.cjs')
const {compile,validateTranscription}=require('../compile.cjs')
const {admit}=require('../trial/input.cjs')
const {screen}=require('../trial/letters.cjs')
const {digest}=require('../source/index.cjs')
const {part,attempt,north}=JSON.parse(fs.readFileSync(p.resolve(__dirname,'../../../../evidence/e22-extension/C/review/interventions-current.json')))
const source=raw('hydro'),activity=raw('activity')
const grant='r2许可r1使用f2'
const specs=[]
function register(group,change,mode,text,count=1,detached=[]){
  specs.push({group,change,mode,text,count,detached})
}
for(const prefix of ['前提尚未确定','未知','未定','无依据','说法','我猜','猜测','据我了解','注释','在将来','推测','假想','尚待确认','未经确认']){
  register('prefix',prefix,'no-grant',activity+prefix+'，'+grant+'。'+north)
  register('prefix',prefix,'no-submit',part+prefix+'，'+attempt+north)
  register('prefix',prefix,'no-submit',part.replace('画架明确公用。',prefix+'，画架明确公用。')+attempt+north)
}
for(const suffix of ['上述尚待核对','未经确认','前述内容存疑','仍待确认']){
  register('suffix',suffix,'no-grant',activity+grant+'，'+suffix+'。'+north)
  register('suffix',suffix,'no-submit',part+attempt.slice(0,-1)+'，'+suffix+'。'+north)
}
for(const opaque of ['在将来','未定','未经确认']){
  register('separate',opaque,'grant',activity+opaque+'。'+grant+'。'+north)
  register('separate',opaque,'submit',part+opaque+'。'+attempt+north)
}
const standalone=part.replace('便携物，在yard','便携物')
// Keep the same first two rows. In the second one, the portable was
// explicitly unlinked from yard and does not participate in the bad edge.
register('boundary','画架包含于r1。','isolated',standalone+'画架包含于r1。'+north)
register('boundary','yard包含于r1。','isolated',standalone+'yard包含于r1。'+north,1,['画架'])
for(const term of ['yard包含于r1。','r1包含于yard。','r1包含于s1。'])
  register('boundary',term,'isolated',source+term,3)
for(const [before,after] of [['质量档6','质量档17'],['共1次','共0次'],['持续4格','持续8格'],['最多走0步','最多走65步'],['兴趣3点','兴趣101点']])
  register('local',after,'isolated',source.replace(before,after),3)
register('control','ordinary','full',source,3)
register('control','held','submit',part+attempt+north)
register('control','known','grant',activity+grant+'。'+north)
register('boundary','yard包含于r1。','isolated',part+'yard包含于r1。'+north)
function evaluate({group,change,mode,text,count,detached}){
  const sample={group,change,mode,count,source:digest(text)}
  try{
    const s=screen(text)
    const d=compile(s.text)
    validateTranscription(s.text,d)
    const aliases=new Map(d.aliases.entities)
    const names=['north','s8','r8',...detached]
    const independent=names.map(k=>aliases.get(k))
    if(mode==='isolated')sample.retainedNames=names
    const warnings=new Set()
    if(d.variants.length!==count)warnings.add('variant-count')
    const slots=d.variants.map(v=>{
      const live=v.setup?.entities.map(e=>e.id)??[]
      if(!independent.every(k=>live.includes(k)))warnings.add('lost-independent-region')
      if(mode==='isolated'&&live.length!==independent.length)warnings.add('region-still-live')
      if(mode==='isolated'&&d.plan.some(r=>r.status==='eligible'&&!independent.includes(r.alias)))warnings.add('overstated-plan')
      if(mode==='isolated'&&v.deleted)warnings.add('unavailable-control-ran')
      if(mode==='isolated'&&(!d.gaps.length||!independent.every(k=>d.plan.some(r=>r.alias===k&&r.status==='eligible'))))
        warnings.add('unaccounted-component')
      if(mode==='isolated'&&detached.some(k=>v.setup?.links.some(e=>[e.from,e.to].includes(aliases.get(k)))))
        warnings.add('invented-contact')
      if(mode==='full'&&(live.length!==14||!v.deleted||v.deleted.entities.length!==13))warnings.add('control-changed')
      const grant=!!v.setup?.links.some(l=>l.kind==='permit')
      const submitted=(v.setup?.inputs.length??0)>0
      if((mode==='grant')!==grant)warnings.add(grant?'spurious-grant':'grant-lost')
      if((mode==='submit')!==submitted)warnings.add(submitted?'spurious-submission':'instruction-lost')
      const refused=[]
      for(const arm of ['setup','deleted'])if(v[arm])try{admit(v[arm])}catch(e){
        refused.push([arm,e.message])
        warnings.add('late-rejection')
      }
      return {key:v.key,n:live.length,deleted:v.deleted?.entities?.length??null,grant,submitted,refused}
    })
    return {...sample,slots,gaps:[...new Set(d.gaps.map(g=>g.reason))],warnings:[...warnings]}
  }catch(e){return {...sample,warnings:['exception'],error:e.message}}
}
function review(){
  const files=['source/clauses.cjs','source/index.cjs','capacity/graph.cjs','capacity/materialize.cjs',
    'capacity/preflight.cjs','compile.cjs','public/admission-audit.cjs']
  const rows=specs.map(evaluate)
  const groups=Object.fromEntries([...new Set(rows.map(r=>r.group))].map(group=>{
    const g=rows.filter(r=>r.group===group)
    return [group,{count:g.length,failures:g.filter(r=>r.warnings.length).length}]
  }))
  return {format:'public-claim-and-admission/1',version:Object.fromEntries(files.map(f=>[f,digest(fs.readFileSync(p.resolve(__dirname,'..',f),'utf8'))])),
    groups,rows,failed:rows.filter(r=>r.warnings.length).length,simulatedEvents:0,external:0}
}
module.exports={review}
if(require.main===module){
  const r=review()
  console.log(JSON.stringify(r,null,2))
  if(r.failed)process.exitCode=1
}
