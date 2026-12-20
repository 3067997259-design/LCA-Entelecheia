(function(){
'use strict';
const S=window.E1Shop,L=window.E1Library,A=window.E1Acceptance;
const $=id=>document.getElementById(id);
const node=(tag,txt,style='')=>{
  const el=document.createElement(tag);
  el.textContent=txt;el.className=style;return el;
};
function options(id,entries){
  $(id).replaceChildren(...Object.entries(entries).map(([key,text])=>new Option(text,key)));
}
let timer;
function tell(text){
  clearTimeout(timer);$('status').textContent=text;$('status').hidden=false;
  timer=setTimeout(()=>$('status').hidden=true,4200);
}
function download(name,data){
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  const a=node('a','');a.href=url;a.download=name+'.json';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),6000);
}
const fields={
  frame:['支点',{'pair':'水平托臂',slope:'只有斜背',unknown:'无法确认'}],
  policy:['店主的安排',{lend:'愿意出借',busy:'画架另有安排',refuse:'不出借'}],
  sill:['窗台空位',{0:'堆满了',2:'可放一本',4:'可放两本'}],
  air:['天气',{clear:'干燥通风',shower:'第二段飘雨',still:'潮湿无风'}],
  slot:['架子所在',{near:'窗边',away:'里间'}]
};
const opNames={ask:'询问借用',inspect:'检查',take:'拿起',open:'展开',close:'合上',
  place:'放下',giveBack:'归还',wait:'等待',stop:'停止尝试',answer:'店主回应',advance:'时间推进'};
