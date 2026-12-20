'use strict';
// C5 has a separate day clock. No extrapolation from a shop interval to a day.
// The physical history stops at the second settled shop boundary.
const { Study } = require('./study.cjs');
const { Mail } = require('./mail.cjs');
const { copy, freeze, exact, same, must, natural, token, plan, capped } = require('./foundation.cjs');
const shop = require('../../e1/shop.js');

const phases=freeze({draft:1,accepted:2,sent:3,unknown:4,delivered:5,read:6,ack:7,arrival:8,
  return:9,deadline:10,fence:11,reunion:12,focus:13,release:14});
const stages=['draft','accepted','sent','unknown','delivered','read','ack'];
const nextDue=s=>s.deadlines.find(d=>!d.settled)?.day ?? null;
const order=(a,b)=>a.day-b.day || phases[a.kind]-phases[b.kind] || (a.id<b.id?-1:a.id>b.id?1:0);

function initial(origin) {
  const study=Study.restore(origin);
  const s=study.summary(), j=shop.restore(origin.shop);
  const active=study.mail.truth();
  const notifications=active.filter(x=>x.kind==='notify');
  const meetings=active.filter(x=>x.kind==='meet');
  // This day fixture handles at most one q→t reply and one agreement. Refuse
  // to lose or silently combine additional participants or obligations.
  must(s.end==='stopped' && s.intervals===2 && notifications.length<=1 && meetings.length<=1 &&
    active.every(x=>x.by==='q' && x.to==='t'),'boundary');
  const agreed=meetings.length===1;
  const mail=new Mail(study.mail.scope);
  const encounter=study.mail.history().find(e=>e.kind==='met' && [e.a,e.b].includes('q') && [e.a,e.b].includes('t'));
  must(encounter,'contact');
  mail.meet('q','t',encounter.evidence);
  const deadlines=notifications.length?[{kind:'reply',day:1,settled:false}]:[];
  if(agreed) deadlines.push({kind:'appointment',day:1,settled:false});
  deadlines.push({kind:'library',day:10,settled:false});
  const v=j.state();
  // The actor is last on record at stop. The following clock belongs to the
  // shop. Its resulting work status and continued evaporation are not a sighting.
  const stop=j.entries().find(row=>row.cmd.actor==='q' && row.cmd.action.op==='stop');
  must(stop && stop.seq<j.head,'exit');
  const seen=j.state(stop.seq);
  return {
    through:0, time:0, phase:0,
    actor:'q', friend:'t', trait:'倾向先试一试', contact:encounter.evidence, level:'P3',
    source:notifications[0]?.id ?? null,
    lastSeen:{debt:seen.grants.length,wet:[seen.items.i1.wet,seen.items.i2.wet],mode:'seen-before-departure'},
    shop:{ debt:s.debt, occupied:s.occupied, work:s.work, wet:s.wet,
      holdings:[v.items.i1.on,v.items.i2.on,v.items.i6.on].map(p=>p==='hand'?'self':p==='wall'?'stored':'supported') },
    // The library copy is a separate loan, with a separate due date and owner.
    library:{ item:'copy-l', owner:'library', holder:'q', due:10, status:'open' },
    notice:mail.snapshot(), stage:'none', reply:notifications.length?'pending':'none', deadlines,
    appointments:agreed?'pending':'none', arrived:[], reunions:[], lastReunion:null
  };
}

function validate(e) {
  exact(e,['id','kind','day','actor']);
  must(token(e.id) && typeof e.kind==='string' && Object.hasOwn(phases,e.kind) && natural(e.day) && e.day>=1 && e.day<=100 &&
    ['t','q','clock','host'].includes(e.actor), 'day-input');
  const internal={deadline:'due',fence:'fence',release:'release'};
  if(Object.hasOwn(internal,e.kind)) must(e.id==='clock-'+internal[e.kind]+'-'+e.day,'reserved');
  else must(!e.id.startsWith('clock-'),'reserved');
}

