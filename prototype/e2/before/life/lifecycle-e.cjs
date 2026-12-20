'use strict'
// Public diagnostic, read after execution. Identify the study objects by links
// and profiles so the same observer works on the compiler's anonymous version.
const {replay,must,hash,edge}=require('../../review/ledger.cjs')
const mark=e=>e?{at:e.at,seq:e.seq}:null
const first=(list,fn)=>list.find(fn)??null
const wrote=(row,key)=>row?.changes.find(([k])=>k===key)
const reads=(row,key,rev)=>row?.reads.some(([k,v])=>k===key&&v===rev)
const delta=(row,id)=>{
  const ch=wrote(row,'e:'+id)
  return ch?ch[2].v.water-ch[1].v.water:0
}
function identify(book){
  const {entities,links}=book
  const firstLink=(kind,id)=>links.find(x=>x.kind===kind&&x.from===id)?.to
  const cell=book.cells.find(x=>x.trigger==='nature')
  must(cell&&cell.variants.length===1&&cell.variants[0].caps.includes('station'),'public-cell')
  const site='x-'+hash([cell.source,cell.unit,cell.revision]).slice(0,24)
  const item=entities.find(e=>e.caps.includes('articulated')&&e.caps.includes('portable'))
  const visitor=entities.find(e=>e.caps.includes('routine')&&cell.variants[0].v.services.includes(e.v.need))
  const person=item&&firstLink('owner',item.id)
  const air=entities.find(e=>e.caps.includes('surface')&&e.v.air)
  const streams=entities.filter(e=>e.caps.includes('flow')).map(e=>
    ({id:e.id,from:firstLink('inlet',e.id),to:firstLink('outlet',e.id),law:e.v.condition}))
  const a=streams.find(x=>x.to===item?.id&&x.law==='always')
  const b=streams.find(x=>x.to===cell.depends&&x.law==='always')
  const carry=streams.find(x=>x.to===cell.depends&&x.law==='exposed')
  return {site,cell,article:item?.id??null,caregiver:person??null,surface:air?.id??null,
    keeper:air?firstLink('owner',air.id):null,visitor:visitor?.id??null,basin:cell.depends,
    stock:a??null,feed:b??null,drain:carry??null}
}
function transfers(events,route){
  if(!route)return []
  const out=[]
  for(const e of events){
    const outcome=e.action.op==='resolve'?e.audit.streams.find(x=>x.subject===route.id)?.result:
      e.action.op==='flow'&&e.action.subject===route.id?e.result:null
    if(!outcome||!(outcome.amount>0))continue
    // These public samples have at most one positive flow into a named stock
    // per tick. Check the settled amounts, not just the proposed stream.
    must(delta(e,route.from)===-outcome.amount&&delta(e,route.to)===outcome.amount,'net-stock',e)
    const dest=wrote(e,'e:'+route.to)
    out.push({...mark(e),amount:outcome.amount,from:route.from,to:route.to,before:dest[1].v.water,after:dest[2].v.water})
  }
  return out
}

