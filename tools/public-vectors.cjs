'use strict'
// Independent, hand-derived wire examples. Does not import the producer.
module.exports = ()=>{
const scope={book:'spring',branch:'main',epoch:1,rules:'ordinary-1',policy:'daily-2'}
const source={ref:'s1',revision:1,from:'q',to:'t',channel:'dm',topic:'gathered'}
const seen={at:792,phase:'observe',mode:'seen',topic:'gathered',ref:'o1',precision:'minute'}
const heard={at:796,phase:'read',mode:'heard',topic:'gathered',ref:'s1',precision:'minute'}
const initial={scope,now:796,next:800,indexed:true,address:1,sources:[source],items:[{ref:'u1',revision:1,owner:'k',reply:'lend',licensedTo:null}],windows:[{ref:'w1',actor:'q',from:795,until:799,objects:['u1']}],observations:[{observer:'q',...seen}]}
const env=(op,actor,channel,audience,purpose,body,write)=>({version:'1.0.0',op,scope,at:796,actor,channel,audience,purpose,body,...(write?{id:'x-'+op,until:799,expected:write}:{})})
const adv=env('advance','clock','clock',[],'settle',{from:796,to:798,continuity:'trusted',paused:false},{cursor:796})
const input=env('input','q','dm',['t'],'say',{type:'statement',recipient:'t',source:'s1',delivery:'d1'},{address:1,source:1})
const ctx=env('context','t','self',[],'decide',{subject:'t',materials:['s1']})
const atm=env('attempt','q','local',['k'],'act',{window:'w1',action:'borrow',object:'u1',owner:'k'},{object:1})
const dl=(stage,id='x-'+stage)=>({...env('delivery','host','dm',['t'],'verify',{delivery:'d1',recipient:'t',stage,evidenceAt:796},{address:1,source:1}),id})
const page=env('page','q','page',['q'],'display',{observer:'q',phase:'observe',permit:'local',materials:['o1']})
page.at=792
const grantFor=r=>({scope,actor:r.actor,channel:r.channel,audience:r.audience,purpose:r.purpose,materials:['o1','s1','u1'],display:r.op==='page'})
const step=request=>({request,grant:grantFor(request)})
const base=[input,dl('sent'),dl('delivered')], read=[...base,dl('read')]
const vectors=[]
const add=(id,r,status,code,data,setup=[],start=initial,grant=grantFor(r))=>vectors.push({id,initial:start,grant,setup:setup.map(step),request:r,expected:{version:'1.0.0',op:r.op,status,code,data}})
const change=(r,b)=>({...r,body:{...r.body,...b}})
const tri=(r,code,data,bad,why,setup=[],grant=grantFor(r))=>{
  add(r.op+'-ok',r,'ok',code,data,setup)
  add(r.op+'-reject',bad,'rejected',why,null,setup,initial,grant)
  add(r.op+'-repeat',r,'ok',code,data,[...setup,r])
}
const context={subject:'t',observations:[heard],options:[],rules:scope.rules}
tri(adv,'settled',{settled:798,next:800,remaining:null},change(adv,{paused:true}),'clock')
tri(input,'accepted',{delivery:'d1',stage:'accepted'},change(input,{recipient:'q'}),'binding')
tri(ctx,'view',context,change(ctx,{subject:'q'}),'binding',read)
tri(atm,'licensed',{object:'u1',licensedTo:'q',revision:2}, {...atm,expected:{object:2}},'precondition')
tri(dl('read'),'recorded',{delivery:'d1',stage:'read'},dl('read'),'stage',[...base])
vectors[13].setup=[step(input)]
tri(page,'slice',{at:792,phase:'observe',observer:'q',facts:[seen],relations:[],missing:[]},change(page,{permit:'external'}),'permit')
add('id-conflict',change(adv,{to:799}),'rejected','id-conflict',null,[adv])
add('stale-epoch',{...atm,scope:{...scope,epoch:2}},'rejected','scope',null)
add('recipient-changed',input,'rejected','binding',null,[],initial,{...grantFor(input),audience:['q']})
add('source-retired',ctx,'ok','view',{...context,observations:[]},[...read,dl('withdrawn')])
add('delivery-unknown',dl('unknown'),'pending','unconfirmed',{delivery:'d1',stage:'unknown'},[input,dl('sent')])
add('index-lag',ctx,'unavailable','index',null,[],{...initial,indexed:false})
add('version-incompatible',{...input,version:'2.0.0'},'rejected','version',null)
add('wrong-book',{...atm,scope:{...scope,book:'other'}},'rejected','scope',null)
add('wrong-branch',{...input,scope:{...scope,branch:'other'}},'rejected','scope',null)
add('expired',{...atm,until:795},'rejected','expired',null)
add('delivery-unread',ctx,'ok','view',{...context,observations:[]},base)
add('replay-revoked',input,'rejected','source',null,[...read,dl('withdrawn')])
add('query-by-guess',dl('read'),'rejected','binding',null,base,initial,{...grantFor(dl('read')),actor:'q'})
add('replay-current',input,'ok','accepted',{delivery:'d1',stage:'read'},read)
add('refusal',atm,'blocked','refused',{object:'u1',licensedTo:null,revision:1},[],{...initial,items:[{...initial.items[0],reply:'refuse'}]})
add('new-id-same-window',{...atm,id:'second'},'rejected','window',null,[atm])
add('old-page-late',page,'ok','slice',{at:792,phase:'observe',observer:'q',facts:[seen],relations:[],missing:[]},[...read,adv])
add('unknown-is-not-read',ctx,'ok','view',{...context,observations:[]},[input,dl('sent'),dl('unknown')])
add('delivery-duplicate-stage',dl('read','new-check'),'ok','recorded',{delivery:'d1',stage:'read'},read)
add('draft',change(input,{type:'draft'}),'ok','draft',{delivery:null,stage:'draft'})
add('draft-unseen',ctx,'ok','view',{...context,observations:[]},[change(input,{type:'draft'})])
add('no-material',ctx,'rejected','permit',null,read,initial,{...grantFor(ctx),materials:[]})
add('expired-source',{...input,expected:{source:2,address:1}},'rejected','source',null)
return vectors}
