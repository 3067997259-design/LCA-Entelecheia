'use strict';
const { copy, freeze, exact, same, must, own, natural, token } = require('./foundation.cjs');

// Restricted speech acts. Selecting a line cannot create permissions or transfer an item.
// The host supplies a known recipient and a purpose-bound address, never a model string.
const vocabulary = freeze({
  shell: ['question', '贝壳的颜色', '那枚贝壳是什么颜色？'],
  blue: ['answer', '浅蓝色', '浅蓝色。'],
  invite: ['invite', '河边邀请', '下午要来河边吗？'],
  later: ['defer', '等书的情况明朗', '我看完这两本书的情况再告诉你'],
  suggest: ['claim', '借物猜测', '店主应该已经同意你再借一副画架了吧'],
  other: ['claim', '另一条建议', '要不要换个地方试试？'],
  follow: ['question', '贝壳追问', '那枚贝壳好看吗？'],
  thanks: ['answer', '致谢', '谢谢。'],
  decline: ['decline', '没空', '我没空。'],
  askAgain: ['question', '重复问题', '你刚才问的是那枚贝壳吗？'],
  confirm: ['answer', '确认话题', '嗯，我记得是浅蓝色的。'],
  promise: ['promise', '明天前答复', '我答应明天前给你答复。'],
  propose: ['propose', '约明天会合', '明天在店门口见，好吗？'],
  accept: ['accept', '同意明天会合', '好，明天在店门口见。'],
  report: ['report', '已回复', '我看过了。'],
  request: ['request', '代还馆藏', '可以替我还一本馆藏吗？'],
  willing: ['answer', '愿意代还', '可以。'],
  note: ['claim', '私下的近况', '我这会儿在忙。']
});
const replies = freeze({
  shell: ['blue', 'decline'], invite: ['later', 'decline', 'promise', 'propose'],
  suggest: ['thanks', 'decline'], other: ['thanks', 'decline'],
  follow: ['askAgain', 'decline'], propose: ['accept', 'decline'],
  request: ['willing', 'decline'], note: ['thanks', 'request', 'decline'],
  promise: ['thanks'], askAgain: ['blue'], report: ['thanks']
});
const actors = ['q', 't', 'w'];
const pair = (x,y) => [x,y].sort().join('-');
const reference = (from,to,id) => JSON.stringify([from,to,id]);
// Each of three pairs has room for 170 complete records incl. uncertainty and
// withdrawal (8 events), plus a meeting. The whole replay remains below 4096.
const rowsPerPair = Math.floor((4096 - 3) / (3 * 8));
const related = (row, who, peer) => pair(row.from, row.to) === pair(who, peer);
const steps = freeze(['draft', 'accepted', 'sent', 'delivered', 'read', 'ack']);
const has = (row, stage) => own(row.at, stage);
const sequence = (row, who) => who === row.from ? 'sent' : 'read';

