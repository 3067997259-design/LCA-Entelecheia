'use strict'
// The controller seals proposals without disclosing either one. Only the
// comparison may read both. Compilers receive first-letter material only.
const {limits}=require('./limits.cjs')
const {clauses}=require('../source/clauses.cjs')
const {must,shape,list,distinct,label,visible,plain,parse,digest,packed,unpack,pin,equal,validDigest,json}=require('./data.cjs')
const {descriptor,independence,validDraft,checkReceipt,assertSelected,stagePrograms,directProgram}=require('./world.cjs')
const {now,num,names,has,read,append,at,plainDir}=require('./archive.cjs')
// An interrupted worker can leave its entire stdout as a Base64 record.
const draftCap=limits.draftBytes
const comparisonCap=limits.comparisonBytes
const worldCap=limits.worldBytes
const entry=(key,n)=>key+'-'+num(n)+'.json'
const stamp=(s,extra)=>({format:limits.format,edition:s.edition,mode:s.mode,at:now(),...extra})
const request=(src,choices)=>({text:src.original,clarifications:src.clarifications,choices})
const check=(s,v)=>must(v.format===limits.format&&v.edition===s.edition&&v.mode===s.mode,'edition')
const bytes=x=>typeof x==='function'?x():x

// This catches recognizable early review material, not every possible
// paraphrase. The original bytes remain available for a human to audit.
// Mask with UTF-16 spaces so the coordinates of all remaining facts survive.
function screen(value){
  const masked=value.split(''),excluded=[]
  for(const c of clauses(value)){
    const label=/^(?:问题|请问|答案|期望结果|错误消息|评语|检查名|评分|标题|参考答案|观察题)[：:为是 ]/u
    if(c.certainty!=='question'&&c.certainty!=='excluded'&&
      !label.test(c.quote)&&!(c.certainty!=='reported'&&/吧[？?。！!]*$/u.test(c.quote)))continue
    const end=c.start+c.quote.length
    for(let n=c.start;n<end;n++)if(!/[\r\n]/u.test(masked[n]))masked[n]=' '
    excluded.push({line:c.line,start:c.start,end,reason:'possible-review-material'})
  }
  return {text:masked.join(''),excluded}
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
    directProgram(parse(b,limits.inputBytes))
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
        const previous=read(this.dir,entry('comparison',i),comparisonCap)
        pin(previous.pin,r.value.comparison,'prior-comparison')
        must(previous.value.head===head,'previous-head')
        for(const lane of ['A','B'])pin(read(this.dir,entry(lane,i),draftCap).pin,previous.value.seals[lane],'prior-seal')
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
    must(!has(this.dir,file),'already-transcribed')
    const data=bytes(raw),p=descriptor(parse(data,limits.descriptorBytes))
    const exposed=this.disclosures().seenBy
    must(!exposed.includes(p.writer)&&!exposed.includes(p.session),'exposed')
    const req=request(src,p.choices)
    const r=this.ports.transcribe(req)
    this.guard()
    pin(this.source().head,head,'stale-source')
    must(!has(this.dir,'world.json'),'already-locked')
    const record=stamp(this,{head,lane,proposal:packed(data),receipt:r})
    const seal=append(this.dir,file,record,draftCap)
    this.guard()
    return {head,lane,seal,status:r.status}
  }
  draft(src,lane,seal){
    const r=read(this.dir,entry(lane,src.round),draftCap)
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
    must(!has(this.dir,file),'already-compared')
    const A=this.draft(src,'A',sealA),B=this.draft(src,'B',sealB)
    const joint=this.ports.transcribe(request(src,{}))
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
      const old=read(this.dir,entry('comparison',n-1),comparisonCap).value
      for(const lane of ['A','B']){
        const prev=read(this.dir,entry(lane,n-1),draftCap)
        pin(prev.pin,old.seals[lane],'prior-seal')
        const prior=prev.value.receipt.reply?.draft
        revisions[lane]=prior&&drafts[lane]?this.ports.compareTranscripts(prior,drafts[lane]):{status:'unavailable'}
      }
    }
    const disclosed=this.disclosures()
    const origin=independence(A.actor,B.actor,disclosed.seenBy)
    const data=stamp(this,{head,seals:{A:sealA,B:sealB},joint,difference,revisions,
      disclosed:disclosed.head,independence:origin,complete,issues})
    this.guard()
    const comparison=append(this.dir,file,data,comparisonCap)
    this.guard()
    return {comparison,head,independence:origin,difference,revisions,complete,issues,
      records:['A','B','comparison'].map(k=>at(this.dir,entry(k,n)))}
  }
  clarify(comparison,raw){
    this.guard()
    must(!has(this.dir,'world.json'),'already-locked')
    const src=this.source(),newRound=src.round+1
    must(newRound<=limits.rounds,'rounds')
    const prior=read(this.dir,entry('comparison',src.round),comparisonCap)
    pin(prior.pin,comparison,'comparison-pin')
    must(prior.value.head===src.head,'stale-comparison')
    const b=bytes(raw)
    must(src.byteCount+b.length<=262144,'source-budget')
    const screening=this.screenLetter(plain(b))
    const rec=stamp(this,{route:'language',round:newRound,previous:src.head,source:packed(b),comparison,screening})
    const head=append(this.dir,entry('source',newRound),rec)
    this.guard()
    return {head,round:newRound,original:rec.source.sha256,screening}
  }
  plan(comparison){
    const intake=this.intake()
    if(intake.value.route==='kernel'){
      pin(intake.pin,comparison,'kernel-head')
      must(!names(this.dir).some(f=>/^(A|B|comparison)-/.test(f)||f.startsWith('source-')&&f!==entry('source',1)),
        'kernel-only')
      const b=unpack(intake.value.source,limits.inputBytes)
      const data=directProgram(parse(b,limits.inputBytes))
      return {route:'kernel',sources:{head:intake.pin,comparison:null,original:intake.value.source.sha256},
        independence:null,difference:null,limits,adjustments:null,paths:null,
        provenance:{format:'anonymous-setup',coverage:{exhaustive:true,pending:0,uncovered:0},omitted:null},
        ...data}
    }
    const src=this.source()
    const review=read(this.dir,entry('comparison',src.round),comparisonCap)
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
module.exports={Letters,entry,stamp,check,bytes,worldCap,comparisonCap,draftCap,screen}
