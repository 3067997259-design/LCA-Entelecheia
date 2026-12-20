/* Library fixture. Time of occurrence, time known and time recorded stay distinct. */
(function(root){
'use strict';
const C=typeof module==='object'?require('./journal.js'):root.E1Core;
const {Journal,requireThat:must,option,exact,copy,freeze}=C;
const readers=freeze(['qingxi','taozi']);
const ids=freeze(['copy-a','copy-b']);
const phases=freeze(['reach','take','offer','receive']);
const phasesText=freeze([
  '晴汐踮脚伸手，书仍在架上。','晴汐从架上取下这册书，书在她手中。',
  '晴汐把书递向桃子，此刻仍由晴汐拿着。','桃子接稳这册书，书在桃子手中。'
]);
const times=freeze(['16:02','16:03','16:04','16:05']);
function config(input){
  const secret=input.secret??'晴汐的私人便笺·蓝砂';
  exact(input,Object.hasOwn(input,'secret')?['secret']:[]);
  must(typeof secret==='string' && secret.length<=100,'secret');
  return {secret};
}
function start(cfg){
  const copies=Object.fromEntries(ids.map((id,i)=>[id,{id,edition:'春之卷',label:i?'乙册':'甲册',
    owner:'library-a',holder:null,location:'slot-'+(i+1),corner:i===0,crease:false,
    state:1,basis:'catalog-01'}]));
  return {copies,step:0,day:13,target:null,offer:null,corrections:[],
    evidence:{taozi:[],qingxi:[]},note:cfg.secret};
}
function validate(s){
  const arr=Object.values(s.copies);
  must(arr.length===2 && new Set(arr.map(c=>c.location)).size===2,'duplicate');
  for(const id of ids){
    const c=s.copies[id];
    must(c.id===id&&c.owner==='library-a','ownership');
    must(c.holder?readers.includes(c.holder)&&c.location==='hand-'+c.holder:
      ['slot-1','slot-2'].includes(c.location),'placement');
  }
  must(s.step===3?s.offer==='taozi':s.offer===null,'pending-transfer');
}
function reduce(s,cmd){
  const a=cmd.action,role=cmd.actor;
  const seq=cmd.rev+1;
  must(a&&typeof a.op==='string','operation');
  if(a.op==='swap'){
    exact(a,['op']);
    must(role==='catalog'&&s.step===0,'swap-order');
    const [x,y]=ids.map(id=>s.copies[id]);
    [x.location,y.location]=[y.location,x.location];
    [x.label,y.label]=[y.label,x.label];
    for(const c of [x,y]){c.state++;c.basis=cmd.id;}
    return {event:'catalog.change',day:13};
  }
  if(a.op==='crease'||a.op==='day100'){
    exact(a,['op']);
    must(role==='clock'&&s.step===4,'late-event');
    if(a.op==='crease'){
      must(s.day===13,'already-creased');
      s.day=64;
      const c=s.copies[s.target];c.crease=true;c.state++;c.basis=cmd.id;
    }else{must(s.day===64,'not-at-64');s.day=100;}
    return {event:a.op,day:s.day};
  }
  if(a.op==='correct'){
    exact(a,['op','step','color']);
    must(role==='editor'&&s.day===100,'not-correction');
    option(a.step,[1,2,3,4]);option(a.color,['青灰','浅棕']);
    const change={validStep:a.step,day:13,recordedDay:100,revision:seq,
      value:a.color,basis:cmd.id,id:s.target};
    s.corrections.push(change);
    return {event:'correction',...change};
  }
  exact(a,['op','item']);
  must(s.step<4&&a.op===phases[s.step]&&role===(s.step===3?'taozi':'qingxi'),'stage');
  const c=s.copies[option(a.item,ids)];
  must(!s.target||c.id===s.target,'instance');
  if(a.op==='reach')s.target=c.id;
  if(a.op==='take'||a.op==='receive'){
    if(a.op==='take')must(c.holder===null,'occupied');
    else must(s.offer===role&&c.holder==='qingxi','not-offered');
    c.holder=role;c.location='hand-'+role;c.state++;c.basis=cmd.id;s.offer=null;
  }
  if(a.op==='offer'){must(c.holder===role,'not-held');s.offer='taozi';}
  s.step++;
  const when={day:s.day,local_time:times[s.step-1],step:s.step};
  for(const actor of readers){
    s.evidence[actor].push({...when,event:'visit-02',item:c.id,mode:'seen',action:a.op,holder:c.holder});
  }
  return {event:'visit-02',...when,item:c.id,holder:c.holder,location:c.location};
}
const rules=freeze({kind:'library',config,start,validate,reduce});
const open=(config={},branch='trial',persist=null)=>new Journal(rules,config,branch,persist);
const restore=(file,persist=null)=>Journal.load(rules,file,persist);
function step(j,index,item='copy-a'){
  option(index,[1,2,3,4]);
  return j.do(index===4?'taozi':'qingxi',{op:phases[index-1],item},'visit-'+index);
}
function visit(j=open()){
  for(let i=1;i<=4;i++)step(j,i);
  return j;
}
function identity(j,a,b){
  const resolve=x=>x&&C.same(x.scope,j.scope)&&ids.includes(x.id);
  if(!resolve(a)||!resolve(b))return 'unknown';
  return a.id===b.id?'same':'different';
}
// Deliberate query-state distinctions. A failed lookup has no write path.
function lookup(j,slot,{at=j.head,indexed=j.head,sources=[]}={}){
  const s=j.state(at);
  must(typeof slot==='string'&&Number.isSafeInteger(indexed)&&indexed>=0&&indexed<=j.head,'lookup');
  if(indexed<at)return {status:'unavailable',reason:'index-behind'};
  if(!['slot-1','slot-2'].includes(slot))return {status:'unknown'};
  must(Array.isArray(sources)&&sources.every(id=>ids.includes(id)),'sources');
  const values=Object.values(s.copies).filter(o=>o.location===slot).map(o=>o.id);
  if(sources.some(x=>!values.includes(x)))return {status:'conflict',reason:'incompatible-evidence'};
  return values.length?{status:'confirmed',id:values[0],basis:s.copies[values[0]].basis}:
    {status:'absent',basis:'cleared-'+slot,asOf:at};
}
function personal(j,who,at=j.head){
  option(who,readers);
  const s=j.state(at);
  return freeze({who,seen:copy(s.evidence[who]),
    ...(who==='qingxi'&&s.note?{privateNote:s.note}:{})});
}
// Return a historical cut. Corrections concern this depiction at this step, not present ownership.
function cut(j,at,known=at){
  must(known>=at,'future-state');
  const state=j.state(at),now=j.state(known);
  must(state.target&&state.day===13,'not-visit');
  const changes=now.corrections.filter(x=>x.validStep===state.step&&x.id===state.target);
  const edit=changes.at(-1);
  return freeze({copy:state.copies[state.target],step:state.step,sceneRev:1+changes.length,
    color:edit?{status:'confirmed',value:edit.value,basis:edit.basis}:{status:'unknown'},
    effectiveRevision:at,recordRevision:edit?.revision??at});
}
// Whitelist only. The application never serializes a whole person's view into a drawing request.
function packet(j,at,who,known=at) {
  const pov=option(who,[...readers,'public']);
  const {copy:c,step:k,sceneRev,color,effectiveRevision,recordRevision}=cut(j,at,known);
  const witness=pov==='public'?null:personal(j,pov,at).seen.find(e=>e.step===k&&e.item===c.id);
  if(pov!=='public')must(witness,'no-witness');
  const inShot=readers.filter(r=>r!==pov);
  const token=[j.scope.world,j.scope.branch,'visit-02',k,c.id,c.state,recordRevision,sceneRev,pov].join('/');
  const fact=(property,value,basis=c.basis)=>({subject:c.id,property,value,basis,status:'confirmed'});
  const facts=[fact('location',c.location),fact('owner',c.owner,'catalog-01'),
    fact('held_by',c.holder),fact('folded_corner',c.corner,'catalog-01'),fact('crease',c.crease),
    {subject:c.id,property:'cover_color',...color}];
  const forbid=k===1?['手中出现同一册']:['架上复制同一册'];
  if(k===3)forbid.push('桃子已接稳');
  const snap={
    format:'visual-snapshot-draft/0',snapshot_id:token,scope:copy(j.scope),
    moment:{event:'visit-02',step:k,day:13,local_time:times[k-1],history_revision:recordRevision,effectiveRevision},
    scene:{id:'aisle-handoff',revision:sceneRev,place:'library-a'},
    view:witness?{mode:'first_person',observer:pov,intent:'event'}:{mode:'third_person',intent:'event'},
    request:phasesText[k-1],
    entities:[...readers.map(id=>({id,kind:'person',state:1,visible:id!==pov})),
      {id:'library-a',kind:'place',state:1},{id:c.id,kind:'book_copy',state:c.state}],
    facts,shot:{must_show:[...inShot,c.id],must_not_show:forbid,artistic_freedom:color.status==='unknown'?['临时封面配色']:[]},
    distribution:'local_only'
  };
  // All five surfaces are derived exclusively from public fields. No reference URLs or private assets.
  const bundle=freeze({snapshot:snap,prompt:snap.request,references:[...inShot,c.id],
    review:{required:[...snap.shot.must_show],forbidden:[...forbid],holder:c.holder,step:k},
    exportPreview:{text:snap.request,camera:snap.view,visible:[...inShot,c.id],enabled:false}});
  seal.add(bundle);
  return bundle;
}
// Local placeholders only. No provider transport and no callback into the journal.
const seal=new WeakSet();
class Desk{
  #orders=new Map();
  #current=new Map();
  #audit=[];
  submit(id,bundle){
    C.token(id);
    must(seal.has(bundle),'unverified-packet');
    const snap=bundle.snapshot,old=this.#orders.get(id);
    if(old){must(C.same(old.bundle,bundle),'intent-conflict');return id;}
    const slot=[snap.scope.world,snap.scope.branch,snap.scene.id,snap.moment.step,snap.view.observer||'public'].join('/');
    this.#orders.set(id,{slot,bundle,status:'pending'});
    this.#current.set(slot,id);
    this.#audit.push({op:'submit',id,bundle});
    return id;
  }
  finish(id,source){
    const order=this.#orders.get(id);
    must(order&&order.bundle.snapshot.snapshot_id===source,'wrong-order');
    if(order.status!=='pending')return order.status;
    order.status=this.#current.get(order.slot)===id?'candidate':'archived';
    this.#audit.push({op:'finish',id,source});
    return order.status;
  }
  read(id){must(this.#orders.has(id),'no-order');return copy(this.#orders.get(id));}
  save(){return copy(this.#audit);}
  static load(rows){
    must(Array.isArray(rows)&&rows.length<=256,'order-format');
    const d=new Desk();
    for(const row of rows){
      if(row.op==='submit'){
        exact(row,['op','id','bundle']);
        // Resuming an existing receipt never authorizes new work or rebuilds it from today's state.
        const bundle=freeze(copy(row.bundle));
        must(bundle.snapshot.distribution==='local_only'&&bundle.exportPreview.enabled===false,'local-only');
        seal.add(bundle);
        d.submit(row.id,bundle);
      }else{exact(row,['op','id','source']);must(row.op==='finish','order-op');d.finish(row.id,row.source);}
    }
    must(C.same(d.save(),rows),'order-history');
    return d;
  }
}
const api=Object.freeze({open,restore,step,visit,identity,lookup,personal,cut,packet,Desk,readers,ids,phases});
if(typeof module==='object')module.exports=api;else root.E1Library=api;
})(globalThis);
