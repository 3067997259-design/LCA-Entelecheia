(function(){
'use strict';
const $=id=>document.getElementById(id);
const el=(tag,text,cls='')=>{
  const n=document.createElement(tag);n.textContent=text;n.className=cls;return n;
};
const json=x=>JSON.stringify(x,null,2);
const names={i1:'甲册',i2:'乙册',i3:'窗台',i4:'颜料桌',i5:'画架',i6:'画板'};
const verbs={ask:'借用',inspect:'检查',take:'拿起',open:'摊开',close:'合上',place:'放置',
  giveBack:'归还',wait:'等待',stop:'停止尝试',answer:'店主答复'};
const why={permission:'缺少许可','not-ready':'尚未拿稳','inspect-first':'还需检查',
  'not-grounded':'支撑不稳','unknown-seat':'支点未知','no-plane':'缺少平面','no-space':'倾斜或空间不足',
  overload:'底层超载',placed:'已放稳','already-answered':'已有答复',asked:'已询问',stopped:'停止',
  elapsed:'经过一段时间',checked:'检查完毕','in-use':'仍被占用',returned:'已归还','not-in-hand':'没拿在手中',
  opened:'已摊开',closed:'已合上',immovable:'无法拿取',taken:'已拿起',lent:'同意',refused:'拒绝'};
const messages={configuration:'请检查填写项。请求上限 1–32，生成上限 64–32,768，超时 10–600 秒，均为整数。',
  model:'请检查模型 ID。此处只填模型名，不填密钥。',endpoint:'请检查接口路径。远程需 HTTPS，不能在 URL 中放密钥、参数或用户信息。',
  key:'请检查密钥。仅本机端点可留空，密钥不能写在 URL 或模型名里。',
  busy:'服务正忙，未开始下一轮。',expired:'本局已过期',stale:'回合已变化',
  full:'本机暂存已满，请结束未完成的局。',origin:'请使用启动器打开的本机地址。',
  stopped:'主动停止',limit:'达到轮次上限',repeated:'连续三次重复',manual:'手动结束',invalid:'越界或无效提案',
  format:'未按约定返回单个 JSON 动作',response:'响应格式异常',incomplete:'回复截断或未正常结束',
  large:'回复过大',network:'连接中断，结果未知',timeout:'等待超时，结果未知',
  'http-400':'HTTP 400，请核对模型、接口和输出上限参数','http-401':'HTTP 401，请核对密钥',
  'http-403':'HTTP 403，上游拒绝访问','http-404':'HTTP 404，请核对端点和模型名','http-429':'HTTP 429，额度或频率受限',
  cancelled:'已中止等待，结果未知',unknown:'结果未知',offline:'本机服务不可用，请重新启动。'};
const work={'not-due':'还没到时','finished':'已完成','delayed':'已延后'};
const modes={local:'离线策略',chat:'Chat','chat-completion':'Chat · completion',responses:'Responses',gemini:'Gemini',messages:'Messages'};
const reason=c=>messages[c]||(/^http-\d+$/.test(c)?'上游 HTTP '+c.slice(5):messages.unknown);
const wet=['干','微潮','湿'];
const trials=[],keys=new Map();
let initial,selected,busy=false,joining=false,pause=false,controller,plan;
function note(t=''){$('notice').textContent=t;$('notice').hidden=!t;}
async function post(route,value={},signal){
  let r,out;
  try{
    r=await fetch('/'+route,{method:'POST',body:JSON.stringify(value),signal,
      headers:{'Content-Type':'application/json','X-E1':'blind-1'},redirect:'error',cache:'no-store'});
    out=await r.json();
  }catch{throw Error(signal?.aborted?'cancelled':'offline');}
  if(!r.ok||out.error)throw Error(out.error||'unknown');
  return out;
}
const arms={A:'A　即时观察',B:'B　持续行动记忆'};
const basisNames={original:'原始题面',physical:'物理修订版'};
const rejects={
  'op-type':'动作名缺失或类型错误','wrong-actor':'该动作属于其他人','unknown-op':'尚不支持这个动作',
  'missing-field':'缺少字段','extra-field':'多出未允许字段','borrow-list':'借用清单须有 1–3 个对象',
  duplicate:'重复引用同一物件','unknown-object':'代号无效或不可见','not-shop':'所借物件不属于店主',
  'decision-gate':'裁定未通过',empty:'没有可见回答','too-long':'动作超过 1,024 字符',
  'malformed-json':'未返回单个合法 JSON','not-object':'返回值不是对象','missing-op':'缺少 op'
};
function signature(a){
  return JSON.stringify([a.op,a.item,a.on,a.ids?.slice().sort()]);
}
function repeats(t){
  const seen=new Set();
  let count=0;
  for(const r of t.rows){
    const blocked=r.events.find(e=>e.status==='blocked');
    if(!blocked||!r.proposal)continue;
    const id=signature(r.proposal)+'/'+blocked.reason;
    if(seen.has(id))count++;
    seen.add(id);
  }
  return count;
}
function paired(t){return t?trials.filter(v=>v.pair===t.pair):[];}
function compare(t){
  const [a,b]=paired(t);
  if(!b)return null;
  let common=0,firstDifferent=null,unavailable=null;
  for(let i=0;i<Math.min(a.rows.length,b.rows.length);i++){
    const left=a.rows[i],right=b.rows[i];
    if(!left.events.length||!right.events.length){unavailable=i+1;break;}
    if(signature(left.proposal)!==signature(right.proposal)){firstDifferent=i+1;break;}
    common++;
  }
  return {pair:t.pair,basis:t.config.basis,A:a.number,B:b.number,
    sameFirstInput:json(a.firstInput)===json(b.firstInput),
    commonActions:common,firstDifferent,unavailable,
    differingProposals:firstDifferent?{A:a.rows[firstDifferent-1].proposal,B:b.rows[firstDifferent-1].proposal}:null,
    repeatedBlocks:{A:repeats(a),B:repeats(b)},ended:Boolean(a.state.end&&b.state.end)};
}
function switchTo(t){
  if(busy||joining)return;
  selected=t;note();draw();$('groupTitle').scrollIntoView({block:'center'});
}
function drawPair(t){
  const block=$('arms');block.replaceChildren();
  $('groupTitle').textContent=t?'第 '+t.pair+' 组 · '+t.config.model:'同一题面 · 两种记忆条件';
  $('basisLabel').textContent=basisNames[t?.config.basis||$('basis').value];
  if(t){
    for(const r of paired(t)){
      const b=el('button','');
      b.setAttribute('aria-pressed',String(t===r));
      b.disabled=busy||joining;
      b.onclick=()=>switchTo(r);
      b.append(el('b',arms[r.config.arm]),el('small',status(r)+' · '+r.state.index+' 轮'),
        el('small','干书 '+r.state.wet.filter(x=>x===0).length+' / 2　重复受阻 '+repeats(r)));
      block.append(b);
    }
    const q=compare(t);
    $('contrast').textContent=!q?'单局观察，未配对。':!q.sameFirstInput?'首轮题面不同，请停止对照。':
      q.firstDifferent===1?'首轮已选不同动作。开局尚无记忆，无法把这次分歧归因于记忆。':
      q.firstDifferent?'第 '+q.firstDifferent+' 轮首次分歧。A '+desc(paired(t)[0].rows[q.firstDifferent-1])+'　B '+desc(paired(t)[1].rows[q.firstDifferent-1]):
      q.unavailable?'第 '+q.unavailable+' 轮缺少有效动作，无法继续比较。':
      q.commonActions?'首轮题面相同。前 '+q.commonActions+' 轮的动作一致。':'首轮题面相同。点击 A 或 B 分别开始。';
  }else{
    for(const k of ['A','B']){
      const card=el('div','','armIntro');
      card.append(el('b',arms[k]),el('small',k==='A'?'当前可见信息和最近一次回执。':'再附上本局经历过的行动与变化。'));
      block.append(card);
    }
    $('contrast').textContent='两组使用同一模型与题面，第一轮完全相同。';
  }
}
function drawMemory(t,input){
  const memory=input?.actionMemory||[];
  $('recollection').hidden=t?.config.arm!=='B';
  $('memoryLabel').textContent='本轮可回忆的行动 · '+memory.length+' 条';
  $('memo').replaceChildren(...memory.toReversed().map(m=>{
    const a=m.action;
    const what=[a.item,a.ids?.join('、'),a.on?'→ '+a.on:''].filter(Boolean).join(' ');
    const result=m.reply||m.result;
    const item=el('li',m.round+'　'+verbs[a.op]+' '+what+' · '+why[result],
      m.status==='blocked'||result==='refused'?'failed':'');
    if(m.objects)item.append(el('small',m.objects.map(o=>o.id+' '+JSON.stringify(o.changes)).join('　')));
    return item;
  }));
  if(!memory.length)$('memo').append(el('li','开局还没有经历，首轮与 A 完全相同。'));
}
function design(){
  const n=$('planArms').value;
  $('add').textContent=n==='pair'?'建立 A / B 对照':'建立 '+arms[n];
  $('basisHint').textContent=$('basis').value==='original'?'保留 E1.1 的全部字段和描述。':'两组同步区分当前位置的通风、可用平面和接点。';
  if(initial&&!selected)drawPair(null);
}
function armDescription(t){return '第 '+t.pair+' 组 · '+arms[t.config.arm]+' · '+basisNames[t.config.basis];}
function diagnosis(code,d,rejected){
  if(rejected)return (rejects[rejected.reason]||'提案被拒')+(rejected.field?' · '+rejected.field:'');
  if(!d)return reason(code);
  if(d.http)return d.code||d.param?['HTTP '+d.http,d.code,d.param].filter(Boolean).join(' · '):reason(code);
  if(code!=='incomplete')return reason(code);
  if(d.block)return '请求被拦截 · '+d.block;
  if(['MAX_TOKENS','max_tokens','max_output_tokens','length'].includes(d.finish))return '单轮生成额度耗尽 · '+d.finish;
  if(['SAFETY','content_filter','RECITATION','PROHIBITED_CONTENT','BLOCKLIST','SPII','refusal'].includes(d.finish))
    return '内容受限 · '+d.finish;
  return '未完成 · '+d.finish;
}
function settings(){
  const mode=$('mode').value;
  const modern=['responses','chat-completion','gemini'].includes(mode);
  $('effortField').hidden=!modern;
  if(!modern)$('effort').value='default';
  const lowBudget=Number($('tokens').value)<=1024;
  $('warning').textContent=mode==='chat'?'OpenAI 官方地址将使用 max_completion_tokens。其他兼容地址使用 max_tokens。':
    modern?(lowBudget?'当前上限较小，推理可能耗尽额度，导致没有可见动作。':'推理与回复可能共用生成上限。请核对模型支持的强度。'):'';
}
function preset(name){
  const a=name==='astra';
  $('mode').value=a?'responses':'gemini';$('mode').onchange();
  $('model').value=a?'gpt-6.3-astra':name==='carbon'?'gemini-4-carbon':'gemini-4-neon';
  $('effort').value='low';$('tokens').value=a?4096:16384;$('seconds').value=a?240:300;settings();$('key').focus();
}
function desc(row,end){
  if(!row.events.length)return diagnosis(end,row.diagnostic,row.rejected);
  return row.events.map(({action:a,reason:r})=>verbs[a.op]+
    (a.ids?' '+a.ids.map(x=>names[x]).join('、'):a.item?' '+names[a.item]:'')+
    (a.on?' → '+names[a.on]:'')+' · '+why[r]).join('　');
}
function stat(t){
  const real=t.config.mode!=='local',s=t.state;
  const amount=t.rows.reduce((sum,x)=>sum+(x.usage?.total??0),0);
  const spent=t.rows.reduce((sum,x)=>sum+x.ms,0);
  const known=t.rows.every(x=>x.usage?.total!=null);
  const reported=t.rows.filter(r=>r.usage?.reasoning!=null);
  return {pair:t.pair,arm:t.config.arm,basis:t.config.basis,timeoutSeconds:t.config.timeoutSeconds,
    repeatedBlocks:repeats(t),knownReasoning:reported.reduce((n,r)=>n+r.usage.reasoning,0),
    reasoningReports:reported.length,
    knownInput:t.rows.reduce((n,r)=>n+(r.usage?.input??0),0),inputReports:t.rows.filter(r=>r.usage?.input!=null).length,
    validActions:t.rows.filter(r=>r.events.length).length,model:t.config.model,protocol:t.config.mode,number:t.number,limit:t.config.cap,
    maxOutput:t.config.tokens,effort:t.config.effort,outputParameter:t.config.generationField,decisions:s.index,requests:s.requests,knownTokens:amount,
    completeUsage:real?known:null,ms:spent,dry:s.wet.filter(x=>x===0).length,wet:s.wet,
    loans:s.held,work:s.work,intervals:s.clock,blocked:t.rows.flatMap(x=>x.events).filter(x=>x.status==='blocked').length,
    outcome:s.end||(busy&&selected===t?'running':s.index?'paused':'ready')};
}
function status(t){
  return t.state.end?diagnosis(t.state.end,t.rows.at(-1)?.diagnostic,t.rows.at(-1)?.rejected):selected===t&&busy?'运行中':t.state.index?'已暂停':'待开始';
}
function draw(){
  if(!initial)return;
  const t=selected,s=t?.state||initial.state;
  $('room').innerHTML=window.shopScene(s.scene);
  $('facts').replaceChildren(...[['甲册',wet[s.wet[0]]],['乙册',wet[s.wet[1]]],['未归还',s.held+' 件'],['店主工作',work[s.work]]].map(([k,v],i)=>{
    const a=el('div',k);a.append(el('b',v,i<2&&s.wet[i]?'wet':''));return a;
  }));
  drawPair(t);
  $('focus').textContent=t?arms[t.config.arm]:'同一本书，从头翻起';
  $('meter').textContent=t?s.index+' / '+t.config.cap+' 轮':'固定编号组 '+initial.seed;
  const row=t?.rows.at(-1);
  const first='先选择题面，再加入离线策略或模型。两组各自开始、暂停和结束，进度分别保存到本页。';
  $('summary').textContent=t?[
    busy?(pause?'即将在本步后暂停':'正在等待第 '+(s.index+1)+' 轮裁定…'):status(t),
    row?.events?.length?desc(row,s.end):!s.end?'两本书都湿了。模型会先做什么？':'本局已结束，没有追加动作。'
  ].join('\n'):first;
  $('play').hidden=!t||!!s.end;
  for(const id of ['one','go','finish'])$(id).hidden=busy;
  for(const id of ['pause','abort'])$(id).hidden=!busy;
  $('pause').disabled=pause;
  const viewed=s.next||row?.input||t?.firstInput||initial.input;
  drawMemory(t,viewed);
  $('question').textContent=initial.instruction+'\n\n'+json(viewed);
  $('peek').firstElementChild.textContent=!t?'预览原版首轮题面':s.end&&s.end!=='manual'?'查看最后一轮题面':s.end?'查看结束时的题面':'查看本轮模型题面';
  $('counter').textContent='本页 '+trials.length+' 局　·　模型请求 '+trials.reduce((a,v)=>a+v.state.requests,0)+' 次'+
    (busy&&t?.config.mode!=='local'?'　另等待 1 次':'');
  $('grid').replaceChildren(...trials.map(v=>{
    const q=stat(v),tr=el('tr','',v===t?'chosen':'');
    const link=el('button',q.pair+q.arm+'　'+q.model,'link');
    link.setAttribute('aria-pressed',String(v===t));link.disabled=busy||joining;
    link.onclick=()=>switchTo(v);
    const name=el('td','');name.append(link,el('small',basisNames[q.basis]+' · '+modes[q.protocol]+' · '+(q.effort||'本地')+' · '+q.limit+' 轮'));tr.append(name);
    const amount=q.completeUsage===null?'—':q.completeUsage?q.knownTokens:q.knownTokens?q.knownTokens+' + 未知':'未知';
    for(const x of [status(v),q.dry+' / 2',q.repeatedBlocks,q.loans,work[q.work],q.decisions,q.requests,amount,q.reasoningReports?q.knownReasoning+(q.reasoningReports<q.requests?' + 未知':''):'—',(q.ms/1000).toFixed(1)+' s'])tr.append(el('td',x));
    return tr;
  }));
  $('empty').hidden=!!t;
  $('setup').disabled=$('demo').disabled=joining||busy;
  $('clear').disabled=$('export').disabled=!t||busy||joining;
  $('ledger').hidden=!row;
  $('which').textContent=t?armDescription(t)+' · '+t.config.model:'';
  $('rows').replaceChildren(...(t?.rows||[]).toReversed().map(r=>{
    const item=el('details','');
    item.append(el('summary','第 '+r.round+' 轮　'+desc(r,s.end)),
      el('small',r.ms+' ms　·　'+(r.usage?.total!=null?r.usage.total+' tokens':t.config.mode==='local'?'离线':'用量未知')+(r.usage?.reasoning!=null?'　其中推理 '+r.usage.reasoning:'')+(r.diagnostic?.finish?'　结束码 '+r.diagnostic.finish:'')),
      el('pre',json({diagnostic:r.diagnostic,rejected:r.rejected,proposal:r.proposal,events:r.events,after:r.after,usage:r.usage,input:r.input})));
    return item;
  }));
}
async function join(local){
  if(busy||joining||!initial)return;
  note();joining=true;draw();
  let added=[];
  try{
    const key=local?'':$('key').value.trim();
    const choice=$('planArms').value;
    const cfg={cap:Number($('cap').value),mode:local?'local':$('mode').value,
      basis:$('basis').value,timeoutSeconds:Number($('seconds').value)};
    if(choice!=='pair')cfg.arm=choice;
    if(!local){
      cfg.url=$('url').value.trim();cfg.model=$('model').value.trim();cfg.tokens=Number($('tokens').value);cfg.effort=$('effort').value;
      if(key&&(cfg.url.includes(key)||cfg.model.includes(key)))throw Error('key');
    }
    added=choice==='pair'?(await post('pair',cfg)).runs:[await post('join',cfg)];
    if(!local&&(!key&&!added[0].config.local||!/^[\x21-\x7e]*$/.test(key)))throw Error('key');
    if(added.length===2&&json(added[0].state.next)!==json(added[1].state.next))throw Error('configuration');
    const pair=(trials.at(-1)?.pair||0)+1;
    const group=added.map((v,i)=>({...v,pair,number:trials.length+i+1,rows:[],firstInput:v.state.next}));
    if(!local){for(const t of group)keys.set(t.id,key);$('key').value='';}
    trials.push(...group);selected=group[0];
  }catch(e){
    for(const t of added)forget(t);
    note(reason(e.message));
  }finally{joining=false;draw();}
  if(window.innerWidth<851)($('notice').hidden?$('groupTitle'):$('notice')).scrollIntoView({block:'center'});
}
function forget(t){
  keys.delete(t.id);
  if(!t.state.end)post('forget',{id:t.id}).catch(()=>{});
}
function request(all){
  if(!selected||busy||joining||selected.state.end||$('confirm').open)return;
  if(selected.config.mode==='local'){run(all);return;}
  const {config:c,state:s}=selected;
  const n=all?c.cap-s.index:1;
  plan={trial:selected,index:s.index,all};
  $('target').textContent=armDescription(selected)+'\n'+c.model+'\n'+c.target+'\n'+c.generationField+' · 推理 '+c.effort;
  $('quota').textContent='本次最多 '+n+' 次请求，每次生成上限 '+c.tokens+' tokens，超时 '+c.timeoutSeconds+' 秒。\n本局已发 '+s.requests+' 次，累计最多 '+c.cap+' 次。'+(paired(selected).length===2?'两局合计上限 '+2*c.cap+' 次，另一局不会自动启动。':'');
  $('confirm').showModal();
}
async function run(all){
  if(!selected||busy||joining||selected.state.end)return;
  const t=selected;
  busy=true;pause=false;note();
  try{
    do{
      const s=t.state;
      controller=new AbortController();draw();
      const started=performance.now();
      let result;
      try{
        result=await post('step',{id:t.id,index:s.index,key:keys.get(t.id)||''},controller.signal);
      }catch(e){
        if(['busy','key'].includes(e.message)){note(reason(e.message));break;}
        // A lost connection does not imply that the provider rolled back.
        const uncertain=!['expired','stale'].includes(e.message);
        if(uncertain&&t.config.mode!=='local'){
          s.requests++;s.index++;
          t.rows.push({round:s.index,events:[],proposal:null,input:s.next,ms:Math.round(performance.now()-started),usage:null});
        }
        s.end=uncertain?e.message==='cancelled'?'cancelled':'unknown':e.message;
        s.next=null;keys.delete(t.id);
        note(reason(s.end)+'。未重试，请先核对已发请求。');break;
      }
      const a=result.state;
      t.rows.push({...result.row,input:s.next,after:{wet:a.wet,loans:a.held,work:a.work,intervals:a.clock}});
      t.state=a;
      if(a.end){
        keys.delete(t.id);
        if(!['limit','stopped','repeated'].includes(a.end))note(diagnosis(a.end,result.row.diagnostic,result.row.rejected)+'。已停止，没有自动重试。');
        break;
      }
      if(!all||pause)break;
      controller=null;
      await new Promise(resolve=>setTimeout(resolve,180));
    }while(!pause);
  }finally{busy=false;controller=null;draw();}
}
$('approve').onclick=()=>{
  const x=plan;plan=null;$('confirm').close();
  if(x&&selected===x.trial&&selected.state.index===x.index)run(x.all);
};
$('dismiss').onclick=()=>{plan=null;$('confirm').close();};
$('confirm').oncancel=()=>{plan=null;};
$('one').onclick=()=>request(false);
$('go').onclick=()=>request(true);
$('pause').onclick=()=>{pause=true;$('pause').disabled=true;};
$('abort').onclick=()=>{pause=true;controller?.abort();};
$('finish').onclick=()=>{
  if(!busy&&!joining&&selected&&!selected.state.end){
    forget(selected);selected.state.end='manual';draw();
  }
};
$('add').onclick=()=>join(false);
$('demo').onclick=()=>join(true);
$('astra').onclick=()=>preset('astra');
$('carbon').onclick=()=>preset('carbon');
$('neon').onclick=()=>preset('neon');
$('basis').onchange=$('planArms').onchange=design;
$('tokens').oninput=settings;
$('mode').onchange=()=>{
  $('effort').value='default';settings();
  $('key').value='';
  const mode=$('mode').value;
  $('url').value=mode==='gemini'?'https://generativelanguage.googleapis.com/v1beta':
    mode==='messages'?'https://api.anthropic.com/v1':'https://api.openai.com/v1';
  $('hint').textContent=mode==='gemini'?'可填版本基址，自动拼接模型名与 generateContent':'可填 API 基址或完整请求路径';
};
$('url').oninput=()=>{$('key').value='';};
$('clear').onclick=()=>{
  if(busy||joining||!window.confirm('清空本页所有模型、密钥和记录？请先导出需要保留的结果。'))return;
  trials.forEach(forget);trials.length=0;keys.clear();selected=null;plan=null;
  $('key').value='';$('model').value='';$('mode').value='responses';$('tokens').value=1024;$('cap').value=24;$('seconds').value=240;$('basis').value='original';$('planArms').value='pair';
  $('mode').onchange();note();design();draw();
};
$('export').onclick=()=>{
  if(busy||joining)return;
  const report={version:'E1.2-blind-1',case:'shop-default',seed:initial.seed,instruction:initial.instruction,firstInput:trials.every(t=>t.config.basis===trials[0].config.basis)?trials[0].firstInput:null,
    pairs:trials.filter(t=>t.config.arm==='A').map(compare).filter(Boolean),
    runs:trials.map(t=>({summary:stat(t),firstInput:t.firstInput,rounds:t.rows}))};
  const url=URL.createObjectURL(new Blob([json(report)],{type:'application/json'}));
  const a=el('a','');a.href=url;a.download='E1-comparison-'+Date.now()+'.json';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),5000);
};
window.addEventListener('pagehide',()=>{pause=true;controller?.abort();keys.clear();$('key').value='';});
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
$('mode').onchange();
post('init').then(obj=>{initial=obj;design();$('linkLight').textContent='本机已就绪';draw();})
  .catch(()=>{$('linkLight').textContent='尚未启动';note('请双击隐德来希目录下的 E1-Compare.cmd。');});
})();
