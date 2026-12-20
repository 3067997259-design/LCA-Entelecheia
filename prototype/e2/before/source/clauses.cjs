'use strict'
const {patterns,name}=require('./terms.cjs')
// Text offsets use the same UTF-16 coordinate space as String.slice. Keep
// source bytes, line endings and directional quotes outside the tokenizer.
const closes={'“':'”','「':'」','『':'』','‘':'’','"':'"'}
function* segments(text,commas=false){
  let row=1,begin=0,first=1
  const quoted=[]
  const separator=commas?/[，,]/u:/[。；！？;\r\n?!]/u
  for(let i=0;i<=text.length;i++){
    const c=text[i]
    if(c==='\n'||c==='\r'&&text[i+1]!=='\n')row++
    if(quoted.length&&c===quoted.at(-1))quoted.pop()
    else if(Object.hasOwn(closes,c))quoted.push(closes[c])
    if(i!==text.length&&(quoted.length||!separator.test(c)))continue
    const line=text.slice(begin,i).trim()
    if(line){
      const offset=text.indexOf(line,begin)
      yield {line:first,start:offset,text:line,question:c==='?'||c==='？'}
    }
    begin=i+1;first=row
  }
}
const closed=/^(?:禁止|不许|不允许|不准|不得|无|不接受|不许可)外界干预$/
const contrast=/^(?:但|不过|可是|然而|同时|唯独|例外)/
const limitation=/禁止|严禁|不许|不得|不准|不允许|不接受|不让|不被允许|不可以|不能|不可|不要干预|不干预|除外|仅限|限于|只限|只许|仅允许|只允许|不包括|不含|除非/
const policyText=s=>/干预|外界介入/.test(s)
function restrictive(s,context=false){
  if(closed.test(s)||/禁止|不许|不得|不准|不允许|不接受|不让|严禁|不要干预|不能干预|不干预/.test(s))return true
  // An incomplete restriction can suspend a submission, never grant one.
  // A numerical limit after a comma can refer to the preceding permission.
  return (context||policyText(s))&&
    (limitation.test(s)||/没|未|不|无|零|仅|只|例外|限制|之外|以外|除却|取消|撤回/.test(s))
}
function scopeChange(s,head,policy,closedSpeech=false){
  // A restriction outside a quotation or after an explicitly conditional
  // permission is unresolved. It cannot be extracted from inside speech.
  if(!restrictive(s,policy))return false
  if(!['allowed','wish','possible','condition','reported'].includes(head))return false
  if(head==='reported'&&!closedSpeech&&!contrast.test(s))return false
  if(['wish','possible'].includes(head)&&!contrast.test(s))return false
  if(head==='condition'&&!/^(?:则|那么|就|但)/.test(s))return false
  const [kind]=classify(s,false)
  if(kind==='condition')return head==='allowed'&&policy
  return !['reported','question','excluded','wish','possible','out-of-time'].includes(kind)
}
function classify(s,question){
  const speaker=/^([^“”「」『』‘’"：:，,]{1,32}?)(?:说过|说道|表示|说(?!明)|声称|觉得|认为|告诉|写道|听说|转述|猜测)/u.exec(s)
  if(speaker||/听说|据说|转述|“|”|「|」|『|』|‘|’|"/u.test(s))return ['reported',speaker?.[1]??'unspecified']
  if(question||/是否|会不会|能否|愿不愿|是不是|吗$|怎么办|多少呢$/.test(s))return ['question']
  if(/^(?:评审|答案|参考答案|期望结果|检查名|备注|假定结果|题目|评分|标题|对话|错误消息|判据|预期|审计标记|提示)[：:为是 ]/.test(s))return ['excluded']
  const contrastAt=s.search(/但是|不过|然而|但(?!愿)/u)
  if(contrastAt>0&&policyText(s)&&restrictive(s.slice(contrastAt),true)&&
    !/希望|如果|假如|想要|听说|据说|可能/.test(s.slice(contrastAt)))return ['restriction']
  if(/的话$|假如|假使|^假定|如果|只要|只有|若是|倘若|万一|^(?:若|除非|一旦)|^(?:当|等到).+时$/.test(s))return ['condition']
  if(/希望|期待|期盼|但愿|愿望|想让|祝愿|盼望|渴望|应该|想要|不想|打算让|请让|需要让|请.*在|应当|想在|想继续|想许可/.test(s))return ['wish']
  if(/可能|也许|或许|大概|据估计|估计|似乎|大约|不一定|疑似|据推测|不确定是否/.test(s))return ['possible']
  // Permission by itself is never an instruction. Unresolved prohibitions
  // have to constrain any later concrete attempts, even across sentences.
  if(closed.test(s))return ['known']
  if(restrictive(s))return ['restriction']
  // Prevent temporal phrases containing a policy from becoming a place
  // relation with one of the grammar particles as its subject.
  if(policyText(s)&&!s.startsWith('干预')){
    if(/允许|许可|准许|可以/.test(s))return ['allowed']
    return ['restriction']
  }
  if(/^(?:允许|准许|可以在|许可|可在第)/.test(s))return ['allowed']
  if(/^(?:本来|原先|原本|以后|未来|明天|昨天|之后|以前|当时|最终|曾经)|(?:期间|时|以后|之后)$/.test(s))return ['out-of-time']
  if(s.startsWith('试验假设'))return ['assumption']
  if(/未明|未指定|没(?:有)?写明|尚未确定|未说明|没说明|不清楚|未知|不详|待定/.test(s))return ['unknown']
  return ['known']
}
function negative(s){return (policyText(s)&&/不|无|零|未授权|未允许|没有/.test(s))||/不再|已不|不许|不得|不接受|不让|严禁|从未|不能|不准|不在|不注意|不留意|不开放|不通风|不同意|未开|不太好|没有|不属于|未许可|不许可|禁止|不允许|没答应|不想|不是|不愿|无主|^无|^不|^非/.test(s)}
// Split an attributive clause without losing its noun. Quoting the whole
// construction for the item's identity preserves dependencies with modifiers.
function business(s){
  const m=patterns(s,'@(新开了|开了|新设了)(一家)(?:(经营状况|生意)(不太好|不好|很好|一般)的)?@')
  if(m&&name(m[1])&&name(m[6])){
    const [,place,opening,,aspect,quality,shop]=m
    return [
      [s,[['entity/'+shop+'/role','business'],['entity/'+shop+'/identity',shop],['entity/'+shop+'/quantity',1]]],
      [place,[['link/at/'+shop+'/'+place,true],['entity/'+place+'/identity',place]]],
      ...(opening.startsWith('新')?[[opening,[['entity/'+shop+'/openedRecently',true]]]]:[]),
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
  for(const sentence of segments(text)){
    const {start,line,text:s,question}=sentence
    if(s.length>4096){yield {line,start,quote:s,certainty:'unparsed',reset:true};continue}
    const parts=[...segments(s,true)]
    if(!parts.length){yield {line,start,quote:s,certainty:'unparsed',reset:true};continue}
    const head=parts[0].text
    const [whole,speaker='author']=classify(question?s:head,question)
    const grouped=!['known','unknown','assumption'].includes(whole)
    const policy=policyText(s)
    const afterSpeech=i=>i>0&&/[”」』’"]$/u.test(parts[i-1].text)
    if(grouped&&!parts.some(({text},i)=>i>0&&scopeChange(text,whole,policy,afterSpeech(i)))){
      yield {line,start,quote:s,certainty:whole,speaker,reset:true}
      continue
    }
    let first=true,tail=grouped?[whole,speaker]:null
    for(const [i,segment] of parts.entries()){
      const part=segment.text,offset=start+segment.start
      // An explicit limit after a permission cannot disappear inside the
      // permission's scope. Do not resume positive assertions on this basis.
      if(i&&tail&&scopeChange(part,tail[0],policy,afterSpeech(i)))tail=['restriction','author']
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
