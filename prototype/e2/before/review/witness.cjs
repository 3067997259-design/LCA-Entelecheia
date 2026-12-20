'use strict'
// Local necessary steps in a verified ledger. No simulator, selector or
// target answer is imported. A cut is a closed prefix, including choices.
const {hash,equal}=require('../../review/ledger.cjs')
const unique=a=>[...new Set(a)]
const rel=(k,x,y)=>'link/'+k+'/'+x+'/'+y
const cycle=(id,seq)=>({source:'person/'+id,seq})
const station=(id,seq)=>({source:'site/'+id,seq})
function prefix(trace,at){
  const events=trace.events.filter(e=>e.at<=at)
  const through=events.at(-1)?.seq??1
  const choices=trace.choices?.filter(x=>x.at<=at&&x.seq<=through&&x.outcomeSeq<=through)
  return {book:trace.book,events,now:at,next:null,...(choices?{choices}:{})}
}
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
    if(r.actor!=='@nature')continue
    for(const stream of streams(r)){
      const field=stream.result.medium
      const draws=stream.changes.filter(([,k,n])=>k===field&&n<0)
      const incoming=stream.changes.filter(([,k,n])=>k===field&&n>0)
      if(draws.length!==1||incoming.reduce((sum,x)=>sum+x[2],0)!==-draws[0][2])continue
      for(const [id,,amount] of incoming)
        transit.push({source:'flow/'+stream.subject,from:draws[0][0],to:id,field,amount,seq:r.seq,at:r.at})
    }
  }
  return transit
}
// Look up the last *committed* version strictly before each read. Distinguish
// a new entity revision from a write to the particular scalar of interest.
function history(trace){
  const versions=new Map(),items=new Map(),links=new Map()
  function add(k,seq,value){
    if(!versions.has(k))versions.set(k,[])
    versions.get(k).push({seq,value})
  }
  for(const e of trace.book.entities){items.set(e.id,e);add('e:'+e.id,1,e)}
  for(const x of trace.book.links){
    const k='r:'+x.kind+':'+x.from
    links.set(k,x.to)
    add(k+':'+x.to,1,x)
  }
  for(const r of trace.events)for(const [k,,a] of r.changes)add(k,r.seq,a)
  const before=(k,seq)=>versions.get(k)?.findLast(x=>x.seq<seq)
  function read(k,seq,reads){
    const prior=before(k,seq)
    return prior?.value&&reads.some(([key,n])=>key===k&&n===prior.seq)?prior:null
  }
  const initial=id=>items.get(id)
  const link=(kind,from)=>links.get('r:'+kind+':'+from)
  const row=n=>trace.events[n-2]?.seq===n?trace.events[n-2]:null
  const water=(id,n)=>versions.get('e:'+id)?.findLast(v=>v.seq>1&&v.seq<n&&
    before('e:'+id,v.seq)?.value?.v.water!==v.value?.v.water)
  return {before,read,initial,link,row,water}
}
function proof(reason,parts,checks){
  const sources=unique(parts.map(x=>x.source)),seq=unique(parts.map(x=>x.seq)).sort((a,b)=>a-b)
  return sources.length>1&&seq.length>1?{reason,sources,seq,checks}:null
}
// Material origins are conservative. When individual units cannot be
// distinguished, consider every possible earlier feeder. Never infer two
// independent stocks from a fork or a chain passing through two containers.
function roots(moves,initial,causes){
  const result=[]
  for(const flow of unique(causes.map(x=>x.source))){
    const from=causes.filter(x=>x.source===flow),pending=[...from],seen=new Set(),stocks=new Set()
    while(pending.length){
      const x=pending.pop(),key=x.from+'/'+x.seq
      if(seen.has(key))continue
      seen.add(key)
      if(initial(x.from)?.v[x.field]>0)stocks.add(x.from)
      pending.push(...moves.filter(y=>y.to===x.from&&y.field===x.field&&y.seq<x.seq))
    }
    if(!stocks.size||result.some(z=>z.stocks.some(id=>stocks.has(id))))return null
    result.push({flow,stocks:[...stocks].sort()})
  }
  return result
}
// Controls are a conservative exclusion, never positive evidence. Follow
// prior record versions read by the cited path and by its actual decisions.
// Disjoint simultaneous streams and unrelated window occupants are not
// themselves reasons to attribute a transfer to an external intervention.
function provenance(trace,f,moves,source,net){
  const controls=[],visited=new Set()
  const add=(r,mode,actor=r.actor)=>{
    if(!controls.some(x=>x.seq===r.seq&&x.actor===actor))
      controls.push({seq:r.seq,id:r.id,actor,mode})
  }
  function visit(n,subject=null){
    if(n<=1||visited.has(n+'/'+subject))return
    visited.add(n+'/'+subject)
    const r=f.row(n)
    if(!r)return
    const op=r.action.op
    let reads=r.reads
    if(op==='window'){
      const ws=r.audit.windows.filter(w=>!subject||w.subject===subject)
      for(const w of ws){
        const choice=trace.choices?.find(c=>c.seq===n&&c.subject===w.subject)
        const mode=choice?.mode??w.mode
        if(mode!=='free')add(r,mode,w.subject)
      }
      reads=ws.flatMap(w=>w.reads)
    }else if(r.actor!=='@community'&&r.actor!=='@nature'){
      const choice=trace.choices?.find(c=>c.kind==='physical'&&c.outcomeSeq===n)
      if(choice?.mode!=='free')add(r,choice?.mode??'intervention')
      if(choice)reads=[...reads,...choice.reads]
    }
    if(op==='resolve'||op==='flow'){
      const active=moves.filter(x=>x.seq===n&&(!subject||[x.from,x.to,x.source].includes(subject)))
      const names=new Set(active.flatMap(x=>[x.source.slice(5),x.from,x.to]))
      reads=reads.filter(([k])=>names.has(k.split(':')[1])||names.has(k.split(':')[2]))
    }
    for(const [k,seq] of reads){
      if(seq<=1||seq>=n||!(/^(e|r|o):/.test(k))||f.before(k,n)?.seq!==seq)continue
      const key=k.split(':')
      const target=key[0]==='r'?key[2]:key[1]
      visit(seq,target)
    }
  }
  for(const n of source.seq){
    const r=f.row(n)
    if(r?.action.op==='window'){
      for(const w of r.audit.windows)if(source.sources.includes('person/'+w.subject))visit(n,w.subject)
    }else if(r?.action.op==='resolve'){
      for(const x of moves)if(x.seq===n&&source.sources.includes(x.source))visit(n,x.source)
    }else visit(n)
  }
  const [,id,actor]=net.path.split('/')
  for(const n of net.seq)visit(n,net.path.startsWith('link/')?actor:id)
  return controls.sort((a,b)=>a.seq-b.seq)
}
function review(trace){
  const moves=transfers(trace,trace.now),f=history(trace)
  const {row,initial,read,before,link,water}=f
  function physical(seq){
    const r=row(seq)
    const c=trace.choices?.find(x=>x.kind==='physical'&&x.mode==='free'&&x.outcome==='ok'&&x.outcomeSeq===seq)
    if(!c||!c.selected||!r||c.seq>=seq||r.actor!==c.subject||r.at!==c.at||r.result.status!=='ok'||
      r.result.code!==c.code||!equal(c.action,r.action))return null
    const window=row(c.seq)
    if(window?.action.op!=='window'||window.at!==c.at||!window.audit.windows.some(w=>
      w.subject===c.subject&&w.ordinal===c.ordinal&&w.attempt===null&&w.outcome==='wait'&&!w.failure))return null
    if(!c.candidates.some(x=>x.kind==='physical'&&x.reason===c.selected&&equal(x.action,c.action)))return null
    return c
  }
  function seen(c,topic,k,id,mode){
    const fact=read(k,c.seq,c.reads)
    return fact&&c.observations.find(o=>o.at===c.at&&o.topic===topic&&o.mode===mode&&o.subject===id&&
      o.source[0]===k&&o.source[1]===fact.seq)
  }
  function used(r,who,target){
    if(!r||r.action.op!=='window'||r.actor!=='@community')return null
    const w=r.audit.windows.find(x=>x.subject===who&&x.attempt===target&&x.outcome==='used')
    if(!w||w.mode!=='free'||w.failure||!w.available.includes(target))return null
    if(trace.choices&&!trace.choices.some(c=>c.subject===who&&c.seq===r.seq&&c.ordinal===w.ordinal&&
      c.mode==='free'&&c.kind==='station'&&c.attempt===target&&c.outcome==='used'))return null
    const site=read('e:'+target,r.seq,w.reads)
    if(!site||!w.input.perceived.some(o=>o.slot===site.value.v.ticket&&o.eligible))return null
    return w
  }
  function joint(last,r){
    const unit=trace.book.cells.find(c=>c.unit===r.action.subject)
    if(r.actor!=='@nature'||unit?.trigger!=='nature')return null
    const ids=moves.filter(x=>x.to===unit.depends&&x.field==='water'&&x.seq<last)
    const threshold=unit.minimum,prior=read('e:'+unit.depends,last,r.reads)
    if(!prior)return null
    const start=initial(unit.depends)?.v.water,amount=prior.value.v.water
    // Local necessity only. No hidden withdrawal, simultaneous through-flow,
    // or unrelated adjustment may be used to close the stock equation.
    if(![start,threshold,amount].every(Number.isSafeInteger)||start>=threshold||amount<threshold||
      moves.some(x=>x.from===unit.depends&&x.field==='water'&&x.seq<last)||
      start+ids.reduce((n,x)=>n+x.amount,0)!==amount)return null
    for(const entry of trace.events){
      if(entry.seq>=last)break
      const delta=entry.changes.find(([k])=>k==='e:'+unit.depends)
      const n=ids.filter(x=>x.seq===entry.seq).reduce((a,x)=>a+x.amount,0)
      if((delta?delta[2].v.water-delta[1].v.water:0)!==n)return null
    }
    const essential=unique(ids.map(x=>x.source)).filter(flow=>
      amount-ids.filter(x=>x.source===flow).reduce((sum,x)=>sum+x.amount,0)<threshold)
    const causes=ids.filter(x=>essential.includes(x.source))
    const origins=unique(causes.map(x=>x.from))
    if(essential.length<2||origins.length<2||origins.some(o=>o===unit.depends))return null
    const independent=roots(moves,initial,causes)
    if(!independent)return null
    return proof('multiple-pivotal-inflows',[...causes,{source:'threshold/'+unit.unit,seq:last}],
      {minimum:threshold,quantity:amount,initial:start,origins,contributions:causes,independent,read:prior.seq})
  }
  function choice(last,r,actor,target){
    const w=used(r,actor,target)
    if(!w)return null
    const info=w.input
    const chosen=initial(target),birth=read('e:'+target,last,w.reads)
    if(!chosen&&birth){
      const x=row(birth.seq)
      if(x?.actor==='@nature'&&x.action.op==='emerge'&&x.result.status==='ok'&&x.result.instance===target&&
        trace.book.cells.some(c=>c.trigger==='nature'&&c.unit===x.action.subject))
        return proof('use-after-natural-appearance',[station(target,birth.seq),cycle(actor,last)],
          {window:w.ordinal,site:target,trigger:x.action.subject})
    }
    if(!chosen)return null
    const pick=info.perceived.find(o=>o.slot===chosen.v.ticket)
    if(!pick?.eligible)return null
    for(const option of info.perceived){
      if(!option.open||!option.services.includes(info.self.need))continue
      const site=trace.book.entities.find(e=>e.caps.includes('station')&&e.v.ticket===option.slot)
      if(!site)continue
      const within=n=>Number.isSafeInteger(n)&&n>=info.self.low&&n<=info.self.high
      const prior=read('e:'+site.id,last,w.reads)
      if(!prior||option.water!==prior.value.v.water)continue
      if(site.id===target&&within(option.water)&&Number.isSafeInteger(site.v.water)&&!within(site.v.water)){
        // Isolate the transition across this actual boundary, not every old
        // flow ever touching the site or an unrelated later scalar revision.
        const changed=water(site.id,last),seq=changed?.seq
        const earlier=seq&&before('e:'+site.id,seq)?.value?.v.water
        if(!Number.isSafeInteger(earlier)||within(earlier))continue
        const refs=moves.filter(x=>x.seq===seq&&x.field==='water'&&(x.from===target||x.to===target))
        if(refs.length&&refs.reduce((n,x)=>n+(x.from===target?-x.amount:x.amount),earlier)===option.water)
          return proof('use-became-eligible',[...refs,cycle(actor,last)],
            {window:w.ordinal,site:target,low:info.self.low,high:info.self.high,initial:site.v.water,
              earlier,water:option.water,read:prior.seq})
      }
      const better=option.quality-option.distance>pick.quality-pick.distance||
        option.quality-option.distance===pick.quality-pick.distance&&hash([info.entropy,option.slot])<hash([info.entropy,pick.slot])
      if(!better||option.free!==0||!within(option.water)||option.eligible||site.id===target)continue
      for(const [k,n] of w.reads){
        if(!k.startsWith('r:uses:')||!k.endsWith(':'+site.id)||n<=1)continue
        const who=k.split(':')[2]
        if(who===actor||read(k,last,w.reads)?.seq!==n||!used(row(n),who,site.id))continue
        return proof('better-site-occupied',[cycle(who,n),cycle(actor,last)],
          {window:w.ordinal,competingSite:site.id,observedVacancies:0,chosen:target})
      }
    }
    return null
  }
  function exposure(last,r,id){
    // A primary transfer can require placement. The bypass is allowed to
    // run even with a closed main gate. An independently exposed sink can
    // also enable the route. Neither ambiguity earns this certificate.
    for(const x of moves.filter(x=>x.seq===last&&x.field==='water'&&(x.from===id||x.to===id))){
      const flow=x.source.slice(5),config=read('e:'+flow,last,r.reads)?.value
      const inlet=read('e:'+x.from,last,r.reads)?.value,outlet=read('e:'+x.to,last,r.reads)?.value
      if(!config?.v.open||config.v.condition!=='exposed'||link('inlet',flow)!==x.from||link('outlet',flow)!==x.to||
        !read('r:inlet:'+flow+':'+x.from,last,r.reads)||!read('r:outlet:'+flow+':'+x.to,last,r.reads)||
        !inlet?.caps.includes('articulated')||!inlet.v.opened||!outlet||
        outlet.caps.includes('articulated')&&outlet.v.opened||
        link('bypass',flow)&&(id===x.from||link('bypass',flow)===x.to))continue
      for(const [key,seq] of r.reads){
        if(!key.startsWith('r:on:'+x.from+':')||seq<=1||read(key,last,r.reads)?.seq!==seq)continue
        const decision=physical(seq),support=key.split(':')[3]
        const mount=read('e:'+support,last,r.reads)?.value
        if(!decision||decision.selected!=='use-support'||decision.action.op!=='place'||
          decision.action.item!==x.from||decision.action.on!==support||
          !mount?.v.air||!mount.caps.includes('anchor')||
          !seen(decision,'support','e:'+support,support,'seen')?.value.air)continue
        return proof('exposure-after-placement',[cycle(decision.subject,seq),x],
          {quantity:x.amount,support,source:x.from,transfer:x})
      }
    }
    return null
  }
  function cause(item){
    const {path,after}=item,last=item.seq.at(-1),r=row(last)
    if(!r||r.result.status!=='ok')return null
    const op=r.action.op,[section,kind,actor,target]=path.split('/')
    if(op==='emerge'&&path==='entity/'+r.result.instance&&after===true)return joint(last,r)
    if(op==='window'&&section==='link'&&kind==='uses'&&after===true)return choice(last,r,actor,target)
    if((op==='flow'||op==='resolve')&&section==='entity'&&path.endsWith('/v/water'))return exposure(last,r,kind)
    const act=physical(last)
    if(!act)return null
    const {item:id,on}=act.action
    if(op==='place'&&path===rel('on',id,on)&&after===true&&act.selected==='use-support'){
      const key='r:permit:'+on+':'+r.actor
      const grant=read(key,last,r.reads),owner=link('owner',on)
      const permission=seen(act,'permission',key,on,'own')
      if(owner&&owner!==r.actor&&grant&&permission?.value===true&&permission.source[1]===grant.seq){
        const provider=physical(grant.seq)
        if(provider?.subject===owner&&provider.action.op==='answer'&&provider.action.allow===true&&
          provider.action.item===on&&provider.action.to===r.actor)
          return proof('borrower-uses-grant',[cycle(owner,grant.seq),cycle(r.actor,last)],{item:id,support:on,principal:owner})
      }
    }
    if(op==='take'&&act.selected==='move-possession'&&path===rel('held',id,r.actor)&&after===true){
      const k='e:'+id,observed=seen(act,'moisture',k,id,'seen')
      const change=water(id,act.seq)
      if(initial(id)?.v.water!==0||!change||!observed||observed.value<=0||observed.value!==change.value.v.water||
        !act.input.local.goods.some(x=>x.id===id&&x.water===observed.value))return null
      const refs=moves.filter(x=>x.to===id&&x.seq===change.seq&&x.field==='water')
      if(refs.length)return proof('action-after-seen-change',[...refs,cycle(r.actor,last)],{item:id,observation:observed})
    }
    return null
  }
  function certificate(item,latest){
    const e=cause(item)
    if(!e||!latest||e.seq.some(n=>row(n)?.result.status!=='ok'))return null
    const {before,after}=latest,seq=latest.seq[0],x=e.checks.transfer
    const delta=x?after-before:null
    const contribution=x?(x.from===item.path.split('/')[1]?-x.amount:x.amount):null
    const counter=x&&(Math.sign(delta)!==Math.sign(contribution)||Math.sign(item.after-item.before)!==Math.sign(contribution))
    const controls=provenance(trace,f,moves,e,item)
    const disposition=counter?'counteracting':controls.length?'controlled':'effects'
    // Local causal evidence and the complete set of writes are different
    // projections. seq is the former, netSeq is the latter. A numeric case
    // attributes one stream, never the sum of streams or the full history.
    const local={seq,before,after,delta,contribution,scope:x?'one-stream':'terminal-write'}
    return {disposition,value:{...item,...e,netSeq:item.seq,local,controls}}
  }
  return {certificate,moves}
}
module.exports={prefix,review,transfers}
