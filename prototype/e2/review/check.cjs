'use strict'
const {auditFacts,must,equal,sorted}=require('./ledger.cjs')
const {reconstruct,active,feasible,keyOf,point}=require('./matrix.cjs')
const key=w=>keyOf(w.subject,w.ordinal)
const index=xs=>new Map(xs.map(x=>[key(x),x]))
const site=(w,id)=>w.sites.find(s=>s.target===id)
const accepted=w=>w.outcome==='used'?w.attempt:null
// Interest offsets every site's score by the same amount. Its only possible
// independent effect here is crossing the threshold for taking any action.
const wouldAct=(w,interest)=>interest>0&&w.sites.some(s=>feasible(w,s)&&s.quality+interest>1)
const observation=w=>({available:sorted(w.available),interest:w.interest,attempt:w.attempt,
  use:accepted(w),outcome:w.outcome})
const setDifference=(left,right)=>left.filter(x=>!right.includes(x))
function subtract(book,remove){
  return {...book,entities:book.entities.filter(e=>!remove.has(e.id)),
    links:book.links.filter(l=>!remove.has(l.from)&&!remove.has(l.to))}
}

function compare(primary,alternative,removed,variant){
  const fixed=variant==='fixed'
  const controls=index(alternative.opportunities)
  const deltas=[],unrelated=[],pairs=new Map(),previous=new Map()
  const actualGrants=new Set()
  for(const a of primary.opportunities){
    if(a.subject===removed)continue
    const b=controls.get(key(a))
    must(b&&a.at===b.at,'opportunity-pair')
    const left=observation(a),right=observation(b)
    must(!fixed||b.mode==='fixed','fixed-control')
    must(!fixed||a.attempt===b.attempt,'fixed-intent')
    const opportunities=!equal(left.available,right.available)
    const outcome=left.outcome!==right.outcome
    const use=left.use!==right.use
    const interest=left.interest!==right.interest
    const proposal=left.attempt!==right.attempt
    const visible=opportunities||use||outcome
    const item={a,b,interest,proposal,opportunities,outcome,use,visible,
      mediators:[],earlier:previous.get(a.subject)}
    pairs.set(key(a),item)
    previous.set(a.subject,key(a))
    if(use)actualGrants.add(key(a))
    if(!interest&&!opportunities)must(!proposal,'unrelated-proposal')
    if(!visible&&!interest&&!proposal){
      unrelated.push({variant,...point(a)})
      continue
    }
    const delta={variant,...point(a),otherSeq:b.seq,ordinary:left,alternative:right}
    deltas.push(delta)
    item.delta=delta
  }
  must(pairs.size===controls.size,'alternative-extra')

  // A later option can be lost to a changed occupancy, not merely because
  // somebody read the same old weather twice. Substitute one active grant
  // while holding the rest of that later opportunity's inputs fixed.
  for(const p of pairs.values()){
    const {a,b}=p
    const causal=(via,target,source,other={})=>p.mediators.push({via,target,source,...other})
    const direct=source=>source.subject===removed
    for(const x of a.sites){
      const y=site(b,x.target)
      must(y&&x.capacity===y.capacity&&x.compatible===y.compatible,'resource-identity')
      const availability=feasible(a,x)!==feasible(b,y)
      const competing=p.outcome&&a.attempt===x.target&&a.attempt===b.attempt&&feasible(a,x)&&feasible(b,y)
      if(!availability&&!competing)continue
      if(availability&&x.water!==y.water&&
        (feasible(a,x,y.water)!==feasible(a,x)||feasible(b,y,x.water)!==feasible(b,y)))
        causal('water',x.target,null,{ordinary:x.water,alternative:y.water})
      const aKeys=x.leases.map(key),bKeys=y.leases.map(key)
      for(const [from,other,one,two] of [[x,y,aKeys,bKeys],[y,x,bKeys,aKeys]]){
        const positions=from.leases.length
        if(positions<=other.leases.length)continue
        for(const held of from.leases){
          if(!setDifference(one,two).includes(key(held)))continue
          must(direct(held)||actualGrants.has(key(held)),'unrelated-occupancy')
          const without=feasible(a,from,from.water,positions-1)
          const withOne=feasible(a,other,other.water,other.leases.length+1)
          if(competing||without!==feasible(a,from)||withOne!==feasible(a,other))
            causal('occupied',x.target,key(held),{ordinary:aKeys,alternative:bKeys})
        }
      }
    }
    if(p.interest){
      const earlier=pairs.get(p.earlier)
      must(earlier&&a.fatigue>0,'unrelated-interest')
      const x=earlier.a,y=earlier.b
      must(a.interest===Math.max(0,x.interest-(accepted(x)?x.fatigue:0))&&
        b.interest===Math.max(0,y.interest-(accepted(y)?y.fatigue:0)),'interest-history')
      // Keep a changed intensity as a carrier. It becomes a scored consequence
      // only if a subsequent independent proposal can actually differ.
      causal('interest',null,key(x),{ordinary:a.interest,alternative:b.interest})
    }
    if(p.outcome&&a.attempt!==null&&a.attempt===b.attempt&&
      a.available.includes(a.attempt)&&b.available.includes(b.attempt)){
      const prior=(records,w)=>records.filter(c=>c.at===w.at&&c.rank<w.rank&&c.attempt===w.attempt&&
        c.available.includes(w.attempt)).map(key)
      const original=prior(primary.opportunities,a),alternativeClaims=prior(alternative.opportunities,b)
      const members=original.length>alternativeClaims.length?setDifference(original,alternativeClaims):
        setDifference(alternativeClaims,original)
      for(const k of members)causal('contest',a.attempt,k,{ordinary:original,alternative:alternativeClaims})
      must(p.mediators.some(m=>m.via==='contest'||m.via==='occupied'),'unrelated-arbitration')
    }
    if(p.opportunities)must(p.mediators.some(m=>m.via==='water'||m.via==='occupied'),'unexplained-availability')
    if(p.delta)p.delta.evidence=p.mediators
  }
  return {variant,pairs,deltas,unrelated}
}

