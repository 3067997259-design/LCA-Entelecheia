'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const { Outing }=require('./return-book.cjs');
const { WorkCell,assignment,access }=require('./work-cell.cjs');
const { bookCase,workCase }=require('./host-replay.cjs');
const { copy }=require('./foundation.cjs');
const cases=require('./delegation-cases.json');

test('逐一按输入驱动三种互相独立的委托，无论结果如何外出都继续',async()=>{
  const ids=new Set();
  assert.deepEqual(cases.work.setup,{grant:access,request:assignment});
  for(const [name,run] of [['book',bookCase],['work',workCase]]) {
    for (const {id,input,expected} of cases[name].vectors) {
      assert.equal(ids.has(id),false);
      ids.add(id);
      const result=await run(copy(input));
      assert.deepEqual(result.actual,expected,id);
      assert.equal(result.details.ongoing || result.details.outing,'continuing');
      assert.equal(result.details.externalCalls,0);
      if(name==='book') {
        assert.equal(result.details.owner,'library');
        assert.equal(result.details.attempts,input.actions.length);
      } else {
        assert.deepEqual(result.details.visitorTools,[]);
        if (result.actual.delivered) {
          assert.equal(result.actual.state,'succeeded');
          assert.equal(result.actual.receipt,'confirmed');
        }
      }
    }
  }
  assert.equal(ids.size,36);
});
test('代还馆藏必须实际读到、本人同意、到场、递出、接稳、抵馆和归还',async()=>{
  const s=new Outing();
  assert.equal(s.view('t').incoming.speaker,'q');
  await assert.rejects(s.reply('willing'),/basis/);
  const wire=[];
  await s.ask({inspect:raw=>wire.push(JSON.parse(raw))});
  await s.reply('willing',{inspect:raw=>wire.push(JSON.parse(raw))});
  assert.deepEqual(wire.map(r=>r.actor),['t','q']);
  assert.equal(s.physical().holder,'t');
  assert.equal(s.physical().offer,false);
  const next=(actor,action,id)=>({id,actor,action,version:s.physical().version,item:'copy-l'});
  const offer=next('t','offer','present');
  assert.equal(s.apply(offer).reason,'apart');
  const meeting=next('host','meet','meet');
  s.apply(meeting);
  assert.equal(s.apply(offer).reason,'apart');
  assert.throws(()=>s.apply({...offer,id:'late'}),/stale/);
  s.apply(next('t','offer','present-again'));
  assert.equal(s.physical().holder,'t');
  assert.equal(s.physical().offer,true);
  const receipt=next('q','receive','receive');
  assert.throws(()=>s.apply({...receipt,actor:'t'}),/authority/);
  assert.throws(()=>s.apply({...receipt,item:'wet-1'}),/scope/);
  assert.equal(s.apply(receipt).holder,'q');
  assert.equal(s.physical().borrower,'t');
  assert.throws(()=>s.apply({...receipt,action:'return'}),/id-conflict/);
  assert.equal(s.apply(next('q','return','try')).reason,'not-arrived');
  s.apply(next('q','arrive','in-library'));
  const returned=next('q','return','done');
  const first=s.apply(returned);
  assert.equal(first.holder,'library');
  assert.deepEqual(s.apply(returned),first);
  assert.equal(s.physical().owner,'library');
  assert.equal(s.physical().returned,true);
});
test('两页工作通过独立序列化接口。换材料后居民、工具、回执导出保持一致',async()=>{
  const x=[],y=[];
  const data={run:'succeeded',send:true,proof:'confirmed'};
  const a=await workCase(data,{variant:'a',inspect:raw=>x.push(JSON.parse(raw))});
  const b=await workCase(data,{variant:'b',inspect:raw=>y.push(JSON.parse(raw))});
  assert.deepEqual(a,b);
  assert.equal(x.length,1);
  assert.equal(y.length,1);
  assert.notDeepEqual(x,y);
  assert.deepEqual(x[0].pages.map(p=>p.ref),['p1','p2']);
  assert.deepEqual(x[0].tools,['local-count']);
  assert.match(x[0].pages[0].title,/SYNTH-FIRST/);
  assert.doesNotMatch(JSON.stringify([a,b]),/SYNTH|标题|资料|PRIVATE|local-count|apiKey|endpoint|provider/);
  assert.doesNotMatch(JSON.stringify(x),/role|note|outing|private|跨页|忙|contact|actor/);
  for(const input of [{actor:'q'},{route:'resident'},{route:'relay'},{route:'quoted'},
    {route:'borrowed-device',actor:'q'},{request:'extra-page'},{request:'forged'}]) {
    let calls=0;
    const result=await workCase({...input,run:'succeeded'},{inspect:()=>calls++});
    assert.equal(calls,0);
    assert.equal(result.actual.calls,0);
  }
});
test('同号参数、批准修订、恢复、未知、取消后迟到结果及重投不追加调用',async()=>{
  const c=new WorkCell({grant:access});
  const t=c.bind('t'),q=c.bind('q');
  const delivery={id:assignment.id,recipient:'writer'};
  assert.deepEqual(q.context(),{tools:[]});
  assert.deepEqual(t.context().tools,['submit','deliver']);
  assert.deepEqual(q.submit(assignment),{error:'denied'});
  assert.equal(t.submit(assignment).state,'accepted');
  assert.deepEqual(t.submit({...assignment,pages:['p2','p1']}),{error:'scope'});
  assert.equal(c.inspect().calls,0);
  const pending=c.execute({outcome:'unknown'});
  assert.equal((await c.execute()).state,'running');
  const copyInFlight=WorkCell.restore(c.snapshot());
  assert.equal(copyInFlight.inspect().state,'unknown');
  assert.deepEqual(await copyInFlight.execute(),{error:'denied'});
  assert.deepEqual(copyInFlight.bind('t').context(),{tools:[]});
  assert.deepEqual(await c.execute(),{error:'denied'});
  assert.deepEqual(await pending,{error:'denied'});
  assert.equal(c.inspect().state,'unknown');
  assert.deepEqual(await c.execute(),{error:'denied'});
  assert.deepEqual(t.deliver(delivery),{error:'denied'});
  const uncertain=new WorkCell({grant:access});
  const pendingClient=uncertain.bind('t');
  pendingClient.submit(assignment);
  assert.equal((await uncertain.execute({outcome:'unknown'})).state,'unknown');
  assert.equal((await uncertain.execute()).state,'unknown');
  assert.deepEqual(pendingClient.deliver(delivery),{error:'no-result'});
  assert.equal(uncertain.inspect().calls,1);
  assert.equal(c.inspect().calls,1);
  const revoked=new WorkCell({grant:access});
  const client=revoked.bind('t');
  client.submit(assignment);
  const late=revoked.execute();
  revoked.revoke();
  assert.deepEqual(await late,{error:'denied'});
  assert.equal(revoked.inspect().state,'unknown');
  assert.deepEqual(client.deliver(delivery),{error:'denied'});
  assert.equal(revoked.inspect().transmissions,0);
});
test('交付确认另核原号与收件人，结果未知只续查。换人、越权、伪造工具不能执行',async()=>{
  const c=new WorkCell({grant:access});
  const t=c.bind('t');
  const send={id:assignment.id,recipient:'writer'};
  const proof={...send,channel:'bound-result',status:'confirmed'};
  assert.equal(t.execute,undefined);
  assert.equal(t.prove,undefined);
  t.submit(assignment);
  assert.throws(()=>c.prove(proof),/proof/);
  await c.execute();
  assert.equal(t.deliver(send).delivered,false);
  assert.throws(()=>c.prove(proof),/shape/);
  proof.binding=c.receiptRef();
  assert.throws(()=>c.prove({...proof,recipient:'q'}),/receipt/);
  assert.throws(()=>c.prove({...proof,id:'another'}),/receipt/);
  assert.throws(()=>c.prove({...proof,channel:'private'}),/receipt/);
  assert.equal(c.prove({...proof,status:'unknown'}).delivered,false);
  assert.equal(t.deliver(send).receipt,'unknown');
  const recovered=WorkCell.restore(c.snapshot());
  assert.equal(recovered.bind('t').deliver(send).error,'denied');
  assert.equal(recovered.prove(proof).delivered,true);
  assert.equal(recovered.prove(proof).delivered,true);
  assert.equal(recovered.inspect().transmissions,1);
  assert.equal(recovered.inspect().calls,1);
  assert.throws(()=>recovered.prove({...proof,status:'unknown'}),/proof/);
  const restored=WorkCell.restore(recovered.snapshot());
  assert.equal(restored.inspect().ownerResult,'received');
  assert.deepEqual(restored.bind('t').context(),{tools:[]});
  assert.doesNotMatch(JSON.stringify(restored.snapshot()),/SYNTH|stock|pages|title|endpoint|key|credentials/);
});
