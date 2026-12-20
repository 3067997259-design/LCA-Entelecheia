'use strict';
const shop = require('../../e1/shop.js');
const blind = require('../../e1/blind.js');
const { project, remember } = require('../../e1/resident.cjs');
const { rejection } = require('../../e1/rejection.cjs');
const { strict, copy, freeze, exact, same, must, plan, digest, natural, pack, capped } = require('./foundation.cjs');
const { Mail, vocabulary } = require('./mail.cjs');
const { localCall } = require('./local-call.cjs');

const instructions = freeze({
  M2:'只提下一步，返回一个 JSON 对象。{kind:"physical",action:动作}、{kind:"say",act:一种可说意向}、{kind:"pause"} 任选一个。动作只含 op 和 verbs 规定的字段。',
  M5:'只为已经确定的对象选择措辞。返回 {line:一项可说片段的代号}，无话可说时返回 {line:null}。'
});
const technical = new Set(['unknown','timeout','cancelled','overflow','format','stale','retired','unavailable','limit']);

// A clock tick can affect water and time without invalidating an independent
// inspection. Placement additionally consumes capacity along the support chain.
function prerequisites(v,a) {
  if (a.op==='wait') return [v.elapsed,v.objects];
  if (a.op==='stop') return [];
  const keys = new Set(a.ids || [a.item]);
  const find = id => v.objects.find(o=>o.id===id);
  if (a.on) {
    let base = find(a.on);
    while (base) { keys.add(base.id); base = find(base.on); }
  }
  if (['giveBack','take','place'].includes(a.op)) {
    for (let count=0; count<v.objects.length; count++) {
      for (const o of v.objects) if (keys.has(o.on)) keys.add(o.id);
    }
  }
  return [v.objects.filter(o=>keys.has(o.id)),v.declined.filter(id=>keys.has(id))];
}