const reasons={
  permission:'缺少使用许可。', 'not-ready':'先拿稳物件并确认支撑。','inspect-first':'还须检查支点。',
  'not-grounded':'下方没有稳定支撑。','unknown-seat':'支点仍无法确认，保留未定。',
  'no-plane':'这里没有足够的连续平面。','no-space':'空间不足或倾斜，方案未成立。',
  overload:'下层累计负载超限，原来的物件留在原处。',placed:'放置成立。后续干湿另行结算。',
  'already-answered':'店主已回答过这项借用。',asked:'请求已送达，还没有获得许可。',
  stopped:'晴汐停下了。时间仍可继续，已有占用和借用不会自动清除。',
  elapsed:'已结算一个时段。',checked:'检查完毕，更新晴汐所知的条件。',
  'in-use':'仍有物件依赖这个支撑。',returned:'已结束借用，所有权始终不变。',
  'not-in-hand':'需要手中有可开合的物件。',opened:'已展开，占用增加到两格。',
  closed:'已合上。',immovable:'无法拿取或已经在手中。',taken:'物件已拿在手中。',
  lent:'店主同意借用，尚未替她取放。',refused:'店主拒绝了这次借用。可以换个办法。'
};
const where={hand:'手中',floor:'地面',wall:'靠墙'};
const wet=['干','微潮','湿'];
const air={rain:'飘雨',dry:'通风',still:'潮湿无风'};
let j,at=0,shown,report,phase=3,blindTurn;
function name(id){return shown.objects.find(o=>o.id===id)?.name||where[id]||id;}
function describe(a){
  return opNames[a.op]+(a.ids?' '+a.ids.map(name).join('、'):a.item?' '+name(a.item):'')+(a.on?' → '+name(a.on):'');
}
function form(){
  const op=$('op').value,shape=S.shapes[op];
  const x=$('thing').value,y=$('on').value,a={op};
  $('itemRow').hidden=!shape.length;
  $('onRow').hidden=!shape.includes('on');
  if(shape.includes('item'))a.item=x;
  if(shape.includes('on'))a.on=y;
  if(shape.includes('ids'))a.ids=[x];
  $('json').value=JSON.stringify(a);
}
function proposal(){
  const p=S.suggest(shown);
  if(!p)return;
  $('op').value=p.op;
  if(p.item||p.ids)$('thing').value=p.item||p.ids[0];
  if(p.on)$('on').value=p.on;
  form();$('json').value=JSON.stringify(p);
  if(p.ids?.length>1)$('jsonBox').open=true;
}
function paint(i=j.head){
  at=i;
  const archive=j.save();
  archive.entries=archive.entries.slice(0,i);
  const current=i===j.head?j:S.restore(archive);
  shown=S.view(current);
  const s=current.state(),cfg=archive.config,review=i!==j.head;
  const log=current.entries(),last=log.at(-1);
  $('error').textContent='';
  $('art').innerHTML=window.shopScene(shown);
  $('head').textContent=(review?'旧页 · ':'')+`第 ${i} 步${s.ended?'　已停止':''}`;
  $('clock').textContent=`经过 ${s.time} 段 · ${air[s.air]||s.air}`;
  $('books').replaceChildren(...shown.objects.filter(o=>o.kind==='leaf').map(o=>{
    const box=node('div',''),row=node('div','','row');
    row.append(node('b',o.name),node('b',wet[o.wet],o.wet?'wet':'good'));
    box.append(row,node('span',name(o.on)+' · '+(o.opened?'摊开':'合拢'),'muted'));return box;
  }));
  $('outcome').textContent=last?describe(last.cmd.action)+'　'+reasons[last.effect.reason]:
    '晴汐想让两本书少受些水损。可以让离线策略自己尝试，也可以在下方提出任意一步。';
  $('outcome').className=last&&['blocked','unresolved'].includes(last.effect.status)?'bad':'';
  $('step').disabled=review||s.ended;
  $('step').textContent=s.pending?'让店主答复':'走一步';
  $('auto').disabled=review||s.ended;
  $('time').disabled=review;
  for(const k of ['manual','suggest'])$(k).disabled=review||s.ended||!!s.pending;
  blindTurn=review||s.ended||s.pending?null:window.E1Blind.turn(j,17);
  $('blind').disabled=$('blindApply').disabled=!blindTurn;
  $('blindAnswer').value='';$('blindAnswer').disabled=!blindTurn;
  $('back').disabled=i===0;$('forward').disabled=!review;
  $('latest').disabled=!review;
  $('history').max=Math.max(j.head,1);$('history').value=i;$('history').disabled=j.head===0;
  const next=S.suggest(shown);
  $('why').textContent=review?'回看不会改变已有结果。回到末页可继续。':
    s.pending?'没有获得答复前，不能以店主名义同意。':
    next?'策略想尝试　'+describe(next):S.claims(current,'both-dry')?'两本都干了。':'未完成的事没有被补成成功。';
  $('owner').textContent='店主的工作　'+({'not-due':'尚未到用架时段',delayed:'原定工作因画架被占而延后',finished:'已完成'})[s.shopWork];
  $('objects').replaceChildren(...shown.objects.filter(o=>o.kind!=='leaf').map(o=>{
    const box=node('div','','thing'),part=node('div','');
    const surface=o.checked?({flat:'平面 '+o.area+' 格',pair:'水平托臂',slope:'只有斜背',unknown:'支点未定'})[o.seat]:'尚未检查';
    const details=[o.id,surface];
    if(o.checked)details.push('承重 '+S.load(s,o.id)+' / '+o.limit);
    part.append(node('b',o.name+' · '+name(o.on)),node('small',details.join('　')));
    box.append(part,node('span',s.declined.includes(o.id)?'未获准':o.allowed?(o.area===0&&o.seat==='flat'?'已占满':'获许可'):'需询问'));return box;
  }));
  $('context').textContent=JSON.stringify(shown,null,2);
  $('rows').replaceChildren(...log.slice().reverse().map(row=>{
    const li=node('li','',row.seq===i?'selected':''),btn=node('button','第 '+row.seq+' 步','link');
    btn.onclick=()=>{paint(row.seq);$('history').scrollIntoView({block:'center'});};
    li.append(btn,node('span',describe(row.cmd.action)),node('div',reasons[row.effect.reason]));
    return li;
  }));
  if(!i)$('rows').append(node('li','暂无行动。'));
  $('rename').textContent=cfg.disguise?'恢复名称重开':'隐去名称重开';
}
function set(book){
  j=book;const cfg=j.save().config;
  for(const key of Object.keys(fields))$('f-'+key).value=cfg[key];
  paint();
  const pairs=Object.fromEntries(shown.objects.map(o=>[o.id,o.name+' · '+o.id]));
  options('thing',pairs);options('on',pairs);
  $('op').value='inspect';$('thing').value='i5';$('on').value='i6';
  form();
}
function run(fn){
  if(at!==j.head)return;
  try{fn();paint();}
  catch(e){
    $('error').textContent='提案未写入。请核对动作、对象、字段及当前回合。';
    tell('没有执行这份提案。');
  }
}
for(const [key,[text,pairs]] of Object.entries(fields)){
  const lab=node('label',text),field=node('select','');
  field.id='f-'+key;lab.append(field);$('fields').append(lab);options(field.id,pairs);
  field.onchange=()=>set(S.open({...j.save().config,[key]:key==='sill'?Number(field.value):field.value}));
}
options('op',Object.fromEntries(Object.keys(S.shapes).map(k=>[k,opNames[k]])));
for(const id of ['op','thing','on'])$(id).onchange=form;
$('manual').onclick=()=>run(()=>j.do('q',JSON.parse($('json').value)));
$('suggest').onclick=proposal;
$('step').onclick=()=>run(()=>S.next(j));
$('auto').onclick=()=>run(()=>S.auto(j));
$('time').onclick=()=>run(()=>j.do('clock',{op:'advance'}));
$('history').oninput=()=>paint(Number($('history').value));
$('back').onclick=()=>paint(at-1);$('forward').onclick=()=>paint(at+1);
$('latest').onclick=()=>paint();
$('restart').onclick=()=>set(S.open(j.save().config));
$('reset').onclick=()=>set(S.open());
$('rename').onclick=()=>set(S.open({...j.save().config,disguise:!j.save().config.disguise}));
$('save').onclick=()=>download('E1-shop-'+j.head,j.save());
$('blind').onclick=()=>download('E1-blind-'+at,blindTurn.input);
$('blindApply').onclick=()=>run(()=>blindTurn.submit(JSON.parse($('blindAnswer').value)));
$('load').onclick=()=>$('file').click();
$('file').onchange=async()=>{
  const f=$('file').files[0];$('file').value='';
  if(!f)return;
  try{
    if(f.size>256000)throw Error();
    const next=S.restore(JSON.parse(await f.text()));
    set(next);tell('原始提案和每一步回执已核对。');
  }catch{tell('载入失败，原册保留。');}
};
$('replay').onclick=()=>{
  const rebuilt=S.restore(JSON.parse(JSON.stringify(j.save())));
  const equal=rebuilt.entries().every(r=>window.E1Core.same(rebuilt.state(r.seq),j.state(r.seq)));
  tell(equal?`${j.head} 步的决定、回执和状态完全一致。`:'回放存在分歧。');
};

