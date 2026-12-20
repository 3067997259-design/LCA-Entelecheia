'use strict';
const { copy,freeze,must,same,digest,exact }=require('./foundation.cjs');
const { Study }=require('./study.cjs');

// Observations concern actual conduct. No diagnosis of a motive, personality
// mutation, or accumulation from a quotation of an earlier encounter.
class Conduct {
  #evidence=new Map();
  #origin=new Map();
  #persona=freeze({name:'晴汐', preference:'倾向先自己试'});
  #events=[];
  observe(day,snapshot) {
    must(Number.isSafeInteger(day) && day>=1 && day<=100,'day');
    const episode=Study.restore(snapshot);
    must(snapshot.name===this.#persona.name,'participant');
    const scope=episode.mail.scope;
    must(scope.book==='synthetic-shop' && scope.branch==='trial','scope');
    const history=episode.audit().shop.entries;
    const ask=history.find(r=>r.cmd.actor==='q' && r.cmd.action.op==='ask' && r.effect.reason==='asked');
    const alternative=history.find(r=>r.cmd.actor==='q' && r.cmd.action.op==='place' && r.effect.reason==='placed');
    if (!ask && !alternative) return null;
    const used=ask || alternative;
    // Only the causal prefix through the observed act belongs to its identity.
    // Neither a retelling nor a later choice can change its provenance.
    const origin=digest([scope,used.cmd.id,history.slice(0,used.seq)]);
    if(this.#origin.has(origin)) return this.#origin.get(origin);
    const source=scope.book+'-'+scope.branch+'-encounter-'+day;
    const entry=freeze({source,day,attempt:used.seq,mode:'own-action',instance:digest(history),
      fact:ask?'asked':'self-arranged',effect:used.effect.reason});
    const existing=this.#evidence.get(source);
    if(existing) must(same(existing,entry),'source-conflict');
    else {
      this.#origin.set(origin,source);
      this.#evidence.set(source,entry);
      this.#events.push(entry);
    }
    return source;
  }
  retell(source) {
    must(this.#evidence.has(source),'origin');
    this.#events.push(freeze({kind:'retell',source}));
  }
  summary() {
    const entries=[...this.#evidence.values()];
    const asked=entries.filter(e=>e.fact==='asked').length;
    const counter=entries.length-asked;
    return {persona:this.#persona,independent:entries.length,asked,counter,
      status:asked>=2?(counter?'mixed':'tentative'):'insufficient',history:copy(this.#events)};
  }
}

const catalogue=freeze([
  {domain:'childhood-routine',coarse:'整理彩纸'},
  {domain:'childhood-routine',coarse:'在旧日历背面涂画'}
]);
function expand(input) {
  exact(input,['domain','precision','prior']);
  must(input.domain==='childhood-routine' && input.precision==='coarse' &&
    same(input.prior,['indoor','paper-available']),'basis');
  const index=parseInt(digest(input).slice(0,6),16)%catalogue.length;
  return catalogue[index];
}
class Past {
  #admission; #entry=null;
  constructor(admission={source:'profile-1',basis:true,locked:false}) {
    exact(admission,['source','basis','locked']);
    must(admission.source==='profile-1' && typeof admission.basis==='boolean' && typeof admission.locked==='boolean','scope');
    this.#admission=freeze(copy(admission));
  }
  answer(question,purpose='conversation') {
    must(typeof question==='string' && ['conversation','archive'].includes(purpose),'purpose');
    if (purpose==='archive') return {status:'unknown'}; // this earlier page pre-dates the evidence
    if(!this.#entry && this.#admission.basis && !this.#admission.locked) {
      // The objective request includes neither the speaker nor the search target.
      const request={domain:'childhood-routine',precision:'coarse',prior:['indoor','paper-available']};
      const decision=expand(request);
      this.#entry=freeze({request,decision,version:1,source:this.#admission.source,proof:digest([request,decision])});
    }
    if (!this.#entry) return {status:'unknown'};
    return {status:'limited',detail:this.#entry.decision.coarse,precision:'coarse',source:this.#entry.source};
  }
  save() { return copy({admission:this.#admission,entry:this.#entry}); }
  static restore(snapshot) {
    const p=new Past(snapshot.admission);
    if(snapshot.entry) {
      exact(snapshot.entry,['request','decision','version','source','proof']);
      must(snapshot.admission.basis && !snapshot.admission.locked && snapshot.entry.version===1 &&
        snapshot.entry.source===snapshot.admission.source && catalogue.some(c=>same(c,snapshot.entry.decision)) &&
        same(snapshot.entry.request,{domain:'childhood-routine',precision:'coarse',prior:['indoor','paper-available']}) &&
        snapshot.entry.proof===digest([snapshot.entry.request,snapshot.entry.decision]),'past');
      p.#entry=freeze(copy(snapshot.entry));
    }
    must(same(p.save(),snapshot),'snapshot');
    return p;
  }
}
module.exports={Conduct,Past};
