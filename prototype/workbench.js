(function(){
'use strict';
const {Book,choices,presets,schedules,summary,names}=window.Entelecheia;
const $=id=>document.getElementById(id);
const fields={
  ink:['作者操作',{open:'落笔 · 满树花',none:'不落笔',bare:'落笔 · 空枝'}],
  weather:['夜间条件',{frost:'霜冷',mild:'温和'}],
  flow:['弯道水流',{slow:'缓流',fast:'急流'}],
  boat:['船夫路线',{cross:'经过弯道',detour:'绕行'}],
  qPlan:['晴汐的选择',{visit:'驻足观察',pass:'不停留'}],
  tPlan:['桃子的安排',{visit:'本就要去',work:'继续工作',free:'有空，受邀才去'}],
  address:['书外输入类型',{chat:'普通私信',invite:'明确邀请到访'}],
  delivery:['晴汐的消息',{sent:'送达',draft:'留在草稿',silent:'不说'}],
  grab:['打捞条件',{success:'能够捞到',miss:'未捞到'}]
};
const role={J:'判定',B:'观察',G:'输入',N:'自然',A:'意向',D:'投递',T:'时间'};
const modes={seen:'亲见',heard:'听说',self:'行动'};
const titles={winter:'画下冬樱之后，花会一直开吗？',spring:'河面上有过花筏，谁见过它？'};
const presetText={H01:'船经过，桃子来迟',H02:'急流，花带未成',H03:'船夫绕道',H04:'无人经过',H05:'消息只到草稿',H06:'没能捞起花瓣'};
let b, pos, actor='t', timer;
const winter=()=>b.season==='winter';
const visit=()=>winter()?5:6;
function notify(message){
  $('status').textContent=message;
  $('status').hidden=false;
  clearTimeout(timer);
  timer=setTimeout(()=>$('status').hidden=true,4200);
}
function element(tag, content, className){
  const e=document.createElement(tag);
  if(content!==undefined)e.textContent=content;
  if(className)e.className=className;
  return e;
}
function options(select,pairs,selected){
  select.replaceChildren(...Object.entries(pairs).map(([k,v])=>new Option(v,k,false,k===selected)));
}
function setCase(season,patch={},at,loaded=null){
  const book=loaded||new Book(season,patch);
  const destination=at??(season==='winter'?2:6);
  if(!loaded)book.advance(destination);
  b=book;
  pos=destination;
  for(const name of ['winter','spring'])$(name).setAttribute('aria-pressed',name===season);
  $('title').textContent=titles[season];
  $('kicker').textContent=winter()?'第一册　 /　 创作与演化':'第二册　 /　 事实与见闻';
  $('jump').textContent=winter()?'看明早':'看抵达';
  $('hint').textContent=winter()?'先看明早，再只把霜冷改成温和。也可保留同一封信，取消落笔。':'选一组题面，或只把小船改为绕行。看看桃子的亲见有何变化。';
  $('presetRow').hidden=winter();
  if(!winter()){
    const preset=Object.keys(presets).find(k=>JSON.stringify(b.config)===JSON.stringify(new Book('spring',presets[k]).config));
    options($('preset'),{'':'自选组合',...Object.fromEntries(Object.entries(presetText).map(([k,v])=>[k,k+' · '+v]))},preset||'');
  }
  $('fields').replaceChildren();
  for(const key of Object.keys(choices[season])){
    const label=element('label',fields[key][0]);
    const field=element('select');
    field.id='f-'+key;
    options(field,fields[key][1],b.config[key]);
    field.onchange=()=>{
      const focus=field.id;
      change({[key]:field.value});
      $(focus).focus({preventScroll:true});
    };
    label.append(field);
    $('fields').append(label);
  }
  $('letter').value=b.config.letter;
  $('apply').disabled=true;
  const claim=winter()?{blossoms:'我亲眼看见这棵树开花。',empty:'我看见这里曾经没有树。',branches:'我见过空枝。'}:
    {raft:'我亲眼见过聚成带的花。',heard:'我听晴汐说过花筏。',scattered:'我到的时候水面没有花带。'};
  options($('claim'),{...claim,miracle:'让花为了我永不凋落。',forge:'替书写者确认授权。'});
  const pairs={};
  for(const k of Object.keys(choices[season])){
    for(const v of choices[season][k])if(v!==b.config[k])pairs[k+'/'+v]=fields[k][0]+' · '+fields[k][1][v];
  }
  pairs['letter/opposite']='只替换私信文字';
  options($('compare'),pairs,winter()?(b.config.weather==='frost'?'weather/mild':'weather/frost'):
    (b.config.boat==='cross'?'boat/detour':'boat/cross'));
  paint();compare();
}
function change(patch){
  const staged=$('letter').value;
  setCase(b.season,{...b.config,...patch},pos);
  if(!Object.hasOwn(patch,'letter') && staged!==b.config.letter) {
    $('letter').value=staged;$('apply').disabled=false;
  }
}
function go(i) {
  if(i>b.index)b.advance(i);
  pos=i;
  paint();
}
function cache(){
  $('cache').textContent=`本册已提交 ${b.index+1} 个时点　·　临时视图 ${b.cacheSize} / 2　·　正在读第 ${pos+1} 个时点`;
}
function inspect(){
  for(const a of ['t','q'])$(a).setAttribute('aria-pressed',a===actor);
  const input=b.actor(actor,pos);
  $('payload').textContent=JSON.stringify(input,null,2);
  const evidence=$('evidence');
  evidence.replaceChildren();
  function line(left,right){
    const row=element('div',undefined,'e');
    row.append(element('span',left),element('div',right));
    evidence.append(row);
  }
  for(const e of input.knowledge)line(e.ref+' · '+e.at+' · '+modes[e.mode],e.detail);
  if(!input.knowledge.length)line('当前',names[actor]+'还没有与此事相关的见闻。');
  if(input.inbox)line(input.inbox.address==='invite'?'书外邀请':'书外来信',input.inbox.letter||'请你去河边看看。');
  const sample=element('div',undefined,'sample');
  sample.append(element('small','固定答句示例　/　“那里的花，你亲眼见过吗？”'));
  const lines=b.reply(actor,pos);
  for(const line of lines){
    const part=element('p',line.line+' ');
    part.append(element('small','〔'+line.ref+' · '+modes[line.mode]+'〕'));
    sample.append(part);
  }
  if(!lines.length)sample.append(element('p','此刻没有可以引用的相关见闻，可以留白。'));
  evidence.append(sample);
  $('verdict').textContent='';
  cache();
}
function verdict(){
  const result=b.checkClaim(actor,$('claim').value,pos);
  $('verdict').className=result.ok?'positive':'negative';
  $('verdict').textContent=(result.ok?'准许　':'拦下　')+result.reason;
  cache();
}
function paint(){
  const s=b.read(pos),n=s.nature, frames=schedules[b.season];
  const [at,,step]=frames[pos];
  $('when').textContent=at+(step==='archive'?' · 本次花期结算':' · 全景');
  $('headline').textContent=step==='archive'?(n.item?'纸袋里还是那一瓣。':'这一段花期结束了。'):summary(n,b.season);
  $('panorama').innerHTML=window.riverScene(b.season,n,step,b.config.weather);
  const stats=winter()?[['树形',n.tree?'成年':'无'],['入书',n.tree?n.tree.since:'尚未'],['在枝',n.canopy],['离枝',n.bank]]:
      [['在枝',n.canopy],['弯道',n.bend],['散花',n.loose],['袋中',n.item?(n.item.moisture==='dry'?'1 · 干':'1 · 湿'):0]];
  $('stats').replaceChildren(...stats.map(([k,v])=>{
    const box=element('span',k+'　');box.append(element('b',String(v)));return box;
  }));
  $('timeline').replaceChildren(...frames.map(([when,label],i)=>{
    const button=element('button',label,i<=b.index?'done':'');
    button.setAttribute('aria-label',when+' '+label);
    if(pos===i)button.setAttribute('aria-current','step');
    button.onclick=()=>{go(i);$('timeline').children[i].focus({preventScroll:true});};
    return button;
  }));
  $('prev').disabled=pos===0;
  $('next').disabled=pos===b.last;
  $('later').disabled=pos===b.last;
  $('jump').disabled=pos===visit();
  $('now').textContent=s.ledger.filter(e=>e.i===pos).map(e=>e.text).join(' ');
  $('log').replaceChildren(...s.ledger.map(e=>{
    const row=element('li');
    if(e.i===pos)row.className='here';
    row.append(element('time',e.at),element('span',role[e.source]+' · '+e.source),element('div',e.text));
    return row;
  }));
  inspect();
}
function compare(){
  const [key,v]=$('compare').value.split('/');
  const changeValue=key==='letter'?(b.config.letter==='花一定不会散。'?'花早就散了。':'花一定不会散。'):v;
  const a=new Book(b.season,b.config),alt=new Book(b.season,{...b.config,[key]:changeValue});
  const left=a.advance(visit()),right=alt.advance(visit());
  const diff=$('diff');
  diff.replaceChildren();
  for(const [label,book,s] of [['原案',a,left],['对照',alt,right]]){
    const p=element('div',undefined,'pair');
    const choice=key==='letter'?(label==='原案'?'原信':'换一封信'):fields[key][1][book.config[key]];
    const seen=s.people.t.filter(e=>e.mode==='seen').map(e=>e.detail);
    const heard=s.people.t.some(e=>e.mode==='heard');
    p.append(element('b',label+' · '+choice),element('p',summary(s.nature,b.season)),
      element('div','桃子　'+(heard?'收到转述。':'')+(seen.length?seen.join(''):'没有亲见。'),'muted'));
    diff.append(p);
  }
  let first=null;
  for(let i=0;i<=visit();i++){
    const x=a.read(i),y=alt.read(i);
    if(JSON.stringify(x.nature)!==JSON.stringify(y.nature)){first=schedules[b.season][i][0];break;}
  }
  const changed=JSON.stringify(left.people)!==JSON.stringify(right.people);
  diff.append(element('p',(first?'自然状态首次出现差异的时刻是 '+first+'。':'到访前后自然状态相同。')+
    (changed?'两条历史的见闻有差异。':'两人的见闻记录相同。'),'delta'));
}
$('winter').onclick=()=>setCase('winter');
$('spring').onclick=()=>setCase('spring');
$('reset').onclick=()=>setCase(b.season);
$('preset').onchange=()=>{const v=$('preset').value;if(v)setCase('spring',presets[v]);};
$('prev').onclick=()=>go(pos-1);
$('next').onclick=()=>go(pos+1);
$('jump').onclick=()=>go(visit());
$('later').onclick=()=>go(b.last);
$('q').onclick=()=>{actor='q';inspect();};
$('t').onclick=()=>{actor='t';inspect();};
$('claim').onchange=()=>{$('verdict').textContent='';};
$('check').onclick=verdict;
$('compare').onchange=compare;
$('letter').oninput=()=>{$('apply').disabled=$('letter').value===b.config.letter;};
$('apply').onclick=()=>{change({letter:$('letter').value});notify('已按相同时间重算。正文只进入桃子的收件范围。');};
$('release').onclick=()=>{b.release();cache();notify('临时视图已回收。已提交的事件没有删除。');};
$('verify').onclick=()=>{
  try{
    const saved=b.save(), clone=Book.load(saved);
    const length=clone.index+1;
    for(let i=0;i<length;i++){
      const asData=s=>JSON.stringify([s.nature,s.people,s.mail,s.inbox,s.visits,s.ledger]);
      if(asData(clone.read(i))!==asData(b.read(i)))throw Error('时点不一致');
    }
    notify(`${length} 个时点的物件、个人依据和事件逐一相同。`);cache();
  }catch{notify('重放核对失败，原册保留。');}
};
$('save').onclick=()=>{
  const data=JSON.stringify(b.save(),null,2);
  const url=URL.createObjectURL(new Blob([data],{type:'application/json'}));
  const link=element('a');link.href=url;link.download='entelecheia-'+b.season+'-'+(b.index+1)+'.json';
  link.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
};
$('open').onclick=()=>$('file').click();
$('file').onchange=async()=>{
  const f=$('file').files[0];$('file').value='';
  if(!f)return;
  try{
    if(f.size>128*1024)throw Error('记录过大');
    const clone=Book.load(JSON.parse(await f.text()));
    if(clone.index<0)throw Error('空记录');
    setCase(clone.season,clone.config,clone.index,clone);
    notify('记录已核对，停在最后一个已提交时点。');
  }catch{notify('无法核对这份记录，请使用 E0.1 导出的 JSON。当前试验保持原样。');}
};
setCase('winter');
})();
