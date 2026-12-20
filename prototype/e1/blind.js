/* Fixed-seed permutations for reproducible, answer-free resident trials. */
(function(root){
'use strict';
const C=typeof module==='object'?require('./journal.js'):root.E1Core;
const S=typeof module==='object'?require('./shop.js'):root.E1Shop;
const {freeze,copy,requireThat:must}=C;
function turn(j,seed=17){
  must(Number.isSafeInteger(seed)&&seed>=1&&seed<=1000000,'permutation-seed');
  const rev=j.head, visible=copy(S.view(j));
  must(!visible.pending&&!visible.ended,'not-your-turn');
  let rnd=seed;
  function shuffle(list){
    for(let k=list.length-1;k>0;k--){
      rnd=rnd*48271%2147483647;
      const i=rnd%(k+1);
      [list[k],list[i]]=[list[i],list[k]];
    }
    return list;
  }
  const alias=new Map(shuffle(visible.objects.map(o=>o.id)).map((id,i)=>[id,'obj-'+(i+1)]));
  const reverse=new Map(Array.from(alias,([key,value])=>[value,key]));
  function translate(action,map){
    must(action && Object.hasOwn(S.shapes,action.op)&&typeof action.op==='string','unsupported-action');
    C.exact(action,['op',...S.shapes[action.op]]);
    const change=id=>{must(map.has(id),'unknown-reference');return map.get(id);};
    const a=copy(action);
    if(Object.hasOwn(a,'item'))a.item=change(a.item);
    if(Object.hasOwn(a,'on'))a.on=change(a.on);
    if(Object.hasOwn(a,'ids')){
      must(Array.isArray(a.ids),'request');a.ids=a.ids.map(change);
    }
    return a;
  }
  for(const o of shuffle(visible.objects)){
    o.id=alias.get(o.id);
    delete o.name;
    o.on=alias.get(o.on)||o.on;
  }
  visible.declined=visible.declined.map(id=>alias.get(id));
  if(visible.recent && visible.recent.action.op!=='answer')
    visible.recent.action=translate(visible.recent.action,alias);
  // Only the input goes to a candidate producer. The callback and mapping stay local.
  const guide={
    kind:'leaf 是一本书，base 是固定物，panel 是可移动的板状物。',
    on:'hand 在手中，floor 落地，wall 靠墙，其余代号表示由该物支撑。',
    wet:'0 干、1 微潮、2 湿。opened 表示已经摊开。air 表示此处是否通风。',
    support:'area 是可用格数，space 是占用格数。weight 是自重，limit 是额外承重上限。seat 只说明已经检查过的接触面。',
    surfaces:Object.fromEntries(visible.objects.filter(o=>o.seat).map(o=>
      [o.seat,({flat:'平面',pair:'一对托臂',slope:'斜面',unknown:'未定'})[o.seat]])),
    allowed:'当前可使用。checked 表示已经检查。ask.ids 是拟借用的物件代号数组，place.on 是支撑物代号。'
  };
  const input=freeze({...visible,guide,task:'提出一个当前可尝试的动作。只返回 op 及 verbs 所列字段。不能替其他人决定结果。'});
  function submit(action){
    must(j.head===rev,'stale');
    return j.do('q',translate(action,reverse));
  }
  return Object.freeze({input,submit});
}
function play(config,seed) {
  const j=S.open(config);
  const attempts=[];
  while(j.head<24&&!j.state().ended){
    if(j.state().pending){S.next(j);continue;}
    const {input,submit}=turn(j,seed);
    const proposal=S.suggest(input);
    const {effect}=submit(proposal);
    attempts.push({proposal,effect});
  }
  return {attempts,ended:j.state().ended,both:S.claims(j,'both-dry'),one:S.claims(j,'one-dry'),
    outstanding:j.state().grants.length,intervals:j.state().time,shopWork:j.state().shopWork};
}
const api=Object.freeze({turn,play});
if(typeof module==='object')module.exports=api;else root.E1Blind=api;
})(globalThis);
