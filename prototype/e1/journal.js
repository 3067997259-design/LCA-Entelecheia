/* E1.1 | One append-only, single-writer history. The host binds scope, actor and revision. */
(function(root){
'use strict';
const version='E1.1';
function requireThat(value,code){ if(!value)throw new Error(code); }
function exact(value,keys){
  requireThat(value && Object.getPrototypeOf(value)===Object.prototype &&
    Object.keys(value).length===keys.length && keys.every(k=>Object.hasOwn(value,k)),'shape');
}
function copy(v){return structuredClone(v);}
function freeze(v){
  if(v && typeof v==='object' && !Object.isFrozen(v)){
    for(const child of Object.values(v))freeze(child);
    Object.freeze(v);
  }
  return v;
}
function same(a,b){
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length && keys.every(k=>Object.hasOwn(b,k)&&same(a[k],b[k]));
}
function option(value,options){requireThat(options.includes(value),'option');return value;}
function token(s){requireThat(typeof s==='string'&&/^[a-z0-9][a-z0-9_-]{0,47}$/i.test(s),'id');return s;}
function scoped(kind,branch){return {world:'synthetic-'+kind,branch:token(branch)};}
class Journal {
  #rules; #states; #entries=[]; #receipts=new Map(); #scope; #config; #store;
  constructor(rules,config={},branch='trial',persist=null) {
    this.#rules=rules;
    this.#scope=freeze(scoped(rules.kind,branch));
    this.#config=freeze(rules.config(copy(config)));
    const initial=rules.start(this.#config);
    rules.validate(initial);
    this.#states=[freeze(initial)];
    this.#store=persist;
  }
  get scope(){return this.#scope;}
  get head(){return this.#entries.length;}
  state(rev=this.head){
    requireThat(Number.isSafeInteger(rev)&&rev>=0&&rev<=this.head,'revision');
    return this.#states[rev];
  }
  entries(){return this.#entries.slice();}
  bind(actor,action,id='step-'+(this.head+1)){
    return freeze({scope:this.scope,rev:this.head,id:token(id),actor,action:copy(action)});
  }
  dispatch(message){
    const cmd=copy(message);
    exact(cmd,['id','scope','actor','rev','action']);
    requireThat(same(cmd.scope,this.scope),'scope');
    const old=this.#receipts.get(token(cmd.id));
    if(old){
      requireThat(same(cmd,old.cmd),'id-conflict');
      return old;
    }
    requireThat(cmd.rev===this.head,'stale');
    requireThat(this.head<128,'history-limit');
    const draft=copy(this.state());
    const effect=this.#rules.reduce(draft,freeze(cmd),this.#config);
    this.#rules.validate(draft);
    const row=freeze({seq:this.head+1,cmd,effect});
    // A failed synchronous commit publishes neither half. No model/network call here.
    if(this.#store)this.#store(row,freeze(draft),this.#config);
    this.#entries.push(row);
    this.#states.push(freeze(draft));
    this.#receipts.set(cmd.id,row);
    return row;
  }
  do(actor,action,id){return this.dispatch(this.bind(actor,action,id));}
  save(){
    return copy({version,scope:this.scope,config:this.#config,entries:this.#entries});
  }
  static load(rules,file,persist=null){
    exact(file,['version','scope','config','entries']);
    requireThat(file.version===version && Array.isArray(file.entries) && file.entries.length<=128,'save-format');
    const result=new Journal(rules,file.config,file.scope.branch);
    requireThat(same(file.scope,result.scope)&&same(result.#config,file.config),'save-scope');
    for(const row of file.entries) {
      requireThat(row.seq===result.head+1 && same(result.dispatch(row.cmd),row),'receipt-mismatch');
    }
    result.#store=persist;
    return result;
  }
}
const api=Object.freeze({Journal,requireThat,exact,copy,freeze,same,option,token,version});
if(typeof module==='object')module.exports=api;else root.E1Core=api;
})(globalThis);
