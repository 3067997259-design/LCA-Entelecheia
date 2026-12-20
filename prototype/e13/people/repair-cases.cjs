'use strict';
// Synthetic adverse cases. This very file can also run next to the old sources.
// Only fixed labels, counts and comparisons leave the probe (no private lines).
const { Study }=require('./study.cjs');
const { Conduct }=require('./person.cjs');
const { Days,command }=require('./seasons.cjs');
const { depart,stimuli }=require('./day-fixture.cjs');
const { turn,say,physical,input,through,start }=require('./fixture.cjs');
const { WorkCell,assignment,access }=require('./work-cell.cjs');
const { Outing }=require('./return-book.cjs');
const { same }=require('./foundation.cjs');

const send={id:assignment.id,recipient:access.recipient};
async function delivered(variant) {
  const cell=new WorkCell({grant:access,variant});
  const t=cell.bind('t');
  t.submit(assignment);
  await cell.execute();
  t.deliver(send);
  return cell;
}
function proof(cell,status='confirmed') {
  const evidence={...send,channel:'bound-result',status};
  // Historical driver had no per-dispatch reference.
  if(cell.receiptRef) evidence.binding=cell.receiptRef();
  return evidence;
}
function blocked(fn) {
  try {fn();return false;} catch {return true;}
}
const steps=[['meet','host'],['offer','t'],['receive','q'],['arrive','q'],['return','q']];
const step=(s,action,actor,id='do-'+action)=>s.apply({action,actor,id,version:s.physical().version,item:'copy-l'});
const finish=s=>steps.map(([action,actor])=>step(s,action,actor));
const privateTurn=(s,peer='t')=>s.begin({peer,wake:'private'});
async function checks() {
  const rows=[];
  const scenario=(id,stimulus,expected,actual)=>rows.push({id,stimulus,expected,actual,pass:same(expected,actual)});
  {
    const s=new Study(), c=new Conduct();
    await turn(s,physical({op:'ask',ids:['obj-2']}));
    c.observe(1,s.snapshot());
    await turn(s,physical({op:'inspect',item:'obj-2'}));
    c.observe(2,s.snapshot());
    const {independent,status}=c.summary();
    scenario('same-ask','ask, observe, inspect, observe',{independent:1,status:'insufficient'},{independent,status});
  }
  {
    const {origin}=await depart('returned','11',{appointment:true});
    const s=Study.restore(origin);
    for(const act of ['accept','promise']) {
      const row=s.mail.history().find(e=>e.kind==='draft' && e.data.act===act);
      s.mail.prove(row.address,'withdrawn',2);
    }
    const d=new Days(s.snapshot());
    const due=d.next;
    d.advance(1);
    const {reply,appointments}=d.review();
    scenario('withdrawn-promises','withdraw both before day clock',
      {known:0,active:0,due:10,reply:'none',appointments:'none'},
      {known:s.mail.commitments('q','t').length,active:s.mail.truth().length,due,reply,appointments});
  }
  {
    const s=new Study({contact:true,arm:'11'});
    const len=s.mail.length;
    const denied=blocked(()=>input(s.mail,'t','q','future','shell',{time:5}));
    scenario('future','interval 0, incoming at 5',{denied:true,added:0,visible:false},
      {denied,added:s.mail.length-len,visible:!!s.mail.focus('q','t')});
  }
  {
    const s=new Study({contact:true,arm:'01'});
    input(s.mail,'t','q','question','shell');
    const a=input(s.mail,'q','t','answer','blue',{reply:'question',stage:'read'});
    const before=s.begin({peer:'t'}).input;
    const denied=blocked(()=>s.mail.prove(a,'ack',7));
    scenario('clock-ack','interval 0, read receipt at 7',{denied:true,identical:true},
      {denied,identical:same(before,s.begin({peer:'t'}).input)});
  }
  {
    const s=new Study({contact:true,writer:true,arm:'11'});
    input(s.mail,'w','q','other-party','invite');
    const reply=(await turn(s,say('promise'),'w')).address;
    through(s.mail,reply,'ack',0);
    input(s.mail,'t','q','invitation','invite');
    const seen=privateTurn(s);
    s.mail.prove(reply,'withdrawn',0);
    const now=privateTurn(s);
    const denied=blocked(()=>seen.submit(JSON.stringify({kind:'pause'})));
    scenario('expired-obligation','w obligation withdrawn during t decision',
      {before:1,after:0,denied:true,choices:1},{before:seen.input.now.obligations.length,
        after:now.input.now.obligations.length,denied,choices:s.count});
  }
  {
    const run=async extra=>{
      const s=new Study({writer:true,contact:true,arm:'11'});
      s.mail.meet('w','t','prior');
      if(extra) input(s.mail,'w','t','reply-1','suggest');
      input(s.mail,'t','q','request','invite');
      const wire=[];
      const r=await s.run(a=>a.task==='M5'?{line:'line-1'}:say('later'),
        {peer:'t',wake:'private',inspect:raw=>wire.push(raw)});
      return {outcome:r.effect?.status || r.error,count:s.count,wire};
    };
    const a=await run(false),b=await run(true);
    scenario('hidden-collision','w→t uses q→t local reply number',
      {wireEqual:true,base:'draft',variant:'draft',count:1},
      {wireEqual:same(a.wire,b.wire),base:a.outcome,variant:b.outcome,count:b.count});
  }
  {
    const s=await start({arm:'11'});
    s.retireAction(10);
    const fresh=Study.restore(s.snapshot()).begin().input;
    scenario('retired-action','retire last physical receipt and reopen',
      {inRecent:false,inMemory:false},{inRecent:!!fresh.experience.recent,inMemory:fresh.actionMemory.some(x=>x.round===10)});
  }
  {
    const old=new Study({contact:true,arm:'11'});
    const stale=input(old.mail,'t','q','offer','invite',{stage:'delivered'});
    const next=Study.restore(old.snapshot());
    const denied=blocked(()=>next.mail.prove(stale,'read',0));
    scenario('load-epoch','submit prior instance address to reloaded mail',
      {denied:true,visible:false},{denied,visible:!!next.mail.focus('q','t')});
  }
  {
    const s=new Study({contact:true});
    s.mail.meet('w','t','other-pair');
    const before=s.begin().input;
    let sent=0;
    for(let i=1;i<=683;i++) {
      if(blocked(()=>input(s.mail,'w','t','hidden-'+i,'suggest'))) break;
      sent++;
    }
    let equivalent=false;
    try {equivalent=same(Study.restore(s.snapshot()).begin().input,before);} catch {}
    const accepted=sent;
    const invitation=blocked(()=>input(s.mail,'t','q','new-invite','invite'));
    scenario('hidden-load','683 attempted w→t messages, save, reload, t→q still accepted',
      {sameView:true,equivalent:true,isolated:true,bounded:true},
      {sameView:same(s.begin().input,before),equivalent,isolated:!invitation,bounded:accepted>0 && accepted<683});
  }
  {
    const a=await delivered('a'), b=await delivered('b');
    const product=cell=>cell.snapshot().events.find(x=>x.event==='finish').result.product;
    const receipt=proof(a);
    const accepted=a.prove(receipt).delivered;
    const denied=blocked(()=>b.prove(receipt));
    scenario('work-proof','same job, different materials, replay a receipt to b',
      {different:true,accepted:true,denied:true,receivedB:false},
      {different:product(a)!==product(b),accepted,denied,receivedB:b.inspect().delivered});
  }
  {
    const cell=await delivered('a');
    cell.prove(proof(cell,'unknown'));
    const saved=cell.snapshot();
    saved.events.at(-1).result='confirmed';
    const denied=blocked(()=>WorkCell.restore(saved));
    scenario('altered-proof','unknown changed to confirmed in checkpoint',{denied:true},{denied});
  }
  {
    const prior=new WorkCell({grant:access});
    const client=prior.bind('t');
    client.submit(assignment);
    const fresh=WorkCell.restore(prior.snapshot());
    const loaded=(await fresh.execute()).error==='denied';
    const old=(await prior.execute()).error==='denied';
    const delivery=client.deliver(send).error==='denied';
    scenario('prior-lease','restore and try both old and new instances',
      {loaded:true,old:true,delivery:true,calls:0},{loaded,old,delivery,calls:prior.inspect().calls});
  }
  {
    const s=new Outing();
    let denied=false;
    try {
      await s.ask({read:'false'});
      await s.reply('willing',{read:'false'});
      finish(s);
    } catch {denied=true;}
    scenario('invalid-read','non-boolean read evidence on request and answer',
      {denied:true,holder:'t',returned:false},{denied,holder:s.physical().holder,returned:s.physical().returned});
  }
  {
    const s=new Outing();
    await s.ask();
    await s.reply('willing');
    finish(s);
    const before=s.physical();
    const follow=step(s,'meet','host','do-again');
    scenario('resurrected-position','second meet after return',
      {status:'blocked',unchanged:true},{status:follow.status,unchanged:same(before,s.physical())});
  }
  const {origin}=await depart('returned');
  {
    const d=new Days(origin);
    d.advance(1,[...stimuli('answered',{dueReturn:false}),command('return',1,'early','q')]);
    const loaded=Days.load(d.save());
    const next=loaded.next,level=loaded.level;
    loaded.advance(10);
    const day10=loaded.review().history.filter(x=>x.command.day===10).length;
    scenario('early-return','day 1 return, day 10 revisit',
      {next:null,level:'P1',day10:0},{next,level,day10});
  }
  for(const state of ['unread','unknown']) {
    const d=new Days(origin);
    d.advance(1,stimuli(state,{dueReturn:false}));
    const before=d.review().reply;
    const extra=state==='unknown'?[command('delivered',2,'delivery','host')]:[];
    d.advance(2,[...extra,command('read',2,'read','host'),command('ack',2,'ack','host')]);
    const loaded=Days.load(d.save());
    const atDeadline=loaded.review().history.find(x=>x.command.kind==='deadline').effect.settled[0].outcome;
    scenario('late-'+state,'day 1 '+state+', day 2 actual read',
      {preserved:true,now:'confirmed-late',readByT:2},{preserved:before===atDeadline,
        now:loaded.review().reply,readByT:loaded.view('t').reports[0].day});
  }
  {
    const d=new Days(origin);
    d.advance(10,stimuli('answered'));
    d.reunite('encounter',true);
    d.release();
    d.advance(100);
    scenario('idle-after-meeting','important encounter day 10, release and wait until day 100',
      {next:null,level:'P1',actions:0},{next:d.next,level:d.level,actions:d.workingSet().pastActions?.length || 0});
  }
  {
    const s=new Study({contact:true});
    input(s.mail,'t','q','invite','invite');
    const a=(await turn(s,say('promise'),'t')).address;
    const b=(await turn(s,say('promise'),'t')).address;
    through(s.mail,a);
    const denied=blocked(()=>through(s.mail,b));
    scenario('double-notify','two drafts for one invite, dispatch both',
      {denied:true,active:1,visible:1},{denied,active:s.mail.truth().length,visible:s.mail.commitments('q','t').length});
  }
  {
    const s=new Study({contact:true});
    input(s.mail,'t','q','invite','invite');
    const a=(await turn(s,say('later'),'t')).address;
    through(s.mail,a);
    s.mail.prove(a,'withdrawn',0);
    const hasFocus=!!Study.restore(s.snapshot()).mail.focus('q','t');
    scenario('retracted-answer','withdraw already sent reply and restore',{hasFocus:false},{hasFocus});
  }
  {
    const d=new Days(origin);
    d.advance(1,stimuli('answered'));
    d.reunite('meeting');
    const self=d.workingSet().self;
    scenario('same-person','P2 self after reopening',
      {correctName:true,reason:true,borrowerOnly:true},
      {correctName:self.name===origin.name,reason:!!self.reason,borrowerOnly:!JSON.stringify(d.view('keeper')).includes(origin.name)});
    const denied=blocked(()=>d.reunite('meeting','false'));
    scenario('precision','non-boolean important flag',{denied:true,level:'P2'},{denied,level:d.level});
  }
  for(const [label,id,important] of [['reserved-id','clock-due-10',false],['long-id','a'.repeat(48),true],['prior-focus','same',true]]) {
    const d=new Days(origin);
    d.advance(1,label==='prior-focus'?[command('draft',1,'same-focus','host')]:[]);
    const prior=d.save();
    const denied=blocked(()=>d.reunite(id,important));
    const unchanged=same(prior,d.save());
    const resumed=Days.load(d.save());
    const blockedClock=blocked(()=>resumed.advance(10));
    scenario(label,'invalid or reserved reunion id then day 10',
      {denied:true,unchanged:true,blockedClock:false},{denied,unchanged,blockedClock});
  }
  return rows;
}
if(require.main===module) checks().then(r=>console.log(JSON.stringify(r,null,2)))
  .catch(e=>{console.error(e);process.exitCode=1;});
module.exports={checks,step,finish,proof,delivered,send};