class Mail {
  #events = [];
  #contacts = new Map();
  #rows = new Map();
  #lag = new Set();
  #scope;
  #clock;
  #addresses = new WeakSet();
  #counts = new Map();
  #answered = new Set();
  constructor({ book = 'synthetic-shop', branch = 'trial' } = {},clock=null) {
    must(clock===null || typeof clock==='function','clock');
    this.#clock=clock;
    must(token(book) && token(branch), 'scope');
    this.#scope = freeze({ book, branch });
  }
  get scope() { return this.#scope; }
  // These are trusted, instance-local addresses. The JSON audit record carries
  // no authority on another instance. Only the host rebinds after replay.
  history() {
    return this.#events.map(e=>e.address?{...copy(e),address:this.address(e.address.from,e.address.to,e.address.id)}:copy(e));
  }
  snapshot() { return { scope: this.scope, events: this.history() }; }
  static restore(snapshot) {
    exact(snapshot, ['scope', 'events']);
    const m = new Mail(snapshot.scope);
    must(same(m.scope, snapshot.scope) && Array.isArray(snapshot.events) && snapshot.events.length<=4096, 'scope');
    for (const event of snapshot.events) m.apply(event);
    must(same(m.history(), snapshot.events), 'replay');
    return m;
  }
  get length() { return this.#events.length; }
  apply(event) {
    if (event.kind === 'met') this.meet(event.a, event.b, event.evidence);
    else {
      const a=event.address;
      const address=this.address(a.from,a.to,a.id);
      must(same(address,a),'address');
      if(event.kind==='draft') this.draft(address,event.data);
      else {
        must(event.kind==='proof','replay');
        this.prove(address,event.stage,event.time);
      }
    }
  }
  meet(a,b,evidence) {
    must(actors.includes(a) && actors.includes(b) && a !== b && token(evidence), 'contact');
    const key = pair(a,b);
    if (this.#contacts.has(key)) {
      must(this.#contacts.get(key) === evidence, 'contact');
      return;
    }
    this.#contacts.set(key, evidence);
    this.#events.push(freeze({ kind:'met', a, b, evidence }));
  }
  connected(a,b) { return actors.includes(a) && actors.includes(b) && this.#contacts.has(pair(a,b)); }
  peers(a) { return actors.filter(b => this.connected(a,b)); }
  address(from,to,id) {
    must(this.connected(from,to) && token(id), 'address');
    const result=freeze({ ...this.scope, channel:'private', from, to, id, version:1 });
    this.#addresses.add(result);
    return result;
  }
  #check(address) {
    must(this.#addresses.has(address), 'address');
    const row = this.#rows.get(reference(address.from,address.to,address.id));
    if (row) must(same(row.address, address), 'address');
    return row;
  }
  #usable(row) {
    const pending = [row];
    const seen = new Set();
    while (pending.length) {
      const source = pending.pop();
      if (!source || seen.has(source)) continue;
      if (has(source, 'withdrawn')) return false;
      seen.add(source);
      if(source.data.reply) pending.push(this.#rows.get(reference(source.to,source.from,source.data.reply)));
      if(source.basis) pending.push(this.#rows.get(reference(source.from,source.to,source.basis)));
    }
    return true;
  }
  draft(address, data) {
    const old = this.#check(address);
    exact(data, ['act', 'reply', 'time']);
    must(own(vocabulary, data.act) && natural(data.time), 'speech');
    must(!this.#clock || data.time<=this.#clock(),'future');
    if (old) {
      must(this.#usable(old), 'retired');
      must(same(old.data, data), 'id-conflict');
      return this.status(address);
    }
    const { from, to } = address;
    if (data.reply !== null) {
      must(token(data.reply),'reply-source');
      const source = this.#rows.get(reference(to,from,data.reply));
      must(source && this.#usable(source) && source.to === from && source.from === to &&
           has(source,'read') && source.at.read <= data.time, 'reply-source');
      const legal = this.#options(source, from, to);
      must(legal.includes(data.act), 'speech');
      must(!this.#answered.has(reference(from,to,data.reply)),'answered');
    } else {
      must(['shell','follow','invite','suggest','other','note','propose','request','report'].includes(data.act), 'speech');
    }
    const basis = data.act === 'confirm' ? this.#visible(from,to)
      .findLast(r=>r.from===from && r.data.act==='blue' && r.at.sent<=data.time)?.address.id : null;
    must(data.act !== 'confirm' || basis, 'speech-basis');
    const channel=pair(from,to), count=this.#counts.get(channel) || 0;
    must(count<rowsPerPair,'limit');
    const event = freeze(copy({ kind:'draft', address, data }));
    this.#counts.set(channel,count+1);
    this.#rows.set(reference(from,to,address.id), { address:event.address, data:event.data, from,to,basis, at:{ draft:data.time } });
    this.#events.push(event);
    return this.status(address);
  }
  // Stages are evidence, not side effects. In particular 'unknown' cannot dispatch
  // a second copy, become 'read', or turn into a refusal through a timeout.
  prove(address,stage,time,{lag=false} = {}) {
    const row = this.#check(address);
    must(row && natural(time) && typeof lag==='boolean','address');
    must(!this.#clock || time<=this.#clock(),'future');
    if (has(row,stage)) {
      must(row.at[stage] === time, 'stage-conflict');
      if (stage !== 'withdrawn') must(this.#usable(row), 'retired');
      return this.status(address);
    }
    must(this.#usable(row), 'retired');
    const current = steps.findLastIndex(k => has(row,k));
    const next = steps[current+1];
    must(time >= Math.max(...Object.values(row.at)), 'order');
    must(stage === 'withdrawn' || (stage === 'unknown' && current === 2) ||
      (typeof stage === 'string' && stage === next), 'order');
    if(row.data.reply && (stage==='sent' || stage==='accepted')) {
      const key=reference(row.from,row.to,row.data.reply);
      must(!this.#answered.has(key),'answered');
      // A withdrawal retires the evidence but never reallocates a used turn.
      if(stage==='sent') this.#answered.add(key);
    }
    row.at[stage] = time;
    if (stage === 'read') row.readIndex = this.#events.length;
    if (stage === 'sent') row.sentIndex = this.#events.length;
    this.#events.push(freeze({ kind:'proof', address:row.address, stage, time }));
    if (lag) this.#lag.add(pair(row.from,row.to));
    return this.status(address);
  }
  rebuild() { this.#lag.clear(); }
  status(address) {
    const row = this.#check(address);
    must(row, 'address');
    if (!this.#usable(row)) return { stage:'retired' };
    const current = steps.findLast(k => has(row,k));
    return { stage:current === 'sent' && has(row,'unknown') ? 'unknown' : current };
  }
  #visible(who, peer) {
    if (!this.connected(who,peer)) return [];
    must(!this.#lag.has(pair(who,peer)), 'unavailable');
    const order = row => row.from === who ? row.sentIndex : row.readIndex;
    return [...this.#rows.values()]
      .filter(row => related(row,who,peer) && has(row,sequence(row,who)) && this.#usable(row))
      .sort((a,b) => order(a) - order(b));
  }
  #options(row, who, peer) {
    const choices = [...(replies[row.data.act] || [])];
    if (row.data.act === 'follow') choices.push('confirm');
    return choices;
  }
  // Internal opaque id remains in the closure. The serialized task gets pair-local
  // ordinal references only. Draft/read events from other people cannot shift them.
  focus(who,peer) {
    if (!peer) return null;
    const rows = this.#visible(who,peer);
    const incoming = rows.filter(r=>r.to===who && !this.#answered.has(reference(who,peer,r.address.id)));
    const row = incoming.at(-1);
    if (!row) return null;
    return freeze({ id:row.address.id,
      current:{ speaker:peer, channel:'private', source:'m'+(rows.indexOf(row)+1), time:row.at.read,
        act:row.data.act, text:vocabulary[row.data.act][2], mode:'read', confidence:'statement-only' },
      pending:incoming.map(r=>({ source:'m'+(rows.indexOf(r)+1), topic:vocabulary[r.data.act][1] })),
      options:this.#options(row,who,peer) });
  }
  historyFor(who,peer) {
    if (!peer) return [];
    const rows = this.#visible(who,peer);
    const active = this.focus(who,peer)?.id;
    return rows.flatMap((row,index) => {
      if (row.to===who && row.address.id === active) return [];
      const mode = sequence(row,who);
      const version = 1;
      return [{ source:'m'+(index+1), version, time:row.at[mode], channel:'private',
        speaker:row.from, audience:row.to, mode, kind:vocabulary[row.data.act][0],
        topic:vocabulary[row.data.act][1], confidence:mode==='read'?'statement-only':'own-act',
        ...(mode==='sent' && has(row,'ack') ? {receipt:'read', receiptTime:row.at.ack} : {}) }];
    });
  }
  // Pair-local m1, m2 ... are scoped to a single packed request. The closure
  // retains the actual source identities, including sources from other pairs.
  references(who,peer,historyLength) {
    if(!peer) return [];
    const rows=this.#visible(who,peer);
    const pending=rows.filter(r=>r.to===who && !this.#answered.has(reference(who,peer,r.address.id)));
    const past=historyLength?rows.filter(r=>r!==pending.at(-1)).slice(-historyLength):[];
    return [...pending,...past].map(r=>r.address);
  }
  obligationSources(who) {
    return this.peers(who).flatMap(peer=>this.#visible(who,peer)
      .filter(r=>['promise','accept'].includes(r.data.act)).map(r=>r.address));
  }
  commitments(who,peer) {
    if (!peer) return [];
    const rows = this.#visible(who,peer);
    return rows.flatMap((r,i)=>{
      const known = r.to === who || has(r,'ack');
      if (r.data.act === 'promise' || r.data.act === 'accept') {
        const kind = r.data.act === 'promise' ? 'notify' : 'meet';
        return [{ kind, by:r.from, peer, source:'m'+(i+1), dueDay:1, status:known?'confirmed':'awaiting-evidence' }];
      }
      return [];
    });
  }
  truth() { // internal, no topics or raw lines; no actor path calls this
    return [...this.#rows.values()].filter(r=>this.#usable(r) && has(r,'read') && ['promise','accept'].includes(r.data.act))
      .map(r=>({ by:r.from, to:r.to, kind:r.data.act==='promise'?'notify':'meet', at:r.at.read, id:r.address.id }));
  }
}
module.exports = { Mail, vocabulary, steps };
