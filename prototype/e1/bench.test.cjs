'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {once}=require('node:events');
const P=require('./providers.cjs');
const {profile,Trial,fresh}=require('./bench-core.cjs');
const {serve}=require('./bench-server.cjs');
const S=require('./shop.js');
const blind=require('../../examples/e1-blind.json');
const mock='test-only-marker-19';
const defaults={model:'test-model',cap:24,tokens:1024,mode:'chat',url:'https://example.invalid/v1'};
function chat(action){
  return {choices:[{finish_reason:'stop',message:{content:JSON.stringify(action),reasoning_content:'private-output'}}],
    usage:{prompt_tokens:100,completion_tokens:20,total_tokens:120}};
}
async function listen(t,server){
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close();});
  return 'http://127.0.0.1:'+server.address().port;
}
test('Provider profiles · bounds, complete endpoints, no credentials in URLs or remote cleartext',()=>{
  for(const patch of [{mode:'x'},{cap:0},{cap:33},{cap:1.1},{tokens:0},{tokens:32769},{model:''},
    {url:'http://example.invalid'},{url:'https://example.invalid/?key=test'},
    {url:'https://test@example.invalid'},{url:'file:///x'},{url:'https://example.invalid/v1/responses'},
    {mode:'gemini',url:'https://example.invalid/v1beta/models/other:generateContent'}])
    assert.throws(()=>profile({...defaults,...patch}));
  const c=profile({...defaults,url:'https://example.invalid/v1/chat/completions/'});
  assert.equal(c.target,'https://example.invalid/v1/chat/completions');
  assert.throws(()=>P.checkKey(c,''));
  assert.throws(()=>P.checkKey(c,'a\r\nb'));
  assert.equal(profile({...defaults,mode:'gemini',url:'https://example.invalid'}).target,
    'https://example.invalid/v1beta/models/test-model:generateContent');
  assert.deepEqual(fresh(),blind);
});
test('Local strategy runs the identical anonymous task · does not use a transport',async()=>{
  const local=new Trial({mode:'local',cap:24},()=>assert.fail('transport'));
  let x=local.state();assert.deepEqual(x.next,blind);
  while(!x.end)x=(await local.step(x.index)).state;
  assert.deepEqual(x.wet,[0,0]);assert.equal(x.requests,0);assert.equal(x.index,18);
  assert.equal(x.work,'delayed');assert.equal(x.held,0);
  await assert.rejects(local.step(x.index),/stale/);
});
test('Five wire formats · real loopback POST only, same prompt, usage, no reasoning or secrets in the receipt',async t=>{
  let mode,requests=0;const received=[];
  const base=await listen(t,http.createServer(async(req,res)=>{
    let text='';for await(const c of req)text+=c;
    requests++;
    const v=JSON.parse(text),a=JSON.stringify({op:'inspect',item:'obj-2'});
    received.push({mode,method:req.method,path:req.url,h:req.headers,v});
    const response=mode==='gemini'?{candidates:[{finishReason:'STOP',content:{parts:[{thought:true,text:'private-output'},{text:a}]}}],
        usageMetadata:{promptTokenCount:100,candidatesTokenCount:20,totalTokenCount:120}}:
      mode==='messages'?{stop_reason:'end_turn',content:[{type:'thinking',thinking:'private-output'},{type:'text',text:a}],
        usage:{input_tokens:100,output_tokens:20}}:
      mode==='responses'?{status:'completed',output:[{type:'reasoning'},{type:'message',role:'assistant',content:[{type:'output_text',text:a}]}],
        usage:{input_tokens:100,output_tokens:20}}:chat(JSON.parse(a));
    res.end(JSON.stringify(response));
  }));
  for(mode of P.protocols){
    const trial=new Trial({...defaults,mode,url:base,cap:1});
    const before=requests;
    const out=await trial.step(0,mock);
    assert.equal(requests,before+1);
    assert.equal(out.state.end,'limit');assert.equal(out.row.usage.total,120);
    assert.equal(out.row.events[0].action.item,'i5');
    assert(!/private-output|test-only-marker/.test(JSON.stringify(out)));
    const {v,h,method,path}=received.at(-1);
    assert.equal(method,'POST');
    assert.equal(path,({messages:'/v1/messages',responses:'/v1/responses',gemini:'/v1beta/models/test-model:generateContent'})[mode]||'/v1/chat/completions');
    const actual=mode==='gemini'?v.contents[0].parts[0].text:mode==='responses'?v.input:v.messages.at(-1).content;
    const system=v.systemInstruction?.parts[0].text??v.system??v.instructions??v.messages?.[0]?.content;
    assert.equal(system,P.instruction);
    assert.deepEqual(JSON.parse(actual),blind);
    assert.equal(h['x-goog-api-key']||h['x-api-key']||h.authorization,mode==='gemini'||mode==='messages'?mock:'Bearer '+mock);
    assert.equal(v.max_tokens??v.max_completion_tokens??v.max_output_tokens??v.generationConfig?.maxOutputTokens,1024);
    if(mode==='responses')assert.equal(v.store,false);
  }
});
test('Identical starts, separate histories, shopkeeper reply costs no request, no load after stop',async()=>{
  const seen=[];
  const a=new Trial(defaults,async(c,x)=>{seen.push(x);return chat(S.suggest(x));});
  const b=new Trial(defaults,async()=>chat({op:'stop'}));
  for(let i=0;i<3;i++)await a.step(i,mock);
  assert.equal(a.requests,3);assert.equal(a.j.head,4);
  assert.equal(a.state().held,2);
  assert.deepEqual(b.state().next,blind);
  assert.equal((await b.step(0,mock)).state.end,'stopped');
  while(!a.end)await a.step(a.index,mock);
  assert.equal(seen.length,18);assert.deepEqual(a.state().wet,[0,0]);assert.deepEqual(b.state().wet,[2,2]);
  assert.equal(a.requests,18);assert.equal(b.requests,1);
  assert(!/画架|画板|i[1-6]|policy|shower|keeper|shopWork|test-only-marker/.test(JSON.stringify(seen)));
});
test('Bad output, action forgery, raw errors and blocked replies · no repair, no replay, no world writes',async()=>{
  const cases=[
    [()=>chat({op:'answer'}),'invalid'],[()=>chat({op:'inspect',item:'i5'}),'invalid'],
    [()=>chat({op:'wait',secret:mock}),'invalid'],[()=>chat({op:'ask',ids:[blind.objects.find(o=>o.kind==='leaf').id]}),'invalid'],
    [()=>({choices:[{finish_reason:'stop',message:{content:mock}}]}),'format'],
    [()=>({choices:[{finish_reason:'length',message:{content:'{"op":"stop"}'}}]}),'incomplete'],
    [()=>({choices:[{finish_reason:'stop',message:{tool_calls:[{}],content:'{"op":"stop"}'}}]}),'response'],
    [()=>{throw Error(mock);},'unknown']
  ];
  for(const [send,why] of cases){
    const t=new Trial(defaults,send);
    const result=await t.step(0,mock);
    assert.equal(t.end,why);assert.equal(t.requests,1);assert.equal(t.j.head,0);
    assert(!JSON.stringify(result).includes(mock));
    await assert.rejects(t.step(1,mock));assert.equal(t.requests,1);
  }
});
test('Stall cutoff, turn budget and duplicate index',async()=>{
  const t=new Trial(defaults,async()=>chat({op:'inspect',item:'obj-3'}));
  await t.step(0,mock);
  await assert.rejects(t.step(0,mock),/stale/);
  await t.step(1,mock);await t.step(2,mock);
  assert.equal(t.end,'repeated');assert.equal(t.requests,3);
  const w=new Trial({...defaults,cap:5},async()=>chat({op:'wait'}));
  while(!w.end)await w.step(w.index,mock);
  assert.equal(w.end,'limit');assert.equal(w.requests,5);
});
test('Cancellation and a late provider completion cannot commit; concurrent dispatch fails closed',async()=>{
  let release;
  const t=new Trial(defaults,()=>new Promise(resolve=>{release=resolve;}));
  const c=new AbortController();
  const waiting=t.step(0,mock,c.signal);
  await assert.rejects(t.step(1,mock),/stale/);
  c.abort();release(chat({op:'stop'}));
  assert.equal((await waiting).state.end,'cancelled');assert.equal(t.j.head,0);
  assert.equal(t.requests,1);
});
test('303, 429, timeout and invalid JSON · one attempt, no redirect, no raw error in the report',async t=>{
  let calls=0,scenario;
  const base=await listen(t,http.createServer((req,res)=>{
    calls++;req.resume();
    if(scenario==='timeout')return;
    if(scenario==='response'){res.end(mock);return;}
    res.writeHead(Number(scenario.slice(5)),{Location:base+'/must-not-follow'});res.end(mock);
  }));
  for(scenario of ['http-303','http-429','response','timeout']){
    const before=calls;
    const v=new Trial({...defaults,url:base},(c,input,key,signal)=>P.exchange(c,input,key,signal,scenario==='timeout'?200:3000));
    const out=await v.step(0,mock);
    assert.equal(out.state.end,scenario);assert.equal(calls,before+1);
    assert.equal(out.state.requests,1);assert.equal(v.j.head,0);
    assert(!JSON.stringify(out).includes(mock));
  }
});
test('Local control interface · no call on join, origin guard, request revision, no arbitrary prompt, stop and purge',async t=>{
  const sent=[];
  const origin=await listen(t,serve({send:async(c,input)=>{sent.push(input);return chat({op:'wait'});}}));
  const post=(url,data,src=origin)=>fetch(origin+url,{method:'POST',body:JSON.stringify(data),
    headers:{'Content-Type':'application/json',Origin:src,'X-E1':'blind-1'}});
  const home=await fetch(origin);
  assert.equal(home.status,200);assert.match(home.headers.get('content-security-policy'),/connect-src 'self'/);
  assert.equal((await fetch(origin+'/bench-server.cjs')).status,403);
  assert.equal((await post('/join',defaults,'https://foreign.invalid')).status,403);
  const {id,state}=await (await post('/join',defaults)).json();
  assert.deepEqual(state.next,blind);assert.equal(sent.length,0);
  const q={id,index:0,key:mock,prompt:'not an experiment prompt'};
  const response=await (await post('/step',q)).json();
  assert(!JSON.stringify(response).includes(mock));
  assert.equal((await post('/step',q)).status,400);
  assert.equal((await post('/forget',{id})).status,200);
  assert.equal((await post('/step',{...q,index:1})).status,400);
  assert.deepEqual(sent,[blind]);
});


