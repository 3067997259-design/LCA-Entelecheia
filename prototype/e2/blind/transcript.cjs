'use strict'
// This layer is human-facing and NEVER loaded into the execution worker.
const {keys,token,nat}=require('../kernel/store.cjs')
const {schema}=require('../rules/ordinary.cjs')
const {identity}=require('../rules/expansion.cjs')
const {limits,compile,named,list,unique}=require('./program.cjs')
const {validate}=require('./measure/read.cjs')
const {strict,text,must,fingerprint,sha}=require('./bytes.cjs')
const {anonymize}=require('./aliases.cjs')
const {decision}=require('./measure/query.cjs')
const files=['worlds.json','criteria.json','mapping.json']
const section={entities:'entity',links:'link',cells:'cell',inputs:'input'}
const textKey=x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=400&&!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(x)
function sources(blobs){
  const names=Object.keys(blobs)
  must(names.includes('original'),'no-original')
  const count=names.length-1-Number(names.includes('notes'))
  must(count<=limits.clarifications,'clarifications')
  const lines={}
  for(const name of names){
    must(name==='notes'||name==='original'||Array.from({length:count},(_,i)=>'clarification-'+(i+1)).includes(name),'unknown-source')
    const raw=blobs[name]
    must(raw.length<=limits.sourceBytes,'source-size')
    const body=text(raw)
    must(body.trim().length>0,'blank-source')
    lines[name]=body.split(/\r\n|\r|\n/)
    must(lines[name].length<=limits.sourceLines,'source-lines')
  }
  return lines
}
function matching(v,q){
  if(q.kind==='exists'||q.kind==='link'||q.kind==='saw')return typeof v==='boolean'
  if(q.kind==='action')return token(v)
  if(q.kind==='distance')return v===null||nat(v)
  if(q.kind==='window'){
    if(q.field==='available'){
      if(!Array.isArray(v))return false
      unique(v)
      return true
    }
    if(q.field==='attempt')return v===null||named(v)
    return ['used','wait','contested'].includes(v)
  }
  const type=schema[q.field]
  if(Array.isArray(type))return type.includes(v)
  return type==='boolean'?typeof v==='boolean':nat(v)
}
function perSeed(expected){
  if(expected&&typeof expected==='object'&&!Array.isArray(expected)){
    keys(expected,['perSeed'])
    list(expected.perSeed,limits.seeds.length,limits.seeds.length)
    return expected.perSeed
  }
  return limits.seeds.map(()=>expected)
}
function checkSpec(c,setup){
  if(c.type==='gap'||c.type==='outside'){
    keys(c,['id','type','reason'])
    must((c.type==='gap'?['missing-law','unknown-parameter','ambiguous','no-evidence']:
      ['unsupported','uncovered','over-limit']).includes(c.reason),'reason')
    return
  }
  must(setup,'no-program')
  if(c.type==='unknown')keys(c,['id','type','query'])
  else{
    keys(c,['id','type','query','expected'])
    must(['exact','barrier'].includes(c.type),'type')
  }
  const q=c.query
  validate(q)
  must(q.at>=setup.start&&q.at<=setup.until,'check-time')
  const entities=new Map(setup.entities.map(e=>[e.id,e]))
  const declared=x=>entities.has(x)||setup.cells.some(c=>identity(c)===x)||
    setup.inputs.some(d=>d.action?.op==='collect'&&d.action.instance===x)
  if(q.kind==='action'){
    must(decision(q.id)&&(q.id.startsWith('@')||setup.inputs.some(x=>x.id===q.id&&x.at<=q.at)),'check-id')
  }else if(q.kind==='window'){
    must(entities.get(q.subject)?.caps.some(x=>x==='routine'||x==='market'),'window-subject')
  }else if(q.kind==='saw'){
    must(entities.get(q.who)?.caps.includes('person')&&(declared(q.subject)||setup.cells.some(c=>c.unit===q.subject)),'check-observer')
  }else if(q.kind==='distance'){
    must([q.from,q.to].every(x=>entities.get(x)?.caps.includes('place')),'check-topology')
  }else if(q.kind==='link')must(q.from!==q.to&&[q.from,q.to].every(declared),'check-ends')
  else must(declared(q.entity),'check-entity')
  if(c.type==='barrier')must(q.kind==='action','not-a-barrier')
  if(c.type==='unknown')must(['state','action','window'].includes(q.kind),'unknown-query')
  else for(const x of perSeed(c.expected))must(matching(x,q),'expected-type')
}
function planCase(world,criterion){
  keys(world,['id','setup'])
  keys(criterion,['id','checks','newEffects'])
  const {setup,id}=world,{checks,newEffects}=criterion
  must(criterion.id===id,'case-order')
  list(checks,limits.checksPerCase,1)
  unique(checks.map(x=>x.id))
  list(newEffects,checks.length)
  unique(newEffects.map(x=>x.claim))
  const rows=new Map(),put=(path,value)=>rows.set(id+'/'+path,value)
  const programs=[]
  if(setup===null)put('gap',null)
  else{
    for(const seed of limits.seeds){
      const value=compile(setup,seed)
      programs.push({seed,sha256:sha(Buffer.from(JSON.stringify(value)))})
    }
    put('time',{start:setup.start,until:setup.until})
    for(const [key,prefix] of Object.entries(section))setup[key].forEach((v,i)=>put(prefix+'/'+i,v))
  }
  for(const [i,c] of checks.entries()){
    checkSpec(c,setup)
    put('check/'+i,c)
  }
  for(const [i,x] of newEffects.entries()){
    keys(x,['claim','components'])
    const check=checks.find(c=>c.id===x.claim)
    must(check?.type==='exact'&&['state','exists','link','distance'].includes(check.query.kind)&&
      check.query.relation!=='requested','no-physical-claim')
    list(x.components,8,2)
    must(new Set(x.components).size===x.components.length&&x.components.every(k=>
      typeof k==='string'&&/^(entity|link|cell|input)\/(0|[1-9]\d*)$/.test(k)&&rows.has(id+'/'+k)),'components')
    put('novel/'+i,x)
  }
  return {id,rows,programs}
}
function prepare(raw,parts){
  const lines=sources(raw)
  keys(parts,files)
  const decoded=files.map(name=>{
    must(Buffer.isBuffer(parts[name])&&parts[name].length<=limits.partBytes,'part')
    return strict(parts[name])
  })
  const [worlds,criteria,map]=decoded
  keys(worlds,['format','cases'])
  keys(criteria,['format','cases'])
  keys(map,['format','rows'],['ignored'])
  must(worlds.format==='cases/1'&&criteria.format==='criteria/1'&&map.format==='map/1','format')
  list(worlds.cases,limits.caseCount,1)
  list(criteria.cases,worlds.cases.length,worlds.cases.length)
  unique(worlds.cases.map(c=>c.id))
  const plans=worlds.cases.map((c,i)=>planCase(c,criteria.cases[i]))
  const wanted=new Map(plans.flatMap(p=>[...p.rows]))
  const rows=[],covered=new Set(),references=new Set(),ignored=map.ignored??[]
  list(ignored,limits.mapLineHits)
  list(map.rows,wanted.size*8,wanted.size)
  let lineHits=0
  function mark(x,omitted){
    must(Object.hasOwn(lines,x.source)&&textKey(x.because),'citation')
    must(nat(x.from)&&nat(x.to)&&x.from>=1&&x.from<=x.to&&x.to<=lines[x.source].length,'line')
    lineHits+=x.to-x.from+1
    must(lineHits<=limits.mapLineHits,'too-many-references')
    const excerpt=lines[x.source].slice(x.from-1,x.to).join('\n')
    must(excerpt.trim().length>0,'empty-citation')
    for(let i=x.from;i<=x.to;i++){
      const key=x.source+':'+i
      if(omitted)must(!references.has(key),'contradictory-mapping')
      references.add(key)
    }
  }
  for(const x of map.rows){
    keys(x,['path','source','from','to','because'])
    must(wanted.has(x.path),'citation')
    // A reference solution can only support a check or the assessment of
    // novelty. It cannot contribute even an initial law, number or actor.
    const assessment=/^[^/]+\/(check|novel)\//.test(x.path)
    must(x.source!=='notes'||assessment,'reference-leak')
    mark(x,false)
    covered.add(x.path)
    rows.push({...x,value:wanted.get(x.path)})
  }
  must(covered.size===wanted.size,'unmapped')
  // A non-empty question line cannot silently disappear. Excluding a heading
  // or formatting needs a visible reason and must not overlap a factual citation.
  for(const x of ignored){
    keys(x,['source','from','to','because'])
    must(x.source!=='notes','ignored-notes')
    mark(x,true)
  }
  must(rows.some(r=>r.source==='original'),'no-original-citation')
  for(const [source,entries] of Object.entries(lines))if(source!=='notes'){
    for(const [i,line] of entries.entries())if(line.trim())must(references.has(source+':'+(i+1)),'uncovered-line')
  }
  const mapped=worlds.cases.map((w,i)=>anonymize(w,criteria.cases[i]))
  const compiled=mapped.map(m=>planCase(m.w,m.c))
  const pin={sources:Object.fromEntries(Object.keys(raw).sort().map(k=>[k,fingerprint(raw[k])])),
    parts:Object.fromEntries(files.map(k=>[k,fingerprint(parts[k])])),
    programs:compiled.map(({id,programs})=>({id,programs}))}
  const digest=sha(Buffer.from(JSON.stringify(pin)))
  return {worlds:mapped.map(m=>m.w),criteria:mapped.map(m=>m.c),pin,digest,preview:{digest,pin,rows,ignored,lines,mapped}}
}
module.exports={sources,files,prepare,perSeed,section}
