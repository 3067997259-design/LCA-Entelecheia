'use strict'
// The controller seals proposals without disclosing either one. Only the
// comparison may read both. Compilers receive first-letter material only.
const {limits}=require('./limits.cjs')
const {clauses,segments}=require('../source/clauses.cjs')
const {must,shape,list,distinct,label,visible,plain,parse,digest,packed,unpack,pin,equal,validDigest,json}=require('./data.cjs')
const {descriptor,independence,validDraft,checkReceipt,assertSelected,stagePrograms,directProgram}=require('./world.cjs')
const {now,num,names,has,read,append,at,plainDir}=require('./archive.cjs')
// An interrupted worker can leave its entire stdout as a Base64 record.
const draftCap=limits.draftBytes
const comparisonCap=limits.comparisonBytes
const worldCap=limits.worldBytes
const entry=(key,n)=>key+'-'+num(n)+'.json'
const reservation=(lane,n)=>entry('ticket-'+lane,n)
const stamp=(s,extra)=>({format:limits.format,edition:s.edition,mode:s.mode,at:now(),...extra})
const request=(src,choices)=>({text:src.original,clarifications:src.clarifications,choices})
const check=(s,v)=>must(v.format===limits.format&&v.edition===s.edition&&v.mode===s.mode,'edition')
const bytes=x=>typeof x==='function'?x():x

// A lost controller has spent its one launch even when stdout never made it
// to the archive. Only the ticket survives. A later clarification can link to
// this receipt, but it cannot become a complete draft or a world lock.
function transcriptRecord(session,lane,n){
  const ticket=read(session.dir,reservation(lane,n),2*limits.descriptorBytes)
  const initial=ticket.value
  check(session,initial)
  must(initial.lane===lane&&initial.round===n,'registration')
  const joint=lane==='joint',file=entry(joint?'comparison':lane,n)
  if(!has(session.dir,file)){
    const fault={status:'error',code:'unknown-result'}
    return {...ticket,uncertain:true,value:{...initial,ticket:ticket.pin,
      ...(joint?{joint:fault,complete:false,issues:{joint:fault.code}}:{receipt:fault})}}
  }
  const record=read(session.dir,file,joint?comparisonCap:draftCap)
  const data=record.value
  check(session,data)
  pin(ticket.pin,data.ticket,'transcription-ticket')
  pin(initial.head,data.head,'transcription-head')
  must(joint?equal(data.seals,initial.seals):data.lane===lane&&equal(data.proposal,initial.proposal),'ticket-body')
  const receipt=joint?data.joint:data.receipt
  if(receipt.stats)pin(initial.input,receipt.stats.inputSha,'transcription-input')
  return record
}

