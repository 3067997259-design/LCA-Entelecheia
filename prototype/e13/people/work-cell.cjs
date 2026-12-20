'use strict';
// Test-only main process substitute. An actor can propose submitting a task
// or handing back a verified result. No actor can report a worker outcome,
// change the bound addressee or recover authority from a saved receipt.
const { freeze,copy,must,same,digest,exact,token }=require('./foundation.cjs');
const { localCall }=require('./local-call.cjs');
const { randomUUID }=require('node:crypto');
// Synthetic host only. A pending save is compared to an independent in-memory
// anchor and consumed on takeover. No grant is serialized. A destroyed process
// without an anchor cannot authenticate a checkpoint and fails closed.
const anchors=new Map();

const assignment=freeze({id:'job-a',version:1,pages:['p1','p2'],purpose:'two-page-count'});
const access=freeze({source:'owner',route:'direct',trustee:'t',recipient:'writer',revision:1});
function materials(variant) {
  must(['a','b'].includes(variant),'fixture');
  return freeze([
    {ref:'p1',title:'SYNTH-FIRST-'+variant,text:'SYNTH-A-'+variant,stock:variant==='a'?3:7},
    {ref:'p2',title:'SYNTH-SECOND-'+variant,text:'SYNTH-B-'+variant,stock:2}
  ]);
}
const fresh=()=>({state:'none',receipt:'none',calls:0,transmissions:0,product:null});
const terminal=['succeeded','failed','unknown'];
function reduce(s,e) {
  exact(e,['event','result']);
  const next=copy(s);
  if(e.event==='accept') {
    must(s.state==='none' && e.result===null,'accept');
    next.state='accepted';
  } else if(e.event==='start') {
    must(s.state==='accepted' && e.result===null,'start');
    next.state='running';
    next.calls++;
  } else if(e.event==='finish') {
    must(s.state==='running','finish');
    exact(e.result,['status','product']);
    must(terminal.includes(e.result.status),'outcome');
    must(e.result.status==='succeeded'?
      typeof e.result.product==='string' && /^[0-9a-f]{64}$/.test(e.result.product):e.result.product===null,'product');
    next.state=e.result.status;
    next.product=e.result.product;
  } else if(e.event==='send') {
    must(s.state==='succeeded' && s.product && s.receipt==='none' && e.result===null,'delivery');
    next.receipt='accepted';
    next.transmissions++;
  } else if(e.event==='proof') {
    must(['accepted','unknown'].includes(s.receipt) && ['confirmed','failed','unknown'].includes(e.result) &&
      e.result!==s.receipt,'proof');
    next.receipt=e.result;
  } else throw Error('event');
  return freeze(next);
}
const simulate=payload=>({sum:payload.pages.reduce((total,page)=>total+page.stock,0),
  refs:payload.pages.map(p=>p.ref)});

