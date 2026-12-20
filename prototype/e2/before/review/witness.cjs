'use strict'
// Conservative local certificates. A simultaneously scheduled process,
// co-location, timing alone, or an arbitrary read in the same row is not
// evidence of an interaction. Each accepted pattern has a falsifier below.
const {hash}=require('../../review/ledger.cjs')
const unique=a=>[...new Set(a)]
const prefix=(e,k)=>'entity/'+e+'/v/'+k
const rel=(k,x,y)=>'link/'+k+'/'+x+'/'+y
const stationRef=(id,seq)=>({source:'site/'+id,seq})
const cycle=(id,seq)=>({source:'person/'+id,seq})
function streams(r){
  if(r.action.op==='resolve')return r.audit.streams.filter(s=>s.result.status==='ok')
  if(r.action.op!=='flow'||r.result.status!=='ok')return []
  const medium=r.result.medium
  return [{subject:r.action.subject,result:r.result,changes:r.changes
    .filter(([k,b,a])=>k.startsWith('e:')&&b&&a&&a.v[medium]!==b.v[medium])
    .map(([,b,a])=>[a.id,medium,a.v[medium]-b.v[medium]])}]
}
function transfers(trace,cutoff){
  const transit=[]
  for(const r of trace.events){
    if(r.at>cutoff)break
    for(const stream of streams(r)){
      const [source]=stream.changes.filter(([,k,n])=>k===stream.result.medium&&n<0)
      if(!source)continue
      for(const [id,field,amount] of stream.changes)if(field===source[1]&&amount>0)
        transit.push({source:'flow/'+stream.subject,from:source[0],to:id,field,amount,seq:r.seq,at:r.at})
    }
  }
  return transit
}
function proof(reason,parts,checks){
  const sources=unique(parts.map(x=>x.source)),seq=unique(parts.map(x=>x.seq)).sort((a,b)=>a-b)
  return sources.length>1&&seq.length>1?{reason,sources,seq,checks}:null
}
function candidate(trace,item,timeline,moves){
  const {path,after}=item
  const last=item.seq.at(-1),r=trace.events[last-2],op=r.action.op
  const current=(key,seq)=>timeline.get(key)?.filter(z=>z.seq[0]<seq).at(-1)
  const entity=id=>trace.book.entities.find(e=>e.id===id)
  const linked=(kind,from)=>trace.book.links.find(e=>e.kind===kind&&e.from===from)?.to
  const wasRead=(key,seq,reads=r.reads)=>reads.some(([k,v])=>k===key&&v===seq)
  const isPhysical=seq=>trace.choices?.find(c=>c.kind==='physical'&&c.mode==='free'&&c.outcome==='ok'&&c.outcomeSeq===seq)
  const [,kind,actor,target]=path.split('/')
  if(op==='emerge'&&path==='entity/'+r.result.instance&&after===true){
    const unit=trace.book.cells.find(c=>c.unit===r.action.subject)
    const ids=moves.filter(x=>x.to===unit.depends&&x.field==='water'&&x.seq<last)
    const threshold=unit.minimum,prior=current(prefix(unit.depends,'water'),last)
    if(!prior||!wasRead('e:'+unit.depends,prior.seq[0]))return null
    const start=entity(unit.depends)?.v.water
    const amount=prior.after
    // Only inflows. This local necessity test does not assume a
    // counterfactual change of scheduling, policy or stream rates.
    if(!Number.isSafeInteger(start)||start>=threshold||amount<threshold||
      start+ids.reduce((n,x)=>n+x.amount,0)!==amount)return null
    const essential=unique(ids.map(x=>x.source)).filter(flow=>
      amount-ids.filter(x=>x.source===flow).reduce((sum,x)=>sum+x.amount,0)<threshold)
    const causes=ids.filter(x=>essential.includes(x.source))
    const origins=unique(causes.map(x=>x.from))
    if(essential.length<2||origins.length<2||origins.some(o=>o===unit.depends))return null
    return proof('multiple-pivotal-inflows',[...causes,{source:'threshold/'+unit.unit,seq:last}],
      {minimum:threshold,quantity:amount,initial:start,origins,contributions:causes})
  }
  if(op==='window'&&kind==='uses'&&after===true){
    const w=r.audit.windows.find(z=>z.subject===actor&&z.attempt===target&&z.outcome==='used')
    if(!w||w.mode!=='free'||w.failure)return null
    const info=w.input
    const chosen=entity(target),birth=current('entity/'+target,last)
    if(!chosen&&birth&&wasRead('e:'+target,birth.seq[0],w.reads)){
      const x=trace.events[birth.seq[0]-2]
      if(x.action.op==='emerge')return proof('use-after-natural-appearance',[stationRef(target,birth.seq[0]),cycle(actor,last)],
        {window:w.ordinal,site:target,trigger:x.action.subject})
    }
    if(!chosen)return null
    const pick=info.perceived.find(o=>o.slot===chosen.v.ticket)
    if(!pick||!pick.eligible)return null
    for(const option of info.perceived){
      if(!option.open||!option.services.includes(info.self.need))continue
      const site=trace.book.entities.find(e=>e.caps.includes('station')&&e.v.ticket===option.slot)
      if(!site)continue
      const within=water=>Number.isSafeInteger(water)&&water>=info.self.low&&water<=info.self.high
      const water=current(prefix(site.id,'water'),last)
      if(site.id===target&&water&&within(option.water)&&!within(site.v.water)&&wasRead('e:'+site.id,water.seq[0],w.reads)){
        const refs=moves.filter(x=>x.seq<last&&x.field==='water'&&(x.from===target||x.to===target))
        if(refs.length&&refs.some(x=>x.seq===water.seq[0]))
          return proof('use-became-eligible',[...refs,cycle(actor,last)],
            {window:w.ordinal,site:target,low:info.self.low,high:info.self.high,initial:site.v.water,water:option.water})
      }
      const better=option.quality-option.distance>pick.quality-pick.distance||
        option.quality-option.distance===pick.quality-pick.distance&&hash([info.entropy,option.slot])<hash([info.entropy,pick.slot])
      if(!better||option.free!==0||!within(option.water)||option.eligible||site.id===target)continue
      const rival=w.reads.find(([k,n])=>k.startsWith('r:uses:')&&k.endsWith(':'+site.id)&&n>1)
      if(!rival)continue
      const prior=trace.events[rival[1]-2],who=rival[0].split(':')[2]
      if(who===actor||!prior?.audit?.windows?.some(x=>x.subject===who&&x.attempt===site.id&&x.mode==='free'&&x.outcome==='used'))continue
      const actual=current(rel('uses',who,site.id),last)
      if(actual?.after===true&&actual.seq[0]===prior.seq)
        return proof('better-site-occupied',[cycle(who,prior.seq),cycle(actor,last)],
          {window:w.ordinal,competingSite:site.id,observedVacancies:0,chosen:target})
    }
  }
  if(op==='flow'||op==='resolve'){
    // A real transfer on an exposure-gated path after an autonomous place
    // action. The substrate and its mount must be read at their actual versions.
    if(!path.endsWith('/v/water'))return null
    const id=path.split('/')[1]
    for(const x of moves.filter(x=>x.seq===last&&(x.from===id||x.to===id))){
      const flow=x.source.slice(5)
      if(entity(flow)?.v.condition!=='exposed'||linked('inlet',flow)!==x.from)continue
      for(const [key,seq] of r.reads){
        if(!key.startsWith('r:on:'+x.from+':')||seq<=1)continue
        const decision=isPhysical(seq),support=key.split(':')[3]
        if(!decision||decision.action.op!=='place'||decision.action.item!==x.from||decision.action.on!==support||
          !entity(support)?.v.air)continue
        return proof('exposure-after-placement',[cycle(decision.subject,seq),x],{quantity:x.amount,support,source:x.from})
      }
    }
  }
  const act=isPhysical(last)
  if(!act)return null
  const {item:id,on}=act.action
  if(op==='place'&&path===rel('on',id,on)&&after===true){
    const grant=current(rel('permit',on,r.actor),last),owner=linked('owner',on)
    if(owner&&owner!==r.actor&&grant?.after&&wasRead('r:permit:'+on+':'+r.actor,grant.seq[0])){
      const provider=isPhysical(grant.seq[0])
      if(provider?.subject===owner&&provider.action.op==='answer'&&provider.action.allow)
        return proof('borrower-uses-grant',[cycle(owner,grant.seq[0]),cycle(r.actor,last)],{item:id,support:on,principal:owner})
    }
  }
  if(op==='take'&&act.selected==='move-possession'&&path===rel('held',id,r.actor)&&after===true){
    const observed=act.observations.find(o=>o.topic==='moisture'&&o.subject===id&&o.mode==='seen'&&o.value>0)
    if(entity(id)?.v.water!==0||!observed||observed.source[1]<=1)return null
    const refs=moves.filter(x=>x.to===id&&x.seq===observed.source[1]&&x.field==='water')
    if(refs.length)return proof('action-after-seen-change',[...refs,cycle(r.actor,last)],{item:id,observation:observed})
  }
  return null
}
module.exports={candidate,transfers}