function observe(trace) {
  const {book,choices,events,views,tasks,goals}=trace
  const end=replay(trace)
  const ids=identify(book)
  const {article,caregiver,surface,visitor,site,cell,basin}=ids
  const select=(op,subject)=>events.filter(e=>e.action.op===op&&e.action.subject===subject)
  const bySeq=n=>events[n-2]
  const press=transfers(events,ids.stock)
  const contribution=transfers(events,ids.drain)
  const independent=transfers(events,ids.feed)
  const together=contribution.find(c=>independent.some(b=>b.seq<c.seq&&c.before>=b.amount))
  const contact=together&&reads(bySeq(together.seq),'e:'+basin,independent.at(-1)?.seq)?mark(together):null
  const natural=select('emerge',cell.unit)
  const births=events.filter(e=>wrote(e,'e:'+site)?.[2])
  must(births.length<=1&&!book.entities.some(e=>e.id===site),'unique-identity')
  const birth=births[0]
  if(birth){
    const last=events.findLast(e=>e.seq<birth.seq&&wrote(e,'e:'+basin))
    const trigger=wrote(last,'e:'+basin)
    const instance=wrote(birth,'e:'+site)[2]
    must(birth.actor==='@nature'&&birth.result.instance===site&&birth.action.subject===cell.unit&&
      instance.origin.at===birth.at&&instance.origin.via===birth.id&&instance.origin.unit===cell.unit&&
      trigger?.[2].v.water>=cell.minimum&&reads(birth,'e:'+basin,last.seq),'materialized-on-evidence',birth)
  }
  const atFirst={}
  for(const [who,view] of Object.entries(views)){
    const station=view.observations.filter(x=>x.subject===site)
    must(station.every(x=>birth&&x.at>=birth.at),'earlier-sight')
    const condition=choices.find(c=>c.subject===who&&c.observations.some(o=>o.subject===article&&o.topic==='moisture'))
    atFirst[who]={article:condition?.at??view.observations.find(x=>x.subject===article)?.at??null,
      moisture:condition?.at??null,station:station[0]?.at??null}
  }
  const settled=events.findLast(e=>wrote(e,'p:window:'+caregiver)?.[2]===null)
  const freed=select('release',caregiver).at(-1)
  const terminal=settled&&(!freed||settled.seq>freed.seq)?settled:freed
  const after=terminal?.at??Infinity
  const activeTail=tasks.filter(([,q])=>[caregiver,ids.drain?.id,ids.stock?.id,ids.feed?.id].includes(q.subject))
  const activity=choices.filter(x=>x.subject===visitor).map(c=>{
    const e=bySeq(c.seq)
    const acquired=e.changes.filter(([k,b,a])=>k.startsWith('r:uses:'+visitor+':')&&!b&&a)
    must(acquired.length===(c.outcome==='used'?1:0),'actual-use',e)
    const held=acquired[0]?.[2]?.to??null
    if(held===site)must(birth&&birth.seq<c.seq&&reads(e,'e:'+site,birth.seq)&&
      views[visitor].observations.some(o=>o.ref===e.id&&o.topic==='using'&&o.subject===site),'use-evidence',e)
    return {at:c.at,seq:c.seq,ordinal:c.ordinal,available:c.available,attempt:c.attempt,held,
      outcome:c.outcome,afterExit:c.at>after}
  })
  const pickups=events.filter(e=>e.actor===caregiver&&e.action.op==='take'&&e.action.item===article&&e.result.code==='taken')
  const place=first(events,e=>e.action.op==='place'&&e.action.item===article&&e.result.code==='stable')
  if(contribution.length){
    must(place&&place.actor===caregiver&&place.action.on===surface,'visible-medium')
    for(const received of contribution)
      must(reads(bySeq(received.seq),edge('on',article,surface),place.seq),'route-occupied')
  }
  const loan=trace.obligations.find(x=>x.item===surface)
  const water=book.entities.filter(e=>Object.hasOwn(e.v,'water'))
  const amountBefore=water.reduce((n,x)=>n+x.v.water,0)
  const amountAfter=[...end.rows].filter(([k,r])=>k.startsWith('e:')&&Object.hasOwn(r.v,'water'))
    .reduce((n,[,e])=>n+e.v.water,0)
  must(amountBefore===amountAfter,'public-water-budget')
  const ongoing=tasks.map(([key,t])=>({key,due:t.due,watch:t.watch}))
  const displayUses=activity.filter(row=>row.held===site)
  const remaining=displayUses.filter(row=>row.afterExit)
  const lowIntent=goals.some(g=>g.kind==='care'&&g.history.some(x=>x.state==='deferred')&&
    !g.history.some(x=>x.state==='adopted')&&g.priority.pressure<=g.priority.interest)
  const classification=trace.technical?'technical':lowIntent&&!contact?'autonomous-calm':!contact?'no-contact':
    !displayUses.length?'contact-without-later-use':remaining.length?'post-exit-effect':'later-use-only'
  const versions=contact?[...press,...independent,...contribution]
    .map(x=>({seq:x.seq,at:x.at,wrote:x.to,value:x.after,previous:bySeq(x.seq).reads.find(([k])=>k==='e:'+x.to)?.[1]})):[]
  const firstConsidered=goals.find(g=>g.kind==='care')
  return {ids,classification,amountBefore,amountAfter,pressure:press,independent,contribution,versions,contact,
    basin:end.entity(basin).v.water,observed:atFirst,
    item:article?{origin:book.start,on:first(book.links,x=>x.kind==='on'&&x.from===article)?.to??null,
      decision:firstConsidered?.opened??null,attempts:pickups.map(mark),placement:mark(place),loan:loan??null,
      finalWater:end.entity(article).v.water,holder:end.first('held',article),resting:end.first('on',article)}:null,
    space:{birth:mark(birth),attempts:natural.map(e=>({...mark(e),result:e.result.code})),
      stillPresent:!!end.entity(site),usageAtEnd:end.links('uses',null,site).length},
    lifecycle:{lastWindow:mark(settled),release:mark(freed),end:mark(terminal),
      laterAttempts:choices.filter(x=>x.subject===caregiver&&x.at>after).length,
      subscriptions:activeTail.length,remaining:ongoing},
    usage:activity,siteUses:displayUses.map(x=>x.at),legacyUses:remaining.map(x=>x.at)}
}
module.exports={identify,observe}
