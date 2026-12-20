'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {Trial,profile,fresh}=require('./bench-core.cjs');
const P=require('./providers.cjs');
const {serve}=require('./bench-server.cjs');
const {project}=require('./resident.cjs');
const B=require('./blind.js'),S=require('./shop.js');
const fixture=require('../../examples/e1-blind.json');
const key='only-a-mock-secret',base={url:'https://example.invalid/v1',mode:'chat',model:'offline',cap:32,tokens:16384};
const reply=a=>({choices:[{finish_reason:'stop',message:{content:JSON.stringify(a)}}]});
const action=async(t,a)=>{
  const run=t.index;
  t.send=async(c,v)=>{
    assert.deepEqual(v,t.state().next);
    return reply(a);
  };
  return t.step(run,key);
};
const panel=fixture.objects.find(o=>o.kind==='panel').id;
const stand=fixture.objects.find(o=>o.owner==='shop'&&o.air).id;
const table=fixture.objects.find(o=>o.owner==='shop'&&o.kind==='base'&&!o.air).id;
const sill=fixture.objects.find(o=>o.owner==='public').id;
const leaf=fixture.objects.find(o=>o.kind==='leaf').id;
const noSpace={op:'place',item:panel,on:sill};
const attempts=[{op:'ask',ids:[panel]},{op:'inspect',item:panel},{op:'take',item:panel},noSpace,
  {op:'inspect',item:stand},noSpace,{op:'ask',ids:[stand]},{op:'place',item:panel,on:stand},
  {op:'open',item:leaf},{op:'place',item:leaf,on:panel},{op:'wait'},{op:'wait'}];
