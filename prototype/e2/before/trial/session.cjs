'use strict'
const {limits}=require('./limits.cjs')
const {must,parse,plain,packed,unpack,json,digest,pin,equal}=require('./data.cjs')
const {now,has,dir,bytes,read,append,at,amount,names}=require('./archive.cjs')
const {entry,bytes:input,worldCap,reservation,transcriptRecord}=require('./letters.cjs')
const {Series,recover}=require('./series.cjs')
const {scorecard}=require('./score.cjs')
const {assess}=require('./assessment.cjs')

class Trial extends Series{
  score(criteriaPin,runPin,replayPin){
    this.guard()
    const ctx=this.locked(criteriaPin)
    const first=recover(this,ctx,null,runPin)
    const replay=recover(this,ctx,first,replayPin)
    const report=scorecard(this,ctx,first,replay)
    this.guard()
    this.locked(criteriaPin)
    recover(this,ctx,recover(this,ctx,null,runPin),replayPin)
    const f='score.json'
    if(has(this.dir,f))must(bytes(this.dir,f,limits.scoreBytes).equals(json(report)),'score-changed')
    else append(this.dir,f,report,limits.scoreBytes)
    this.guard()
    return {scorePin:digest(report),report,details:at(this.dir,f)}
  }
  author(scorePin,loadStatement,loadDecision){
    this.guard()
    must(this.mode==='author'&&!has(this.dir,'author.json'),'author-only')
    const stored=read(this.dir,'score.json',limits.scoreBytes)
    pin(stored.pin,scorePin,'score-pin')
    const report=stored.value
    const current=this.score(report.criteria,report.run,report.replay)
    pin(current.scorePin,scorePin,'score-pin')
    const source=input(loadStatement),form=input(loadDecision)
    const evaluation=assess(report,source,parse(form))
    const record={at:now(),scorePin,statement:packed(source),decision:packed(form),evaluation}
    const reviewPin=append(this.dir,'author.json',record)
    this.guard()
    return {reviewPin,...evaluation}
  }
  status(){
    this.guard()
    const exposure=this.disclosures()
    const status={edition:this.edition,mode:this.mode,exposure:exposure.head,
      qualification:this.mode==='author'&&!exposure.head?'eligible-for-review':'practice-only',
      bytes:amount(this.dir)}
    if(!has(this.dir,entry('source',1)))return status
    const entryRecord=this.intake()
    status.route=entryRecord.value.route
    if(status.route==='kernel'){
      this.plan(entryRecord.pin)
      status.head=entryRecord.pin
    }else{
      const src=this.source()
      status.head=src.head;status.round=src.round
      status.seals={}
      status.transcription={}
      for(const lane of ['A','B','joint'])if(has(this.dir,reservation(lane,src.round))){
        const row=transcriptRecord(this,lane,src.round)
        const receipt=lane==='joint'?row.value.joint:row.value.receipt
        status.transcription[lane]={ticket:row.value.ticket,status:row.uncertain?'unknown-result':receipt.status,
          code:receipt.code,noResend:true}
        if(lane==='joint'){
          status.comparison=row.pin
          status.complete=row.value.complete
          status.issues=row.value.issues
        }else status.seals[lane]=row.pin
      }
    }
    if(!has(this.dir,'world.json'))return status
    status.worldPin=read(this.dir,'world.json',worldCap).pin
    status.executionDigest=this.world(status.worldPin).executionDigest
    if(!has(this.dir,'question.json')){
      status.secondLetterForm=this.secondForm(status.worldPin)
      return status
    }
    status.questionPin=read(this.dir,'question.json').pin
    status.digest=this.revisions(status.questionPin).digest
    if(!has(this.dir,'gate.json'))return status
    status.criteriaPin=read(this.dir,'gate.json').pin
    const ctx=this.locked(status.criteriaPin)
    let prior=null
    for(const phase of ['run','replay']){
      if(!has(this.dir,phase))return status
      const d=dir(this.dir,phase)
      if(!has(d,'seal.json')){
        status[phase]={uncertain:true,noResend:true,registered:ctx.world.tasks.length,
          tickets:names(d).filter(f=>f.endsWith('-ticket.json')).length}
        return status
      }
      const hash=read(d,'seal.json').pin
      prior=recover(this,ctx,prior,hash)
      status[phase]={pin:hash,interrupted:prior.interrupted,slots:prior.results.length}
    }
    if(!has(this.dir,'score.json'))return status
    const {report,scorePin}=this.score(status.criteriaPin,status.run.pin,status.replay.pin)
    status.scorePin=scorePin
    if(has(this.dir,'author.json')){
      const result=read(this.dir,'author.json'),item=result.value
      pin(scorePin,item.scorePin,'score-pin')
      const source=unpack(item.statement),decision=parse(unpack(item.decision,limits.rulesBytes))
      must(equal(item.evaluation,assess(report,source,decision)),'author-changed')
      status.author={reviewPin:result.pin,...item.evaluation}
    }
    this.guard()
    return status
  }
}
module.exports={Trial}
