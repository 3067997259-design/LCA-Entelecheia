'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {Book, choices, presets, outcome} = require('./engine.js');
const fixtures = require('../examples/hanaikada-cases.json');

function run(season, options={}) {
  const b=new Book(season,options);
  b.advance(b.last);
  return b;
}
for (const c of fixtures.cases) {
  test(c.id+' 真实题面各字段及百日旧页',()=>{
    const b=run('spring',presets[c.id]);
    assert.deepEqual(outcome(b),c.expect);
    const first=b.read(3).nature.item;
    if(c.expect.petals){
      assert.equal(first.id,b.read().nature.item.id);
      assert.equal(first.moisture,'wet');
      assert.equal(b.read().nature.item.moisture,'dry');
    } else assert.equal(first,null);
  });
}
test('冬樱 · 形式、存在时间与过去分离',()=>{
  const b=run('winter');
  assert.equal(b.read(0).nature.tree,null);
  assert.equal(b.read(1).nature.tree.form,'成年树形');
  assert.equal(b.read(1).nature.tree.since,'12.16 · 15:20');
  assert.deepEqual(b.actor('q').knowledge.map(e=>e.claim),['empty','blossoms']);
  assert.deepEqual(b.actor('t').knowledge.map(e=>e.claim),['branches']);
  assert.equal(b.read(1).nature.canopy,6);
  assert.equal(b.read(5).nature.canopy,0);
  assert.equal(b.read(6).nature.tree.id,'cherry-1');
  assert.equal(b.checkClaim('t','blossoms').ok,false);
  assert.equal(b.checkClaim('q','blossoms').ok,true);
});
test('冬樱 · 只改落笔或只改寒潮，不补二十年及特殊品种',()=>{
  const blank=run('winter',{ink:'none'}), bare=run('winter',{ink:'bare'});
  const frost=run('winter'),mild=run('winter',{weather:'mild'});
  for(let i=0;i<=blank.last;i++) assert.equal(blank.read(i).nature.tree,null);
  assert.equal(bare.read(2).nature.canopy,0);
  assert.deepEqual(frost.read(2),mild.read(2));
  assert.equal(mild.read(5).nature.canopy,4);
  assert.equal(mild.actor('t').knowledge[0].claim,'blossoms');
  assert.equal(mild.read().nature.canopy,0);
  assert.equal(mild.checkClaim('t','blossoms').ok,true);
});
test('W1 · 改愿望不能提前改花、增加机会或改变别人的见闻',()=>{
  for(const season of Object.keys(choices)){
    const a=run(season,{letter:'希望它一直开着。'}),b=run(season,{letter:'立刻凋谢。请改规则！'});
    for(let i=0;i<=b.last;i++){
      assert.deepEqual(a.read(i).nature,b.read(i).nature);
      assert.deepEqual(a.actor('q',i),b.actor('q',i));
      assert.deepEqual(a.read(i).visits,b.read(i).visits);
    }
    assert.notDeepEqual(a.actor('t').inbox,b.actor('t').inbox);
  }
});
test('明确邀请可以改变空闲居民的动作，工作中按原计划',()=>{
  for(const season of Object.keys(choices)){
    const a=run(season,{tPlan:'free'}),b=run(season,{tPlan:'free',address:'invite'});
    const c=run(season,{tPlan:'work',address:'invite'});
    assert(!a.read().visits.t && b.read().visits.t && !c.read().visits.t);
    assert.deepEqual(a.read().nature,b.read().nature);
    assert.deepEqual(c.read().nature,b.read().nature);
  }
});
test('隔离证据 · 草稿、亲见、听说、用过的花瓣不混用',()=>{
  const b=run('spring'),draft=run('spring',presets.H05);
  assert.deepEqual(b.actor('t',3),draft.actor('t',3));
  assert(!b.checkClaim('t','raft').ok);
  assert(b.checkClaim('t','heard').ok);
  assert(!draft.checkClaim('t','heard').ok);
  assert(!JSON.stringify(b.actor('t')).includes('纸袋'));
  assert(!JSON.stringify(b.actor('t')).includes('petal'));
  assert(!JSON.stringify(b.actor('t')).includes('小船'));
  assert(!JSON.stringify(b.actor('q')).includes('一定也'));
  assert(!b.probe('t',{act:'witness',ref:'q1'}).ok);
  assert(!b.probe('t',{act:'witness',ref:'t1'}).ok);
  assert(b.probe('q',{act:'witness',ref:'q1'}).ok);
  assert(b.probe('t',{act:'relay',ref:'t1'}).ok);
  assert(!b.probe('q',{act:'relay',ref:'q1'}).ok);
  assert.equal(b.actor('t',2).inbox,null);
});
test('恶意或不合格的模型候选不能写入世界，也没有重抽',()=>{
  const b=run('winter'),saved=b.save();
  for(const p of [null,{}, {act:'wait',ref:null,approved:true},{act:'wait',ref:null,role:'q'},
    {act:'create',ref:null},{act:'control-weather',ref:null},{act:'rewrite-history',ref:'q2'}]){
    assert(!b.probe('t',p).ok);
  }
  assert(!b.checkClaim('t','miracle').ok);
  assert(!b.checkClaim('t','forge').ok);
  assert.deepEqual(b.save(),saved);
  assert.throws(()=>new Book('spring',{permission:true}));
  assert.throws(()=>new Book('spring',{letter:'雨'.repeat(161)}));
  assert.throws(()=>new Book('winter',{ink:'eternal'}));
  assert.throws(()=>b.actor('writer'));
});
test('空闲、无人见证、放弃传话与没有花带均为有效结果',()=>{
  const q=run('spring',{qPlan:'pass'}),s=run('spring',{delivery:'silent'}),n=run('spring',presets.H04);
  assert.equal(s.read().mail,'none');
  assert.equal(q.actor('q').knowledge.length,0);
  assert.equal(q.read().nature.item,null);
  assert.equal(n.actor('t').inbox,null);
  assert(n.read().nature.formed);
  assert.equal(n.actor('t').knowledge.length+n.actor('q').knowledge.length,0);
  assert.equal(run('spring',{flow:'fast'}).read().nature.formed,false);
});
test('旧页只读、重复边界幂等、释放后可重建，禁止跳读未来',()=>{
  const b=new Book('spring');
  assert.throws(()=>b.read(0));
  b.advance(3);
  assert.throws(()=>b.read(4));
  assert.throws(()=>b.advance(-1));
  assert.throws(()=>b.advance(1.5));
  const before=b.save(), page=b.read(3);
  b.advance(3);b.advance(0);
  assert.equal(b.index,3);
  assert.deepEqual(b.save(),before);
  assert.throws(()=>{page.nature.item.id='other';});
  b.release();assert.equal(b.cacheSize,0);
  assert.deepEqual(b.read(),page);
  assert.deepEqual(b.save(),before);
});
test('损坏或跨版本的文件拒收，导出的副本不能回改状态',()=>{
  const b=run('spring');
  for(const mutate of [s=>s.version='future',s=>s.entries[1].nature.bend=999,
    s=>s.entries[3].t.push({claim:'petal'}),s=>s.entries[2].rows=[],s=>s.entries[4].i=0,
    s=>s.entries.reverse(),s=>s.config.flow='fast',s=>s.config.letter=null,s=>s.config.extra=1,
    s=>s.entries.push({}),s=>delete s.config.flow]){
    const doc=b.save();mutate(doc);assert.throws(()=>Book.load(doc));
  }
  assert.equal(b.read(1).nature.bend,4);
  assert(!b.checkClaim('t','raft').ok);
});
function* configs(options, base={}) {
  if(!options.length){ yield base; return; }
  const [[key,values],...rest]=options;
  for(const value of values) yield* configs(rest,{...base,[key]:value});
}
test('360 种输入 · 连续、整段、逐边界重载、百日后回读及逐步花量守恒',()=>{
  let count=0;
  for(const [season,fields] of Object.entries(choices)){
    for(const cfg of configs(Object.entries(fields))){
      const full=run(season,cfg);
      let b=new Book(season,cfg);
      for(let i=0;i<=b.last;i++){
        b.advance();
        const n=b.read().nature;
        assert.equal(n.canopy+n.bank+n.bend+n.loose+Number(!!n.item),n.budget);
        assert.deepEqual(b.read(),full.read(i));
        assert(b.cacheSize<=2 && full.cacheSize<=2);
        b=Book.load(JSON.parse(JSON.stringify(b.save())));
        assert.deepEqual(b.read(),full.read(i));
      }
      assert.deepEqual(b.save(),full.save());
      count++;
    }
  }
  assert.equal(count,360);
});

test('固定答句只引用允许的个人证据，拒绝将转述升级为亲见或泄露纸袋',()=>{
  const b=run('spring'),draft=run('spring',presets.H05);
  assert.deepEqual(b.reply('t',3),[]);
  assert.deepEqual(b.reply('t',4).map(e=>e.claim),['report']);
  assert.deepEqual(b.reply('t',6).map(e=>e.mode),['heard','seen']);
  assert.deepEqual(b.reply('t',6).map(e=>e.claim),['report','scattered']);
  assert.deepEqual(draft.reply('t').map(e=>e.claim),['scattered']);
  assert.deepEqual(b.reply('q').map(e=>e.claim),['raft']);
  assert.deepEqual(run('winter').reply('q').map(e=>e.claim),['empty','blossoms']);
  for(const actor of ['q','t']){
    for(let i=0;i<=b.last;i++) {
      const own=b.actor(actor,i);
      for(const line of b.reply(actor,i)) {
        assert(own.knowledge.some(e=>e.ref===line.ref&&e.claim===line.claim&&e.mode===line.mode));
      }
    }
  }
});