test('Official model routes · no legacy max_tokens for OpenAI, opt-in reasoning only, unchanged blind prompt',()=>{
  const cfg={...defaults,url:'https://api.openai.com/v1',model:'gpt-6.3-astra',tokens:4096};
  const routed=profile(cfg);
  assert.equal(routed.mode,'chat-completion');
  const chatBody=P.makeBody(routed,blind);
  assert.equal(chatBody.max_completion_tokens,4096);
  assert(!('max_tokens' in chatBody)&&!('reasoning_effort' in chatBody));
  assert.equal(P.makeBody(profile({...cfg,mode:'chat-completion',effort:'low'}),blind).reasoning_effort,'low');
  assert.equal(P.makeBody(profile(defaults),blind).max_tokens,1024);
  const astra=profile({...cfg,mode:'responses',effort:'low'});
  const a=P.makeBody(astra,blind);
  assert.equal(astra.target,'https://api.openai.com/v1/responses');
  assert.equal(a.reasoning.effort,'low');
  assert.equal(a.store,false);
  assert.equal(a.max_output_tokens,4096);
  assert.deepEqual(JSON.parse(a.input),blind);
  const carbon=profile({...cfg,url:'https://generativelanguage.googleapis.com/v1beta',
    mode:'gemini',model:'gemini-4-carbon',effort:'low'});
  const g=P.makeBody(carbon,blind);
  assert.deepEqual(g.generationConfig.thinkingConfig,{thinkingLevel:'LOW'});
  assert.equal(g.generationConfig.maxOutputTokens,4096);
  assert.deepEqual(JSON.parse(g.contents[0].parts[0].text),blind);
  assert.throws(()=>profile({...cfg,mode:'gemini',effort:'none'}));
});
test('HTTP 400 diagnostics expose only recognized codes and field names, never arbitrary response text',async t=>{
  let calls=0;
  const base=await listen(t,http.createServer((req,res)=>{
    req.resume();res.writeHead(400);
    res.end(JSON.stringify({error:++calls===1?
      {message:mock,type:'invalid_request_error',code:'unsupported_parameter',param:'max_tokens'}:
      {message:mock,type:mock,code:mock,param:mock}}));
  }));
  for(const known of [true,false]){
    const j=new Trial({...defaults,url:base});
    const out=await j.step(0,mock);
    assert.equal(out.state.end,'http-400');
    assert.deepEqual(out.row.diagnostic,{http:400,code:known?'unsupported_parameter':null,param:known?'max_tokens':null});
    assert(!JSON.stringify(out).includes(mock));
    assert.equal(j.j.head,0);
  }
  assert.equal(calls,2);
});
test('Gemini token exhaustion, safety, missing candidate and prompt blocking remain distinguishable',async()=>{
  const usageMetadata={promptTokenCount:667,totalTokenCount:1691,thoughtsTokenCount:1024};
  for(const finish of ['MAX_TOKENS','SAFETY','omitted','blocked','unrecognized']){
    const obj=finish==='blocked'?{promptFeedback:{blockReason:'PROHIBITED_CONTENT'}}:finish==='omitted'?{}:
      {usageMetadata,candidates:[{finishReason:finish==='unrecognized'?mock:finish,finishMessage:mock,
        content:{parts:[{text:'{"op":"wait"}'}]}}]};
    const t=new Trial({...defaults,mode:'gemini'},async()=>obj);
    const r=await t.step(0,mock);
    assert.equal(r.state.end,'incomplete');
    assert.equal(r.row.diagnostic.finish,['MAX_TOKENS','SAFETY'].includes(finish)?finish:'unspecified');
    if(finish==='blocked')assert.equal(r.row.diagnostic.block,'PROHIBITED_CONTENT');
    if(finish==='MAX_TOKENS')assert.deepEqual(r.row.usage,{input:667,output:null,total:1691,reasoning:1024});
    assert.equal(t.j.head,0);
    assert(!JSON.stringify(r).includes(mock));
  }
});
test('OpenAI reasoning usage and stop fields remain distinct from visible answers',async()=>{
  const trial=new Trial({...defaults,mode:'responses'},async()=>({status:'incomplete',
    incomplete_details:{reason:'max_output_tokens'},usage:{input_tokens:210,output_tokens:512,total_tokens:722,
      output_tokens_details:{reasoning_tokens:512}},output:[{type:'reasoning',summary:mock}]}));
  const r=await trial.step(0,mock);
  assert.equal(r.row.diagnostic.finish,'max_output_tokens');assert.equal(r.row.usage.reasoning,512);
  assert.equal(r.row.events.length,0);
  assert(!JSON.stringify(r).includes(mock));
  assert.equal(P.usage({usage:{completion_tokens_details:{reasoning_tokens:45}}}).reasoning,45);
  assert.equal(P.diagnostic('chat-completion',{choices:[{finish_reason:'length'}]}).finish,'length');
});
