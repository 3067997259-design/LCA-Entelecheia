'use strict'
// Run in a new directory. Publication copies only anonymous public material.
const node=require('node:process'),fs=require('node:fs'),p=require('node:path'),a=require('node:assert/strict')
const {extract,audit,digest}=require('../source/index.cjs')
const base=require('./register-A.json')
const original=name=>fs.readFileSync(p.join(__dirname,name+'.txt'),'utf8')
function exercise(){
  const samples={hydro:original('hydro'),restated:original('restated'),cafe:original('cafe'),
    rhetoric:'r2不注意四周。s1可能开放。希望店主许可晴汐使用画架。画架可能在店里。晴汐说：“店主已经同意了”。允许第3格拿取。',
    time:'干预i001在第3格由r2尝试拿取画架。',silent:original('hydro').replace(/^试验假设.+$/m,''),
    opposed:'r2注意四周。r2不注意四周。',translation:'每格10分钟。读者甲的时长为20分钟。'}
  const ledgers={},coverage={},negative=[],pins={}
  for(const [key,text] of Object.entries(samples)){
    const d=extract(text)
    pins[key]=digest(text)
    ledgers[key]=d
    coverage[key]=audit(text,d)
    a.equal(d.coverage.unhandledClaims,0)
    a.equal(d.coverage.fields,d.coverage.supported)
  }
  function fault(name,key,path,issue,fn){
    const d=structuredClone(ledgers[key]),get=path=>d.fields.find(f=>f.path===path)
    const prior=get(path)??null,before=structuredClone(prior)
    fn(prior,d,get)
    const after=get(path)??null
    let message=null
    try{audit(samples[key],d)}catch(e){message=e.message}
    negative.push({name,key,path,before,after,expected:'reject '+issue,actual:message})
    a.ok(message?.includes(issue),name+' '+message)
  }
  function add(name,key,path,value,certainty){
    fault(name,key,path,path,(_,d)=>d.fields.push({...d.fields[0],path,source:'explicit',value,claims:[d.claims.find(c=>c.certainty===certainty).id]}))
  }
  const duration='entity/r2/v/duration',assign=value=>f=>Object.assign(f,{source:'explicit',value})
  fault('unsupported-duration','hydro',duration,duration,assign(2))
  add('arbitrary-capacity','cafe','entity/咖啡馆/v/capacity',6,'known')
  fault('misbound-interest','hydro','entity/r2/v/interest','entity/r2/v/interest',(f,_,get)=>f.claims=get('entity/r1/v/interest').claims)
  fault('lost-negative','rhetoric','entity/r2/v/attention','entity/r2/v/attention',assign(true))
  add('possible-as-real','rhetoric','entity/s1/v/active',true,'possible')
  add('wish-as-permit','rhetoric','link/permit/画架/晴汐',true,'wish')
  add('unlicensed-time','rhetoric','input/i001/at',3,'allowed')
  add('unsupported-link','rhetoric','link/at/画架/店里',true,'possible')
  fault('new-purpose','hydro','entity/s1/v/services','entity/s1/v/services',assign(['wash','trade']))
  fault('cyclic-evidence','hydro','time/until','cycle',f=>f.parents=[f.path])
  fault('wrong-unit','translation','entity/读者甲/v/duration','entity/读者甲/v/duration',f=>f.unit='slots')
  fault('clashing-values','opposed','entity/r2/v/attention','entity/r2/v/attention',assign(true))
  fault('silent-default','silent',duration,duration,f=>Object.assign(f,{source:'rule',value:0}))
  fault('source-overlap','cafe','entity/咖啡馆/condition','claim',(_,d)=>d.claims[1].end++)
  fault('claim-omission','hydro','claim','claim',(_,d)=>d.claims.pop())
  fault('raw-changed','hydro','document','document',(_,d)=>d.documents[0].digest=pins.restated)
  add('endorsement-from-rumor','rhetoric','link/permit/画架/晴汐',true,'reported')
  fault('missing-structural-edge','hydro','link/at/s1/yard','link/at/s1/yard',(f,d)=>d.fields.splice(d.fields.indexOf(f),1))
  a.deepEqual(negative.map(r=>r.name),base.mandatoryRejections)
  fault('wrong-intervention','time','input/i001/at','input/i001/at',assign(2))
  fault('unit-recalculation','translation','entity/读者甲/v/duration','recompute',f=>f.value=1)
  add('unjustified-intention','cafe','entity/老板/v/need','trade','known')
  add('unjustified-deficit','cafe','entity/咖啡馆/loss',1,'known')
  const semantic=d=>d.fields.map(({path,source,value,unit,domain})=>[path,source,value,unit,domain])
  a.deepEqual(semantic(ledgers.hydro),semantic(ledgers.restated))
  return {ledgers,samples,negative,result:{version:'A/1',baseline:base.baseline,coverage,pins,controls:negative.length,
    rejected:negative.filter(r=>r.actual).length,sameSemantics:true,claimsUnresolved:Object.values(coverage).reduce((n,x)=>n+x.unhandledClaims,0),
    externalCalls:0,executions:0,manualSemanticRating:'pending',limits:base.cutoffs}}
}
if(require.main===module){
  const root=p.resolve(node.argv[2]??'')
  a.equal(p.dirname(root),p.resolve('runs/29-core'))
  const time=performance.now(),{ledgers,samples,negative,result}=exercise()
  fs.mkdirSync(root)
  const write=(file,data)=>fs.writeFileSync(p.join(root,file),data,{flag:'wx'})
  for(const [key,m] of Object.entries(ledgers))write(key+'.json',JSON.stringify(m)+'\n')
  write('samples.json',JSON.stringify(samples,null,2)+'\n')
  write('field-sources.jsonl',ledgers.hydro.fields.map(f=>JSON.stringify(f)).join('\n')+'\n')
  write('differences.json',JSON.stringify(negative,null,2)+'\n')
  result.cost={elapsedMs:performance.now()-time,peakKiB:node.resourceUsage().maxRSS}
  result.hashes=Object.fromEntries(fs.readdirSync(root).sort().map(k=>[k,digest(fs.readFileSync(p.join(root,k),'utf8'))]))
  write('index.json',JSON.stringify(result,null,2)+'\n')
  console.log({coverage:result.coverage.hydro,rejected:result.rejected,controls:result.controls,cost:result.cost})
}
module.exports={exercise}
