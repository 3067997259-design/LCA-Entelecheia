'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const S=require('./shop.js'),B=require('./blind.js');
test('Blind adapter · no object names or original ids, no privileged fields, stale answers fail',()=>{
  const j=S.open(),a=B.turn(j),b=B.turn(j,209);
  assert.notDeepEqual(a.input,b.input);
  assert(!/旧画架|画板|i[1-6]|policy|shower|keeper|pair/.test(JSON.stringify(a.input)));
  assert.throws(()=>a.submit({op:'inspect',item:'i5'}),/unknown-reference/);
  assert.throws(()=>a.submit({op:'wait',owner:'shop'}));
  assert.throws(()=>a.submit({op:'answer'}));
  assert.equal(j.head,0);
  const x=a.input.objects.find(o=>o.kind==='leaf');
  a.submit({op:'open',item:x.id});
  assert.throws(()=>b.submit({op:'wait'}),/stale/);
  assert.equal(B.turn(j).input.objects.find(o=>o.id===x.id).opened,true);
  assert.equal(B.turn(j).input.recent.action.item,x.id);
});
test('Blind adapter · 162 physical conditions × 8 identifier and order permutations',()=>{
  const d=S.domains;
  let total=0,success=0;
  for(const frame of d.frame)for(const policy of d.policy)for(const sill of d.sill)
  for(const air of d.air)for(const slot of d.slot){
    const config={frame,policy,sill,air,slot};
    const j=S.open(config);
    S.auto(j);
    const expected={ended:j.state().ended,both:S.claims(j,'both-dry'),one:S.claims(j,'one-dry'),
      outstanding:j.state().grants.length,intervals:j.state().time,shopWork:j.state().shopWork};
    for(const seed of [1,7,29,53,203,791,1066,10007]){
      const {attempts,...result}=B.play(config,seed);
      assert.deepEqual(result,expected,JSON.stringify({config,seed}));
      assert(!/i[1-6]|旧画架|画板/.test(JSON.stringify(attempts)));
      total++;if(result.both)success++;
    }
  }
  assert.equal(total,1296);
  assert.equal(success,592);
});
