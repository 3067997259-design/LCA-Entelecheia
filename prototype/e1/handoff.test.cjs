'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const E=require('./export.cjs'),B=require('./blind.js'),S=require('./shop.js');

test('Recorded fixtures · six actuals, twelve cuts and isolated blind task match live output',()=>{
  const proof=require('../../examples/e1-atelier-w1.json');
  assert.deepEqual(proof,E.bundle());
  assert.equal(proof.externalCalls,0);
  assert.equal(proof.distribution,'local_only');
  assert.equal(proof.snapshots.length,12);
  assert.equal(new Set(proof.snapshots.map(s=>s.snapshot_id)).size,12);
  for(const c of proof.caseResults){
    for(const k of ['input','sequence','expected','actual','forbidden'])assert.ok(c[k]);
    assert.equal(c.pass,true);
  }
  assert(!/private-sentinel|privateNote|蓝砂/.test(JSON.stringify(proof)));
  assert.deepEqual(require('../../examples/e1-blind.json'),E.blind());
});
test('Hidden alternatives · only opening the relevant information channel may distinguish worlds',()=>{
  const a=S.open(),b=S.open({policy:'refuse',air:'shower',frame:'slope'});
  const reader=j=>B.turn(j).input;
  assert.deepEqual(reader(a),reader(b));
  assert.deepEqual(reader(a).guide.surfaces,{flat:'平面'});
  for(const j of [a,b])j.do('q',{op:'inspect',item:'i5'});
  assert.equal(reader(a).guide.surfaces.pair,'一对托臂');
  assert.equal(reader(b).guide.surfaces.slope,'斜面');
  const c=S.open({policy:'refuse',air:'shower'});
  c.do('q',{op:'inspect',item:'i5'});
  assert.deepEqual(reader(a),reader(c));
  for(const j of [a,c])j.do('q',{op:'wait'});
  assert.deepEqual(reader(a),reader(c));
  for(const j of [a,c])j.do('q',{op:'wait'});
  assert.equal(reader(a).environment,'dry');
  assert.equal(reader(c).environment,'rain');
  const d=S.open({policy:'refuse'});
  for(const j of [S.open(),d]){
    assert.deepEqual(reader(j),E.blind());
    j.do('q',{op:'ask',ids:['i5']});
    assert.throws(()=>B.turn(j),/not-your-turn/);
    S.next(j);
    assert.equal(reader(j).recent.reason,j===d?'refused':'lent');
  }
});
test('Statement review cutoffs · request, one dry book, both dry and loan closure are separate',()=>{
  const j=S.open();
  S.auto(j);
  const expected=[[3,true,0,false,false,false],[4,false,2,false,false,false],
    [10,false,2,true,false,false],[15,false,2,true,true,false],[17,false,1,true,true,false],
    [18,false,0,true,true,true]];
  for(const [step,awaiting,loans,one,both,returned] of expected){
    const saved=j.save();
    saved.entries=saved.entries.slice(0,step);
    const cut=S.restore(saved);
    assert.equal(Boolean(S.view(cut).pending),awaiting);
    assert.equal(cut.state().grants.length,loans);
    assert.equal(S.claims(cut,'one-dry'),one);
    assert.equal(S.claims(cut,'both-dry'),both);
    assert.equal(S.claims(cut,'all-returned'),returned);
  }
});