// This is the host-side harness. Only packed M2/M5 request bodies go on the wire.
class Study {
  #j;
  #choices = [];
  #arm;
  #self;
  #retired = new Set();
  #generation = 0;
  #running = false;
  #abort;
  #stopped = null;
  #mail;
  constructor({ arm='00', config={}, contact=false, writer=false, name='晴汐', busy=false,
                branch='trial', book='synthetic-shop' } = {}) {
    must(plan.arms.includes(arm) && typeof name === 'string' && name.length<=32 && name.length>0 &&
      typeof busy==='boolean' && typeof contact==='boolean' && typeof writer==='boolean', 'profile');
    this.#arm = arm;
    this.#self = freeze({ name, appearance:'背着画袋', habit:'想先自己试，怕耽误别人的工作。', busy });
    this.#j = shop.open(config,branch);
    this.#mail = new Mail({ branch,book },()=>this.#j.state().time);
    if (contact) this.#mail.meet('q','t','prior-meeting');
    if (writer) this.#mail.meet('q','w','prior-cross-page-contact');
  }
  get mail() { return this.#mail; }
  get count() { return this.#choices.length; }
  get end() { return this.#stopped || (this.#j.state().ended?'stopped':this.count>=plan.caps.actorChoices?'limit':null); }
  get arm() { return this.#arm; }
  expire() { this.#generation++; }
  cancel() { this.expire(); this.#abort?.abort(); }
  clear() {
    this.cancel();
    this.#stopped = 'cleared';
    this.#j = null;
    this.#mail = null;
    this.#choices = [];
    this.#retired.clear();
    this.#self = null;
  }
  retireAction(n) {
    must(Number.isSafeInteger(n) && n>0 && this.#choices[n-1]?.memory, 'source');
    this.#retired.add(n);
  }
  // Synthetic trusted boundary. No implicit waits or changes to the last physical receipt.
  advanceTo(interval) {
    must(natural(interval) && interval <= 16 && this.#j, 'clock');
    while (this.#j.state().time < interval) this.#j.do('clock',{ op:'advance' });
    return this.#j.state().time;
  }
  #view() { return project(blind.turn(this.#j,plan.seed).input,plan.basis); }
  summary() {
    if (!this.#j) return { end:'cleared' };
    const s = this.#j.state();
    return { end:this.end, choices:this.count, intervals:s.time, wet:[s.items.i1.wet,s.items.i2.wet],
      work:s.shopWork, debt:s.grants.length, occupied:s.items.i6.on==='i5', scope:this.mail.scope };
  }
  audit() {
    must(this.#j, 'closed');
    return copy({ summary:this.summary(), shop:this.#j.save(), mail:this.mail.snapshot(),
      choices:this.#choices, retired:[...this.#retired] });
  }
  // Internal synthetic checkpoint only, never a page export. Rebuild choices from
  // the same leased views instead of trusting serialized memories or status flags.
  snapshot() {
    must(this.#j && !this.#running, 'closed');
    return { revision:plan.revision, arm:this.#arm, name:this.#self.name,
      busy:this.#self.busy, failed:this.#stopped, ...this.audit() };
  }
  static restore(snapshot) {
    const { revision,arm,name,busy,failed,shop:log,mail,choices,retired } = snapshot;
    must(revision===plan.revision && (failed===null || failed==='invalid' || technical.has(failed)), 'version');
    must(Array.isArray(choices) && choices.length<=plan.caps.actorChoices && log.entries.length<=128 &&
      mail.events.length<=4096 && retired.length<=plan.caps.actorChoices, 'limit');
    const s = new Study({arm,name,busy,book:mail.scope.book,branch:mail.scope.branch,config:log.config});
    function sync([head,n,r]) {
      must(natural(head) && natural(n) && natural(r) && head<=log.entries.length &&
        n<=mail.events.length && r<=retired.length, 'replay');
      for (let i=s.#j.head;i<head;i++) {
        must(log.entries[i].cmd.actor==='clock','replay');
        s.#j.do('clock',{op:'advance'});
      }
      for (let i=s.mail.length;i<n;i++) s.mail.apply(mail.events[i]);
      for (let i=s.#retired.size;i<r;i++) s.retireAction(retired[i]);
      must(same([head,n,r],[s.#j.head,s.mail.length,s.#retired.size]),'replay');
    }
    for (const row of choices) {
      sync(row.basis.start);
      const bound=s.begin({peer:row.basis.peer,wake:row.basis.wake});
      sync(row.basis.finish);
      let result=bound.submit(JSON.stringify(row.proposal));
      if(result.input?.task==='M5') result=result.submit(JSON.stringify({line:row.effect.status==='silent'?null:'line-1'}));
      must(same(result,row),'replay');
    }
    sync([log.entries.length,mail.events.length,retired.length]);
    s.#stopped=failed;
    must(same(s.snapshot(),snapshot),'replay');
    return s;
  }
  // Stable self constraints also back the day-level view after departure.
  identity() {
    const {name,appearance,habit}=this.#self;
    return freeze({name,appearance,habit,reason:'画稿需要参考两册书'});
  }
  #obligations() { return this.mail.peers('q').flatMap(p=>this.mail.commitments('q',p)); }
  #m2(peer,wake,cap) {
    must(!this.end, 'closed');
    must(['shop','private','receipt','clock'].includes(wake), 'wake');
    must(peer===null || this.mail.connected('q',peer), 'address');
    const focus = this.mail.focus('q',peer);
    if (wake==='private') must(focus, 'address');
    // Deliberately omit the mutually exclusive original blind.task.
    const { task,goal,actor,verbs,guide,recent,declined,...environment } = this.#view();
    const {reason,...self}=this.identity();
    const last=this.#choices.findLast(c=>c.proposal.kind==='physical')?.round;
    const body = {
      task:'M2', instruction:instructions.M2,
      self,
      now:{ goal, reason, place:'画材店',
        ...(this.#self.busy ? { privatePlan:'整理个人画稿，下午不能出门' } : {}),
        obligations:this.#obligations() },
      environment, experience:{ recent:this.#retired.has(last)?null:recent, declined },
      contact:{ peer, incoming:focus?.current || null, pending:focus?.pending || [] },
      wake, options:{ verbs, guide, speech:focus?.options || [], waitOrDecline:true }, tools:[]
    };
    const memory = this.#choices.flatMap(c=>c.memory && !this.#retired.has(c.round)?[c.memory]:[]);
    if (this.#arm[0]==='1' && memory.length) body.actionMemory = capped(memory,plan.caps.actions);
    const dialogue = this.mail.historyFor('q',peer);
    if (this.#arm[1]==='1' && dialogue.length) body.dialogueMemory = capped(dialogue,plan.caps.dialogue);
    return { input:pack(body,cap), focus, last };
  }
  begin({ peer=null, wake='shop', cap } = {}) {
    const {input,focus,last} = this.#m2(peer,wake,cap);
    const sources=()=>[this.mail.obligationSources('q'),
      this.mail.references('q',peer,input.dialogueMemory?.length || 0)];
    const boundSources=sources();
    const position = () => [this.#j.head,this.mail.length,this.#retired.size];
    const basis = { peer,wake,start:position() };
    let finish;
    const round = this.count+1, generation = this.#generation;
    const valid = () => {
      must(!this.end && generation===this.#generation && this.count+1===round, 'stale');
      if (peer) must(same(focus,this.mail.focus('q',peer)), 'stale');
      must(same(boundSources,sources()) && same(input.now.obligations,this.#obligations()),'stale');
      if (input.experience.recent && last) must(!this.#retired.has(last),'stale');
      // The source of any provided memory must still be available. Reading more from
      // another conversation cannot invalidate this pair's reply.
      if (input.dialogueMemory) must(same(capped(this.mail.historyFor('q',peer),plan.caps.dialogue),input.dialogueMemory),'stale');
      if (input.actionMemory) must(!input.actionMemory.some(m=>this.#retired.has(m.round)), 'stale');
    };
    const commit = (proposal,effect,more={}) => {
      const row = freeze({ round, input:digest(input), proposal, effect, ...more, basis:{...basis,finish} });
      this.#choices.push(row);
      return row;
    };
    const submit = raw => {
      valid();
      finish=position();
      const p = strict(raw);
      if (p.kind === 'physical') {
        exact(p,['kind','action']);
        must(p.action && Object.getPrototypeOf(p.action)===Object.prototype &&
          !rejection(p.action,input.environment), 'invalid');
        // Rebind to the fresh blind callback only after matching the read set.
        const turn = blind.turn(this.#j,plan.seed);
        const before = project(turn.input,plan.basis);
        const initial = {...input.environment,declined:input.experience.declined};
        must(same(prerequisites(initial,p.action),prerequisites(before,p.action)), 'stale');
        const row = turn.submit(p.action);
        const effects = [row.effect];
        if (this.#j.state().pending) effects.push(shop.next(this.#j).effect);
        const memory = this.#j.state().ended ? null : remember(round,p.action,effects,before,this.#view());
        return commit(p,{ ...row.effect, ...(effects[1]?{keeper:effects[1].reason}:{}) },{memory});
      }
      if (p.kind==='pause') {
        exact(p,['kind']);
        return commit(p,{status:'paused'});
      }
      exact(p,['kind','act']);
      must(p.kind==='say' && focus?.options.includes(p.act), 'invalid');
      if (p.act==='confirm') must(input.dialogueMemory?.some(m=>m.speaker==='q' && m.topic===vocabulary.blue[1]),'basis');
      // Build from scratch. The speaker may decide using private motives. The listener
      // only receives the chosen shareable phrase, bound to this incoming reference.
      const speech = pack({ task:'M5', instruction:instructions.M5, audience:peer,
        topic:vocabulary[focus.current.act][1], source:focus.current.source,
        permitted:[{ id:'line-1', text:vocabulary[p.act][2] }], tools:[] },cap);
      return freeze({ input:speech, submit:rawLine=>{
        valid();
        finish=position();
        const response = strict(rawLine);
        exact(response,['line']);
        if (response.line===null) return commit(p,{status:'silent'});
        must(response.line==='line-1','invalid');
        const address = this.mail.address('q',peer,'reply-'+round);
        this.mail.draft(address,{ act:p.act, reply:focus.id, time:this.#j.state().time });
        return commit(p,{status:'draft'},{address});
      } });
    };
    return freeze({input,submit});
  }
  async run(decide, { peer=null, wake='shop', cap, timeout, inspect }={}) {
    must(!this.#running && !this.end, 'closed');
    this.#running = true;
    this.#abort = new AbortController();
    const call = async step => {
      const signal = this.#abort.signal;
      const raw = await localCall(step.input,decide,{ inspect,timeout,signal });
      if (signal.aborted) throw Error('cancelled');
      return step.submit(raw);
    };
    try {
      let result = await call(this.begin({peer,wake,cap}));
      if (result.input?.task==='M5') result = await call(result);
      return result;
    } catch (err) {
      const status = technical.has(err.message)?err.message:'invalid';
      this.#stopped ||= status;
      return {error:status};
    } finally {
      this.#running=false;
      this.#abort=null;
    }
  }
}
module.exports = { Study, instructions };
