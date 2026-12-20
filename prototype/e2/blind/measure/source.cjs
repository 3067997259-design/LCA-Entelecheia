'use strict'
// Local checks providing a second line of evidence for the measured field.
// The full rule-by-rule verifier is a separate required step in grading.
const {must,nat,edge,equal}=require('../../review/ledger.cjs')
const flags=new Set(['opened','open','folded','crease','attention','active','advertised','onChange','consent','air'])
const vocab={
  need:['rest','display','work','angling','shelter','wash','trade','reading'],
  seat:['paired','flat','slope'],medium:['water','solute','units'],
  phase:['ice','solid','liquid','ended'],condition:['always','exposed','contact','melt'],work:['due','delayed','finished']
}
function types(e,row){
  for(const [key,value] of Object.entries(e.v)){
    if(key==='services')continue
    const valid=value===null?['water','solute','units','warmth','seat','mass','limit','area'].includes(key):
      flags.has(key)?typeof value==='boolean':Object.hasOwn(vocab,key)?vocab[key].includes(value):nat(value)
    must(valid,'scalar-type',row)
  }
}
function notice(f,row,o){
  const {action:a,actor,result}=row
  const witnessed=(who,mode,topic,subject)=>o.who===who&&o.mode===mode&&o.topic===topic&&o.subject===subject
  const seen=(who,topic,id=a.item)=>witnessed(who,'seen',topic,id)
  if(a.op==='window')return // Exact complete witness set checked by adjudication.
  if(a.op==='receipt'){
    const mail=f.rows.get('mail:'+a.message)
    return must(a.stage==='read'&&mail&&witnessed(a.to,'heard',mail.topic,mail.subject),'mail-witness',row)
  }
  if(a.op==='answer')return must(witnessed(a.to,'heard',a.allow?'lent':'refused',a.item),'answer-witness',row)
  if(a.op==='observe'){
    const item=f.entity(a.item)
    must(item?.caps.includes('aggregate')&&f.entity(actor)?.v.attention&&nat(item.v.units),'aggregate-basis',row)
    const fact=item.v.units>=item.v.threshold?'gathered':'dispersed'
    return must(result.code===fact&&seen(actor,fact),'observation-topic',row)
  }
  if(a.op==='inspect')return must(seen(actor,'inspected'),'inspection',row)
  if(a.op==='collect')return must(seen(actor,'collected',a.instance),'collection',row)
  if(a.op==='survey')return must(seen(actor,result.instance===null?'checked-empty':'found',
    result.instance??a.unit),'survey',row)
  if(a.op==='compete'){
    const id=a.attempts[0].action.item
    return must(result.code==='shared-contact'?a.attempts.some(x=>seen(x.actor,'contact',id)):
      f.entity(o.who).v.attention&&seen(o.who,'take',id),'joint-witness',row)
  }
  const place=f.first('at',actor)
  must(['reach','take','offer','receive','place','crease','open'].includes(a.op)&&
    result.status==='ok'&&f.entity(o.who).v.attention&&seen(o.who,a.op)&&
    (!place||f.first('at',o.who)===place),'witness-source',row)
}
function registered(f,row,item){
  const {id,origin}=item
  const source=f.rows.get('x:'+origin.unit)
  const expected={emerge:'nature',survey:'action',install:'authorized'}[row.action.op]
  const choice=source?.variants[row.audit?.selected]
  must(choice&&source.trigger===expected&&(row.action.unit??row.action.subject)===source.unit,'expansion-source',row)
  const changed=new Map(row.changes.map(([k,,v])=>[k,v]))
  must(equal(changed.get('x:'+source.unit),{...source,instance:id,via:row.id}),'expansion-record',row)
  if(choice.caps.includes('connector'))
    must(changed.get(edge('endA',id,source.source))&&changed.get(edge('endB',id,choice.to)),'new-endpoints',row)
  else must(changed.get(edge('at',id,source.source)),'new-location',row)
}
function provenance(f,row){
  for(const [key,old,value] of row.changes){
    if(key.startsWith('o:'))notice(f,row,value)
    if(key.startsWith('e:')){
      types(value,row)
      if(!old&&value.origin?.unit)registered(f,row,value)
    }
  }
}
module.exports={types,provenance}