function supported(interaction,alone,removed){
  for(const source of interaction.sources){
    if(source.subject!==removed)continue
    if(interaction.kind==='flow'){
      if(alone.writes.some(w=>w.kind==='flow'&&w.subject===removed&&w.at===source.at&&
        w.amount>0&&w.source===source.source&&w.destination===source.destination))return true
    }else{
      const origin=alone.opportunities.find(w=>key(w)===key(source))
      if(origin&&accepted(origin)===interaction.target)return true
    }
  }
  return false
}
function firstImpact(interaction,control){
  const affected=[]
  for(const person of interaction.affected){
    const pair=control.pairs.get(key(person))
    if(!pair)continue
    const {a,b}=pair
    const target=interaction.target
    if(interaction.kind==='competition'){
      if(a.outcome==='contested'&&b.outcome==='used'&&a.attempt===target&&b.attempt===target)affected.push(key(a))
    }else if(a.available.includes(target)!==b.available.includes(target))affected.push(key(a))
  }
  return affected
}
function descendants(start,at,comparison){
  const reachable=new Set(start),effects=[],state=new Set()
  const ordered=[...comparison.pairs.values()].sort((x,y)=>x.a.at-y.a.at||x.a.rank.localeCompare(y.a.rank))
  for(const p of ordered){
    if(p.a.at<=at)continue
    const links=p.mediators.filter(m=>{
      if(!m.source)return false
      if(m.via==='interest')return state.has(m.source)||
        reachable.has(m.source)&&comparison.pairs.get(m.source)?.use
      return reachable.has(m.source)
    })
    if(!links.length)continue
    if(links.some(m=>m.via==='interest'))state.add(key(p.a))
    if(!p.visible)continue
    const witnesses=links.filter(m=>m.via!=='interest'||p.proposal&&
      [p.a,p.b].some(w=>wouldAct(w,p.a.interest)!==wouldAct(w,p.b.interest)))
    if(!witnesses.length)continue
    reachable.add(key(p.a))
    effects.push({...point(p.a),via:witnesses,ordinary:observation(p.a),alternative:observation(p.b)})
  }
  return effects
}

function assess({ordinary,deleted,fixed,alone,removed}){
  const source=ordinary.book.entities.find(e=>e.id===removed)
  must(source&&(source.caps.includes('flow')||active(source)),'deletion-source')
  const drop=new Set([removed]),others=new Set(ordinary.book.entities.filter(active)
    .map(e=>e.id).filter(id=>id!==removed))
  for(const x of [deleted,fixed]){
    must(equal(x.book,subtract(ordinary.book,drop)),'counterfactual-book')
  }
  must(equal(alone.book,subtract(ordinary.book,others)),'solo-book')
  for(const x of [deleted,fixed,alone])must(x.now===ordinary.now,'unequal-horizon')
  const baseline=reconstruct(ordinary),counter=reconstruct(deleted),locked=reconstruct(fixed),isolated=reconstruct(alone)
  for(const x of [baseline,counter,locked,isolated])must(!x.counts.technical,'technical-interruption')
  for(const x of [baseline,counter,isolated]){
    must(x.opportunities.every(w=>w.mode==='free'&&w.outcome!=='blocked'),'free-control')
  }
  const free=compare(baseline,counter,removed,'free')
  const replay=compare(baseline,locked,removed,'fixed')
  const aftereffects=[],excluded=[...baseline.excluded],interactions=[]
  for(const i of baseline.interactions){
    const independent=supported(i,isolated,removed)
    const changed=firstImpact(i,free),held=firstImpact(i,replay)
    const both=changed.filter(key=>held.includes(key))
    const verified=independent&&both.length>0
    interactions.push({...i,independent,changed,held,verified})
    if(!verified){
      const reason=!i.sources.some(s=>s.subject===removed)?'not-this-deletion':
        !independent?'missing-solo-witness':'not-reproduced-at-crossing'
      excluded.push({id:i.id,reason})
      continue
    }
    const alternatives=descendants(both,i.at,free)
    const repeats=descendants(both,i.at,replay)
    if(alternatives.length){
      aftereffects.push({id:i.id,kind:i.kind,target:i.target,at:i.at,seq:i.seq,
        affected:both,later:alternatives,fixed:repeats,fixedAlso:alternatives.some(
          a=>repeats.some(b=>key(a)===key(b)))})
    }else excluded.push({id:i.id,reason:'no-later-mediated-change'})
  }
  return {interactions,aftereffects,excluded,
    firstDifference:[free,replay].flatMap(x=>x.deltas.slice(0,1)),
    differences:[...free.deltas,...replay.deltas],unrelated:[...free.unrelated,...replay.unrelated],
    counts:{ordinary:baseline.counts,deleted:counter.counts,fixed:locked.counts,alone:isolated.counts,
      interactions:interactions.length,aftereffects:aftereffects.length,verified:interactions.filter(x=>x.verified).length}}
}
module.exports={reconstruct,assess,auditFacts}
