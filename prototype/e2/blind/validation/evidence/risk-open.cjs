'use strict'
const {World}=require('../../../engine.cjs')
const P=require('../../../content/paper.cjs')
const L=require('../../../content/local.cjs')
const strict=process.argv.includes('--strict')
const auditFacts=strict?require('../facts.cjs').certify:require('../../../review/check.cjs').auditFacts
const e=(b,id)=>b.entities.find(x=>x.id===id), obs=(w,who)=>w.view(who).observations
const trace=(b,w)=>({book:b,events:w.events(),now:w.now,next:w.next,...(strict?{
  tasks:w.tasks(),views:Object.fromEntries(b.entities.filter(e=>e.caps.includes('person')).map(e=>[e.id,w.view(e.id)]))
}:{})})
const out={}
function probe(k,body){
  try{out[k]=body()}catch(x){out[k]={error:x.message}}
}
for(const [kind,edit] of [
  ['services-reordered',s=>s.v.services.reverse()],
  ['advertised-default',s=>s.v.advertised=false],
  ['ticket-only',s=>s.v.ticket++]]){
  probe('variant-'+kind,()=>{
    const b=L.fishing()
    const s=b.cells[0].variants[0]
    s.v.services.push('rest')
    const next=structuredClone(s);edit(next)
    b.cells[0].variants.push(next,null)
    const w=new World(b);w.advance(6)
    const audit=w.events().find(r=>r.action.op==='emerge').audit
    return {variants:audit.input.variants.length,selected:audit.selected}
  })
}
for(const [key,value] of [['policy',null],['seed',null]])probe('explicit-null-'+key,()=>{
  const b=L.crossing()
  b[key]=value
  const w=new World(b)
  return {saved:w.save().book[key],scope:w.scope}
})
probe('remote-advertised',()=>{
  const b=L.crossing();e(b,'walker').v.interest=0
  b.links.push(P.link('channel','walker','builder'))
  const w=new World(b);w.applyGrant(w.grant({op:'install',unit:'span'},'sign'));w.advance(2)
  const x=obs(w,'walker')[0]
  return {where:w.links('at','walker')[0].to,station:w.links('at','seat')[0].to,observations:obs(w,'walker'),
    repost:w.do('walker',{op:'report',item:'seat',to:'builder',source:x.ref,message:'sample'},'note')}
})
probe('remote-anchors',()=>{
  const b=P.melt({tied:true})
  b.entities.push(P.entity('room','place'),P.entity('yard','place'),P.person('atroom'),P.person('atyard'))
  b.links.push(...P.at('room','form','atroom'),...P.at('yard','branch','ground','atyard'))
  const w=new World(b)
  function touch(id){return w.do(id,{op:'inspect',item:'scarf-1'},id+'-'+w.now)}
  const before=[touch('atroom'),touch('atyard')];w.advance(1)
  return {before,after:[touch('atroom'),touch('atyard')],audit:auditFacts(trace(b,w)).scope}
})
probe('remote-landing',()=>{
  const b=P.melt({tied:false})
  b.entities.push(P.entity('room','place'),P.entity('yard','place'),P.person('atroom'),P.person('atyard'))
  b.links.push(...P.at('room','form','atroom'),...P.at('yard','branch','ground','atyard'))
  const w=new World(b);w.advance(1)
  return {landed:w.links('on','scarf-1'),access:w.do('atyard',{op:'take',item:'scarf-1'},'now'),audit:auditFacts(trace(b,w)).scope}
})
probe('attention',()=>{
  const b=P.spring();b.links.push(P.link('channel','pilot','q'))
  const w=new World(b);w.advance(800)
  return {attention:e(b,'pilot').v.attention,
    ordinary:w.do('pilot',{op:'observe',item:'bend'},'ordinary'),
    inspect:w.do('pilot',{op:'inspect',item:'bend'},'look'),
    seen:obs(w,'pilot'),report:w.do('pilot',{op:'report',item:'bend',source:'look',to:'q',message:'note'},'post')}
})
probe('stale-receipt',()=>{
  const b=P.spring(),w=new World(b);w.advance(792)
  const saved=w.save(),x=World.restore(saved),y=World.restore(saved)
  for(const [a,name] of [[x,'bend'],[y,'tree']]){
    a.do('q',{op:'observe',item:name},'saw')
    a.do('q',{op:'report',item:name,to:'t',message:'reply',source:'saw'},'report')
  }
  const claims=[]
  for(const stage of ['sent','delivered','read']){
    const proof={to:'t',message:'reply',stage}
    claims.push(y.confirm(x.scope,proof,'x-'+stage))
  }
  return {sameScope:JSON.stringify(x.scope)===JSON.stringify(y.scope),claims,read:obs(y,'t')}
})
probe('recipient-no-position',()=>{
  const b=P.spring(),w=new World(b);w.advance(792)
  w.do('q',{op:'observe',item:'bend'},'saw')
  w.do('q',{op:'report',item:'bend',to:'t',message:'reply',source:'saw'},'report')
  for(const stage of ['sent','delivered','read'])w.confirm(w.scope,{to:'t',message:'reply',stage},stage)
  const t=trace(b,w),result=auditFacts(t)
  t.views={t:{observations:[]}}
  return {received:obs(w,'t'),auditBefore:result.counts,auditAbsentView:auditFacts(t).counts}
})
probe('missing-birth',()=>{
  const b=L.flowers(),w=new World(b);w.advance(1)
  const t=trace(b,w),r=t.events[0]
  r.changes.push(['e:imaginary',null,{id:'imaginary',caps:['material'],v:{},origin:{from:'missing',at:r.at,via:r.id}}])
  return auditFacts(t)
})
probe('spoofed-receipt',()=>{
  const b=P.spring(),w=new World(b);w.advance(792)
  w.do('q',{op:'observe',item:'bend'},'saw')
  const t=trace(b,w),r=t.events.at(-1)
  r.changes.push(['o:t:saw:heard:gathered:bend',null,{who:'t',at:r.at,ref:'saw',mode:'heard',topic:'gathered',subject:'bend'}])
  return auditFacts(t)
})
probe('spoofed-observer',()=>{
  const b=P.spring(),w=new World(b);w.advance(792)
  w.do('q',{op:'observe',item:'bend'},'saw')
  const t=trace(b,w),r=t.events.at(-1)
  r.changes.push(['o:outsider:saw:seen:gathered:bend',null,{who:'outsider',at:r.at,ref:'saw',mode:'seen',topic:'gathered',subject:'bend'}])
  return auditFacts(t)
})
probe('spoofed-law',()=>{
  const b=L.fishing(),w=new World(b)
  w.applyGrant(w.grant({op:'adopt-effort',edition:2},'adopt'))
  const t=trace(b,w)
  t.events[0].changes[0][2].edition=3
  return auditFacts(t)
})
console.log(JSON.stringify(out,null,2))
