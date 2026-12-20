'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const S=require('./shop.js'),L=require('./library.js'),A=require('./acceptance.js');
const doQ=(j,op,item,on)=>j.do('q',{op,...(item?{item}:{}),...(on?{on}:{})});
const answer=j=>j.do('keeper',{op:'answer'});
const ask=j=>j.do('q',{op:'ask',ids:['i5','i6']});

test('Candidate grammar · invented control fields, targets and stale intents have no side effects',()=>{
  const j=S.open(),old=j.bind('q',{op:'stop'},'previous');
  for(const bad of [null,{}, {op:'dry'}, {op:'place',item:'i1',on:'invented'},
    {op:'wait',authorized:true},{op:'wait',owner:'shop'},{op:'ask',ids:['i6','i6']},
    {op:'inspect',item:'constructor'},{op:'answer'},{op:'open',item:'i1',result:'done'}]){
    assert.throws(()=>j.do('q',bad));assert.equal(j.head,0);
  }
  const a=j.bind('q',{op:'inspect',item:'i5'});
  const first=j.dispatch(a);
  assert.equal(j.dispatch(a),first);
  assert.throws(()=>j.dispatch(old),/stale/);
  assert.throws(()=>j.dispatch({...a,action:{op:'stop'}}),/id-conflict/);
  assert.throws(()=>S.open({},'other').dispatch(a),/scope/);
  assert.throws(()=>j.state().items.i1.wet=0);
  const snapshot=j.save();snapshot.entries[0].effect.status='forged';
  assert.throws(()=>S.restore(snapshot),/receipt/);
  assert.equal(j.head,1);
});
test('Only the shopkeeper may give consent. Waiting, refusal and ownership are distinct',()=>{
  const j=S.open({policy:'busy'});
  assert.equal(doQ(j,'take','i6').effect.reason,'permission');
  assert.equal(ask(j).effect.status,'pending');
  assert.throws(()=>doQ(j,'take','i6'),/turn/);
  assert.equal(answer(j).effect.reason,'refused');
  assert.equal(ask(j).effect.reason,'already-answered');
  assert.equal(doQ(j,'take','i6').effect.reason,'permission');
  assert.equal(j.state().items.i6.owner,'shop');
  assert.equal(j.state().items.i6.on,'wall');
  assert.throws(()=>answer(j));
  assert.deepEqual(j.state().grants,[]);
});
test('Blind view · before inspection hidden supports, private policy and later weather are absent',()=>{
  const j=S.open({frame:'unknown',policy:'busy',air:'shower',disguise:true});
  const k=S.open({disguise:true});
  assert.deepEqual(S.view(j),S.view(k));
  assert(!/画架|画板|spread-on|prop-open|answer|policy|shower/.test(JSON.stringify(S.view(j))));
  const exposed=S.view(j);
  const scrambled=structuredClone(exposed);
  scrambled.objects.reverse();
  for(const o of scrambled.objects){o.id='x'+o.id;o.name='无名';}
  const solution=S.suggest(scrambled);
  assert.equal(solution.op,'inspect');assert(solution.item.startsWith('x'));
  assert.equal(doQ(j,'inspect','i5').effect.status,'unresolved');
  doQ(k,'inspect','i5');
  assert.notDeepEqual(S.view(j),S.view(k));
  assert.deepEqual(j.state().grants,[]);
});
function ready(frame='pair'){
  const j=S.open({frame});
  ask(j);answer(j);
  doQ(j,'inspect','i5');doQ(j,'inspect','i6');doQ(j,'take','i6');
  const result=doQ(j,'place','i6','i5').effect;
  return {j,result};
}
test('No support, unknown support and valid contact have different outcomes',()=>{
  const slope=ready('slope'),uncertain=ready('unknown');
  assert.equal(slope.result.status,'blocked');assert.equal(uncertain.result.status,'unresolved');
  for(const x of [slope,uncertain])assert.equal(x.j.state().items.i6.on,'hand');
  const {j,result}=ready();
  assert.equal(result.status,'ok');
  assert.equal(doQ(j,'place','i1','i5').effect.reason,'no-plane');
});
test('Single action at a time · load reaches the stand, removing an occupied support is blocked',()=>{
  const {j}=ready();
  for(const id of ['i1','i2'])doQ(j,'open',id);
  doQ(j,'place','i1','i6');
  const old=j.state();
  assert.equal(S.load(old,'i5'),3);
  assert.equal(doQ(j,'place','i2','i6').effect.reason,'overload');
  assert.deepEqual(j.state().items,old.items);
  assert.equal(doQ(j,'take','i6').effect.reason,'in-use');
  assert.equal(doQ(j,'giveBack','i5').effect.reason,'in-use');
  doQ(j,'wait');
  assert.equal(j.state().shopWork,'delayed');
  assert.equal(j.state().items.i1.wet,1);
  assert.equal(j.state().items.i2.wet,2);
  assert.equal(old.items.i1.wet,2);
  doQ(j,'take','i1');doQ(j,'giveBack','i6');doQ(j,'giveBack','i5');doQ(j,'wait');
  assert(S.claims(j,'all-returned'));
  assert.equal(j.state().shopWork,'finished');
  assert.equal(j.state().items.i6.owner,'shop');
});
test('Failure can lead to an unprompted alternative. Independent clock continues after stop',()=>{
  const j=S.open({policy:'refuse',sill:2,air:'shower'});
  ask(j);answer(j);
  assert.equal(doQ(j,'place','i1','i4').effect.reason,'permission');
  doQ(j,'open','i1');doQ(j,'place','i1','i3');doQ(j,'stop');
  assert.throws(()=>doQ(j,'open','i2'));
  const history=[];
  for(let i=0;i<4;i++){
    j.do('clock',{op:'advance'});
    history.push(j.state().items.i1.wet);
  }
  assert.deepEqual(history,[1,2,1,0]);
  assert.equal(j.state().shopWork,'finished');
  assert(S.claims(j,'one-dry'));assert(!S.claims(j,'both-dry'));
  assert(!S.claims(j,'invented'));
});
test('Manual non-policy composition · panel on a level support also carries a book',()=>{
  const j=S.open({sill:4});
  j.do('q',{op:'ask',ids:['i6']});answer(j);doQ(j,'inspect','i6');
  doQ(j,'take','i6');assert.equal(doQ(j,'place','i6','i3').effect.status,'ok');
  for(const id of ['i1','i2']){
    doQ(j,'open',id);assert.equal(doQ(j,'place',id,'i6').effect.status,'ok');
  }
  doQ(j,'wait');doQ(j,'wait');
  assert(S.claims(j,'both-dry'));assert.equal(S.load(j.state(),'i3'),5);
});
test('Blind policy rotates the books, takes a different route, or legitimately stops',()=>{
  const a=S.open(),b=S.open({sill:4}),c=S.open({policy:'refuse'}),d=S.open({frame:'unknown'});
  for(const j of [a,b,c,d])S.auto(j);
  assert(S.claims(a,'both-dry')&&S.claims(b,'both-dry'));
  assert(S.claims(a,'all-returned'));
  assert.equal(b.head< a.head,true);
  assert(!b.entries().some(r=>r.cmd.action.op==='ask'));
  assert(c.entries().some(r=>r.effect.reason==='refused'));
  assert(!S.claims(c,'one-dry')&&!S.claims(d,'one-dry'));
  assert(d.entries().some(r=>r.effect.status==='unresolved'));
});
test('Still air · voluntary cleanup has its own steps, stop never makes loans disappear',()=>{
  const j=S.open({air:'still'});
  for(let i=0;i<9;i++)S.next(j);
  const frozen=S.restore(j.save());
  assert.equal(j.state().air,'still');
  doQ(frozen,'stop');
  frozen.do('clock',{op:'advance'});
  assert.equal(frozen.state().shopWork,'delayed');
  assert.equal(frozen.state().grants.length,2);
  assert.equal(frozen.state().items.i1.on,'i6');
  assert(!S.claims(frozen,'all-returned'));
  const tail=S.auto(j);
  assert.deepEqual(tail.map(r=>r.cmd.action.op),['take','giveBack','giveBack','stop']);
  assert(!S.claims(j,'one-dry'));
  assert(S.claims(j,'all-returned'));
  assert.equal(j.state().shopWork,'delayed');
  j.do('clock',{op:'advance'});
  assert.equal(j.state().shopWork,'finished');
});
function* cartesian(fields,o={}){
  if(!fields.length){yield o;return;}
  const [[key,set],...rest]=fields;
  for(const value of set)yield* cartesian(rest,{...o,[key]:value});
}
test('324 combinations · rotation, terminal bounds, alias independence and reload',()=>{
  let count=0;
  for(const cfg of cartesian(Object.entries(S.domains))){
    const j=S.open(cfg);
    S.auto(j);
    assert(j.state().ended && j.head<=24);
    assert.equal(j.state().grants.length,0);
    assert.equal(j.state().pending,null);
    assert.equal(j.state().items.i1.on,'hand');
    assert.equal(j.state().items.i2.on,'hand');
    const history=j.save();
    const k=S.restore(JSON.parse(JSON.stringify(history)));
    assert.deepEqual(k.state(),j.state());
    assert.deepEqual(k.entries(),j.entries());
    const expected=cfg.air!=='still' && (cfg.sill>0||
      (cfg.policy==='lend'&&cfg.slot==='near'&&cfg.frame==='pair'));
    assert.equal(S.claims(j,'both-dry'),expected,JSON.stringify(cfg));
    if(!cfg.disguise){
      const anon=S.open({...cfg,disguise:true});S.auto(anon);
      assert.deepEqual(anon.entries(),j.entries());
    }
    count++;
  }
  assert.equal(count,324);
});
for(const result of A.run()){
  test(result.id+' '+result.title,()=>assert(result.pass,result.error));
}
test('All six contracts are present; wrong stage, actor and substituted instance are rejected',()=>{
  assert.deepEqual(A.run().map(x=>x.id),['E01','E02','E03','E05','E06','E09']);
  const j=L.open();
  assert.throws(()=>L.step(j,2));
  L.step(j,1);
  assert.throws(()=>L.step(j,2,'copy-b'),/instance/);
  assert.throws(()=>j.do('taozi',{op:'take',item:'copy-a'}));
  assert.equal(j.head,1);
  assert.equal(L.identity(j,{scope:{...j.scope,branch:'else'},id:'copy-a'},{scope:j.scope,id:'copy-a'}),'unknown');
  assert.equal(L.lookup(j,'slot-1').id,'copy-a');
});
test('E02 · child exits after receipt, before commit and after commit in isolated SQLite',()=>{
  for(const cut of ['receipt','before','after']){
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'entelecheia-e1-'));
    const db=path.join(dir,'one.sqlite');
    let app;
    try{
      const run=spawnSync(process.execPath,[path.join(__dirname,'sqlite.cjs'),db,cut],{timeout:15000,encoding:'utf8'});
      assert.ifError(run.error);
      assert.equal(run.status,73,run.stderr);
      const connect=require('./sqlite.cjs');
      app=connect(db);
      assert.equal(app.j.head,cut==='after'?4:3);
      assert.equal(app.reader()[0].holder,cut==='after'?'taozi':'qingxi');
      const before=L.open();
      for(let i=1;i<4;i++)L.step(before,i);
      const cmd=before.bind('taozi',{op:'receive',item:'copy-a'},'visit-4');
      const receipt=app.j.dispatch(cmd);
      assert.deepEqual(app.j.dispatch(cmd),receipt);
      assert.throws(()=>app.j.dispatch({...cmd,actor:'qingxi'}),/id-conflict/);
      assert.equal(app.j.head,4);
      assert.deepEqual(app.j.save(),L.visit().save());
      app.close();app=connect(db);
      assert.equal(app.reader().filter(c=>c.id==='copy-a').length,1);
      assert.equal(app.reader()[0].owner,'library-a');
      assert.equal(app.reader()[0].holder,'taozi');
      assert.equal(app.j.dispatch(cmd).seq,4);
      assert.equal(app.j.head,4);
    }finally{
      if(app)app.close();
      for(const ext of ['','-journal','-wal','-shm'])fs.rmSync(db+ext,{force:true});
      fs.rmdirSync(dir);
    }
  }
});
test('E03 · original moment, time of knowledge and correction are independent',()=>{
  const j=L.visit();
  j.do('clock',{op:'crease'});j.do('clock',{op:'day100'});
  const old=L.packet(j,3,'public',6);
  j.do('editor',{op:'correct',step:3,color:'青灰'});
  const fixed=L.packet(j,3,'public',7);
  assert.equal(old.snapshot.scene.revision,1);
  assert.equal(fixed.snapshot.scene.revision,2);
  assert.deepEqual(old,L.packet(j,3,'public',3));
  assert.equal(L.cut(j,2,7).color.status,'unknown');
  assert.equal(L.cut(j,3,6).color.status,'unknown');
  assert.equal(L.cut(j,3,7).color.value,'青灰');
  assert.equal(L.cut(j,3,7).copy.holder,'qingxi');
  assert.equal(L.cut(j,4,7).copy.holder,'taozi');
  assert.equal(L.personal(j,'taozi',3).seen.length,3);
  assert.equal(j.state(5).copies['copy-a'].crease,true);
  assert.throws(()=>L.cut(j,3,2));
  assert.throws(()=>L.packet(j,5,'public'));
});
test('E06 · no future phase, unauthorized observer or private marker in public surfaces',()=>{
  const j=L.visit(L.open({secret:'cardinal-violet'}));
  const s=L.packet(j,1,'taozi');
  assert(!/递|接住|接稳|cardinal-violet/.test(JSON.stringify(s)));
  assert.deepEqual(s.snapshot.shot.must_show,['qingxi','copy-a']);
  assert.equal(s.snapshot.entities.find(e=>e.id==='taozi').visible,false);
  assert.equal(s.snapshot.facts.find(f=>f.property==='held_by').value,null);
  assert.deepEqual(L.packet(j,3,'public').snapshot.shot.must_show,['qingxi','taozi','copy-a']);
  assert.throws(()=>L.packet(j,3,'everyone'));
  assert.throws(()=>{s.snapshot.facts[0].value='forged';});
  assert.throws(()=>new L.Desk().submit('order',structuredClone(s)));
});
test('E09 · receipt ordering, duplicate, failed matching and resolution do not write the world',()=>{
  const j=L.visit(),initial=j.save(),p=L.packet(j,2,'taozi'),q=L.packet(j,4,'taozi');
  let d=new L.Desk();
  d.submit('p',p);d.submit('q',q);d.submit('p',p);
  assert.equal(d.save().length,2);
  d=L.Desk.load(JSON.parse(JSON.stringify(d.save())));
  assert.throws(()=>d.finish('p',q.snapshot.snapshot_id));
  assert.throws(()=>d.submit('p',q));
  assert.equal(d.finish('q',q.snapshot.snapshot_id),'candidate');
  assert.equal(d.finish('p',p.snapshot.snapshot_id),'candidate');
  assert.equal(d.finish('p',p.snapshot.snapshot_id),'candidate');
  assert.equal(d.save().length,4);
  assert.deepEqual(j.save(),initial);
});