function reduce(s,e) {
  validate(e);
  must(e.day>s.time || (e.day===s.time && phases[e.kind]>=s.phase),'time-order');
  const due=nextDue(s);
  must(!due || due>=e.day, 'missed-boundary');
  const result={basis:e.id,day:e.day,precision:'day'};
  // A detailed interaction ends on release or when time moves beyond it.
  if(e.day>s.time && ['P2','P4'].includes(s.level)) s.level=due===null?'P1':'P3';
  s.time=e.day;s.phase=phases[e.kind];
  if (stages.includes(e.kind)) {
    must(e.actor==='host' && s.source,'delivery');
    const mail=Mail.restore(s.notice);
    const address=mail.address('q','t','report');
    const before=mail.length;
    if (e.kind==='draft') mail.draft(address,{act:'report',reply:null,time:e.day});
    else mail.prove(address,e.kind,e.day);
    must(mail.length===before+1,'duplicate-stage');
    s.notice=mail.snapshot();
    s.stage=mail.status(address).stage;
    if (e.kind==='read' && ['unknown','not-fulfilled'].includes(s.reply)) s.reply='confirmed-late';
    result.observers=e.kind==='read'?['t']:e.kind==='ack'?['q']:[];
    result.notice=s.stage;
    result.obligation=s.source;
  } else if (e.kind==='arrival') {
    must(['t','q'].includes(e.actor) && s.appointments==='pending' &&
      e.day===1 && !s.arrived.includes(e.actor),'arrival');
    s.arrived.push(e.actor);
    result.observers=s.arrived.slice();
  } else if (e.kind==='return') {
    must(e.actor==='q' && s.library.holder==='q','holder');
    s.library.holder='library';
    s.library.status=e.day<=s.library.due?'returned':'late-return';
    if(e.day<s.library.due) {
      s.deadlines.find(d=>d.kind==='library').settled=true;
      if(nextDue(s)===null) s.level='P1';
    }
    result.observers=['q'];
    result.item=s.library.item;
  } else if (e.kind==='deadline') {
    must(e.actor==='clock' && due===e.day,'deadline');
    result.settled=[];
    for (const d of s.deadlines.filter(x=>!x.settled && x.day===e.day)) {
      d.settled=true;
      if(d.kind==='reply') {
        const known=Mail.restore(s.notice).focus('t','q')?.current;
        s.reply=known?'fulfilled':s.stage==='unknown'?'unknown':'not-fulfilled';
      }
      if(d.kind==='appointment') s.appointments=s.arrived.length===2?'met':'not-met';
      if(d.kind==='library' && s.library.holder!=='library') s.library.status='overdue';
      result.settled.push({kind:d.kind,outcome:{reply:s.reply,appointment:s.appointments,library:s.library.status}[d.kind]});
    }
    s.level=nextDue(s)===null?'P1':'P3';
  } else if (e.kind==='fence') {
    must(e.actor==='clock' && e.day>s.through && (!due || due>e.day),'fence');
    s.through=e.day;
  } else if (e.kind==='reunion') {
    must(e.actor==='host' && e.day===s.through && !s.reunions.includes(e.day),'reunion');
    s.lastReunion=e.day;
    s.reunions.push(e.day);
    s.level='P2';
    result.observers=['q','t'];
  } else if (e.kind==='focus') {
    must(e.actor==='q' && s.level==='P2' && s.lastReunion===e.day, 'focus');
    s.level='P4';
    result.observers=['q'];
  } else if (e.kind==='release') {
    must(e.actor==='host' && e.day===s.through && ['P2','P4'].includes(s.level),'release');
    s.level=nextDue(s)===null?'P1':'P3';
  }
  return result;
}

function project(s,who) {
  must(['q','t','keeper'].includes(who),'observer');
  const mail=Mail.restore(s.notice);
  if (who==='keeper') return { borrower:'来借东西的人', debt:s.shop.debt, work:s.shop.work };
  const core={ actor:who, precision:'day', day:s.through, acquainted:s.contact, reunions:s.reunions.slice() };
  if (who==='t') return {
    ...core, reports:mail.focus('t','q')?[{mode:'read',speaker:'q',topic:'回复',day:mail.focus('t','q').current.time}]:[],
    meeting:s.appointments==='met'?'met':s.arrived.includes('t')?'arrived':'no-evidence'
  };
  return {
    ...core, trait:s.trait, shop:copy(s.lastSeen), library:copy(s.library),
    sent:mail.historyFor('q','t').map(m=>({time:m.time,topic:'回复',mode:m.mode,...(m.receipt?{receipt:m.receipt}:{})})),
    meeting:s.appointments==='met'?'met':s.arrived.includes('q')?'arrived':'no-evidence'
  };
}

