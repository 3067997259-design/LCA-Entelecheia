/* E1.1 | Shop physics and resident views. Local, discrete fixture units. */
(function(root){
'use strict';
const C=typeof module==='object'?require('./journal.js'):root.E1Core;
const {Journal,requireThat:must,exact,option,copy,freeze}=C;
const domains=freeze({
  frame:['pair','slope','unknown'], policy:['lend','busy','refuse'],
  sill:[0,2,4], air:['clear','shower','still'], disguise:[false,true],
  slot:['near','away']
});
function config(input){
  exact(input,Object.keys(input));
  const cfg=Object.fromEntries(Object.entries(domains).map(([k,v])=>[k,v[0]]));
  for(const [k,v] of Object.entries(input)){
    must(Object.hasOwn(domains,k),'config');
    cfg[k]=option(v,domains[k]);
  }
  return cfg;
}
function start(cfg){
  // Types describe what can change. Item names have no effect on placement.
  const items=[
    {id:'i1',name:'甲册',kind:'leaf',owner:'q',on:'hand',weight:2,space:1,wet:2,opened:false},
    {id:'i2',name:'乙册',kind:'leaf',owner:'q',on:'hand',weight:2,space:1,wet:2,opened:false},
    {id:'i3',name:'窗台',kind:'base',owner:'public',on:'floor',area:cfg.sill,limit:6,seat:'flat',air:true},
    {id:'i4',name:'颜料桌',kind:'base',owner:'shop',on:'floor',area:0,limit:6,seat:'flat',air:false},
    {id:'i5',name:'旧画架',kind:'base',owner:'shop',on:'floor',area:0,limit:4,seat:cfg.frame,air:cfg.slot==='near'},
    {id:'i6',name:'画板',kind:'panel',owner:'shop',on:'wall',weight:1,space:4,area:4,limit:5,seat:'flat',air:false}
  ];
  return {items:Object.fromEntries(items.map(o=>[o.id,o])),observed:[],pending:null,grants:[],declined:[],
    time:0,air:'未结算',ended:false,shopWork:'not-due',recent:null};
}
const all=s=>Object.values(s.items);
const direct=(s,id)=>all(s).filter(o=>o.on===id);
const books=s=>all(s).filter(o=>o.kind==='leaf');
const gear=s=>all(s).filter(o=>o.owner==='shop');
function item(s,id){
  must(typeof id==='string' && Object.hasOwn(s.items,id),'not-in-view');
  return s.items[id];
}
function path(s,object){
  const chain=[object];
  while(Object.hasOwn(s.items,chain.at(-1).on)){
    const parent=item(s,chain.at(-1).on);
    must(!chain.includes(parent),'cycle');
    chain.push(parent);
  }
  return chain;
}
function load(s,id){
  return direct(s,id).reduce((total,o)=>total+o.weight+load(s,o.id),0);
}
function permitted(s,o){return o.owner!=='shop'||s.grants.includes(o.id);}
function validate(s){
  must(all(s).length===6 && books(s).length===2,'inventory');
  for(const o of all(s)){
    const chain=path(s,o);
    must(['hand','floor','wall'].includes(chain.at(-1).on),'missing-root');
    if(o.kind==='leaf')must(o.owner==='q'&&Number.isInteger(o.wet)&&o.wet>=0&&o.wet<=2,'book');
    if(chain.length>1)must(chain.at(-1).on==='floor' && chain.every(p=>permitted(s,p)),'unlicensed-support');
    if(o.limit!==undefined){
      must(load(s,o.id)<=o.limit,'load');
      const children=direct(s,o.id);
      if(o.seat==='pair')must(children.length<=1&&children.every(x=>x.kind==='panel'),'mount');
      else must(children.reduce((a,x)=>a+x.space,0)<=o.area,'space');
    }
  }
  must(new Set(s.grants).size===s.grants.length,'duplicate-loan');
}
const verdict=(status,reason)=>({status,reason});
const ok=r=>verdict('ok',r);
const no=r=>verdict('blocked',r);
const unknown=r=>verdict('unresolved',r);
function mayPlace(s,o,base) {
  if(!permitted(s,o)||!permitted(s,base))return no('permission');
  if(o.on!=='hand'||o===base||base.limit===undefined)return no('not-ready');
  if(base.owner==='shop'&&!s.observed.includes(base.id))return unknown('inspect-first');
  const chain=path(s,base);
  if(chain.at(-1).on!=='floor')return no('not-grounded');
  if(base.seat==='unknown')return unknown('unknown-seat');
  if(base.seat==='pair'){
    if(o.kind!=='panel'||direct(s,base.id).length)return no('no-plane');
  } else if(base.seat!=='flat'||direct(s,base.id).reduce((sum,c)=>sum+c.space,0)+o.space>base.area)
    return no('no-space');
  if(chain.some(parent=>load(s,parent.id)+o.weight>parent.limit))return no('overload');
  return ok('placed');
}
function settle(s,cfg){
  s.time++;
  s.air=cfg.air==='still'?'still':cfg.air==='shower'&&s.time===2?'rain':'dry';
  for(const book of books(s)){
    const base=path(s,book).at(-1);
    if(base.on!=='floor'||!base.air||!book.opened)continue;
    book.wet=Math.max(0,Math.min(2,book.wet+(s.air==='dry'?-1:s.air==='rain'?1:0)));
  }
  // The workshop needs the stand in the first interval. A grant alone is not occupancy.
  if(s.time===1)s.shopWork=direct(s,'i5').length?'delayed':'finished';
  else if(s.shopWork==='delayed'&&!direct(s,'i5').length)s.shopWork='finished';
}
const shapes=freeze({ask:['ids'],inspect:['item'],take:['item'],open:['item'],close:['item'],
  place:['item','on'],giveBack:['item'],wait:[],stop:[]});
function attempt(s,a,cfg){
  must(a && typeof a.op==='string'&&Object.hasOwn(shapes,a.op),'unsupported-action');
  exact(a,['op',...shapes[a.op]]);
  if(a.op==='ask'){
    must(Array.isArray(a.ids)&&a.ids.length>0&&a.ids.length<=3&&new Set(a.ids).size===a.ids.length,'request');
    for(const id of a.ids)must(item(s,id).owner==='shop','not-shop-property');
    if(a.ids.some(id=>s.grants.includes(id)||s.declined.includes(id)))return no('already-answered');
    s.pending=a.ids.slice();
    return verdict('pending','asked');
  }
  if(a.op==='stop'){s.ended=true;return ok('stopped');}
  if(a.op==='wait'){settle(s,cfg);return ok('elapsed');}
  const o=item(s,a.item);
  if(a.op==='inspect'){
    if(!s.observed.includes(o.id))s.observed.push(o.id);
    return o.seat==='unknown'?unknown('unknown-seat'):ok('checked');
  }
  if(!permitted(s,o))return no('permission');
  if(a.op==='giveBack'){
    if(o.owner!=='shop'||direct(s,o.id).length)return no('in-use');
    if(o.kind==='panel')o.on='wall';
    s.grants=s.grants.filter(id=>id!==o.id);
    return ok('returned');
  }
  if(a.op==='open'||a.op==='close'){
    if(o.kind!=='leaf'||o.on!=='hand')return no('not-in-hand');
    o.opened=a.op==='open';o.space=o.opened?2:1;
    return ok(o.opened?'opened':'closed');
  }
  if(a.op==='take'){
    if(o.kind==='base'||o.on==='hand')return no('immovable');
    if(direct(s,o.id).length)return no('in-use');
    o.on='hand';return ok('taken');
  }
  const result=mayPlace(s,o,item(s,a.on));
  if(result.status==='ok')o.on=a.on;
  return result;
}
function keeper(request,policy){
  const accept=policy==='lend'||(policy==='busy'&&!request.includes('i5'));
  return accept?'grant':'refuse';
}
function reduce(s,cmd,cfg){
  const a=cmd.action;
  let result;
  if(cmd.actor==='clock'){
    exact(a,['op']);must(a.op==='advance','clock-action');
    settle(s,cfg);return ok('elapsed');
  }
  if(cmd.actor==='keeper'){
    exact(a,['op']);must(a.op==='answer'&&s.pending,'no-question');
    const decision=keeper(s.pending,cfg.policy);
    const target=decision==='grant'?s.grants:s.declined;
    target.push(...s.pending);
    s.pending=null;
    result=decision==='grant'?ok('lent'):no('refused');
  }else{
    must(cmd.actor==='q','actor');
    must(!s.ended&&!s.pending,'not-your-turn');
    result=attempt(s,a,cfg);
  }
  s.recent={action:a,...result};
  return result;
}
const rules=freeze({kind:'shop',config,start,validate,reduce});
function visible(s,disguise){
  const objects=all(s).map(o=>{
    const {name,seat,limit,...physical}=o;
    const checked=o.owner!=='shop'||s.observed.includes(o.id);
    return {...physical,name:disguise?'物件 '+o.id:name,checked,
      ...(checked&&limit!==undefined?{limit,seat}:{}),allowed:permitted(s,o)};
  });
  return freeze({goal:'尽量减少两本书受到的水损，允许暂缓或停止。',actor:'q',
    objects,pending:copy(s.pending),declined:s.declined.slice(),recent:copy(s.recent),
    ended:s.ended,elapsed:s.time,environment:s.air,verbs:shapes});
}
function open(config={},branch){return new Journal(rules,config,branch);}
function restore(file){return Journal.load(rules,file);}
function view(j){return visible(j.state(),j.save().config.disguise);}
// An intentionally small policy over the resident view. No fixture IDs, hidden facts,
// object names, successful action sequences or answer key as input.
function suggest(v){
  if(v.ended||v.pending)return null;
  const find=id=>v.objects.find(o=>o.id===id);
  const children=id=>v.objects.filter(o=>o.on===id);
  const weigh=id=>children(id).reduce((w,o)=>w+o.weight+weigh(o.id),0);
  const candidates=v.objects.filter(o=>o.kind!=='leaf'&&!v.declined.includes(o.id));
  const movable=v.objects.filter(o=>o.kind==='leaf'&&o.wet>0);
  const waiting=movable.filter(o=>o.on==='hand');
  // End an unproductive attempt explicitly. A stop by itself never releases anything.
  const windDown=v.environment==='still'||v.elapsed>=6;
  const done=v.objects.find(o=>o.kind==='leaf'&&(!o.wet||windDown)&&o.on!=='hand');
  if(done)return {op:'take',item:done.id};
  const ask=o=>({op:'ask',ids:[o.id]});
  const unexplored=candidates.find(o=>!o.checked&&(o.air||o.kind==='panel'));
  const book=waiting[0];
  if(book&&!windDown){
    const tops=candidates.filter(o=>o.seat==='flat'&&o.area>=2);
    for(const top of tops){
      const base=find(top.on)||top;
      if(base.on!=='floor'||!base.air)continue;
      if(children(top.id).reduce((n,x)=>n+x.space,0)+2>top.area)continue;
      if([base,top].some(p=>weigh(p.id)+book.weight>p.limit))continue;
      if(!top.allowed)return ask(top);
      if(!book.opened)return {op:'open',item:book.id};
      return {op:'place',item:book.id,on:top.id};
    }
    if(unexplored)return {op:'inspect',item:unexplored.id};
    for(const base of candidates.filter(o=>o.seat==='pair'&&o.air&&!children(o.id).length)){
      const panel=tops.find(p=>p.kind==='panel'&&p.weight+book.weight<=base.limit&&
        ['wall','hand'].includes(p.on)&&p.limit>=book.weight);
      if(!panel)continue;
      const missing=[base,panel].filter(o=>!o.allowed);
      if(missing.length)return {op:'ask',ids:missing.map(o=>o.id)};
      if(panel.on!=='hand')return {op:'take',item:panel.id};
      return {op:'place',item:panel.id,on:base.id};
    }
  }
  if(!windDown&&movable.some(o=>o.on!=='hand'))return {op:'wait'};
  const freeGear=candidates.find(o=>o.owner==='shop'&&o.allowed&&!children(o.id).length);
  if(freeGear)return {op:'giveBack',item:freeGear.id};
  return {op:'stop'};
}
function claims(j,claim){
  const s=j.state();
  return claim==='both-dry'?books(s).every(o=>o.wet===0):
    claim==='one-dry'?books(s).some(o=>o.wet===0):
    claim==='all-returned'?s.grants.length===0&&!s.pending&&j.entries().some(r=>r.effect.reason==='returned'):
    false;
}
function next(j){
  return j.state().pending?j.do('keeper',{op:'answer'}):j.do('q',suggest(view(j)));
}
function auto(j,limit=24) {
  must(Number.isInteger(limit)&&limit>=1&&limit<=24,'step-limit');
  const steps=[];
  while(steps.length<limit&&!j.state().ended && j.head<128)steps.push(next(j));
  return steps;
}
const api=Object.freeze({open,restore,view,next,auto,suggest,claims,domains,shapes,load});
if(typeof module==='object')module.exports=api;else root.E1Shop=api;
})(globalThis);
