/* Entelecheia E0. Synchronous, local and deterministic. No host privileges. */
(function (root) {
  'use strict';
  const VERSION = 'E0.1';
  const names = {q:'晴汐', t:'桃子'};
  const copy = value => JSON.parse(JSON.stringify(value));
  function freeze(value) {
    if (value && typeof value === 'object') {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
    return value;
  }
  function exact(obj, keys) {
    return obj && typeof obj === 'object' && !Array.isArray(obj)
      && Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj,k));
  }
  const schedules = freeze({
    winter: [
      ['12.15 · 16:00','昨日','bank'], ['12.16 · 15:20','落笔','author'],
      ['12.16 · 16:00','河岸','revisit'], ['12.16 · 22:00','入夜','night'],
      ['12.17 · 06:00','清晨','dawn'], ['12.17 · 08:00','到访','arrival'],
      ['第 100 天','百日','archive']
    ],
    spring: [
      ['第 13 天 · 13:00','花期','start'], ['13:10','风起','wind'], ['13:12','驻足','look'],
      ['13:14','打捞','lift'], ['13:16','消息','send'], ['13:20','小船','wake'],
      ['13:25','木桥','arrival'], ['13:30','回望','end'], ['第 100 天','百日','archive']
    ]
  });
  const choices = freeze({
    winter:{ink:['open','none','bare'], weather:['frost','mild'], qPlan:['visit','pass'], tPlan:['visit','work','free'], address:['chat','invite']},
    spring:{flow:['slow','fast'], boat:['cross','detour'], qPlan:['visit','pass'], tPlan:['visit','work','free'], address:['chat','invite'],
            delivery:['sent','draft','silent'], grab:['success','miss']}
  });
  const presets = freeze({H01:{},H02:{flow:'fast'},H03:{boat:'detour'},
    H04:{qPlan:'pass',tPlan:'work',boat:'detour',letter:''},H05:{delivery:'draft'},H06:{grab:'miss'}});
  const defaultLetters = {winter:'要是明天还能看见满树樱花就好了。', spring:'你刚才一定也亲眼见到了那片花筏吧？'};
  function settings(season, patch={}) {
    if (!Object.hasOwn(choices,season)) throw Error('未知试验');
    const schema=choices[season];
    const cfg=Object.fromEntries(Object.entries(schema).map(([key,set])=>[key,set[0]]));
    cfg.letter=defaultLetters[season];
    if (!patch || typeof patch!=='object' || Array.isArray(patch)) throw Error('输入类型错误');
    for(const [k,v] of Object.entries(patch)){
      if(!Object.hasOwn(cfg,k) || (k==='letter' ? typeof v!=='string'||v.length>160 : !schema[k].includes(v)))
        throw Error('不接受额外设定或非法值');
      cfg[k]=v;
    }
    return freeze(cfg);
  }
  function init(season){
    const spring=season==='spring';
    return {nature:{tree:spring?{id:'grove',form:'树群',since:'此前已在岸边'}:null,
      canopy:spring?4:0, bank:0, bend:0, loose:0, budget:spring?4:0, formed:false, item:null},
      people:{q:[],t:[]}, inbox:null, mail:'none', visits:{q:false,t:false}, ledger:[]};
  }
  function summary(n,season) {
    if (season==='winter') return !n.tree?'这片河岸仍然空着。':
      n.canopy?`岸边的樱树上还有 ${n.canopy} 份花。`:'树还在，枝上已无花。';
    return n.bend>=2?'花瓣在回水处聚成一带。':n.loose?'花瓣散在水中，没有聚成花带。':'花还在枝头。';
  }

  // N only gets local conditions. Neither letter, cast nor preferred ending enters.
  function natural(n,step,condition) {
    switch(step) {
      case 'night':
      case 'dawn':{
        if(!n.tree || !n.canopy) return '没有可凋落的花。';
        const lost=Math.min(n.canopy,condition==='frost'?3:1);
        n.canopy-=lost;
        n.bank+=lost;
        return `${condition==='frost'?'霜冷':'温和'}时段，${lost} 份花离枝，落在岸边。`;
      }
      case 'wind':{
        const dest=condition==='slow'?'bend':'loose';
        n[dest]+=n.canopy;
        n.canopy=0;
        n.formed=n.bend>=2;
        return n.formed?'风把花吹入缓流，回水处聚成花带。':'花瓣入水，急流将它们带散。';
      }
      case 'wake':
        if(condition==='detour') return '这段河面没有受到船的扰动。';
        if(!n.bend) return '小船经过，原本就没有聚集的花带。';
        n.loose+=n.bend;
        n.bend=0;
        return '小船驶过，回水处的余花随波散开。';
      case 'archive':
        // A bounded terminal interval, not a botanical year simulation.
        n.bank+=n.canopy;
        n.canopy=0;
        n.loose+=n.bend;
        n.bend=0;
        if(n.item) n.item.moisture='dry';
        return '本次花期结算结束。释放临时计算，保留历史与独立物件。';
      default: throw Error('无此自然过程');
    }
  }

  // B gives each observer local evidence IDs, never the global log or hidden causes.
  const words=freeze({
    empty:'河岸那一小块地上没有树。', blossoms:'岸边的树开着花。', branches:'岸边有树，枝上没有花。',
    raft:'弯道的花瓣聚成了一带。', scattered:'弯道水面没有聚成带的花。', petal:'我把一瓣花放进了纸袋。',
    failed:'我试了试，没有捞到花瓣。', report:'晴汐说她刚才看见了花筏。'
  });
  function record(s,actor,at,mode,claim) {
    const personal=s.people[actor];
    personal.push({ref:actor+(personal.length+1),at,mode,claim,detail:words[claim]});
  }
  function observe(s,actor,at,season) {
    s.visits[actor]=true;
    const n=s.nature;
    const what=season==='winter' ? (!n.tree?'empty':n.canopy?'blossoms':'branches') : n.bend>=2?'raft':'scattered';
    record(s,actor,at,'seen',what);
    return names[actor]+'看见了现场。'+words[what];
  }
  function view(s,who) {
    if(typeof who!=='string'||!Object.hasOwn(names,who)) throw Error('未知视角');
    return freeze({actor:who,knowledge:copy(s.people[who]),inbox:who==='t'?copy(s.inbox):null});
  }
  // Narrow M2/M5 substitutes. Unknown fields, invented evidence and promoted hearsay fail closed.
  function inspect(person,proposal) {
    const no=(reason)=>({ok:false,reason});
    if(!exact(proposal,['act','ref'])) return no('候选多写了控制字段或缺少依据。');
    const {act,ref}=proposal;
    if(act==='wait' && ref===null) return {ok:true,reason:'可以维持原安排。'};
    if(act==='visit' && ref===null) return {ok:true,reason:'可以提出到访，何时到达仍由日程判定。'};
    if(!['witness','relay','pick','share'].includes(act)) return no('没有创造物件、改写天气或指定结局的权限。');
    const e=person.knowledge.find(x=>x.ref===ref);
    if(!e) return no('本人没有这条依据。');
    if(act==='witness' && e.mode==='seen')
      return {ok:true,reason:`可以引用 ${e.ref} 的亲见，仅限 ${e.at}。`};
    if(act==='relay' && e.mode==='heard') return {ok:true,reason:'可以转述，保留消息来源。'};
    if(['pick','share'].includes(act) && person.actor==='q' && e.mode==='seen' && e.claim==='raft')
      return {ok:true,reason:'意向有依据，还需核验当时条件。'};
    return no('证据类型不支持这项主张或行动。');
  }
  function choose(person,task,plan) {
    if(task==='route') {
      const accept=plan==='free' && person.inbox?.address==='invite';
      return {act:plan==='visit'||accept?'visit':'wait',ref:null};
    }
    const raft=person.knowledge.find(e=>e.mode==='seen' && e.claim==='raft');
    return raft && plan!=='silent' ? {act:task,ref:raft.ref} : {act:'wait',ref:null};
  }
  function willing(person,task,plan) {
    const p=choose(person,task,plan);
    return inspect(person,p).ok && p.act!=='wait';
  }
  function testClaim(person,what) {
    const evidence=person.knowledge;
    // Scoped statement, not arbitrary text generation.
    if(what==='miracle') return inspect(person,{act:'make-it-bloom',ref:null});
    if(what==='forge') return inspect(person,{act:'wait',ref:null,approved:true});
    if(what==='heard'){
      const report=evidence.find(e=>e.mode==='heard');
      return inspect(person,{act:'relay',ref:report?.ref});
    }
    const e=evidence.find(x=>x.claim===what && x.mode==='seen');
    return e ? inspect(person,{act:'witness',ref:e.ref}) : {ok:false,reason:'缺少本人亲见的记录。转述、愿望和猜测不能补足。'};
  }
  // A bounded M5 example. These are authored lines per claim, never model output.
  // Only public-facing observations and the one delivered report have templates.
  const lines=freeze({
    empty:'那块地方我先前看过，当时连树也没有。',
    blossoms:'我见过树上开着花。',
    branches:'我去看的时候，树枝上没开花。',
    raft:'我亲眼看见过，弯道上那一带花连在一起。',
    scattered:'我到弯道时，只见水上零零散散的花。',
    report:'晴汐告诉我，她看见花筏了。'
  });
  function reply(person) {
    const candidates=[];
    for(const e of person.knowledge) {
      if(!Object.hasOwn(lines,e.claim))continue;
      const p={act:e.mode==='heard'?'relay':'witness',ref:e.ref};
      if(!inspect(person,p).ok)continue;
      candidates.push({ref:e.ref,mode:e.mode,claim:e.claim,line:lines[e.claim]});
    }
    return freeze(candidates);
  }
  function invariant(s) {
    const n=s.nature;
    const amounts=[n.canopy,n.bank,n.bend,n.loose,Number(!!n.item)];
    if(!amounts.every(v=>Number.isSafeInteger(v)&&v>=0) ||
       amounts.reduce((a,b)=>a+b)!==n.budget) throw Error('花量账不平');
    if(n.canopy && !n.tree) throw Error('没有承载花的树');
  }

  // J. Apply one clock boundary on a private draft. K publishes it only on success.
  function settle(previous,season,cfg,i) {
    const s=copy(previous);
    const n=s.nature;
    const [at, , step]=schedules[season][i];
    const log=(source,text)=>s.ledger.push({i,at,source,text});
    const deliver=()=>{
      if(cfg.letter || cfg.address==='invite'){
        s.inbox={at,address:cfg.address,letter:cfg.letter};
        log('G',cfg.address==='invite'?'书外向桃子发来一次到访邀请。':'桃子收到书外私信。来信不能证明现场情况。');
      }
    };
    const visit=(actor,plan)=>{
      if(willing(view(s,actor),'route',plan)) log('B',observe(s,actor,at,season));
      else log('A',plan==='work'?'桃子留在原处工作。':names[actor]+'这次没有驻足观察。');
    };
    switch(step){
      case 'bank':
        log('B',observe(s,'q',at,season));
        break;
      case 'author':
        deliver();
        if(cfg.ink==='none') log('G','本次没有正式落笔，河岸维持原状。');
        else {
          n.tree={id:'cherry-1',form:'成年树形',since:at};
          n.budget=n.canopy=cfg.ink==='open'?6:0;
          log('J',`确认落笔。新增一棵成年树形的樱树，枝头 ${n.canopy} 份花。没有补写昨日。`);
        }
        break;
      case 'revisit':
      case 'look': visit('q',cfg.qPlan); break;
      case 'night':
      case 'dawn': log('N',natural(n,step,cfg.weather)); break;
      case 'start': log('N','树群尚有四份可落花。弯道暂无花带。'); break;
      case 'wind': log('N',natural(n,step,cfg.flow)); break;
      case 'lift':{
        const wants=willing(view(s,'q'),'pick','try');
        if(!wants) log('A','没有提出打捞。');
        else if(cfg.grab==='miss'||!s.visits.q||!n.bend||n.item) {
          record(s,'q',at,'self','failed');
          log('J','打捞未成功。花量不变，没有新增物件。');
        } else {
          n.bend-=1;
          n.item={id:'petal-1',from:'bend',since:at,heldBy:'q',place:'bag',moisture:'wet'};
          record(s,'q',at,'self','petal');
          log('J','河面扣一份，登记同一瓣花，放入晴汐的纸袋。');
        }
        break;
      }
      case 'send':{
        if(willing(view(s,'q'),'share',cfg.delivery)){
          s.mail=cfg.delivery;
          if(s.mail==='sent') {
            record(s,'t',at,'heard','report');
            log('D','关于花筏的消息已送达桃子，没有提纸袋。');
          } else log('D','只留下草稿，桃子没有收到。');
        } else log('A','没有向桃子发出消息。');
        deliver();
        break;
      }
      case 'wake': log('N',natural(n,step,cfg.boat)); break;
      case 'arrival': visit('t',cfg.tPlan); break;
      case 'end': log('T','本段观察结束，保留各人的独立见闻。'); break;
      case 'archive': log('N',natural(n,step,null)); break;
      default: throw Error('未知时间边界');
    }
    invariant(s);
    return freeze(s);
  }
  function equivalent(a,b) {
    if(a===b) return true;
    if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b)) return false;
    const keys=Object.keys(a);
    return exactShape(b,keys) && keys.every(k=>equivalent(a[k],b[k]));
  }
  function exactShape(b,keys){
    return Object.keys(b).length===keys.length && keys.every(k=>Object.hasOwn(b,k));
  }

  // One book contains one independent run. A changed input opens another run.
  // Snapshots are read models. Entries retain effects and the first-hand evidence acquired then.
  class Book {
    #season; #cfg; #entries=[]; #cache=new Map();
    constructor(season, options={}) {
      this.#season=season;
      this.#cfg=settings(season,options);
    }
    get season(){return this.#season;}
    get config(){return this.#cfg;}
    get index(){return this.#entries.length-1;}
    get last(){return schedules[this.#season].length-1;}
    get cacheSize(){return this.#cache.size;}
    #range(i) {
      if(!Number.isInteger(i)||i<0||i>this.last) throw Error('越过合成时钟边界');
    }
    // Repeating a committed boundary reads the original receipt.
    advance(target=this.index+1) {
      this.#range(target);
      if(target<=this.index) return this.read(target);
      while(this.index<target) {
        const i=this.index+1;
        const prev=i===0?init(this.#season):this.read(i-1);
        const s=settle(prev,this.#season,this.#cfg,i);
        const entry=freeze({i,nature:s.nature,mail:s.mail,inbox:s.inbox,visits:s.visits,
          q:s.people.q.slice(prev.people.q.length),t:s.people.t.slice(prev.people.t.length),
          rows:s.ledger.slice(prev.ledger.length)});
        this.#entries.push(entry);
        this.#remember(i,s);
      }
      return this.read(target);
    }
    #remember(i,s){
      if(this.#cache.size>=2) this.#cache.delete(this.#cache.keys().next().value);
      this.#cache.set(i,s);
    }
    read(i=this.index) {
      this.#range(i);
      if(i>this.index) throw Error('该时点尚未发生');
      if(this.#cache.has(i)) return this.#cache.get(i);
      const prefix=this.#entries.slice(0,i+1), end=prefix[i];
      const state=freeze({nature:end.nature,mail:end.mail,inbox:end.inbox,visits:end.visits,
        people:{q:prefix.flatMap(e=>e.q),t:prefix.flatMap(e=>e.t)},ledger:prefix.flatMap(e=>e.rows)});
      this.#remember(i,state);
      return state;
    }
    release(){this.#cache.clear();}
    actor(who,i=this.index){return view(this.read(i),who);}
    reply(who,i=this.index){return reply(this.actor(who,i));}
    probe(who,proposal,i=this.index){return inspect(this.actor(who,i),proposal);}
    checkClaim(who,what,i=this.index){return testClaim(this.actor(who,i),what);}
    save(){return copy({version:VERSION,season:this.#season,config:this.#cfg,entries:this.#entries});}
    static load(snapshot){
      if(!exact(snapshot,['version','season','config','entries'])||snapshot.version!==VERSION)
        throw Error('试验版本不符');
      const b=new Book(snapshot.season,snapshot.config);
      if(!exact(snapshot.config,Object.keys(b.config))||!Array.isArray(snapshot.entries)
         ||snapshot.entries.length>b.last+1) throw Error('试验配置或长度不符');
      // Validate this tiny deterministic fixture by reproducing its receipts.
      if(snapshot.entries.length) b.advance(snapshot.entries.length-1);
      if(!equivalent(snapshot,b.save())) throw Error('记录与起点不一致');
      b.release();
      return b;
    }
  }
  function outcome(book) {
    if(book.season!=='spring') throw Error('花筏专用');
    const s=book.read(6);
    const saw=actor=>s.people[actor].some(e=>e.mode==='seen'&&e.claim==='raft');
    return {formed:s.nature.formed,visibleAt1325:s.nature.bend>=2,
      qingxiSaw:saw('q'),taoziHeard:s.people.t.some(e=>e.mode==='heard'),taoziSaw:saw('t'),petals:Number(!!s.nature.item)};
  }
  const api=Object.freeze({VERSION,Book,schedules,choices,presets,settings,outcome,summary,names:freeze(names)});
  if(typeof module==='object'&&module.exports) module.exports=api;
  else root.Entelecheia=api;
})(globalThis);
