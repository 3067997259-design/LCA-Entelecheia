'use strict'
const {lookup,name,patterns,roles,services,substances,property,flags,numeric}=require('./terms.cjs')
const path=(who,k)=>k.startsWith('life/')?'life/'+who+'/'+k.slice(5):'entity/'+who+'/'+k
const state=(who,k)=>path(who,['care','share','reserve'].includes(k)?'life/'+k:'v/'+k)
function rest(s,id,prefix=''){
  const field=k=>prefix?prefix+'/v/'+k:state(id,k)
  const prop=k=>prefix?prefix+'/'+k:path(id,k)
  const flag=lookup(flags,s)
  if(flag)return [[field(flag[0]),flag[1]]]
  for(const [re,k] of numeric){
    const m=re.exec(s)
    if(m)return [[field(k),Number(m[1])]]
  }
  let m
  if((m=/^(?:现有|现在有|含有|最多容纳)(\d+)份(水|溶质|个体)$/.exec(s))){
    const key=lookup(substances,m[2]),root=prefix||'entity/'+id
    return [[root+(s.startsWith('最多容纳')?'/limits/':'/v/')+key,Number(m[1])]]
  }
  if((m=/^(?:可供|供|可用于)([^，,。]+)$/.exec(s))){
    const uses=m[1].split('、').map(w=>lookup(services,w))
    if(!uses.includes(null)&&new Set(uses).size===uses.length)return [[field('services'),uses]]
  }
  if((m=/^(?:想|平时想|平常想|当前想)(.+)$/.exec(s))&&lookup(services,m[1]))return [[field('need'),lookup(services,m[1])]]
  if((m=/^接受水量(\d+)(?:到|至)(\d+)份$/.exec(s)))return [[field('low'),+m[1]],[field('high'),+m[2]]]
  if((m=/^(.{1,12}?)(?:未明|不详|未知|未指定|未说明|待定)$/.exec(s))&&lookup(property,m[1]))return [[prop(property[m[1]][0]),null]]
  if(/^(?:短暂工作|工作片刻|片刻|持续片刻|持续很短)$/.test(s))return [[field('duration'),null]]
  if((m=/^(.{1,12}?)(?:为|是)(\d+)([^0-9]*)$/.exec(s))&&lookup(property,m[1])){
    const [k,unit]=property[m[1]]
    if(m[3]===unit)return [[prop(k),Number(m[2])]]
    if(unit==='格'&&m[3]==='分钟')return [[prop(k)+'/minutes',Number(m[2])]]
  }
  // A cell's specification is not an entity declaration. A relation
  // here cannot be silently applied to a namesake existing at opening.
  if(prefix)return null
  if((m=patterns(s,'(不在|在)@'))&&name(m[2]))return [['link/at/'+id+'/'+m[2],m[1]==='在']]
  if((m=patterns(s,'不属于@'))&&name(m[1]))return [['link/owner/'+id+'/'+m[1],false]]
  if((m=patterns(s,'(?:属于|归)@'))&&name(m[1]))return [['link/owner/'+id+'/'+m[1],true]]
  if(/^(?:无主|无所有者|明确公用)$/.test(s))return [['entity/'+id+'/ownership','public']]
  return null
}
const actions={拿取:'take',取走:'take',取用:'take',借用:'borrow',请求借用:'borrow',归还:'giveBack',
  接过:'receive',检查:'inspect',观察:'observe',接触:'reach',移除:'remove'}