const library=L.visit();
library.do('clock',{op:'crease'});library.do('clock',{op:'day100'});
library.do('editor',{op:'correct',step:3,color:'青灰'},'color-fix');
function packet(){
  return L.packet(library,phase,$('reader').value,$('edition').value==='edit'?library.head:phase);
}
function drawShot(){
  const b=packet(),s=b.snapshot;
  $('beats').replaceChildren(...L.phases.map((_,i)=>{
    const n=i+1,c=L.cut(library,n).copy;
    const btn=node('button','');
    btn.setAttribute('aria-pressed',n===phase);
    btn.append(node('span','16:0'+(n+1)),node('strong',['伸手','取下','递出','接稳'][i]),
      node('span','支撑　'+({qingxi:'晴汐',taozi:'桃子'})[c.holder]));
    if(!c.holder)btn.lastChild.textContent='支撑　书架';
    btn.onclick=()=>{phase=n;drawShot();$('beats').children[i].focus({preventScroll:true});};
    return btn;
  }));
  const color=s.facts.find(x=>x.property==='cover_color');
  $('shot').textContent=s.request+'　归图书馆所有。封面色'+(color.status==='confirmed'?'已补正为'+color.value:'尚未确定')+
    '。镜头修订 '+s.scene.revision+'，历史依据 '+s.moment.history_revision+'。';
  $('bundle').textContent=JSON.stringify(b,null,2);
}
function runTests(){
  report=A.run();
  $('score').textContent=report.filter(x=>x.pass).length+' / '+report.length+' 通过';
  $('results').replaceChildren(...report.map(r=>{
    const d=node('details','');d.id=r.id;
    d.append(node('summary',r.id+'　'+r.title+'　'+(r.pass?'通过':'失败'),r.pass?'good':'bad'));
    for(const [left,right] of [['起点',r.input],['执行',r.sequence],['预期',r.expected],['禁止',r.forbidden]]){
      d.append(node('p',left+'　'+right));
    }
    d.append(node('pre',r.pass?JSON.stringify(r.actual,null,2):r.error));return d;
  }));
}
function tab(isShop){
  $('shopTab').setAttribute('aria-pressed',isShop);
  $('casesTab').setAttribute('aria-pressed',!isShop);
  $('shopPage').hidden=!isShop;$('casesPage').hidden=isShop;
  if(!isShop){drawShot();runTests();}
}
$('shopTab').onclick=()=>tab(true);$('casesTab').onclick=()=>tab(false);
$('reader').onchange=drawShot;$('edition').onchange=drawShot;
$('downloadShot').onclick=()=>download('E1-local-view-'+phase,packet().snapshot);
$('report').onclick=()=>download('E1-acceptance',report);
$('rerun').onclick=()=>{runTests();tell('无图对照已重跑。');};
set(S.open());
if(location.hash==='#cases')tab(false);
})();