test('E1.2 · configurable request budgets, provider receives seconds in ms, no implicit spend',async()=>{
  for(const v of [0,32769,87.2,NaN,'1024'])assert.throws(()=>profile({...base,tokens:v}));
  for(const timeoutSeconds of [0,9,601,-1,10.2,NaN,'30'])assert.throws(()=>profile({...base,timeoutSeconds}));
  for(const arm of [false,'AB','C','',null])assert.throws(()=>profile({...base,arm}));
  assert.throws(()=>profile({...base,basis:'unknown'}));
  assert.equal(profile(base).timeoutSeconds,90);
  for(const [tokens,seconds] of [[64,10],[8192,90],[8193,150],[32768,600]]){
    let calls=0;
    const t=new Trial({...base,tokens,timeoutSeconds:seconds},async(c,v,k,signal,timeout)=>{
      calls++;assert.equal(timeout,seconds*1000);
      assert.equal(c.tokens,tokens);return reply({op:'stop'});
    });
    assert.equal(calls,0);await t.step(0,key);
    assert.equal(calls,1);assert.equal(t.end,'stopped');
    for(const mode of P.protocols){
      const cfg=profile({...base,mode,tokens});
      const body=P.makeBody(cfg,fresh());
      assert.equal((body.generationConfig??body)[cfg.generationField],tokens);
      assert.equal(JSON.stringify(body).includes('timeoutSeconds'),false);
    }
  }
});
test('E1.2 · original first input and instruction preserved across all provider envelopes',()=>{
  assert.deepEqual(fresh(),fixture);
  assert.equal(P.instruction,'只输出一个合法 JSON 对象。op 填一个允许的动作名，其余键严格使用 verbs 中该动作列出的字段。不要输出解释、代码块或其他文本。');
  for(const mode of P.protocols)for(const basis of ['original','physical']){
    const [a,b]=['A','B'].map(arm=>new Trial({...base,arm,mode,basis}));
    const left=a.state().next,right=b.state().next;
    assert.equal(JSON.stringify(P.makeBody(a.c,left)),JSON.stringify(P.makeBody(b.c,right)));
    assert(!Object.hasOwn(right,'actionMemory'));
    if(basis==='original')assert.equal(JSON.stringify(left),JSON.stringify(fixture));
    assert(!/i[1-6]|画板|画架|shopWork|policy|keeper|example\.invalid|timeoutSeconds|effort|arm|basis|freeContacts/.test(JSON.stringify(right)));
  }
});
for(const basis of ['original','physical']){
  test('E1.2 · same actions, only B sees past attempts and effects · '+basis,async()=>{
    const [a,b]=['A','B'].map(arm=>new Trial({...base,arm,basis}));
    const saved=[];
    for(const next of attempts){
      const x=await action(a,next),y=await action(b,next);
      assert.deepEqual(x.row.events,y.row.events);
      assert.deepEqual(a.j.save(),b.j.save());
      const {actionMemory,...view}=y.state.next;
      assert.deepEqual(view,x.state.next);
      assert.equal(actionMemory.length,a.index);
      assert(!Object.hasOwn(x.state.next,'actionMemory'));
      assert(!/i[1-6]|画架|画板|keeper|shopWork|policy|example\.invalid|mock-secret|endpoint|actor|privat/.test(JSON.stringify(actionMemory)));
      saved.push(y.state.next);
    }
    assert.equal(saved[0].actionMemory.length,1);
    assert.equal(saved[0].actionMemory[0].reply,'lent');
    assert.equal(saved[4].recent.reason,'checked');
    assert.equal(saved[4].actionMemory[3].result,'no-space');
    assert.deepEqual(saved[4].actionMemory[3].action,noSpace);
    assert.equal(saved[4].actionMemory[3].status,'blocked');
    assert.equal(saved[4].actionMemory[3].objects,undefined);
    assert.deepEqual(saved[10].actionMemory[10].objects.find(o=>o.id===leaf).changes.wet,[2,1]);
    assert.deepEqual(saved[11].actionMemory[11].time,{elapsed:2,environment:'dry'});
    assert.throws(()=>saved[4].actionMemory[0].action.ids.push('obj-1'));
    assert.throws(()=>saved[4].actionMemory.reverse());
    assert.equal(new Trial({...base,arm:'B',basis}).state().next.actionMemory,undefined);
    assert.equal(a.memory.length,0);assert.equal(b.state().wet[0],0);
  });
}
test('E1.2 · B retains remote failures across a whole trial, never across another experiment',async()=>{
  const t=new Trial({...base,arm:'B'});
  for(const a of attempts.slice(0,4))await action(t,a);
  while(t.index<31)await action(t,{op:'wait'});
  const before=t.state().next;
  assert.equal(before.actionMemory.length,31);
  assert.deepEqual(before.actionMemory[3].action,noSpace);
  assert.equal(before.actionMemory[3].result,'no-space');
  await action(t,{op:'wait'});assert.equal(t.end,'limit');
  await assert.rejects(t.step(32,key),/stale/);
  assert.deepEqual(new Trial({...base,arm:'B',history:before.actionMemory}).state().next,fixture);
});
test('E1.2 · location-dependent air, flat slots and discrete contacts without future knowledge',async()=>{
  const t=new Trial({...base,arm:'B',basis:'physical'});
  const obj=id=>t.state().next.objects.find(x=>x.id===id);
  assert.equal(obj(panel).air,null);
  assert.equal(obj(stand).seat,undefined);
  assert(!JSON.stringify(t.state().next).includes('托臂'));
  assert.equal(obj(sill).freeArea,0);
  for(const a of attempts.slice(0,5))await action(t,a);
  assert.equal(obj(stand).area,null);assert.equal(obj(stand).freeContacts,1);
  assert.equal(obj(stand).load,0);
  assert.equal(obj(panel).air,null);
  for(const a of attempts.slice(5,8))await action(t,a);
  assert.equal(obj(panel).air,true);
  assert.equal(obj(stand).freeContacts,0);
  assert.equal(obj(stand).load,1);
  assert.equal(obj(panel).freeArea,4);
  for(const a of attempts.slice(8))await action(t,a);
  assert.equal(obj(leaf).air,true);assert.equal(obj(leaf).wet,0);
  assert.equal(obj(stand).load,3);assert.equal(obj(panel).freeArea,2);
  assert.equal(t.j.state().items.i6.air,false);
  await action(t,{op:'take',item:leaf});await action(t,{op:'take',item:panel});
  assert.equal(obj(leaf).air,null);assert.equal(obj(panel).air,null);
  assert.equal(obj(stand).freeContacts,1);
  assert.equal(t.state().next.actionMemory[7].objects.find(x=>x.id===panel).changes.air[1],true);
  assert.equal(obj(table).seat,undefined);
});
test('E1.2 · physical projection does not reveal unseen supports, policy, weather or a route',()=>{
  for(const seed of [17,791]){
    const a=B.turn(S.open(),seed).input;
    const b=B.turn(S.open({frame:'unknown',air:'shower',policy:'refuse'}),seed).input;
    assert.deepEqual(project(a,'physical'),project(b,'physical'));
    assert(Object.isFrozen(project(a,'physical').objects[0]));
    assert.equal(project(a,'original'),a);
    assert(!/托臂|晾书|晾干|窗台|店主/.test(JSON.stringify(project(a,'physical'))));
  }
});
test('E1.2 · stop, rejections and format failures leave no new memory or world action',async()=>{
  const unknown='private-text-not-to-echo';
  for(const [proposal,expected] of [
    [{op:'lean',item:panel,on:stand},'unknown-op'],[{op:'answer'},'wrong-actor'],
    [{op:'place',item:panel},'missing-field'],[{op:'wait',duration:unknown},'extra-field'],
    [{op:'inspect',item:'obj-99'},'unknown-object'],[{op:'ask',ids:[panel,panel]},'duplicate'],
    [{op:'ask',ids:[leaf]},'not-shop'],[{op:'ask',ids:[]},'borrow-list'],
    [{op:unknown,item:unknown,[unknown]:unknown},'unknown-op'],[{op:3},'op-type'],
    [{op:'inspect',item:{data:unknown}},'unknown-object'],[{},'missing-op'],[[], 'not-object']
  ]){
    const t=new Trial({...base,arm:'B'});await action(t,{op:'inspect',item:panel});
    const saved=t.j.save();
    const out=await action(t,proposal);
    assert.equal(out.row.rejected.reason,expected);
    if(proposal.op==='lean')assert.deepEqual(out.row.rejected.fragment,proposal);
    if(proposal.op==='place')assert.deepEqual(out.row.rejected.missing,['on']);
    if(proposal.duration)assert.deepEqual(out.row.rejected.extra,['duration']);
    assert(!JSON.stringify(out).includes(unknown));
    assert.equal(out.row.proposal,null);assert.deepEqual(out.row.events,[]);
    assert.deepEqual(saved,t.j.save());assert.equal(t.memory.length,1);
    assert.equal(out.state.requests,2);
    await assert.rejects(t.step(2,key));
  }
});

