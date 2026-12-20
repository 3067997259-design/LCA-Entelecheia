'use strict'
const {isDeepStrictEqual:equal}=require('node:util')
const {keys}=require('../kernel/store.cjs')
const {Intake,child,read,write,store,present,load,fresh,time}=require('./intake.cjs')
const {sha,strict,must,json,text,validDigest}=require('./bytes.cjs')
const {limits,list,unique}=require('./program.cjs')
const {gradeSlot,summary}=require('./grading.cjs')
const {describe,recover,runSeries,interrupted}=require('./series.cjs')
function drawReport(session,lock,plan,first,audit){
  const slots=[]
  for(const [i,w] of plan.worlds.entries())for(const j of limits.seeds.keys()){
    const n=slots.length
    const r=first.results[n],check=audit.results[n]
    const slot=gradeSlot(w,plan.criteria[i],j,r,check)
    const note=v=>({status:v.status,code:v.code,...(v.stats?{resources:v.stats,cpu:v.data?.usage??null}:{})})
    slots.push({...slot,first:note(r),audit:note(check)})
  }
  const report=summary(plan,slots)
  const invalid=first.interrupted||audit.interrupted
  if(invalid){
    report.gates.integrityAndReplay=false
    report.awaitingAuthorReview=false
  }
  if(session.mode!=='author')report.awaitingAuthorReview=false
  const outcomes=batch=>({
    reserved:batch.results.filter(x=>x.code!=='not-run').length,complete:batch.results.filter(x=>x.status==='complete').length,
    inputGap:batch.results.filter(x=>x.status==='gap').length,error:batch.results.filter(x=>x.status==='error').length,
    notReplayed:batch.results.filter(x=>x.status==='ineligible').length
  })
  return {...report,mode:session.mode,edition:session.edition,lock,first:first.pin,audit:audit.pin,
    firstOutcomes:outcomes(first),auditOutcomes:outcomes(audit),interrupted:invalid}
}
function assessAuthor(report,source,decision){
  must(report.mode==='author'&&text(source).trim()&&source.length<=limits.sourceBytes,'author-only')
  keys(decision,['score','source','reviewer','untouched','cases'])
  must(decision.score===sha(json(report))&&decision.source===sha(source)&&decision.reviewer==='AfterRain'&&
    typeof decision.untouched==='boolean','author-binding')
  list(decision.cases,report.cases.length,report.cases.length)
  let confirmed=0
  for(const [i,r] of decision.cases.entries()){
    keys(r,['id','faithful','verified','claims','from','to'])
    must(r.id===report.cases[i].id&&typeof r.faithful==='boolean'&&typeof r.verified==='boolean','author-case')
    const lines=text(source).split(/\r\n|\n|\r/)
    must(Number.isInteger(r.from)&&Number.isInteger(r.to)&&r.from>0&&r.to>=r.from&&r.to<=lines.length&&
      lines.slice(r.from-1,r.to).join('').trim(),'author-evidence')
    list(r.claims,limits.checksPerCase);unique(r.claims)
    for(const claim of r.claims){
      must(!report.cases[i].known,'already-disclosed')
      must(report.candidates.some(x=>x.id===r.id&&x.claim===claim),'unwitnessed-claim')
      confirmed++
    }
  }
  const accepted=report.awaitingAuthorReview&&decision.untouched&&confirmed>0&&decision.cases.every(r=>r.faithful&&r.verified)
  return {transfer:accepted?'supported-for-this-edition-and-set':'unproved',confirmed,
    score:decision.score,source:decision.source,authorRecord:'human attestation, local bytes only'}
}
class Session extends Intake{
  status(){
    this.guard()
    const result={edition:this.edition,mode:this.mode,head:this.current().head}
    if(!present(this.dir,'lock'))return result
    const lock=sha(read(child(this.dir,'lock'),'binding.json'))
    const plan=this.locked(lock)
    result.lock=lock
    result.transcript=plan.digest
    let prior=null
    for(const phase of ['first','audit']){
      if(!present(this.dir,phase))return result
      const d=child(this.dir,phase)
      if(!present(d,'seal.json')){
        result[phase]={uncertain:true,noResend:true}
        return result
      }
      const pin=sha(read(d,'seal.json'))
      prior=recover(this,lock,plan,pin,prior)
      result[phase]=describe(prior)
    }
    if(!present(this.dir,'score.json'))return result
    result.score=this.score(lock,result.first.pin,result.audit.pin).score
    if(present(this.dir,'author')){
      const d=child(this.dir,'author'),last=load(d,'conclusion.json')
      const b=read(d,'statement.txt'),form=read(d,'decision.json')
      must(sha(b)===last.statement&&sha(form)===last.transcription,'review-changed')
      const report=load(this.dir,'score.json',limits.outputBytes*4)
      must(equal(assessAuthor(report,b,strict(form)),last.result),'review')
      result.author={pin:sha(read(d,'conclusion.json')),...last.result}
    }
    this.guard()
    return result
  }
  first(lock){
    this.guard()
    const plan=this.locked(lock)
    return describe(runSeries(this,lock,plan))
  }
  close(lock,phase,firstPin){
    this.guard()
    const plan=this.locked(lock)
    must(phase==='first'&&firstPin===undefined||phase==='audit'&&validDigest(firstPin),'phase')
    const first=phase==='first'?null:recover(this,lock,plan,firstPin)
    return describe(interrupted(this,lock,plan,first))
  }
  audit(lock,firstPin){
    this.guard()
    const plan=this.locked(lock)
    const first=recover(this,lock,plan,firstPin)
    const audit=runSeries(this,lock,plan,first)
    recover(this,lock,plan,firstPin)
    return describe(audit)
  }
  score(lock,firstPin,auditPin){
    this.guard()
    const plan=this.locked(lock)
    const first=recover(this,lock,plan,firstPin)
    const audit=recover(this,lock,plan,auditPin,first)
    const report=drawReport(this,lock,plan,first,audit)
    this.guard()
    this.locked(lock)
    recover(this,lock,plan,firstPin)
    recover(this,lock,plan,auditPin,first)
    const file='score.json'
    const bytes=json(report)
    if(present(this.dir,file))must(read(this.dir,file,bytes.length).equals(bytes),'score-changed')
    else write(this.dir,file,bytes)
    this.guard()
    return {score:sha(bytes),report}
  }
  author(score,source,decisionBytes){
    this.guard()
    must(this.mode==='author','author-only')
    const report=load(this.dir,'score.json',limits.outputBytes*4)
    const current=this.score(report.lock,report.first,report.audit)
    must(score===current.score&&equal(report,current.report),'score-pin')
    const decision=strict(decisionBytes)
    const result=assessAuthor(report,source,decision)
    const d=fresh(this.dir,'author')
    const statement=write(d,'statement.txt',source)
    const transcription=write(d,'decision.json',decisionBytes)
    const pin=store(d,'conclusion.json',{at:time(),statement,transcription,result})
    this.guard()
    return {pin,...result}
  }
}
module.exports={Session,assessAuthor}
