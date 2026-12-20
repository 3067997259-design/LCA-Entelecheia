'use strict';
// E1.2 accepts only the anonymised resident view. No journal, fixture IDs,
// strategy, future conditions, provider traces or experimental labels enter it.
const {copy,freeze,same,requireThat:must}=require('./journal.js');
function physical(input){
  const v=copy(input),objects=v.objects,byId=new Map(objects.map(o=>[o.id,o]));
  const atop=id=>objects.filter(o=>o.on===id);
  const load=id=>atop(id).reduce((sum,o)=>sum+o.weight+load(o.id),0);
  for(const o of objects){
    let root=o;
    while(byId.has(root.on))root=byId.get(root.on);
    if(o.kind!=='base')o.air=root.on==='floor'?root.air:null;
    if(!o.checked||o.limit===undefined)continue;
    o.load=load(o.id);
    if(o.seat==='flat'){
      o.freeArea=o.area-atop(o.id).reduce((n,x)=>n+x.space,0);
    }else{
      // Flat surface area and a discrete attachment are different capabilities.
      o.area=null;
      if(o.seat==='pair')o.freeContacts=atop(o.id).length?0:1;
    }
  }
  v.guide.wet='wet 从 2 湿到 0 干。opened 是当前开合状态。air 取决于现在所处的支撑位置，true 表示通风，false 表示不通风，null 表示未处在有固定支撑的位置。天气另计。';
  v.guide.support='space 是当前占用格数。area 是平面总格数，freeArea 是剩余格数，null 表示不按平面格数计算。weight 是物件自重，limit 是可承载的额外重量，load 包含上方各层物件。seat 是已知接触面。';
  if(objects.some(o=>o.freeContacts!==undefined))v.guide.support+='freeContacts 是空闲的成组接点数量。';
  return freeze(v);
}
function project(input,basis){
  must(basis==='original'||basis==='physical','basis');
  return basis==='original'?input:physical(input);
}
// The same projected state is used for both arms. A fresh B trial sends
// exactly the same first request as A, including property order.
function withHistory(view,history){
  return history.length?freeze({...view,actionMemory:history.slice()}):view;
}
function remember(round,proposal,events,before,after){
  must(events.length===1||events.length===2,'event-count');
  const first=events[0],answer=events[1];
  const entry={round,action:copy(proposal),status:first.status,result:first.reason};
  if(answer)entry.reply=answer.reason;
  const changes=[];
  // Only resident-visible changes. Keep the sequence and the old and new
  // values where useful, without promoting a past failure to a permanent ban.
  for(const o of after.objects){
    const prior=before.objects.find(x=>x.id===o.id);
    const fields={};
    for(const k of ['on','wet','opened','allowed','checked','seat','air','freeArea','freeContacts','load']){
      if(Object.hasOwn(o,k)&&!same(o[k],prior[k]))
        fields[k]=Object.hasOwn(prior,k)?[prior[k],o[k]]:[null,o[k]];
    }
    if(Object.keys(fields).length)changes.push({id:o.id,changes:fields});
  }
  if(changes.length)entry.objects=changes;
  if(after.elapsed!==before.elapsed)entry.time={elapsed:after.elapsed,environment:after.environment};
  return freeze(entry);
}
module.exports={project,withHistory,remember};
