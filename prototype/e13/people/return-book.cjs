'use strict';
// Isolated entrusted return of a third, library-owned copy. This is a single
// domain of fictional action. It exposes no real work capability.
const { Mail }=require('./mail.cjs');
const { copy,freeze,same,exact,must,token,natural }=require('./foundation.cjs');
const { input,through }=require('./fixture.cjs');
const { localCall }=require('./local-call.cjs');

function deliveryOptions(options) {
  must(options && Object.getPrototypeOf(options)===Object.prototype &&
    Object.keys(options).every(k=>['read','inspect'].includes(k)),'options');
  const read=Object.hasOwn(options,'read')?options.read:true;
  must(typeof read==='boolean' && (options.inspect===undefined || typeof options.inspect==='function'),'proof');
  return {read,inspect:options.inspect};
}
class Outing {
  #mail;
  #status;
  #receipts=new Map();
  #expressing=false;
  constructor() {
    this.#mail=new Mail({book:'synthetic-outing',branch:'trial'});
    this.#mail.meet('q','t','prior-meeting');
    input(this.#mail,'q','t','friend-note','note');
    this.#status=freeze({version:1,outing:'continuing',item:'copy-l',owner:'library',holder:'t',
      borrower:'t',request:'none',assent:'none',offer:false,returned:false,
      locations:{t:'crossing',q:'shop'}});
  }
  view(who) {
    must(['t','q'].includes(who),'participant');
    const other=who==='t'?'q':'t';
    const current=this.#mail.focus(who,other);
    return freeze({actor:who,where:this.#status.locations[who],contact:other,
      ...(who==='t'?{outing:this.#status.outing}:{availability:'busy'}),
      incoming:current?.current || null, tools:[]});
  }
  physical() { return copy(this.#status); }
  review() { return copy({state:this.#status,attempts:[...this.#receipts.values()]}); }
  async #express(who,act,inspect) {
    const other=who==='t'?'q':'t';
    const source=this.#mail.focus(who,other);
    must(source && source.options.includes(act),'basis');
    must(!this.#expressing,'busy');
    this.#expressing=true;
    let raw;
    try {
      raw=await localCall({...this.view(who),task:'communication',options:source.options},
        ()=>({act}),{inspect});
    } finally {
      this.#expressing=false;
    }
    const reply=JSON.parse(raw);
    exact(reply,['act']);
    must(source.options.includes(reply.act),'speech');
    return {other,source:source.id,act:reply.act};
  }
  async ask(options={}) {
    const {read,inspect}=deliveryOptions(options);
    must(this.#status.request==='none','request');
    const x=await this.#express('t','request',inspect);
    must(this.#status.request==='none','stale');
    input(this.#mail,'t',x.other,'entrust',x.act,{reply:x.source,stage:read?'ack':'delivered'});
    this.#status=freeze({...this.#status,request:read?'read':'delivered'});
  }
  async reply(act,options={}) {
    const {read,inspect}=deliveryOptions(options);
    must(this.#status.assent==='none' && ['willing','decline'].includes(act),'response');
    const x=await this.#express('q',act,inspect);
    must(this.#status.assent==='none','stale');
    const address=input(this.#mail,'q',x.other,'response',x.act,{reply:x.source,stage:'sent'});
    if(read) through(this.#mail,address);
    this.#status=freeze({...this.#status,assent:read?act:'unconfirmed'});
  }
  apply(cmd) {
    exact(cmd,['id','actor','action','version','item']);
    must(token(cmd.id) && cmd.item==='copy-l' && natural(cmd.version),'scope');
    const participants={meet:'host',offer:'t',receive:'q',arrive:'q',return:'q'};
    must(typeof cmd.action==='string' && Object.hasOwn(participants,cmd.action) &&
      participants[cmd.action]===cmd.actor,'authority');
    const old=this.#receipts.get(cmd.id);
    if(old) {
      must(same(old.cmd,cmd),'id-conflict');
      return old.result;
    }
    const draft=copy(this.#status);
    must(cmd.version===draft.version,'stale');
    const together=draft.locations.t===draft.locations.q;
    let reason;
    if(draft.returned) reason='closed';
    else if(cmd.action==='meet') {
      if(together || draft.holder!=='t') reason='in-progress';
      else draft.locations.q=draft.locations.t;
    } else if(cmd.action==='offer') {
      const willing=this.#mail.focus('t','q')?.current.act==='willing';
      if(!willing || draft.holder!=='t' || draft.assent!=='willing') reason='no-assent';
      else if(!together) reason='apart';
      else if(draft.offer) reason='in-progress';
      else draft.offer=true;
    } else if(cmd.action==='receive') {
      if(!draft.offer || draft.holder!=='t' || !together) reason='no-offer';
      else {draft.holder='q';draft.offer=false;}
    } else if(cmd.action==='arrive') {
      if(draft.holder!=='q') reason='not-held';
      else if(draft.locations.q==='library') reason='in-progress';
      else draft.locations.q='library';
    } else {
      if(draft.holder!=='q') reason='not-held';
      else if(draft.locations.q!=='library') reason='not-arrived';
      else {draft.holder='library';draft.returned=true;}
    }
    if(!reason) {
      draft.version++;
      this.#status=freeze(draft);
    }
    const result=freeze({status:reason?'blocked':'committed',reason:reason || cmd.action,
      version:this.#status.version,holder:this.#status.holder});
    this.#receipts.set(cmd.id,freeze({cmd:copy(cmd),result}));
    return result;
  }
}
module.exports={Outing};
