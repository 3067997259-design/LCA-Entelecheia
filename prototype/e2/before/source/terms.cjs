'use strict'
// Only this vocabulary and the constructions in read.cjs can assign a
// property. Display names never select a role, action or hidden capability.
const services={休息:'rest',休憩:'rest',展示:'display',陈列:'display',工作:'work',垂钓:'angling',
  避雨:'shelter',遮蔽:'shelter',清洗:'wash',交易:'trade',阅读:'reading',读书:'reading'}
const roles={地点:'place',区域:'place',居民:'resident',自主居民:'resident',外控人:'person',使用者:'person',
  材料:'material',存量体:'material',流体:'liquid',固体:'solid',支承面:'surface',支撑面:'surface',
  固定支承面:'anchoredSurface',固定支撑面:'anchoredSurface',固定点:'anchor',便携物:'portable',
  硬质便携物:'rigid',可开合便携物:'articulated',可开合物品:'articulated',
  场地:'station',工作事项:'work',营业单元:'market',冷却液体:'coolingLiquid',
  群体:'aggregate',收集器:'catcher',驱散工具:'displacer'}
const substances={水:'water',溶质:'solute',个体:'units'}
const property={
  时长:['v/duration','格'],工作时长:['v/duration','格'],兴趣:['v/interest','点'],
  质量档:['v/quality','档'],可用席位:['v/capacity','人'],容量:['v/capacity','人'],
  水量:['v/water','份'],初始水量:['v/water','份'],水量上限:['limits/water','份'],
  步程:['v/walk','步'],首次间隔:['v/delay','格'],间隔:['v/period','格'],次数:['v/cycles','次'],
  每次上限:['v/rate','份'],护物意愿:['life/care','点'],出借意愿:['life/share','点'],自用需要:['life/reserve','点'],
  质量:['v/mass','重'],面积:['v/area','方'],承重:['v/limit','重'],温度:['v/warmth','档'],
  票号:['v/ticket',''],最小水量:['v/low','份'],最大水量:['v/high','份'],距离:['v/distance','步']
}
const unitMap={
  ticket:'ticket',quality:'band',walk:'steps',distance:'steps',interest:'points',fatigue:'points',
  care:'points',share:'points',reserve:'points',services:'uses',need:'use',capacity:'slots',
  start:'ticks',until:'ticks',at:'ticks',duration:'ticks',delay:'ticks',period:'ticks',cycles:'count',
  minutes:'minutes',step:'minutes/tick',water:'water',low:'water',high:'water',minimum:'water',
  solute:'solute',units:'count',mass:'mass',limit:'mass',area:'area',rate:'stock/interval',
  warmth:'band',revision:'version',threshold:'count',medium:'stock-kind',quantity:'count'
}
const lookup=(obj,name)=>Object.hasOwn(obj,name)?obj[name]:null
const codeOrder=(a,b)=>a===b?0:a<b?-1:1
const tagged=(prefix,i)=>prefix+String(i).padStart(3,'0')
// Grammar particles cannot be absorbed at a Latin/Han boundary. Keep
// homogeneous keys distinct from inflected or compositional descriptions.
const idPattern='(?:[A-Za-z][A-Za-z0-9_-]{0,31}?|\\p{Script=Han}[0-9_\\p{Script=Han}-]{0,31}?)'
const identifier=new RegExp('^'+idPattern+'$','u')
const modal=/试图|计划|预计|本来|之前|将来|未来|那时|当时|今天|明日|明天|昨天|最终|以后|之后|现在|假定|假使|曾经|据我|据推断|期间|时候|打算|准备|本可|应当|明确|时候|停留|工作|睡觉|要继续|根本|未曾|从未|仍然|不再|很想|想要|不愿|可以|许可|同意|申请|不准|禁止|不得|不让|不许|不一定|[想愿或应从仍已将则才时]|^请|^让|^刚|^在|^我$|^你$|^他$|^她$|^它$|^他们$|^她们$|^它们$|^这里$|^那里$|^自己$|^有人$|^谁$/u
function name(s){
  return typeof s==='string'&&identifier.test(s)&&!modal.test(s)&&!/喜欢|讨厌|偏好|睡觉|并不|未明|未知|不许|禁止|^不是|^是$|^会$|^在$|^正$|估计|应该|其实|已经|肯定|一定|必须|可能|希望|据称|刚刚|准许|假如|从前|听说|同意|不同意|只有|曾经|不是|没有|不在|不能|不要|没有|尚未|并非|并未|答案|判据|评审|备注|检查|结果|假设|如果|或者|也许|目前|以前|之后|之前|准备|想要|^无$|^不$|^没$|^未$|^那时|[不没未将要又的也曾刚若就才并会正还]$/u.test(s)&&
    !['constructor','prototype','__proto__','undefined','null','true','false'].includes(s)
}
const patterns=(s,rx)=>new RegExp('^'+rx.replaceAll('@','('+idPattern+')')+'$','u').exec(s)
function unitOf(path,value){
  if(path.startsWith('link/'))return 'boolean'
  if(path.startsWith('time/raw/')||path.endsWith('/minutes'))return 'minutes'
  const key=path.split('/').at(-1)
  return lookup(unitMap,key)??(typeof value==='boolean'?'boolean':key==='id'?'identity':'symbol')
}
function typeOf(unit,value){
  if(value===null||value===undefined)return unit==='boolean'?'boolean':unit==='uses'?'set':
    ['symbol','use','stock-kind','identity'].includes(unit)?'string':'number'
  if(Array.isArray(value))return 'set'
  return typeof value
}
const flags={
  注意四周:['attention',true],留意周围:['attention',true],不注意四周:['attention',false],不留意周围:['attention',false],
  开放:['active',true],启用:['active',true],关闭:['active',false],不开放:['active',false],停用:['active',false],
  有异地公告:['advertised',true],无异地公告:['advertised',false],无可行项时休眠:['onChange',true],
  定时再查:['onChange',false],通路开启:['open',true],通路关闭:['open',false],无附加条件:['condition','always'],
  需要接触:['condition','contact'],需要暴露:['condition','exposed'],需要融化:['condition','melt'],
  平面:['seat','flat'],成对支点:['seat','paired'],斜面:['seat','slope'],通风:['air',true],不通风:['air',false],
  已展开:['opened',true],已合上:['opened',false],打开着:['opened',true],合着:['opened',false],
  同意营业:['consent',true],不同意营业:['consent',false],工作待办:['work','due'],工作延误:['work','delayed'],
  工作已完成:['work','finished'],为冰态:['phase','ice'],为固态:['phase','solid']
}
const numeric=[
  [/^(?:质量档|品质档)(\d+)$/,'quality'],[/^票号(\d+)$/,'ticket'],
  [/^(?:有位置容纳|可容纳|能容纳)(\d+)人$/,'capacity'],[/^有(\d+)个席位$/,'capacity'],
  [/^兴趣(\d+)点$/,'interest'],[/^(?:最多走|能走至多)(\d+)步$/,'walk'],
  [/^每次消耗兴趣(\d+)点$/,'fatigue'],[/^首次在(\d+)格后$/,'delay'],
  [/^每(\d+)格一次$/,'period'],[/^共(\d+)次$/,'cycles'],[/^持续(\d+)格$/,'duration'],
  [/^每次至多(\d+)份$/,'rate'],[/^长度(\d+)步$/,'distance'],[/^质量(\d+)重$/,'mass'],
  [/^面积(\d+)方$/,'area'],[/^承重(\d+)重$/,'limit'],[/^温度(\d+)档$/,'warmth'],
  [/^分出门槛(\d+)份$/,'threshold'],[/^护物意愿(\d+)点$/,'care'],[/^出借意愿(\d+)点$/,'share'],
  [/^自用需要(\d+)点$/,'reserve']
]
module.exports={lookup,codeOrder,tagged,name,patterns,unitOf,typeOf,roles,services,substances,property,flags,numeric}