// Review material may follow a fact, sit inside parentheses or be quoted as a
// label. Strip the entire affected tail. Preserve reported speech that carries
// no review label. This is an intake aid, not proof of human non-exposure.
const reviewCue=/(?:观察问题|观察题|参考答案|问题|题目|答案|评审|期望结果|预期结果|假定结果|检查名(?:称)?|备注|评语|评分|标题|错误(?:消息|描述)|判据|审计标记|附注|提示|预期|question|answer|expected|notes?|criteria|title)(?:值|内容|栏)?(?:$|[\s，,：:为是=＝（(“「『‘"【])|(?:请问|想知道|想观察|希望观察|希望核验|观察一下)/iu
const questionCue=/(?:后来|接下来|之后|到时|最终|最后|结果).{0,20}?(?:哪些|什么|怎样|如何|怎么样|多少|谁|哪里)|是否|会不会|能否|愿不愿|是不是|吗$|吧[？?。！!]*$/u
function reviewFields(value){
  const pending=[value]
  const metadata=/^(?:[a-z-]*(?:questions?|answers?|comments?|notes?|expected|grades?|checks?|criteria|scores?|titles?|judgments?|remarks?)|问题|题目|答案|评审|备注|期望结果|标题|检查名|判据|评语|评分|错误消息)$/iu
  while(pending.length){
    const v=pending.pop()
    if(typeof v==='string'&&(reviewCue.test(v)||questionCue.test(v)))return true
    if(!v||typeof v!=='object')continue
    for(const [k,x] of Object.entries(v)){
      if(metadata.test(k.replaceAll('_','')))return true
      pending.push(x)
    }
  }
  return false
}
function hidden(c){
  const s=c.quote,reported=c.certainty==='reported'
  const at=s.search(reviewCue)
  const asking=reported?-1:s.search(questionCue)
  let i=at<0?asking:asking<0?at:Math.min(at,asking)
  if(i<0){
    if(c.certainty==='excluded')return 0
    if(c.certainty!=='question')return -1
    i=s.length
  }
  // Find a separating comma outside the annotation. A leading fact immediately
  // followed by a parenthetical note is kept intact. Never keep a cut quote.
  const prefix=s.slice(0,i)
  const quote=prefix.search(/[“「『‘"]/u)
  const before=quote<0?prefix:prefix.slice(0,quote)
  const comma=Math.max(before.lastIndexOf('，'),before.lastIndexOf(','))
  const parenthesis=before.search(/[（(【\[]/u)
  return parenthesis>comma?parenthesis:comma+1
}
// Once an evaluation cue is reached, mask to the end of its entire
// sentence, even when the question itself contains multiple clauses.
// Keep offsets in UTF-16. A trailing question separator is made neutral
// so it cannot turn an earlier, retained declaration into another question.
function screen(value){
  const masked=value.split(''),excluded=[]
  const sentences=[...segments(value)]
  let cursor=0,through=-1
  for(const c of clauses(value)){
    if(c.start<through)continue
    const offset=hidden(c)
    if(offset<0)continue
    while(cursor<sentences.length&&sentences[cursor].start+sentences[cursor].text.length<=c.start)cursor++
    const sentence=sentences[cursor]
    must(sentence&&sentence.start<=c.start,'source-coordinate')
    const start=c.start+offset
    let end=sentence.start+sentence.text.length
    for(let n=start;n<end;n++)if(!/[\r\n]/u.test(masked[n]))masked[n]=' '
    if(sentence.question){
      while(end<masked.length&&/\s/u.test(masked[end]))end++
      if(masked[end]==='?'||masked[end]==='？')masked[end++]='。'
    }
    through=end
    excluded.push({line:c.line,start,end,reason:'possible-review-material'})
  }
  return {text:masked.join(''),excluded}
}

// Revisions keep their own proposal seal. Compare identities on both
// lanes across the full chain, without transferring them to either worker.
function lineage(session,round,current,origin,issues){
  const entries={A:[],B:[]},incomplete=[],unassisted=[]
  for(let i=1;i<=round;i++){
    const earlier=i===round?null:transcriptRecord(session,'joint',i).value
    const problems=earlier?.issues??issues
    if(Object.keys(problems).length)incomplete.push({round:i,issues:problems})
    for(const lane of ['A','B']){
      let {actor,draft}=current[lane]
      if(earlier){
        const row=transcriptRecord(session,lane,i)
        pin(row.pin,earlier.seals[lane],'prior-seal')
        actor=descriptor(parse(unpack(row.value.proposal,limits.descriptorBytes)))
        draft=row.value.receipt.reply?.draft
      }
      const assisted=actor.method==='assisted'&&draft?.mode==='assisted'&&Object.keys(actor.choices).length>0
      if(!assisted)unassisted.push({round:i,lane})
      entries[lane].push({round:i,writer:actor.writer,session:actor.session,method:actor.method})
    }
  }
  const collisions=[]
  for(const left of entries.A)for(const right of entries.B){
    const writer=left.writer===right.writer,session=left.session===right.session
    if(writer||session)collisions.push({A:left.round,B:right.round,writer,session})
  }
  const assisted=[...entries.A,...entries.B].some(x=>x.method==='assisted')
  const history={rounds:round,collisions,unassisted,incomplete,assisted}
  const repeat=collisions.length||unassisted.length||incomplete.length
  const level=repeat&&origin.level!=='practice-only'?'repeatability-only':origin.level
  return {...origin,level,history}
}

class Letters{
  constructor({base,edition,mode,guard,ports}){
    must(['author','public'].includes(mode)&&validDigest(edition)&&typeof guard==='function','edition')
    must(!ports||mode==='public','development-adapter')
    this.dir=plainDir(base);this.edition=edition;this.mode=mode;this.inspect=guard
    this.ports=ports??require('./ports.cjs').production()
    this.guard()
  }
  guard(){
    pin(this.inspect(),this.edition,'edition-changed')
    return this.edition
  }
  screenLetter(value){
    const clean=screen(value)
    if(clean.excluded.length&&!this.disclosures().seenBy.includes('intake-controller')){
      this.early(json({seenBy:['intake-controller'],why:'首封或补充中检出疑似问题或评语，需另记已知接触者'}))
    }
    return {transcript:digest(clean.text),excluded:clean.excluded}
  }
  disclosures(){
    const events=[],files=names(this.dir).filter(x=>x.startsWith('exposure-'))
    let head=null
    for(const [i,f] of files.entries()){
      must(f===entry('exposure',i+1),'exposure-order')
      const r=read(this.dir,f,2*limits.descriptorBytes)
      check(this,r.value)
      must(r.value.previous===head,'exposure-chain')
      const note=parse(unpack(r.value.note,limits.descriptorBytes))
      events.push(note);head=r.pin
    }
    return {head,events,seenBy:[...new Set(events.flatMap(x=>x.seenBy))].sort()}
  }
  early(raw){
    this.guard()
    must(!has(this.dir,'question.json'),'question-registered')
    const data=bytes(raw),v=parse(data,limits.descriptorBytes)
    shape(v,['seenBy','why'])
    list(v.seenBy,64,1)
    distinct(v.seenBy)
    must(v.seenBy.every(label)&&visible(v.why),'disclosure')
    const prev=this.disclosures()
    must(prev.events.length<16,'disclosures')
    const key=entry('exposure',prev.events.length+1)
    const record=stamp(this,{previous:prev.head,note:packed(data)})
    const receipt=append(this.dir,key,record,2*limits.descriptorBytes)
    this.guard()
    return {receipt,seenBy:v.seenBy,qualification:'practice-only'}
  }
  firstLetter(raw){
    this.guard()
    must(!has(this.dir,entry('source',1)),'already-received')
    const b=bytes(raw),s=plain(b)
    const source=packed(b)
    const screening=this.screenLetter(s)
    const record=stamp(this,{route:'language',round:1,previous:null,source,comparison:null,screening})
    const head=append(this.dir,entry('source',1),record)
    this.guard()
    return {head,round:1,original:source.sha256,bytes:source.bytes,mode:this.mode,route:'language',screening}
  }
  firstKernel(raw){
    this.guard()
    const file=entry('source',1)
    must(!has(this.dir,file),'already-received')
    const b=bytes(raw)
    const warn=reason=>{
      if(!this.disclosures().seenBy.includes('intake-controller'))
        this.early(json({seenBy:['intake-controller'],why:reason+'，拒收后保留接触，原件摘要 '+packed(b).sha256}))
    }
    let setup
    try{setup=parse(b,limits.inputBytes)}
    catch(e){
      warn('结构首封无法严格辨认')
      throw e
    }
    if(reviewFields(setup)){
      warn('结构首封出现问题或评语字段')
      throw Error('world-fields')
    }
    directProgram(setup)
    const source=packed(b)
    const record=stamp(this,{route:'kernel',source})
    const head=append(this.dir,file,record)
    this.guard()
    return {head,original:source.sha256,bytes:source.bytes,mode:this.mode,route:'kernel'}
  }
  intake(){
    const item=read(this.dir,entry('source',1))
    check(this,item.value)
    must(['language','kernel'].includes(item.value.route),'entry-route')
    return item
  }
  source(){
    must(this.intake().value.route==='language','kernel-only')
    const files=names(this.dir).filter(f=>f.startsWith('source-'))
    list(files,limits.rounds,1,'no-world-letter')
    const contents=[],rounds=[],screenings=[]
    let byteCount=0
    let head=null
    for(const [i,file] of files.entries()){
      const n=i+1
      must(file===entry('source',n),'letter-order')
      const r=read(this.dir,file)
      check(this,r.value)
      must(r.value.round===n&&r.value.previous===head,'letter-order')
      if(i){
        const previous=transcriptRecord(this,'joint',i)
        pin(previous.pin,r.value.comparison,'prior-comparison')
        must(previous.value.head===head,'previous-head')
        for(const lane of ['A','B'])pin(transcriptRecord(this,lane,i).pin,previous.value.seals[lane],'prior-seal')
      }
      const b=unpack(r.value.source),clean=screen(plain(b))
      byteCount+=b.length
      must(byteCount<=262144,'source-budget')
      must(equal(r.value.screening,{transcript:digest(clean.text),excluded:clean.excluded}),'screening')
      if(clean.excluded.length)must(this.disclosures().seenBy.includes('intake-controller'),'unreported-exposure')
      contents.push(clean.text)
      screenings.push(r.value.screening)
      head=r.pin
      rounds.push(head)
    }
    return {round:files.length,head,original:contents[0],clarifications:contents.slice(1),rounds,screenings,byteCount}
  }
  transcribe(head,lane,raw){
    this.guard()
    must(!has(this.dir,'world.json')&&['A','B'].includes(lane),'transcription-stage')
    const src=this.source(),file=entry(lane,src.round)
    pin(src.head,head,'stale-source')
    must(!has(this.dir,file)&&!has(this.dir,reservation(lane,src.round)),'already-transcribed')
    const data=bytes(raw),p=descriptor(parse(data,limits.descriptorBytes))
    const exposed=this.disclosures().seenBy
    must(!exposed.includes(p.writer)&&!exposed.includes(p.session),'exposed')
    const req=request(src,p.choices)
    const proposal=packed(data)
    const ticket=append(this.dir,reservation(lane,src.round),stamp(this,
      {head,lane,round:src.round,proposal,input:digest(req)}),2*limits.descriptorBytes)
    const r=this.ports.transcribe(req)
    this.guard()
    pin(this.source().head,head,'stale-source')
    must(!has(this.dir,'world.json'),'already-locked')
    const record=stamp(this,{head,lane,proposal,receipt:r,ticket})
    const seal=append(this.dir,file,record,draftCap)
    this.guard()
    return {head,lane,seal,status:r.status}
  }
  draft(src,lane,seal){
    const r=transcriptRecord(this,lane,src.round)
    pin(r.pin,seal,'draft-seal')
    const v=r.value
    check(this,v)
    must(v.lane===lane&&v.head===src.head,'draft-order')
    const actor=descriptor(parse(unpack(v.proposal,limits.descriptorBytes)))
    if(v.receipt.status!=='complete')return {actor,draft:null,problem:v.receipt.code}
    const req=request(src,actor.choices)
    const receipt=checkReceipt(v.receipt,'transcription',req,this.ports.allow.transcription)
    const draft=validDraft(receipt.draft)
    assertSelected(draft,actor.choices)
    return {actor,draft}
  }
  compare(head,sealA,sealB){
    this.guard()
    must(!has(this.dir,'world.json'),'already-locked')
    const src=this.source(),n=src.round,file=entry('comparison',n)
    pin(src.head,head,'stale-source')
    must(!has(this.dir,file)&&!has(this.dir,reservation('joint',n)),'already-compared')
    const A=this.draft(src,'A',sealA),B=this.draft(src,'B',sealB)
    const seals={A:sealA,B:sealB},req=request(src,{})
    const ticket=append(this.dir,reservation('joint',n),stamp(this,
      {head,lane:'joint',round:n,seals,input:digest(req)}),2*limits.descriptorBytes)
    const joint=this.ports.transcribe(req)
    const drafts={A:A.draft,B:B.draft,joint:null}
    if(joint.status==='complete'){
      drafts.joint=validDraft(checkReceipt(joint,'transcription',request(src,{}),this.ports.allow.transcription).draft)
    }
    const issues={}
    for(const [k,d] of Object.entries(drafts))if(!d)issues[k]=k==='joint'?joint.code:k==='A'?A.problem:B.problem
    const complete=!Object.keys(issues).length
    const difference=A.draft&&B.draft?this.ports.compareTranscripts(A.draft,B.draft):null
    const revisions={}
    if(n>1){
      const old=transcriptRecord(this,'joint',n-1).value
      for(const lane of ['A','B']){
        const prev=transcriptRecord(this,lane,n-1)
        pin(prev.pin,old.seals[lane],'prior-seal')
        const prior=prev.value.receipt.reply?.draft
        revisions[lane]=prior&&drafts[lane]?this.ports.compareTranscripts(prior,drafts[lane]):{status:'unavailable'}
      }
    }
    const disclosed=this.disclosures()
    const latest=independence(A.actor,B.actor,disclosed.seenBy,A.draft,B.draft)
    const origin=lineage(this,n,{A,B},latest,issues)
    const data=stamp(this,{head,seals,ticket,joint,difference,revisions,
      disclosed:disclosed.head,independence:origin,complete,issues})
    this.guard()
    const comparison=append(this.dir,file,data,comparisonCap)
    this.guard()
    return {comparison,head,independence:origin,difference,revisions,complete,issues,
      records:['A','B','comparison'].map(k=>at(this.dir,has(this.dir,entry(k,n))?entry(k,n):reservation(k,n)))}
  }
  clarify(comparison,raw){
    this.guard()
    must(!has(this.dir,'world.json'),'already-locked')
    const src=this.source(),newRound=src.round+1
    must(newRound<=limits.rounds,'rounds')
    const prior=transcriptRecord(this,'joint',src.round)
    pin(prior.pin,comparison,'comparison-pin')
    must(prior.value.head===src.head,'stale-comparison')
    const b=bytes(raw)
    must(src.byteCount+b.length<=262144,'source-budget')
    const value=plain(b),screening=this.screenLetter(value)
    const additional=screen(value).text.trim()
    must(additional&&![src.original,...src.clarifications].some(s=>s.trim()===additional),'no-new-clarification')
    const rec=stamp(this,{route:'language',round:newRound,previous:src.head,source:packed(b),comparison,screening})
    const head=append(this.dir,entry('source',newRound),rec)
    this.guard()
    return {head,round:newRound,original:rec.source.sha256,screening}
  }
  plan(comparison){
    const intake=this.intake()
    if(intake.value.route==='kernel'){
      pin(intake.pin,comparison,'kernel-head')
      must(!names(this.dir).some(f=>/^(A|B|comparison|ticket)-/.test(f)||f.startsWith('source-')&&f!==entry('source',1)),
        'kernel-only')
      const b=unpack(intake.value.source,limits.inputBytes)
      const data=directProgram(parse(b,limits.inputBytes))
      return {route:'kernel',sources:{head:intake.pin,comparison:null,original:intake.value.source.sha256},
        independence:null,difference:null,limits,adjustments:null,paths:null,
        provenance:{format:'anonymous-setup',coverage:{exhaustive:true,pending:0,uncovered:0},omitted:null},
        ...data}
    }
    const src=this.source()
    const review=transcriptRecord(this,'joint',src.round)
    pin(review.pin,comparison,'comparison-pin')
    const v=review.value
    check(this,v)
    must(v.head===src.head&&v.complete,'incomplete-transcriptions')
    const A=this.draft(src,'A',v.seals.A),B=this.draft(src,'B',v.seals.B)
    const joint=checkReceipt(v.joint,'transcription',request(src,{}),this.ports.allow.transcription).draft
    const programs=stagePrograms({A:A.draft,B:B.draft,joint})
    const sources={head:src.head,rounds:src.rounds,seals:v.seals,comparison,screenings:src.screenings}
    return {route:'language',sources,independence:v.independence,difference:v.difference,limits,
      adjustments:{A:A.draft.adjustments??[],B:B.draft.adjustments??[]},
      provenance:{aliases:joint.aliases,claims:joint.claims,fields:joint.fields,plan:joint.plan,
        gaps:joint.gaps,domains:joint.domains,coverage:joint.coverage,omitted:joint.omitted,
        bindings:joint.bindings??[],documents:joint.documents??[],
        explicitRemovals:joint.explicitRemovals??[],components:joint.components??[]},
      paths:{A:A.draft.mode,B:B.draft.mode,joint:joint.mode},...programs}
  }
  lockWorld(comparison){
    this.guard()
    must(!has(this.dir,'world.json'),'already-locked')
    const plan=this.plan(comparison)
    const data=stamp(this,{plan})
    const worldPin=append(this.dir,'world.json',data,worldCap)
    this.guard()
    this.world(worldPin)
    return {worldPin,route:plan.route,preview:at(this.dir,'world.json'),executionDigest:plan.executionDigest,
      ...plan.cost,secondLetterForm:this.secondForm(worldPin)}
  }
  secondForm(worldPin){
    this.guard()
    must(has(this.dir,'world.json')&&!has(this.dir,'question.json'),'question-stage')
    this.world(worldPin)
    return ['第二封 · 观察问题','已锁定的世界摘要为 '+worldPin+'。',
      '请另写 UTF-8 纯文本，每行列一件你想观察的事。开放问题也可以，答案和判断理由由你自己保留。',
      '本次只读已锁定世界中的记录。若想增加条件、延长模拟或更改世界，请单独注明，原批会记为超范围。',
      '请只交正文，勿附本提示和摘要。'].join('\n')
  }
  world(worldPin){
    const stored=read(this.dir,'world.json',worldCap)
    pin(stored.pin,worldPin,'world-pin')
    check(this,stored.value)
    const plan=stored.value.plan
    must(equal(plan,this.plan(plan.sources.comparison??plan.sources.head)),'world-changed')
    return plan
  }
}
module.exports={Letters,entry,stamp,check,bytes,worldCap,comparisonCap,draftCap,screen,reservation,transcriptRecord}