class WorkCell {
  #epoch=1;
  #instance=randomUUID();
  #lease={active:true};
  #authorized=false;
  #materials;
  #state=freeze(fresh());
  #journal=[];
  constructor({grant=null,variant='a'}={}) {
    // grant is the trusted harness setup, never parsed from an actor request.
    this.#authorized=same(access,grant);
    this.#materials=materials(variant);
  }
  #record(event,result=null) {
    must(this.#lease.active,'generation');
    const row=freeze(copy({event,result}));
    const state=reduce(this.#state,row);
    anchors.delete(this.#instance);
    this.#journal.push(row);
    this.#state=state;
  }
  #live(actor,epoch) {return this.#lease.active && this.#authorized && actor==='t' && epoch===this.#epoch;}
  #status() {
    const {state,receipt}=this.#state;
    return {state:!this.#lease.active && state==='running'?'unknown':state,receipt,delivered:receipt==='confirmed'};
  }
  // The host binds a single operation and user. Only this closure is handed to
  // the corresponding synthetic session; untrusted JSON cannot create it.
  bind(actor) {
    const epoch=this.#epoch;
    const call=fn=>proposal=>{
      if(!this.#live(actor,epoch)) return {error:'denied'};
      try { return fn(copy(proposal)); } catch { return {error:'invalid'}; }
    };
    return freeze({
      context:()=>this.#live(actor,epoch)?{job:assignment.id,revision:assignment.version,tools:['submit','deliver']}:{tools:[]},
      submit:call(proposal=>{
        exact(proposal,['id','version','pages','purpose']);
        if(!same(proposal,assignment)) return {error:'scope'};
        if(this.#state.state==='none') this.#record('accept');
        return this.#status();
      }),
      deliver:call(proposal=>{
        exact(proposal,['id','recipient']);
        if(proposal.id!==assignment.id || proposal.recipient!==access.recipient) return {error:'scope'};
        if(this.#state.state!=='succeeded' || !this.#state.product) return {error:'no-result'};
        if(this.#state.receipt==='none') this.#record('send');
        return this.#status();
      })
    });
  }
  revoke() {
    must(this.#lease.active,'generation');
    anchors.delete(this.#instance);
    this.#authorized=false;
    this.#epoch++;
  }
  // No real worker or external I/O. The synthetic peer has its own isolated
  // request and receives neither the outing nor the resident's private messages.
  async execute({outcome='succeeded',inspect}={}) {
    if(!this.#live('t',this.#epoch)) return {error:'denied'};
    if(this.#state.state!=='accepted') return this.#status();
    must(terminal.includes(outcome),'mock-case');
    const epoch=this.#epoch;
    this.#record('start');
    const body={task:assignment.purpose,pages:this.#materials,tools:['local-count']};
    let result={status:'unknown',product:null};
    try {
      const reply=JSON.parse(await localCall(body,p=>{
        if(outcome==='unknown') throw Error('restricted-peer-output');
        return outcome==='failed'?{error:'mock-failure'}:simulate(p);
      },{inspect}));
      if (this.#live('t',epoch)) {
        if (reply.error==='mock-failure') result={status:'failed',product:null};
        else if (same(reply,simulate(body))) result={status:'succeeded',product:digest(reply)};
      }
    } catch { /* already uncertain: never repeat this execution */ }
    if(!this.#lease.active) return {error:'denied'};
    this.#record('finish',result);
    return this.#live('t',epoch)?this.#status():{error:'denied'};
  }
  receiptRef() {
    must(this.#lease.active,'generation');
    must(this.#state.transmissions===1 && this.#state.product,'proof');
    return digest([this.#instance,assignment.id,assignment.version,access.recipient,this.#state.product]);
  }
  prove(evidence) {
    // The host keeps one dispatch reference through unknown and restore.
    // Actor closures can neither mint the reference nor submit a receipt.
    const expected=this.receiptRef();
    exact(evidence,['id','recipient','channel','status','binding']);
    must(evidence.binding===expected && evidence.id===assignment.id && evidence.recipient===access.recipient &&
      evidence.channel==='bound-result' && ['confirmed','failed','unknown'].includes(evidence.status),'receipt');
    if(this.#state.receipt!==evidence.status) this.#record('proof',evidence.status);
    return this.#status();
  }
  inspect() {
    return {...this.#status(),calls:this.#state.calls,transmissions:this.#state.transmissions,
      ownerResult:this.#state.receipt==='confirmed'?'received':'none'};
  }
  snapshot() {
    must(this.#lease.active,'generation');
    const body=copy({version:'work-state/2',id:assignment.id,instance:this.#instance,epoch:this.#epoch,events:this.#journal});
    anchors.set(this.#instance,{lease:this.#lease,integrity:digest(body)});
    return body;
  }
  static restore(s) {
    exact(s,['version','id','instance','epoch','events']);
    must(s.version==='work-state/2' && token(s.id) && s.id===assignment.id &&
      Number.isSafeInteger(s.epoch) && s.epoch>=1 && Array.isArray(s.events) && s.events.length<=8,'snapshot');
    const anchor=anchors.get(s.instance);
    must(anchor?.lease.active && anchor.integrity===digest(s),'checkpoint');
    const result=new WorkCell();
    for (const row of s.events) {
      exact(row,['event','result']);
      result.#record(row.event,row.result);
    }
    result.#epoch=s.epoch+1;
    // Loading a result cannot mint a fresh approval or run an interrupted job.
    if(result.#state.state==='running') result.#record('finish',{status:'unknown',product:null});
    result.#instance=s.instance;
    anchor.lease.active=false;
    anchors.delete(s.instance);
    return result;
  }
}
module.exports={WorkCell,assignment,access};
