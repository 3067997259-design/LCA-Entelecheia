/* Executable offline acceptance report. No image files, API payloads or service credentials. */
(function(root){
'use strict';
const C=typeof module==='object'?require('./journal.js'):root.E1Core;
const L=typeof module==='object'?require('./library.js'):root.E1Library;
const {same,copy}=C;
function verify(test,label){if(!test)throw Error(label);}
const spec={
  E01:['同版两册','甲有折角，乙没有。','改名并交换两个架位，再给出身份不全的引用。','折角跟随实例。缺少身份依据返回未知。','按位置或书名认书'],
  E02:['从伸手到接稳','同一册、两人、图书馆所有。','伸手、取下、递出、接稳，在提交前后恢复并重投原决定。','依次由书架、晴汐、晴汐、桃子支撑，只有一次接收。','提前换手、重复交接、所有权变化'],
  E03:['第百天的旧页','第 13 天原单。','第 64 天加折痕，第 100 天查旧页与当下，再补正旧页封面色。','旧单保留。新单另有依据，旧页无后来折痕。','更正覆盖原单、未知颜色被猜成事实'],
  E05:['缺失有四种','未登记架位、已腾空架位、矛盾证据、索引落后。','同一历史执行四次只读查询，追平索引重查。','未知、明确空缺、冲突、暂不可读分开。','新造替身或把查询失败说成空架'],
  E06:['两双眼睛','晴汐有一条个人便笺。','删除或换便笺，逐时点比较两人的输入和五种导出表面。','只有晴汐本人的私有视图变化。','向桃子泄漏内容、存在性或影响参考选择'],
  E09:['迟到的回执','行动输入固定。','即时占位回执、重启后迟到、全程不下单分别执行。','三条世界历史、物件与见闻相同，视觉日志分开。','迟到回执重做取书或覆盖另一个时点']
};
function compareDelivery(mode){
  let j=L.open(),d=new L.Desk();
  L.step(j,1);
  const p=L.packet(j,1,'taozi');
  if(mode!=='off')d.submit('sketch',p);
  if(mode==='now')d.finish('sketch',p.snapshot.snapshot_id);
  L.step(j,2);L.step(j,3);
  if(mode==='late'){
    const file=JSON.stringify({book:j.save(),orders:d.save()});
    const saved=JSON.parse(file);
    j=L.restore(saved.book);d=L.Desk.load(saved.orders);
  }
  L.step(j,4);
  if(mode==='late')d.finish('sketch',p.snapshot.snapshot_id);
  return {world:j.save(),states:j.entries().map(r=>j.state(r.seq)),orders:d.save()};
}
const checks={
  E01(){
    const j=L.open();
    const before=j.state().copies;
    j.do('catalog',{op:'swap'});
    const after=j.state().copies;
    const ref=id=>({scope:j.scope,id});
    const compare=[L.identity(j,ref('copy-a'),ref('copy-a')),L.identity(j,ref('copy-a'),ref('copy-b')),
      L.identity(j,ref('copy-a'),{label:'甲册'})];
    verify(after['copy-a'].corner&&!after['copy-b'].corner&&
      after['copy-a'].location===before['copy-b'].location&&after['copy-a'].label===before['copy-b'].label&&
      same(compare,['same','different','unknown']),'identity');
    return {before,after,compare};
  },
  E02(){
    let j=L.open();
    for(let i=1;i<=3;i++)L.step(j,i);
    const message=j.bind('taozi',{op:'receive',item:'copy-a'},'visit-4');
    j=L.restore(j.save());
    const accepted=j.dispatch(message);
    j=L.restore(j.save());
    verify(same(accepted,j.dispatch(message))&&j.head===4,'duplicate');
    const states=j.entries().map(r=>j.state(r.seq).copies['copy-a']);
    verify(same(states.map(c=>c.holder),[null,'qingxi','qingxi','taozi'])&&
      states.every(c=>c.owner==='library-a')&&states[0].location==='slot-1','handoff');
    return {states,receipts:j.entries(),replayedHead:j.head,
      check:'内存重载。实际进程中断另见 Node 测试。'};
  },
  E03(){
    const j=L.visit(),d=new L.Desk(),old=L.packet(j,3,'public');
    d.submit('old',old);
    j.do('clock',{op:'crease'});
    j.do('clock',{op:'day100'});
    const today=j.state().copies['copy-a'];
    const oldOnDay100=L.cut(j,3,j.head);
    j.do('editor',{op:'correct',step:3,color:'青灰'},'color-fix');
    const corrected=L.packet(j,3,'public',j.head);
    d.submit('corrected',corrected);
    const late=d.finish('old',old.snapshot.snapshot_id);
    verify(today.crease&&!oldOnDay100.copy.crease&&oldOnDay100.color.status==='unknown'&&
      L.cut(j,3,j.head).color.value==='青灰'&&late==='archived'&&
      same(d.read('old').bundle,L.packet(j,3,'public'))&&corrected.snapshot.snapshot_id!==old.snapshot.snapshot_id,'revision');
    return {old:old.snapshot,today,corrected:corrected.snapshot,late};
  },
  E05(){
    const j=L.visit(),before=j.save();
    const actual=[L.lookup(j,'unmapped'),L.lookup(j,'slot-1'),L.lookup(j,'slot-2',{sources:['copy-a']}),
      L.lookup(j,'slot-1',{indexed:1}),L.lookup(j,'slot-1',{indexed:4})];
    verify(same(actual.map(x=>x.status),['unknown','absent','conflict','unavailable','absent'])
      &&same(before,j.save()),'knowledge');
    return actual;
  },
  E06(){
    const marker='private-sentinel-harbor-637';
    const j=L.visit(L.open({secret:marker})),absent=L.visit(L.open({secret:''})),other=L.visit();
    verify(L.personal(j,'qingxi').privateNote===marker,'positive-control');
    for(const at of [1,2,3,4]){
      for(const alt of [absent,other]){
        verify(same(L.personal(j,'taozi',at),L.personal(alt,'taozi',at)),'reader');
        for(const who of L.readers){
          const packet=L.packet(j,at,who);
          verify(!JSON.stringify(packet).includes(marker)&&same(packet,L.packet(alt,at,who)),'surface');
        }
      }
    }
    return {privateControl:true,taozi:L.packet(j,3,'taozi'),qingxi:L.packet(j,3,'qingxi')};
  },
  E09(){
    const now=compareDelivery('now'),late=compareDelivery('late'),off=compareDelivery('off');
    verify(same(now.world,late.world)&&same(now.world,off.world)&&same(now.states,late.states)&&same(now.states,off.states)
      &&same(now.orders,late.orders)&&!off.orders.length&&now.orders.length===2,'delivery');
    return {worldEqual:true,physicalAndPersonalEqual:true,visualRows:[now.orders.length,late.orders.length,off.orders.length],
      archivedAt:late.orders[0].bundle.snapshot.moment,events:late.world.entries,seen:late.states.at(-1).evidence};
  }
};
function run(){
  return Object.entries(spec).map(([id,[title,input,sequence,expected,forbidden]])=>{
    const test={id,title,input,sequence,expected,forbidden};
    try{return {...test,pass:true,actual:checks[id]()};}
    catch(err){return {...test,pass:false,error:err.message};}
  });
}
const api=Object.freeze({run,compareDelivery});
if(typeof module==='object'){
  module.exports=api;
  if(require.main===module){
    const results=run();
    console.log(JSON.stringify(results,null,2));
    if(results.some(r=>!r.pass))process.exitCode=1;
  }
}else root.E1Acceptance=api;
})(globalThis);
