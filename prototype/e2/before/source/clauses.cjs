'use strict'
const {patterns,name}=require('./terms.cjs')
// Text offsets use the same UTF-16 coordinate space as String.slice. Keep
// source bytes, line endings and directional quotes outside the tokenizer.
function* sentences(text){
  let row=1,begin=0,first=1,quoted=null,depth=0
  const closes={'“':'”','「':'」','『':'』','‘':'’','"':'"'}
  for(let i=0;i<=text.length;i++){
    const c=text[i]
    if(c==='\n'||c==='\r'&&text[i+1]!=='\n')row++
    if(quoted){
      if(c===quoted&&--depth===0)quoted=null
      else if(closes[c]===quoted)depth++
    }else if(closes[c]){quoted=closes[c];depth=1}
    if(i!==text.length&&(quoted||!/[。；！？;\r\n?!]/u.test(c)))continue
    const line=text.slice(begin,i).trim()
    if(line){
      const offset=text.indexOf(line,begin)
      yield {line:first,start:offset,text:line,question:c==='?'||c==='？'}
    }
    begin=i+1;first=row
  }
}
function classify(s,question){
  const speaker=/^([^“”「」『』‘’"：:，,]{1,32}?)(?:说过|说道|表示|说(?!明)|声称|觉得|认为|告诉|写道|听说|转述|猜测)/u.exec(s)
  if(speaker||/听说|据说|转述|“|”|「|」|『|』|‘|’|"/u.test(s))return ['reported',speaker?.[1]??'unspecified']
  if(question||/是否|会不会|能否|愿不愿|是不是|吗$|怎么办|多少呢$/.test(s))return ['question']
  if(/^(?:评审|答案|参考答案|期望结果|检查名|备注|假定结果|题目|评分|标题|对话|错误消息|判据|预期|审计标记|提示)[：:为是 ]/.test(s))return ['excluded']
  if(/的话$|假如|假使|^假定|如果|只要|只有|若是|倘若|万一|^(?:若|除非|一旦)|^(?:当|等到).+时$/.test(s))return ['condition']
  if(/希望|期待|期盼|但愿|愿望|想让|祝愿|盼望|渴望|应该|想要|不想|打算让|请让|需要让|请.*在|应当|想在|想继续|想许可/.test(s))return ['wish']
  if(/可能|也许|或许|大概|据估计|估计|似乎|大约|不一定|疑似|据推测|不确定是否/.test(s))return ['possible']
  // Permission by itself is never an instruction. Unresolved prohibitions
  // have to constrain any later concrete attempts, even across sentences.
  if(/^(?:禁止|不许|不允许|不准|不得|无|不接受|不许可)外界干预$/.test(s))return ['known']
  if(/禁止|不许|不得|不准|不允许|不接受|不让|严禁|不要干预|不能干预|不干预|禁止干预/.test(s))return ['restriction']
  if(/^(?:允许|准许|可以在|许可|可在第)/.test(s))return ['allowed']
  if(/^(?:本来|原先|原本|以后|未来|明天|昨天|之后|以前|当时|最终|曾经)|(?:期间|时|以后|之后)$/.test(s))return ['out-of-time']
  if(s.startsWith('试验假设'))return ['assumption']
  if(/未明|未指定|没(?:有)?写明|尚未确定|未说明|没说明|不清楚|未知|不详|待定/.test(s))return ['unknown']
  return ['known']
}
function negative(s){return /不再|已不|不许|不得|不接受|不让|严禁|从未|不能|不准|不在|不注意|不留意|不开放|不通风|不同意|未开|不太好|没有|不属于|未许可|不许可|禁止|不允许|没答应|不想|不是|不愿|无主|^无|^不|^非/.test(s)}
// Split an attributive clause without losing its noun. Quoting the whole
// construction for the item's identity preserves dependencies with modifiers.
function business(s){
  const m=patterns(s,'@(?:新开了|开了|新设了)(一家)(?:(经营状况|生意)(不太好|不好|很好|一般)的)?@')
  if(m&&name(m[1])&&name(m[5])){
    const [,place,,aspect,quality,shop]=m
    return [
      [s,[['entity/'+shop+'/role','business'],['entity/'+shop+'/identity',shop],['entity/'+shop+'/quantity',1]]],
      [place,[['link/at/'+shop+'/'+place,true],['entity/'+place+'/identity',place]]],
      [s.includes('新开了')?'新开了':s.includes('新设了')?'新设了':'开了',[['entity/'+shop+'/openedRecently',s.includes('新')]]],
      ...(aspect?[[aspect+quality,[['entity/'+shop+'/condition',quality]]]]:[])
    ]
  }
  const pet=patterns(s,'@(?:养了|养着)(一只)(?:喜欢在@(?:睡觉|休息)的)?@')
  if(pet&&name(pet[1])&&name(pet[4])&&(!pet[3]||name(pet[3]))){
    const [,keeper,,target,animal]=pet
    return [
      [s,[['entity/'+animal+'/role','animal'],['entity/'+animal+'/identity',animal],
        ['entity/'+animal+'/quantity',1],['entity/'+keeper+'/identity',keeper],['link/caresFor/'+keeper+'/'+animal,true]]],
      ...(target?[[s.slice(s.indexOf('喜欢在'),s.lastIndexOf('的')),[['preference/'+animal+'/restAt',target],['entity/'+target+'/identity',target]]]]:[])
    ]
  }
  return null
}
function* clauses(text){
  for(const sentence of sentences(text)){
    const {start,line,text:s,question}=sentence
    if(s.length>4096){yield {line,start,quote:s,certainty:'unparsed',reset:true};continue}
    const head=s.split(/[，,]/,1)[0]
    const [whole,speaker='author']=classify(question||/[“”「」『』‘’"]/.test(s)?s:head,question)
    if(!['known','unknown','assumption'].includes(whole)){
      yield {line,start,quote:s,certainty:whole,speaker,reset:true}
      continue
    }
    let first=true,tail=null
    for(const m of s.matchAll(/[^，,]+/gu)){
      const part=m[0].trim()
      if(!part)continue
      const offset=start+m.index+m[0].indexOf(part)
      const [certainty,who='author']=tail??classify(part,false)
      if(!['known','unknown','assumption'].includes(certainty))tail=[certainty,who]
      const split=certainty==='known'&&business(part)
      if(split){
        for(const [quote,assignments] of split)yield {line,start:offset+part.indexOf(quote),quote,certainty,speaker:who,assignments,reset:true}
      }else yield {line,start:offset,quote:part,certainty,speaker:who,reset:first}
      first=false
    }
    if(first)yield {line,start,quote:s,certainty:'unparsed',reset:true}
  }
}
module.exports={clauses,negative}
