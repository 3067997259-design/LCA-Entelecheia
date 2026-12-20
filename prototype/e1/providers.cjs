'use strict';
// The UI cannot supply the prompt, arbitrary headers, callbacks or a redirect policy.
const http=require('node:http');
const https=require('node:https');
const protocols=['chat','chat-completion','responses','gemini','messages'];
const own=(x,k)=>Object.hasOwn(x,k);
function check(ok,code='configuration'){if(!ok)throw Error(code);}
function route({mode,url,model}){
  check(protocols.includes(mode)&&typeof model==='string'&&/^[a-z0-9][a-z0-9._:@/-]{0,127}$/i.test(model)
    &&!model.includes('..')&&!/^(sk-|AIza|Bearer)/i.test(model),'model');
  check(typeof url==='string'&&/^https?:\/\//i.test(url)&&url.length<=480&&!/[\\\s#?@]/.test(url),'endpoint');
  let u;
  try{u=new URL(url);}catch{throw Error('endpoint');}
  const local=['localhost','127.0.0.1','[::1]'].includes(u.hostname);
  check((local||u.protocol==='https:')&&!u.username&&!u.password,'endpoint');
  let p=u.pathname.replace(/\/+$/,'');
  if(mode==='gemini'){
    const id=model.replace(/^models\//,'');
    check(/^[a-z0-9][a-z0-9._-]*$/i.test(id),'model');
    const suffix='/models/'+id+':generateContent';
    if(p.includes('/models/'))check(p.endsWith(suffix),'endpoint');
    else p=(p||'/v1beta')+suffix;
  }else{
    const suffix=mode==='messages'?'/messages':mode==='responses'?'/responses':'/chat/completions';
    check(!p.includes(':generateContent')&&(!/\/(messages|responses|chat\/completions)$/.test(p)||p.endsWith(suffix)),'endpoint');
    if(!p.endsWith(suffix))p=(p||'/v1')+suffix;
  }
  u.pathname=p;
  return {target:u.href,local};
}
const instruction='只输出一个合法 JSON 对象。op 填一个允许的动作名，其余键严格使用 verbs 中该动作列出的字段。不要输出解释、代码块或其他文本。';
function makeBody(c,input){
  const text=JSON.stringify(input),limit=c.tokens;
  if(c.mode==='gemini')return {systemInstruction:{parts:[{text:instruction}]},contents:[{role:'user',parts:[{text}]}],
    generationConfig:{maxOutputTokens:limit,responseMimeType:'application/json',
      ...(c.effort&&c.effort!=='default'?{thinkingConfig:{thinkingLevel:c.effort.toUpperCase()}}:{})}};
  if(c.mode==='responses')return {model:c.model,instructions:instruction,input:text,max_output_tokens:limit,store:false,
    ...(c.effort&&c.effort!=='default'?{reasoning:{effort:c.effort}}:{})};
  const request={model:c.model,messages:[{role:'user',content:text}]};
  if(c.mode==='messages')request.system=instruction;
  else request.messages.unshift({role:'system',content:instruction});
  if(c.mode==='chat-completion'&&c.effort&&c.effort!=='default')request.reasoning_effort=c.effort;
  request[generationField(c.mode)]=limit;
  return request;
}
function headers(mode,key){
  const h={'Content-Type':'application/json',Accept:'application/json'};
  if(mode==='messages')h['anthropic-version']='2023-06-01';
  if(!key)return h;
  if(mode==='gemini')h['x-goog-api-key']=key;
  else if(mode==='messages')h['x-api-key']=key;
  else h.Authorization='Bearer '+key;
  return h;
}
function checkKey(c,key){
  check(typeof key==='string'&&/^[\x21-\x7e]{0,2048}$/.test(key)&&
    (c.local||key.length>0)&&(!key||(!c.target.includes(key)&&!c.model.includes(key))),'key');
}
// Allowlisted data only. Never expose messages, request IDs or raw output.
function allowed(v,list){return typeof v==='string'&&list.split(' ').includes(v)?v:null;}
class HttpFailure extends Error{
  constructor(status,body){
    super('http-'+status);
    const e=body?.error;
    const code=allowed(e?.code,'unsupported_parameter unsupported_value invalid_parameter invalid_value invalid_request_error invalid_api_key model_not_found context_length_exceeded insufficient_quota rate_limit_exceeded invalid_model')
      ||allowed(e?.status,'INVALID_ARGUMENT PERMISSION_DENIED RESOURCE_EXHAUSTED NOT_FOUND UNAUTHENTICATED UNAVAILABLE')
      ||allowed(e?.type,'invalid_request_error authentication_error permission_error rate_limit_error');
    const param=allowed(e?.param,'max_tokens max_completion_tokens max_output_tokens reasoning_effort reasoning.effort model messages input instructions store temperature response_format generationConfig.thinkingConfig.thinkingLevel generationConfig.maxOutputTokens');
    this.diagnostic={http:status,code,param};
  }
}
function diagnostic(mode,r){
  if(mode==='gemini'){
    const reason=allowed(r?.candidates?.[0]?.finishReason,'STOP MAX_TOKENS SAFETY RECITATION LANGUAGE BLOCKLIST PROHIBITED_CONTENT SPII MALFORMED_FUNCTION_CALL UNEXPECTED_TOOL_CALL OTHER');
    const block=allowed(r?.promptFeedback?.blockReason,'SAFETY BLOCKLIST PROHIBITED_CONTENT OTHER IMAGE_SAFETY');
    return {finish:reason||'unspecified',block};
  }
  if(mode==='responses')return {finish:allowed(r?.incomplete_details?.reason,'max_output_tokens content_filter')||
    allowed(r?.status,'completed failed cancelled in_progress queued incomplete')||'unspecified'};
  return {finish:allowed(mode==='messages'?r?.stop_reason:r?.choices?.[0]?.finish_reason,
    'stop length tool_calls content_filter function_call end_turn max_tokens stop_sequence tool_use pause_turn refusal')||'unspecified'};
}
function generationField(mode){
  return ({gemini:'maxOutputTokens',responses:'max_output_tokens','chat-completion':'max_completion_tokens',chat:'max_tokens',messages:'max_tokens'})[mode];
}
function exchange(c,input,key,signal,timeout=90000){
  checkKey(c,key);
  const data=Buffer.from(JSON.stringify(makeBody(c,input)));
  const h={...headers(c.mode,key),'Content-Length':data.length};
  return new Promise((resolve,reject)=>{
    let call,timer,done=false;
    function finish(code,obj){
      if(done)return;
      done=true;clearTimeout(timer);signal?.removeEventListener('abort',cancel);
      if(code){call?.destroy();reject(code instanceof HttpFailure?code:Error(code));}else resolve(obj);
    }
    const cancel=()=>finish('cancelled');
    if(signal?.aborted)return cancel();
    signal?.addEventListener('abort',cancel,{once:true});
    timer=setTimeout(()=>finish('timeout'),timeout);
    const dest=new URL(c.target);
    const net=dest.protocol==='https:'?https:http;
    try{
      call=net.request(dest,{method:'POST',agent:false,headers:h,rejectUnauthorized:true},res=>{
        res.on('error',()=>finish('network'));
        res.on('aborted',()=>finish('network'));
        const bad=res.statusCode!==200;
        const chunks=[];let bytes=0;
        res.on('data',part=>{
          bytes+=part.length;
          if(bytes>(bad?65536:1024*1024)){finish(bad?new HttpFailure(res.statusCode):'large');return;}
          chunks.push(part);
        });
        res.on('end',()=>{
          if(done)return;
          let body;
          try{body=JSON.parse(Buffer.concat(chunks).toString('utf8'));}
          catch{if(!bad){finish('response');return;}}
          if(bad)finish(new HttpFailure(res.statusCode,body));
          else finish(null,body);
        });
      });
      call.on('error',()=>finish('network'));
      call.end(data);
    }catch{finish('network');}
  });
}
function usage(r){
  const u=r?.usage??r?.usageMetadata??{};
  const num=n=>Number.isSafeInteger(n)&&n>=0?n:null;
  const input=num(u.input_tokens??u.prompt_tokens??u.promptTokenCount);
  const output=num(u.output_tokens??u.completion_tokens??u.candidatesTokenCount);
  let total=num(u.total_tokens??u.totalTokenCount);
  if(total===null&&input!==null&&output!==null&&!r?.usageMetadata)
    total=input+output+(num(u.cache_read_input_tokens)||0)+(num(u.cache_creation_input_tokens)||0);
  const reasoning=num(u.thoughtsTokenCount??u.output_tokens_details?.reasoning_tokens??u.completion_tokens_details?.reasoning_tokens);
  return {input,output,total,reasoning};
}
class FormatFailure extends Error{
  constructor(reason){super('format');this.reason=reason;}
}
function readAction(mode,r){
  check(r&&typeof r==='object','response');
  let text;
  if(mode==='gemini'){
    const a=r.candidates;
    check(a?.length===1&&a[0].finishReason==='STOP','incomplete');
    const parts=a[0].content?.parts;
    check(Array.isArray(parts)&&parts.every(p=>p&&typeof p.text==='string'&&!p.functionCall),'response');
    text=parts.filter(p=>!p.thought).map(p=>p.text).join('');
  }else if(mode==='messages'){
    check(['end_turn','stop_sequence'].includes(r.stop_reason),'incomplete');
    check(Array.isArray(r.content)&&r.content.every(p=>p&&['text','thinking','redacted_thinking'].includes(p.type)),'response');
    text=r.content.filter(p=>p.type==='text').map(p=>p.text).join('');
  }else if(mode==='responses'){
    check(r.status==='completed','incomplete');
    check(Array.isArray(r.output)&&r.output.every(p=>p&&['message','reasoning'].includes(p.type)),'response');
    const messages=r.output.filter(p=>p.type==='message');
    check(messages.length===1&&messages[0].role==='assistant','response');
    const parts=messages[0].content;
    check(Array.isArray(parts)&&parts.every(p=>p&&p.type==='output_text'),'response');
    text=parts.map(p=>p.text).join('');
  }else{
    const a=r.choices;
    check(a?.length===1&&a[0].finish_reason==='stop','incomplete');
    const m=a[0].message;
    check(m&&!m.tool_calls?.length&&!m.function_call&&!m.refusal,'response');
    text=m.content;
  }
  if(typeof text!=='string'||!text.trim())throw new FormatFailure('empty');
  if(text.length>1024)throw new FormatFailure('too-long');
  let proposal;
  try{proposal=JSON.parse(text);}catch{throw new FormatFailure('malformed-json');}
  if(!proposal||Object.getPrototypeOf(proposal)!==Object.prototype)throw new FormatFailure('not-object');
  if(!own(proposal,'op'))throw new FormatFailure('missing-op');
  return proposal;
}
module.exports={FormatFailure,diagnostic,HttpFailure,generationField,instruction,route,exchange,usage,readAction,checkKey,makeBody,check,protocols};
