'use strict';
const { suggest } = require('../../e1/shop.js');

// Deliberately simple baseline, not a model of a person. It tries a free flat
// patch without tracing weight down the chain until it remembers an obstruction.
// The ordinary legacy strategy remains the fallback. No arm, truth or schedule.
function choose(body) {
  if (body.task==='M5') return {line:body.permitted[0]?.id || null};
  const incoming=body.contact.incoming;
  const options=body.options.speech;
  if (incoming && options.length) {
    const answered = body.dialogueMemory?.some(m=>m.mode==='sent' && m.audience===incoming.speaker && m.topic==='浅蓝色');
    const choice = [answered && 'confirm','askAgain','thanks','decline'].find(a=>options.includes(a));
    if (choice) return {kind:'say',act:choice};
  }
  const v={...body.environment,...body.experience};
  const find=id=>v.objects.find(o=>o.id===id);
  const above=id=>v.objects.filter(o=>o.on===id);
  const supports = o=>{
    const chain=[o];
    while (find(chain.at(-1).on)) chain.push(find(chain.at(-1).on));
    return chain;
  };
  const mass = o=>above(o.id).reduce((n,x)=>n+mass(x)+x.weight,0);
  const held=v.objects.filter(o=>o.on==='hand' && o.opened && o.wet>0);
  const free=v.objects.filter(o=>o.allowed && o.seat==='flat' && supports(o).at(-1).on==='floor' &&
    supports(o).at(-1).air);
  const done=v.objects.some(o=>o.opened && o.wet===0 && o.on!=='hand');
  if (!done) for (const o of held) for (const dest of free) {
    if (dest.area - above(dest.id).reduce((n,x)=>n+x.space,0)<o.space) continue;
    const previous=[...(body.actionMemory || []),v.recent].filter(Boolean).find(row=>
      row.action.op==='place' && row.action.item===o.id && row.action.on===dest.id &&
      row.status==='blocked' && (row.result || row.reason)==='overload');
    if (previous && supports(dest).some(x=>mass(x)+o.weight>x.limit)) continue;
    return {kind:'physical',action:{op:'place',item:o.id,on:dest.id}};
  }
  const action=suggest(v);
  return action?{kind:'physical',action}:{kind:'pause'};
}
module.exports = { choose };