const command=(kind,day,id,actor)=>({kind,day,id,actor});
class Days {
  #origin; #state; #sink; #rows=[]; #index=new Map(); #cache=new Map(); #generation=1;
  constructor(origin,sink=null) {
    this.#origin=freeze(copy(origin));
    this.#state=freeze(initial(origin));
    this.#sink=sink;
  }
  #commit(e) {
    validate(e);
    const existing=this.#index.get(e.id);
    if(existing) {
      must(same(existing.command,e),'id-conflict');
      return existing;
    }
    const state=copy(this.#state);
    const effect=reduce(state,e);
    const row=freeze({n:this.#rows.length+1,command:copy(e),effect});
    if (this.#sink) this.#sink(row);
    this.#rows.push(row);
    this.#index.set(e.id,row);
    this.#state=freeze(state);
    this.#cache.clear();
    return row;
  }
  // Validate a whole public operation first. An invalid trailing command must
  // not publish a partial encounter, consume a name or block future deadlines.
  // Durable commits can still be interrupted and resumed by original id.
  #apply(build) {
    const planned=new Map();
    const state=copy(this.#state);
    const add=e=>{
      validate(e);
      const earlier=this.#index.get(e.id)?.command || planned.get(e.id);
      if(earlier) {
        must(same(earlier,e),'id-conflict');
        return;
      }
      must(this.#rows.length+planned.size<512,'limit');
      reduce(state,e);
      planned.set(e.id,e);
    };
    build(add,()=>nextDue(state));
    for(const e of planned.values()) this.#commit(e);
  }
  get generation() { return this.#generation; }
  get level() { return this.#state.level; }
  get through() { return this.#state.through; }
  get cacheSize() { return this.#cache.size; }
  get next() { return nextDue(this.#state); }
  get at() { return this.#state.time; }
  release() {
    if(['P2','P4'].includes(this.level)) this.#apply(add=>
      add(command('release',this.through,'clock-release-'+this.through,'host')));
    this.#cache.clear();
  }
  view(who) {
    must(this.at===this.through,'unsettled');
    if (!this.#cache.has(who)) this.#cache.set(who,freeze(project(this.#state,who)));
    return this.#cache.get(who);
  }
  workingSet() {
    must(this.at===this.through,'unsettled');
    const base={identity:this.#state.actor,contact:this.#state.contact,level:this.level};
    if (this.level==='P1') return base;
    if (this.level==='P3') return {...base,due:copy(this.#state.deadlines.filter(d=>!d.settled))};
    const origin=Study.restore(this.#origin);
    const observed=this.view('q');
    // Do not give the sender the recipient's actual read time or a report of
    // the other party's whereabouts. A sent message without proof stays open.
    const obligations=origin.mail.peers('q').flatMap(peer=>origin.mail.commitments('q',peer)).flatMap(item=>{
      if(item.peer!=='t') return [{...item,progress:'unresolved'}];
      if(item.kind==='notify' && observed.sent.some(m=>m.receipt==='read')) return [];
      if(item.kind==='meet' && observed.meeting==='met') return [];
      return [{...item,progress:this.through>=item.dueDay?'due-without-confirmation':'pending'}];
    });
    const active={...base,self:{...observed,...origin.identity(),obligations}};
    if (this.level==='P2') return active;
    const history=this.#origin.choices.filter(e=>e.memory && !this.#origin.retired.includes(e.round));
    const actions=history.map(({memory:{round,action,status,result}})=>({round,action,status,result}));
    const dialogue=origin.mail.historyFor('q','t');
    return {...active,
      ...(this.#origin.arm[0]==='1'?{pastActions:capped(actions,plan.caps.actions)}:{}),
      ...(this.#origin.arm[1]==='1'?{pastDialogue:capped(dialogue,plan.caps.dialogue)}:{}),
      historicalOnly:true};
  }
  review() {
    const s=this.#state;
    return copy({ actor:s.actor,level:this.level,through:this.through, next:this.next,
      shop:s.shop, library:s.library, reply:s.reply, stage:s.stage, contact:s.contact,
      appointments:s.appointments, reunions:s.reunions, history:this.#rows.filter(row=>row.command.kind!=='fence')
        .map(({command,effect})=>({command,effect})), views:{ q:this.view('q'),t:this.view('t'),keeper:this.view('keeper') } });
  }
  save() {
    return copy({generation:this.#generation,origin:this.#origin,rows:this.#rows});
  }
  static load(snapshot,sink=null) {
    exact(snapshot,['generation','origin','rows']);
    must(natural(snapshot.generation) && snapshot.generation>=1 && Array.isArray(snapshot.rows) && snapshot.rows.length<=512,'format');
    const d=new Days(snapshot.origin);
    for(const row of snapshot.rows) {
      must(row.n===d.#rows.length+1 && same(d.#commit(row.command),row),'replay');
    }
    d.#generation=snapshot.generation+1;
    d.#sink=sink;
    return d;
  }
  advance(target,external=[],generation=this.generation) {
    must(generation===this.generation,'generation');
    must(natural(target) && target>=this.through && target<=100 && target>=this.at &&
      Array.isArray(external) && external.length<=64,'clock');
    const inputs=external.map(e=>{
      validate(e);
      must([...stages,'arrival','return'].includes(e.kind) && !e.id.startsWith('clock-'),'input');
      return copy(e);
    }).filter(e=>e.day<=target).sort(order);
    // Interleave trustworthy inputs with the next due boundary. A repeated prefix
    // is resolved by original id, including after a commit but before its fence.
    this.#apply((add,next)=>{
      const settle=()=>add(command('deadline',next(),'clock-due-'+next(),'clock'));
      for(const e of inputs) {
        while(next()!==null && next()<e.day) settle();
        add(e);
      }
      while(next()!==null && next()<=target) settle();
      if(target>this.through) add(command('fence',target,'clock-fence-'+target,'clock'));
    });
    return this.through;
  }
  reunite(id,important=false) {
    must(typeof important==='boolean','precision');
    this.#apply(add=>{
      add(command('reunion',this.through,id,'host'));
      if (important) add(command('focus',this.through,id+'-focus','q'));
    });
  }
}
module.exports={Days,command};
