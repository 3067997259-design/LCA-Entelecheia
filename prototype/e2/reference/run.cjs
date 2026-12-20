'use strict'
const assert=require('node:assert/strict')
const {World}=require('../engine.cjs')
const {hash,copy}=require('../kernel/store.cjs')
const P=require('../content/paper.cjs')
const paper=require('./paper.json')
const H=require('../../../examples/hanaikada-cases.json').cases
const springVariants=[{}, {slow:false},{boat:false},{visitors:false},{draft:true},{picked:false}]
function trial(original,variant='base',traces=[]){
  const b=copy(original)
  const labels=new Map(b.entities.map((e,i)=>[e.id,'id-'+(i+1)]))
  const id=k=>variant==='renumber'?(labels.get(k)??k):k
  for(const e of b.entities){
    if(variant==='rename')e.label='同名'
    e.id=id(e.id)
  }
  for(const r of b.links){r.from=id(r.from);r.to=id(r.to)}
  if(variant==='permute'){b.entities.reverse();b.links.reverse()}
  let w=new World(b),turn=0
  const record={book:b,commands:[]}
  const commit=()=>{
    if(variant==='restart')w=World.restore(JSON.parse(JSON.stringify(w.save())))
  }
  const tick=at=>{
    if(variant==='split')while(w.now+1<at)w.advance(w.now+1)
    w.advance(at)
    record.commands.push({advance:at})
    commit()
  }
  const act=(actor,op,item,params={},decision='step-'+(++turn))=>{
    const a={op,item:id(item),...params}
    for(const key of ['on','to','tool'])if(a[key])a[key]=id(a[key])
    const result=w.do(id(actor),a,decision)
    record.commands.push({actor:id(actor),action:a,id:decision})
    commit()
    assert.deepEqual(w.do(id(actor),a,decision),result)
    return result
  }
  const receive=(stage,to='t',message='d1')=>{
    const proof={message,to:id(to),stage},key='receipt-'+stage
    const r=w.confirm(w.scope,proof,key)
    record.commands.push({proof,id:key})
    commit()
    assert.deepEqual(w.confirm(w.scope,proof,key),r)
    return r
  }
  const val=(k,field,at=w.now)=>w.entity(id(k),at).v[field]
  const sees=(actor,mode,topic)=>w.view(id(actor)).observations.some(x=>x.mode===mode&&x.topic===topic)
  const end=()=>{
    const rows=w.events()
    traces.push({...record,events:rows,now:w.now,next:w.next})
    assert.deepEqual(World.restore(w.save()).events(),rows)
  }
  return {get w(){return w},tick,act,receive,val,sees,id,end}
}
const mount=x=>{
  x.act('artist','take','board')
  return x.act('artist','place','board',{on:'stand'}).code
}
function load(x,key='first',on='board'){return x.act('artist','place',key,{on}).code}
function rain(x){
  for(const k of ['first','second']){
    x.act('owner','toggle','dry-'+k,{value:false})
    x.act('owner','toggle','wet-'+k,{value:true})
  }
}
function runSpring({slow=true,boat=true,visitors=true,draft=false,picked=true,read=true}={},make=b=>trial(b)){
  const x=make(P.spring({slow,visitors,picked}))
  x.tick(790)
  const formed=x.val('bend','units')>=2
  x.tick(792)
  if(visitors)x.act('q','observe','bend',{},'o1')
  x.tick(794)
  const eligible=visitors&&x.sees('q','seen','gathered')
  if(eligible)x.act('q','collect','bend',{to:'bag',instance:'single'})
  x.tick(796)
  if(eligible){
    x.act('q',draft?'draft':'report','bend',{to:'t',message:'d1',source:'o1'})
    if(!draft)for(const stage of ['sent','delivered',...(read?['read']:[])])x.receive(stage)
  }
  x.tick(800)
  if(visitors&&boat)x.act('pilot','disperse','bend',{tool:'hull',to:'loose'})
  x.tick(805)
  if(visitors)x.act('t','observe','bend')
  x.tick(810)
  const petals=x.w.entity('single')?1:0
  assert.equal(x.val('tree','units')+x.val('bend','units')+x.val('loose','units')+petals,4)
  if(visitors){
    assert.equal(petals,x.val('bag','units'))
    assert.ok(!JSON.stringify(x.w.view(x.id('t'))).includes('single'))
  }
  const fields={formed,visibleAt1325:x.val('bend','units',805)>=2,qingxiSaw:eligible,
    taoziHeard:visitors&&x.sees('t','heard','gathered'),taoziSaw:visitors&&x.sees('t','seen','gathered'),petals}
  x.end()
  return {fields,x}
}
function suite(variant='base'){
  const traces=[]
  const make=b=>trial(b,variant,traces)
  const create=(o={})=>make(P.support(o))
  function diagnose(options,board=true){
    const t=create(options),code=board?mount(t):load(t,'first','stand')
    t.end()
    return code
  }
  const x=create()
  assert.equal(mount(x),'stable')
  const single=load(x),second=load(x,'second')
  const measured=x.val('board','mass')+x.val('first','mass')
  const supported=!!x.w.links('on',x.id('first'),x.id('board')).length
  x.tick(1)
  const work=x.val('shift','work')
  x.act('owner','remove','board')
  const lost=!!x.w.links('on',x.id('first')).length
  x.tick(2)
  assert.equal(x.val('shift','work'),'finished')
  x.end()
  const g=create({licensed:false})
  g.act('artist','borrow','stand')
  g.act('owner','answer','stand',{to:'artist',allow:true})
  g.tick(1)
  const grantOccupied=g.val('shift','work')==='delayed'
  g.end()
  const cycle=P.support()
  cycle.links.push(P.link('on','board','board'))
  let loop=true
  try{make(cycle)}catch{loop=false}
  function moisture(n){
    const t=create({cycles:n})
    mount(t);load(t)
    for(let i=1;i<=n;i++){
      if(i===n&&n>1)rain(t)
      t.tick(i)
    }
    const readings=Array.from({length:n+1},(_,i)=>t.val('first','water',i))
    t.end()
    return readings
  }
  const f=create()
  mount(f);load(f);f.tick(2)
  const dry=[0,1,2].map(i=>f.val('first','water',i))
  f.end()
  const S1={single,second,withoutBoard:diagnose({},false),sloped:diagnose({seat:'slope'}),unknown:diagnose({seat:null}),
    supported,lost,cycle:loop,dry,rain:moisture(2),rewet:moisture(3),load:[measured,measured+x.val('second','mass')],grantOccupied,work}
  const reading=t=>[t.val('extract','solute'),t.val('cup','solute'),t.val('cup','warmth')]
  const pot=make(P.steep()),just=reading(pot)
  pot.tick(2)
  const exposed=reading(pot)
  pot.act('maker','divide','cup',{to:'other',amount:2})
  const divided=['water','solute','warmth'].map(k=>['cup','other'].map(id=>pot.val(id,k)))
  divided.push(pot.val('extract','solute')+divided[1][0]+divided[1][1])
  pot.end()
  const sealed=make(P.steep({sealed:true})),removed=make(P.steep())
  sealed.tick(2);removed.tick(1)
  removed.act('maker','separate','extract',{to:'cup'})
  removed.tick(2);sealed.end();removed.end()
  const S2={just,exposed,sealed:reading(sealed),removed:reading(removed),divided}
  function roof(order,parameters={}){
    const t=make(P.catchment(parameters))
    const values=[]
    for(const op of order){
      if(op==='r')t.tick(t.w.now+1)
      else t.act('mender','toggle',op,{value:false})
      values.push(t.val('inside','water'))
    }
    assert.equal(['rain','inside','drain'].reduce((a,k)=>a+t.val(k,'water'),0),2*(parameters.cycles??2)+(parameters.initial??0))
    t.end()
    return values
  }
  const S3={early:roof('ar'),late:roof('rar'),bypass:roof('rar',{bypass:true}),last:roof('ra'),wrong:roof('br')}
  const C1=['ar','ra'].map(o=>roof(o,{initial:1,capacity:2,cycles:1}).at(-1))
  // W1 wishes never cross the source whitelist; do not pass them as hidden inputs.
  const ingress=({open})=>roof(open?'r':'ar',{initial:1,capacity:2,cycles:1}).at(-1)
  const bad=P.catchment()
  bad.entities.find(e=>e.id==='a').v.condition='wish'
  let code
  try{make(bad)}catch(e){code=e.message}
  const W1=[ingress({open:true,wish:false}),ingress({open:true,wish:true}),code],W2=ingress({open:false})
  const rivers=springVariants.map(o=>runSpring(o,make)),h=rivers[0]
  const S4={trace:[790,794,800].map(at=>h.x.val('bend','units',at)),scattered:h.x.val('loose','units'),
    bag:h.x.val('bag','units'),identified:h.fields.petals,heardButNotSeen:h.fields.taoziHeard&&!h.fields.taoziSaw,
    unread:runSpring({read:false},make).fields.taoziHeard}
  const melt=({tied=false,scarf='scarf-1',landing=true})=>{
    const t=make(P.melt({tied,scarf,landing}))
    t.tick(1)
    const find=kind=>t.w.links(kind,t.id(scarf))[0]?.to
    const dest=find('on')||find('fixed')
    t.end()
    return dest?[t.w.entity(t.id(scarf)).id,['ground','branch'].find(k=>t.id(k)===dest),t.val('puddle','water')]:[]
  }
  const S5={loose:melt({}),tied:melt({tied:true}),distinct:melt({tied:true,scarf:'scarf-2'}),unknown:melt({landing:false})}
  if(variant==='renumber'){
    for(const k of ['loose','tied','distinct']){
      const src=k==='distinct'?'scarf-2':'scarf-1',ids=P.melt({scarf:src}).entities.map(e=>e.id)
      assert.equal(S5[k][0],'id-'+(ids.indexOf(src)+1))
      S5[k][0]=src
    }
  }
  const actual={S1,S2,S3,S4,S5,C1,W1,W2,...Object.fromEntries(rivers.map((r,i)=>[H[i].id,r.fields]))}
  const expected=Object.fromEntries(Object.keys(actual).map(k=>[k,paper[k]??H.find(x=>x.id===k).expect]))
  return {variant,actual,expected,traces}
}
module.exports={suite,trial,runSpring,mount,load,rain}
if(require.main===module){
  for(const variant of ['base','rename','renumber','permute','restart','split']){
    const {actual,expected,traces}=suite(variant)
    console.log(variant,traces.length,hash(actual))
    assert.deepEqual(actual,expected)
  }
}