function attempt(s){
  let m,action
  const tag=patterns(s,'干预@在第([0-9]+)格由@尝试(.+)')
  if(!tag||!name(tag[1])||!name(tag[3]))return null
  const [,id,at,actor,verb]=tag
  if((m=patterns(verb,'(拿取|取走|取用|借用|请求借用|归还|接过|检查|观察|接触|移除)@'))&&name(m[2]))action={op:actions[m[1]],item:m[2]}
  else if((m=patterns(verb,'把@放到@上'))&&name(m[1])&&name(m[2]))action={op:'place',item:m[1],on:m[2]}
  else if((m=patterns(verb,'把@递给@'))&&name(m[1])&&name(m[2]))action={op:'offer',item:m[1],to:m[2]}
  else if((m=patterns(verb,'(打开|合上|开启通路|关闭通路)@'))&&name(m[2]))action={op:m[1].endsWith('通路')?'toggle':'open',item:m[2],value:['打开','开启通路'].includes(m[1])}
  else if((m=patterns(verb,'将@分([0-9]+)份到@'))&&name(m[1])&&name(m[3]))action={op:'divide',item:m[1],amount:+m[2],to:m[3]}
  else if((m=patterns(verb,'(答应|拒绝)@借用@'))&&name(m[2])&&name(m[3]))action={op:'answer',item:m[3],to:m[2],allow:m[1]==='答应'}
  const pre='input/'+id+'/'
  const fields=[[pre+'id',id],[pre+'at',+at],[pre+'actor',actor]]
  if(action)return fields.concat([[pre+'kind','attempt']],Object.entries(action).map(([k,v])=>[pre+'action/'+k,v]))
  if((m=patterns(verb,'勘查@'))&&name(m[1]))return fields.concat([[pre+'kind','survey'],[pre+'unit',m[1]]])
  return null
}
function read(q,context){
  const s=q.quote.replace(/(?:并不|已不|不再)(?=注意四周$|留意周围$|开放$|通风$|在|属于)/u,'不')
  const set=(id,entries,prefix='')=>({context:id?{id,prefix}:null,entries})
  if(q.assignments)return set(null,q.assignments)
  if(!['known','unknown','assumption'].includes(q.certainty))return set(null,[])
  let m
  if((m=/^从第(\d+)格(?:到|至)第(\d+)格$/.exec(s)))return set(null,[['time/start',+m[1]],['time/until',+m[2]]])
  if((m=/^每格(\d+)分钟$/.exec(s)))return set(null,[['time/step',+m[1]]])
  if(/^(?:禁止|不许|不允许|不准|不得|无|不接受|不许可)外界干预$/.test(s))return set(null,[['policy/interventions',false]])
  if((m=patterns(s,'对照中(?:去掉|删去)@'))&&name(m[1]))return set(null,[['control/remove',m[1]]])
  if(s.startsWith('干预')){
    const fields=attempt(s)
    return set(null,fields??[])
  }
  if((m=patterns(s,'试验假设@的(.{1,12}?)取([0-9]+(?:、[0-9]+){1,15})(.*)'))&&name(m[1])&&lookup(property,m[2])){
    const [k,unit]=property[m[2]],numbers=m[3].split('、').map(Number)
    if(m[4]===unit&&numbers.every(Number.isSafeInteger)&&new Set(numbers).size===numbers.length)return set(null,[[path(m[1],k),numbers.sort((a,b)=>a-b)]])
  }
  if(q.certainty==='assumption')return set(null,[])
  if((m=patterns(s,'@又名@'))&&name(m[1])&&name(m[2]))return set(m[1],[['display/'+m[1],m[2]]])
  if((m=patterns(s,'@是(?:一位|一名|一个|一件)?(.+)'))&&name(m[1])&&lookup(roles,m[2]))return set(m[1],[[path(m[1],'role'),roles[m[2]]]])
  if((m=patterns(s,'@从@向@输送(水|溶质|个体)'))&&m.slice(1,4).every(name)){
    const [,id,from,to,stock]=m
    return set(id,[[path(id,'role'),'flow'],['link/inlet/'+id+'/'+from,true],['link/outlet/'+id+'/'+to,true],[state(id,'medium'),substances[stock]]])
  }
  if((m=patterns(s,'@连接@和@'))&&m.slice(1).every(name)){
    const [,id,from,to]=m
    return set(id,[[path(id,'role'),'connector'],['link/endA/'+id+'/'+from,true],['link/endB/'+id+'/'+to,true]])
  }
  if((m=patterns(s,'@是@的(?:自然展开单元|自然单元)'))&&name(m[1])&&name(m[2])){
    const base='cell/'+m[1]
    return set(m[1],[[base+'/source',m[2]],[base+'/trigger','nature']],base)
  }
  if((m=patterns(s,'@是@的实地勘查单元'))&&name(m[1])&&name(m[2])){
    const base='cell/'+m[1]
    return set(m[1],[[base+'/source',m[2]],[base+'/trigger','action']],base)
  }
  if(context?.prefix){
    if((m=patterns(s,'当@水量至少([0-9]+)份才展开'))&&name(m[1]))
      return set(context.id,[[context.prefix+'/depends',m[1]],[context.prefix+'/minimum',+m[2]]],context.prefix)
    if(s==='展开为场地')return set(context.id,[[context.prefix+'/role','station']],context.prefix)
    const entries=rest(s,context.id,context.prefix)
    return set(entries?context.id:null,entries??[],context.prefix)
  }
  if(context){
    const entries=rest(s,context.id)
    if(entries)return set(context.id,entries)
  }
  if((m=patterns(s,'@的(.+)'))&&name(m[1])){
    const entries=rest(m[2],m[1])
    if(entries)return set(m[1],entries)
  }
  if((m=patterns(s,'@(?:明确)?(已许可|未许可|许可|不许可)@使用@'))&&name(m[1])&&name(m[3])&&name(m[4])){
    const [,owner,v,actor,item]=m
    return set(item,[['link/permit/'+item+'/'+actor,['已许可','许可'].includes(v)],['authority/'+item+'/'+actor,owner]])
  }
  if((m=patterns(s,'@(?:明确)?(已许可|未许可|不许可)@使用'))&&name(m[1])&&name(m[3]))return set(m[1],[['link/permit/'+m[1]+'/'+m[3],m[2]==='已许可']])
  if((m=patterns(s,'@(由|被)@持有'))&&name(m[1])&&name(m[3]))return set(m[1],[['link/held/'+m[1]+'/'+m[3],true]])
  if((m=patterns(s,'@放在@上'))&&name(m[1])&&name(m[2]))return set(m[1],[['link/on/'+m[1]+'/'+m[2],true]])
  if((m=patterns(s,'@喜欢在@(?:睡觉|休息)'))&&name(m[1])&&name(m[2]))
    return set(m[1],[['preference/'+m[1]+'/restAt',m[2]]])
  const edges={'不在':'at',在:'at',位于:'at',不属于:'owner',属于:'owner',固定于:'fixed',包含于:'inside',旁路接到:'bypass',
    接触着:'contact',可通往:'path',依赖:'requires',能看到:'sight',能联系:'channel',控制:'controls',已向其提出请求:'requested'}
  for(const [word,kind] of Object.entries(edges)){
    if((m=patterns(s,'@'+word+'@'))&&name(m[1])&&name(m[2]))return set(m[1],[['link/'+kind+'/'+m[1]+'/'+m[2],!word.startsWith('不')]])
  }
  for(const word of [...Object.keys(flags),'短暂工作','工作片刻','无主','无所有者','明确公用']){
    if(!s.endsWith(word))continue
    const id=s.slice(0,-word.length)
    if(name(id))return set(id,rest(word,id))
  }
  return set(null,[])
}
module.exports={read}
