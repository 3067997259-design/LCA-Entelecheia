'use strict';
const S=require('./shop.js'),B=require('./blind.js'),P=require('./providers.cjs');
const {check}=P;
const {project,withHistory,remember}=require('./resident.cjs');
const {rejection}=require('./rejection.cjs');
const seed=17;
function limit(n,lo,hi){check(Number.isSafeInteger(n)&&n>=lo&&n<=hi);return n;}
function profile(x){
  check(x&&Object.getPrototypeOf(x)===Object.prototype);
  const cap=limit(x.cap,1,32);
  const basis=x.basis===undefined?'original':x.basis;
  const arm=x.arm===undefined?'A':x.arm;
  check(['original','physical'].includes(basis)&&['A','B'].includes(arm));
  const timeoutSeconds=limit(x.timeoutSeconds===undefined?90:x.timeoutSeconds,10,600);
  const experiment={cap,basis,arm,timeoutSeconds};
  if(x.mode==='local')return {mode:'local',...experiment,model:'离线策略',target:'',local:true,tokens:0};
  const address=P.route(x),{model}=x;
  const official=new URL(address.target).hostname==='api.openai.com';
  const mode=x.mode==='chat'&&official?'chat-completion':x.mode;
  const effort=x.effort??'default';
  check(effort==='default'||(['responses','gemini','chat-completion'].includes(mode)&&['low','medium','high'].includes(effort)));
  return {mode,model,...experiment,effort,generationField:P.generationField(mode),tokens:limit(x.tokens,64,32768),...address};
}
function fresh(){return B.turn(S.open(),seed).input;}
class Trial{
  constructor(x,send=P.exchange){
    this.c=Object.freeze(profile(x));this.memory=[];
    this.j=S.open();this.send=send;
    this.index=0;this.requests=0;this.end='';this.busy=false;
    this.same=0;this.last='';
  }
  prompt(turn){
    const v=project(turn.input,this.c.basis);
    return this.c.arm==='B'?withHistory(v,this.memory):v;
  }
  state(){
    const s=this.j.state();
    const v=S.view(this.j);
    return {index:this.index,requests:this.requests,end:this.end,scene:v,clock:s.time,work:s.shopWork,
      held:s.grants.length,wet:[s.items.i1.wet,s.items.i2.wet],
      next:this.end?null:this.prompt(B.turn(this.j,seed))};
  }
  async step(index,key,signal){
    check(!this.end&&!this.busy&&index===this.index&&index<this.c.cap,'stale');
    const simulated=this.c.mode==='local';
    if(!simulated)P.checkKey(this.c,key);
    const turn=B.turn(this.j,seed),input=this.prompt(turn);
    this.busy=true;this.index++;
    const t=performance.now(),rev=this.j.head;
    const row={round:this.index,usage:null,proposal:null,events:[],ms:0};
    try{
      let action;
      if(simulated)action=S.suggest(input);
      else{
        this.requests++;
        const result=await this.send(this.c,input,key,signal,this.c.timeoutSeconds*1000);
        if(signal?.aborted)throw Error('cancelled');
        row.usage=P.usage(result);
        row.diagnostic=P.diagnostic(this.c.mode,result);
        action=P.readAction(this.c.mode,result);
      }
      if(signal?.aborted)throw Error('cancelled');
      // Never log arbitrary returned text, tool calls, hidden thinking or provider errors.
      const invalid=rejection(action,input);
      if(invalid){row.rejected=invalid;throw Error('invalid');}
      row.proposal=action;
      let result;
      try{result=turn.submit(action);}catch{
        row.rejected={reason:'decision-gate',fragment:action};row.proposal=null;throw Error('invalid');
      }
      if(this.j.state().pending)S.next(this.j);
      row.events=this.j.entries().slice(rev).map(r=>({seq:r.seq,action:r.cmd.action,...r.effect}));
      if(this.c.arm==='B'&&!this.j.state().ended){
        const after=project(B.turn(this.j,seed).input,this.c.basis);
        this.memory.push(remember(this.index,action,row.events,input,after));
      }
      const signature=JSON.stringify([action.op,action.item,action.on,action.ids,result.effect.reason]);
      this.same=signature===this.last?this.same+1:1;this.last=signature;
      if(this.j.state().ended)this.end='stopped';
      else if(this.same>=3&&action.op!=='wait')this.end='repeated';
      else if(this.index>=this.c.cap)this.end='limit';
    }catch(e){
      if(e instanceof P.FormatFailure)row.rejected={reason:e.reason};
      if(e instanceof P.HttpFailure)row.diagnostic=e.diagnostic;
      this.end=/^(network|cancelled|timeout|http-[1-5]\d\d|large|response|incomplete|format|invalid)$/.test(e.message)?e.message:'unknown';
    }finally{
      this.busy=false;
      row.ms=Math.round(performance.now()-t);
    }
    return {state:this.state(),row};
  }
}
module.exports={Trial,profile,fresh,seed};
