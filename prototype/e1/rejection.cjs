'use strict';
const {shapes}=require('./shop.js');
// Retain a structured fragment of the attempt, never the model's raw response.
// A recognized out-of-vocabulary idea is still rejected by the action gate.
const ideas=new Set('answer advance move lean stack attach prop hang mount spread dry tilt lay lift slide put support combine turn rotate shift unmount detach set_down place_on return give_back release request borrow drop inspect_surface separate take_back'.split(' '));
const extraNames=new Set('id target object from to support items position at area tool mode actor owner reason result explanation time duration args parameters action value'.split(' '));
function reference(x){
  if(typeof x==='string'&&(/^(obj-[0-9]{1,3}|floor|wall|hand)$/.test(x)))return x;
  return Array.isArray(x)?'[array]':x===null?'[null]':'['+typeof x+']';
}
function rejection(a,view){
  const op=typeof a.op==='string'?a.op:'';
  const known=Object.hasOwn(shapes,op);
  const expected=known?shapes[op]:[];
  const keys=Object.keys(a).filter(k=>k!=='op');
  const extras=keys.filter(k=>!expected.includes(k));
  const missing=expected.filter(k=>!Object.hasOwn(a,k));
  const fragment={op:known||ideas.has(op)?op:'[other]'};
  for(const k of ['item','on','ids','id','target','object','support','to','from']){
    if(Object.hasOwn(a,k))fragment[k]=Array.isArray(a[k])?a[k].slice(0,4).map(reference):reference(a[k]);
  }
  const issue=(reason,field)=>({reason,field,fragment,missing,
    extra:extras.slice(0,6).map(k=>['item','ids','on'].includes(k)||extraNames.has(k)?k:'[other]'),
    extraCount:extras.length});
  if(!known)return issue(!op?'op-type':op==='answer'||op==='advance'?'wrong-actor':'unknown-op','op');
  if(missing.length)return issue('missing-field',missing[0]);
  if(extras.length)return issue('extra-field');
  const find=id=>view.objects.find(o=>o.id===id);
  for(const k of expected){
    if(k==='ids'){
      if(!Array.isArray(a.ids)||a.ids.length<1||a.ids.length>3)return issue('borrow-list','ids');
      if(new Set(a.ids).size!==a.ids.length)return issue('duplicate','ids');
      if(!a.ids.every(find))return issue('unknown-object','ids');
      if(a.ids.some(id=>find(id).owner!=='shop'))return issue('not-shop','ids');
    }else if(!find(a[k]))return issue('unknown-object',k);
  }
  return null;
}
module.exports={rejection};