test('E1.2 · pair created together, independent sequence, no automatic second arm, keepalive does not resend',async t=>{
  const sent=[];
  const server=serve({pulse:5,send:async(c,input,secret,signal,timeout)=>{
    sent.push({arm:c.arm,input,timeout});
    await new Promise(resolve=>setTimeout(resolve,40));
    return reply(sent.length===1?{op:'inspect',item:stand}:{op:'stop'});
  }});
  t.after(()=>{server.closeAllConnections();server.close();});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const post=async(path,obj)=>{
    const response=await fetch(origin+path,{method:'POST',body:JSON.stringify(obj),
      headers:{Origin:origin,'Content-Type':'application/json','X-E1':'blind-1'}});
    return {status:response.status,body:await response.json()};
  };
  const invalid=await post('/pair',{...base,basis:'bogus'});assert.equal(invalid.status,400);
  const data={...base,timeoutSeconds:600,arm:'B',actionMemory:[{action:'ignored'}]};
  const {runs:[a,b]}=(await post('/pair',data)).body;
  assert.equal(sent.length,0);assert.notEqual(a.id,b.id);
  assert.equal(a.config.arm,'A');assert.equal(b.config.arm,'B');
  assert.deepEqual({...a.config,arm:'B'},b.config);assert.deepEqual(a.state.next,b.state.next);
  const first=await post('/step',{id:b.id,index:0,key});
  assert.equal(first.status,200);assert.equal(first.body.state.next.actionMemory.length,1);
  assert.equal(sent.length,1);assert.equal(sent[0].timeout,600000);
  const duplicate=await post('/step',{id:b.id,index:0,key});assert.equal(duplicate.status,400);
  assert.equal(sent.length,1);
  const other=await post('/step',{id:a.id,index:0,key,actionMemory:['forged']});
  assert.equal(other.body.state.end,'stopped');
  assert.deepEqual(sent[0].input,sent[1].input);
  const last=await post('/step',{id:b.id,index:1,key});
  assert.equal(last.body.state.end,'stopped');assert.equal(sent.length,3);
  assert.deepEqual(sent.map(v=>v.arm),['B','A','B']);
  assert.equal(sent[2].input.actionMemory[0].result,'checked');
  assert.equal((await post('/step',{id:a.id,index:1,key})).status,400);
  assert.equal(sent.length,3);
});
test('E1.2 · no accidental treatment effect for the offline policy in either view',async()=>{
  for(const basis of ['original','physical']){
    const [a,b]=['A','B'].map(arm=>new Trial({arm,basis,cap:24,mode:'local'}));
    while(!a.end){
      const x=await a.step(a.index),y=await b.step(b.index);
      assert.deepEqual(x.row.proposal,y.row.proposal);assert.deepEqual(x.row.events,y.row.events);
    }
    assert.equal(b.end,'stopped');assert.equal(b.index,18);
    assert.equal(b.state().requests,0);assert.equal(b.state().held,0);
    assert.deepEqual(b.state().wet,[0,0]);assert.deepEqual(a.j.save(),b.j.save());
  }
});

test('E1.2 · a waiting B survives a multi-hour A run without receiving any of its experience',async t=>{
  let clock=0;
  const server=serve({now:()=>clock,send:()=>reply({op:'wait'})});
  t.after(()=>{server.closeAllConnections();server.close();});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  async function post(path,data){
    const r=await fetch(origin+path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-E1':'blind-1'},body:JSON.stringify(data)});
    return r.json();
  }
  const [a,b]=(await post('/pair',base)).runs;
  const other=await post('/join',base);
  for(let i=0;i<16;i++){
    clock+=9*60*1000;
    const r=await post('/step',{id:a.id,index:i,key});
    assert.equal(r.state.index,i+1);
  }
  assert.equal((await post('/step',{id:other.id,index:0,key})).error,'expired');
  const out=await post('/step',{id:b.id,index:0,key});
  assert.equal(out.state.next.actionMemory.length,1);
  assert.equal(out.state.index,1);assert.equal(out.state.clock,1);
  clock+=3600001;
  assert.equal((await post('/step',{id:b.id,index:1,key})).error,'expired');
});
