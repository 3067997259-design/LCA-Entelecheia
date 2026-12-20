'use strict'
const {createHash}=require('node:crypto')
const {isDeepStrictEqual:equal}=require('node:util')
const {clauses,negative,segments}=require('./clauses.cjs')
const {read}=require('./read.cjs')
const {unitOf,typeOf,codeOrder,tagged}=require('./terms.cjs')
const digest=s=>createHash('sha256').update(s,'utf8').digest('hex')
function check(test,msg){if(!test)throw Error(msg)}
const reviewed=new Set(['wish','question','condition','reported','possible','excluded','allowed','out-of-time'])
const distinct=xs=>[...new Map(xs.map(x=>[JSON.stringify(x),x])).values()]
function gap(path,reason,blocks,when='author-clarifies-before-world-lock',claims=[]){
  return {path,reason,blocks,when,claims}
}
function makeField(path,source,value,{claims=[],parents=[],rule=null,reason=null,unit=unitOf(path,value),...info}={}){
  return {path,source,value,type:typeOf(unit,value),unit,claims,parents,rule,reason,
    time:path.startsWith('input/')?'authorized-point':'at-opening',scope:'book',visibility:'review-only',...info}
}
function assemble(path,rows){
  const claims=rows.map(r=>r.id)
  const proposed=rows.filter(r=>r.certainty==='assumption')
  const direct=rows.filter(r=>r.value!==null&&r.certainty!=='assumption')
  const values=distinct(direct.map(r=>r.value))
  const domains=distinct(proposed.map(r=>r.value))
  const inferred=direct.find(r=>r.derived)
  const unit=unitOf(path,values[0]??null)
  const evidence={claims,unit,support:rows.map(({id,value,certainty})=>({id,value,certainty}))}
  if(inferred)Object.assign(evidence,{parents:inferred.parents,rule:'time/exact-division/1',formula:'minutes / step if remainder = 0'})
  const uncertain=rows.find(r=>r.problem)
  if(uncertain)return makeField(path,'unknown',null,{...evidence,reason:uncertain.problem})
  if(values.length>1||(!values.length&&domains.length>1))return makeField(path,'unknown',null,{...evidence,reason:'conflict'})
  if(values.length){
    if(domains.length)evidence.rejected={domains,reason:'explicit-or-exact-overrides-research'}
    return makeField(path,direct.every(r=>r.derived)?'derived':'explicit',values[0],evidence)
  }
  if(domains.length){
    return makeField(path,'candidate',null,{...evidence,domain:domains[0],proposer:'predeclared-first-letter',
      basis:proposed.map(r=>r.id),rule:'finite-declared-integers/1',selection:'none-before-domain-check',reason:'research-only'})
  }
  return makeField(path,'unknown',null,{...evidence,reason:rows.find(r=>r.problem)?.problem??'unspecified'})
}
// Parse each complete sentence before publishing any of its assignments.
// Unknown qualifiers have no authority. A later unrecognized fragment can
// invalidate a purported grant or request, even after the verb has parsed.
// Sentence boundaries always start a new scope.
function* interpret(text){
  const sentences=[...segments(text)]
  let at=0,context=null,group=[]
  const flush=function*(parts){
    const ambiguous=parts.findIndex(r=>!r.entries.length&&
      !reviewed.has(r.q.certainty)&&r.q.certainty!=='restriction')
    for(const [i,r] of parts.entries()){
      const sensitive=r.entries.some(([k])=>k.startsWith('input/')||k.startsWith('authority/')||
        /^link\/(?:permit|owner|controls|requested|channel|sight)\//.test(k)||k.endsWith('/ownership'))
      if(ambiguous>=0&&r.entries.length&&(i>ambiguous||sensitive)&&
        !r.entries.some(([k,v])=>k==='policy/interventions'&&v===false)){
        yield {...r,q:{...r.q,certainty:'unparsed'},deferred:r.entries.map(([k])=>k),entries:[]}
      }else yield r
    }
  }
  for(const q of clauses(text)){
    if(q.start>=sentences[at].start+sentences[at].text.length){
      yield*flush(group)
      group=[]
      while(q.start>=sentences[at].start+sentences[at].text.length)at++
      context=null
    }
    const preceding=q.reset?null:context
    const result=read(q,preceding)
    group.push({q,preceding,entries:result.entries})
    context=result.context
  }
  yield*flush(group)
}
function extract(text,clarifications=[]){
  check(Array.isArray(clarifications)&&clarifications.length<=16,'document/clarifications')
  const documents=[],claims=[],assignments=new Map(),gaps=[]
  let bytes=0
  function emit(path,row){
    if(!assignments.has(path))assignments.set(path,[])
    assignments.get(path).push(row)
    check(assignments.size<=8192,'budget')
  }
  for(const raw of [text,...clarifications]){
    check(typeof raw==='string'&&raw.trim()&&raw.isWellFormed()&&!/[\0\u202a-\u202e\u2066-\u2069]/u.test(raw),'document/encoding')
    bytes+=Buffer.byteLength(raw)
    check(bytes<=262144,'budget')
    const document=tagged('d',documents.length+1)
    documents.push({id:document,kind:documents.length?'clarification':'first',digest:digest(raw),length:raw.length,bytes:Buffer.byteLength(raw)})
    for(const {q,entries,preceding,deferred} of interpret(raw)){
      const {line,start,quote,certainty,speaker='author'}=q
      const id=tagged('q',claims.length+1)
      const disposition=entries.length?'mapped':reviewed.has(certainty)?'excluded':'pending'
      const authority=disposition==='excluded'?(certainty==='reported'?'utterance-only':'none'):
        disposition==='pending'?'undetermined':certainty==='assumption'?'propose-only':entries[0][0].startsWith('input/')?'submit-only':
        entries[0][0].startsWith('control/')?'control-only':'state-at-opening'
      const claim={id,document,line,start,end:start+quote.length,quote,polarity:negative(quote)?'negative':'positive',
        certainty,speaker,authority,time:authority==='submit-only'?'specified-attempt':authority==='state-at-opening'?'opening':'unfixed',
        scope:'book',disposition,paths:entries.map(([path])=>path)}
      if(!entries.length){
        if(preceding&&disposition==='pending')claim.possibleScope=preceding.prefix||'entity/'+preceding.id
        if(deferred)claim.deferredPaths=deferred
        claim.reason=deferred?'unresolved-scope':disposition==='pending'?'unsupported-clause':certainty
        if(disposition==='pending')gaps.push(gap('claim/'+id,claim.reason,['meaning-of-fragment'],'author-clarifies-before-world-lock',[id]))
      }
      for(const [path,value] of entries){
        const invalid=typeof value==='number'&&!Number.isSafeInteger(value)
        emit(path,{id,value:invalid?null:value,certainty,problem:invalid?'number-range':null})
      }
      check(claims.length<4096,'budget')
      claims.push(claim)
    }
  }
  check(claims.length>0,'document/empty')
  const step=assemble('time/step',assignments.get('time/step')??[]).value
  for(const [path,rows] of [...assignments]){
    if(!path.endsWith('/minutes'))continue
    const raw=assemble(path,rows),target=path.slice(0,-8)
    const valid=Number.isSafeInteger(step)&&step>0&&Number.isSafeInteger(raw.value)&&raw.value%step===0
    for(const row of rows){
      emit(target,{id:row.id,value:valid?raw.value/step:null,derived:true,certainty:'computed',parents:[path,'time/step'],
        problem:valid?null:'unresolved-unit-conversion'})
      claims[Number(row.id.slice(1))-1].paths.push(target)
    }
  }
  const fields=Array.from(assignments,([path,rows])=>assemble(path,rows)).sort((a,b)=>codeOrder(a.path,b.path))
  const domains=[]
  for(const f of fields){
    if(f.source==='unknown')gaps.push(gap(f.path,f.reason,['materialize:'+f.path],undefined,f.claims))
    if(f.source==='candidate')domains.push({path:f.path,values:f.domain,unit:f.unit,basis:f.basis})
  }
  const coverage={claims:claims.length,unhandledClaims:claims.filter(c=>!c.paths.length&&!c.reason).length,
    mapped:claims.filter(c=>c.disposition==='mapped').length,excluded:claims.filter(c=>c.disposition==='excluded').length,
    pending:claims.filter(c=>c.disposition==='pending').length,fields:fields.length,
    supported:fields.filter(f=>f.claims.length||f.parents.length).length,semantics:'independent-review-pending'}
  return {format:'field-sources/2',documents,claims,fields,gaps,domains,coverage}
}
// Independent shape/DAG/span tests precede the lexical replay. The replay
// detects edits against this grammar, NOT an independent linguistic judgment.
function verifyGraph(fields){
  const byPath=new Map()
  for(const f of fields){
    check(typeof f?.path==='string'&&!byPath.has(f.path),'duplicate field '+f?.path)
    byPath.set(f.path,f)
  }
  const done=new Set(),stack=new Set()
  function visit(path){
    check(!stack.has(path),'cycle '+path)
    if(done.has(path))return
    const f=byPath.get(path)
    check(f&&Array.isArray(f.parents),'parent '+path)
    stack.add(path)
    for(const parent of f.parents)visit(parent)
    if(f.rule==='time/exact-division/1'&&f.source!=='unknown'){
      const [minutes,scale]=f.parents.map(k=>byPath.get(k))
      check(f.unit==='ticks'&&minutes?.unit==='minutes'&&scale?.unit==='minutes/tick'&&
        scale.value>0&&Number.isSafeInteger(f.value)&&minutes.value===scale.value*f.value,'recompute '+path)
    }
    done.add(path);stack.delete(path)
  }
  for(const path of byPath.keys())visit(path)
  return byPath
}
function audit(text,draft,clarifications=[]){
  const ref=extract(text,clarifications),raw=[text,...clarifications]
  check(equal(draft.documents,ref.documents),'document changed')
  const table=verifyGraph(draft.fields)
  const expected=new Map(ref.fields.map(f=>[f.path,f]))
  for(const [path,f] of table){
    const r=expected.get(path)
    check(r,'no authority '+path)
    const issue=Object.keys(r).find(k=>!equal(r[k],f[k]))
    check(!issue&&equal(f,r),'unsupported '+path+' '+(issue??'addition'))
  }
  for(const k of expected.keys())check(table.has(k),'missing '+k)
  check(equal(ref.claims,draft.claims),'claim missing or altered')
  for(const c of draft.claims){
    const source=raw[Number(c.document.slice(1))-1]
    check(c.quote&&source.slice(c.start,c.end)===c.quote,'claim span '+c.id)
    check(c.paths.length?c.paths.every(k=>table.get(k)?.claims.includes(c.id)):!!c.reason,'claim disposition '+c.id)
  }
  for(const f of draft.fields)for(const id of f.claims){
    const q=draft.claims[Number(id.slice(1))-1]
    check(q?.paths.includes(f.path)&&q.disposition==='mapped','claim authority '+f.path)
  }
  check(equal(draft,ref),'changed reconciliation')
  return draft.coverage
}
module.exports={extract,audit,gap,makeField,verifyGraph,check,digest}
