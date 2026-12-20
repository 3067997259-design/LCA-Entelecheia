const {World}=require('../../prototype/e2/engine.cjs')
const P=require('../../prototype/e2/content/paper.cjs')
const f=(n,obj)=>console.log(n,JSON.stringify(obj))
const get=(b,id)=>b.entities.find(e=>e.id===id)
{
const b=P.support({licensed:false}); b.links.push(P.link('permit','board','artist'))
const w=new World(b)
f('s1-indirect-permit',[w.do('owner',{op:'take',item:'board'},'owner-take'),w.do('owner',{op:'place',item:'board',on:'stand'},'owner-place'),w.do('artist',{op:'place',item:'first',on:'board'},'artist-place'),w.links('permit','stand')])
}
{
const b=P.steep(),other=get(b,'other');other.caps.push('cooling');other.v.warmth=0
const w=new World(b)
w.advance(2)
const r=w.do('maker',{op:'divide',item:'cup',to:'other',amount:2},'share')
w.advance(3)
f('s2-cooling-recipient',[r,w.entity('cup').v,w.entity('other').v,w.tasks()])
}
{
const outcomes=[]
for(const flip of [false,true]){
const b=P.catchment({cycles:1});get(b,'rain').v.water=1
if(flip){for(const x of b.entities)x.id=x.id==='a'?'z':x.id;for(const l of b.links){if(l.from==='a')l.from='z';if(l.to==='a')l.to='z'}}
const w=new World(b);w.advance(1);outcomes.push([w.entity('inside').v.water,w.entity('drain').v.water])
}
f('s3-key-order',outcomes)
}
{
const w=new World(P.spring());w.advance(800)
f('s4-hull-to-bag',[w.do('pilot',{op:'disperse',item:'bend',tool:'hull',to:'bag'},'pilot-water'),w.entity('bag').v,w.links('inside',null,'bag')])
}
{
const w=new World(P.spring());w.advance(794)
const a=w.do('q',{op:'collect',item:'bend',to:'bag',instance:'single'},'pick')
w.advance(800)
f('s4-hidden-object',[a,w.do('pilot',{op:'inspect',item:'single'},'spy'),w.view('pilot')])
}
{
const b=P.melt()
b.links.find(l=>l.kind==='on').kind='fixed'
const w=new World(b);w.advance(1);f('s5-fixed-lost',[w.entity('form').v,w.links('on','scarf-1'),w.links('fixed','scarf-1')])
}
{
const b=P.support()
b.links.push(P.link('offered','board','artist'))
let w
try {w=new World(b)} catch(e) {
  if(e.message!=='offer')throw e
  f('s1-phantom-offer',{load:e.message})
}
if(w)f('s1-phantom-offer',[w.do('owner',{op:'take',item:'board'},'take'),w.do('artist',{op:'receive',item:'board'},'receive'),w.links('held','board')])
}
{
const w=new World(P.spring());w.advance(792)
w.do('q',{op:'observe',item:'bend'},'o')
const act={op:'report',item:'bend',to:'t',message:'m',source:'o'}
w.do('q',act,'r')
const confirm=(stage,id=stage)=>w.confirm(w.scope,{message:'m',to:'t',stage},id)
f('s4-status-replay',[confirm('sent'),confirm('unknown'),confirm('unknown','another'),confirm('delivered'),confirm('read'),confirm('withdrawn'),confirm('read'),w.do('q',act,'r'),w.view('t')])
}
