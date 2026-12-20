'use strict'
// Offline review. Only the two existing public archives are read. No project runtime imports.
const fs=require('node:fs'),z=require('node:zlib'),crypto=require('node:crypto')
const assert=require('node:assert/strict'),eq=assert.deepEqual
const hash=b=>crypto.createHash('sha256').update(b).digest('hex')
const sha=x=>hash(JSON.stringify(x))
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const sorted=x=>[...x].sort()
const who=x=>x.subject+'#'+x.ordinal
const n=(rows,p)=>rows.filter(p).length
const unique=(rows,f)=>[...new Map(rows.map(x=>[f(x),x])).values()]
const isPerson=e=>e.caps.some(c=>c==='routine'||c==='market')
const sub=(book,exclude)=>({...book,entities:book.entities.filter(e=>!exclude.has(e.id)),
  links:book.links.filter(l=>!exclude.has(l.from)&&!exclude.has(l.to))})
function reconstruct(t){
  const {book,events}=t
  eq([t.next,t.now,t.tasks],[null,12,[]])
  const byId=new Map(book.entities.map(x=>[x.id,x]))
  const siteOf=x=>book.links.find(l=>l.kind==='at'&&l.from===x)?.to
  const people=book.entities.filter(isPerson)
  const sites=book.entities.filter(x=>x.caps.includes('station')).sort((a,b)=>a.v.ticket-b.v.ticket)
  const water=new Map(book.entities.map(e=>[e.id,e.v.water]))
  const interest=new Map(people.map(x=>[x.id,x.v.interest]))
  const entries=new Map(),leases=new Map(),schedule=new Set()
  for(const {id,v} of people){
    assert.ok(v.attention===true||v.consent===true&&v.units>0)
    for(let i=0;i<v.cycles;i++)schedule.add([book.start+v.delay+i*v.period,id,i+1].join('/'))
  }
  const observations=[]
  let seq=1,clock=0
  for(const e of events){
    eq(e.seq,++seq)
    const at=e.at
    assert.ok(at>=clock&&at<=12)
    clock=at
    const diff=e.changes.filter(([k])=>k.startsWith('r:uses:'))
    for(const [k,b,a] of e.changes)if(k.startsWith('o:'))observations.push(a)
    if(e.action.op==='flow'){
      const origin=e.action.subject,v=byId.get(origin).v
      const path=kind=>book.links.find(l=>l.from===origin&&l.kind===kind).to
      const x=path('inlet'),y=path('outlet')
      const moved=Math.min(water.get(x),byId.get(y).limits.water-water.get(y),v.rate)
      eq([at,e.result.amount,v.open,v.cycles],[book.start+v.period,moved,true,1])
      for(const [k,step] of [[x,-moved],[y,+moved]]){
        const [,b,a]=e.changes.find(([name])=>name==='e:'+k)
        eq(b.v.water,water.get(k)); water.set(k,water.get(k)+step);eq(a.v.water,water.get(k))
      }
      continue
    }
    if(e.action.op==='release'){
      const id=e.action.subject,r=leases.get(id)
      eq([r.end,diff.length,diff[0][1].from,diff[0][1].to,diff[0][2]],[at,1,id,r.attempt,null])
      leases.delete(id)
      continue
    }
    eq(e.action.op,'window')
    assert.ok([...leases.values()].every(d=>d.end>at))
    const proposals=[]
    for(const w of e.audit.windows){
      const id=w.subject,v=byId.get(id).v
      assert.ok(schedule.delete([at,id,w.ordinal].join('/')))
      assert.ok(!leases.has(id))
      const local=sites.filter(s=>siteOf(s.id)===siteOf(id))
      const perceived=local.map(s=>{
        const free=s.v.capacity-n([...leases.values()],d=>d.attempt===s.id)
        const level=water.get(s.id)
        return {slot:s.v.ticket,services:sorted(s.v.services),quality:s.v.quality,
          water:level,free,distance:0,open:s.v.active,
          eligible:s.v.active&&s.v.services.includes(v.need)&&v.low<=level&&level<=v.high&&free>0}
      })
      const entropy=sha([book.seed,v.ticket,w.ordinal])
      const self={need:v.need,interest:interest.get(id),low:v.low,high:v.high}
      const menu=perceived.filter(s=>s.open&&s.free).slice(0,2).map(s=>s.slot)
      eq(w.input,{self,perceived,public:menu,entropy})
      const feasible=local.filter((_,i)=>perceived[i].eligible)
      eq(w.available,feasible.map(s=>s.id))
      const potential=feasible.filter(s=>self.interest>0&&self.interest+s.v.quality>1)
      const quality=Math.max(...potential.map(s=>s.v.quality))
      const top=potential.filter(s=>s.v.quality===quality)
      top.sort((a,b)=>sha([entropy,a.v.ticket]).localeCompare(sha([entropy,b.v.ticket])))
      if(w.mode==='free')eq(w.attempt,top[0]?.id??null)
      else eq(w.mode,'fixed')
      const rank=sha([book.seed,at,v.ticket])
      const d={key:who(w),id,at,input:w.input,available:sorted(w.available),mode:w.mode,
        attempt:w.attempt,outcome:w.outcome,interest:self.interest,ties:top.length,rank,
        users:Object.fromEntries(local.map(s=>[s.id,[...leases.values()].filter(r=>r.attempt===s.id).map(r=>r.key)])),
        remaining:perceived[local.findIndex(s=>s.id===w.attempt)]?.free}
      proposals.push(d)
      entries.set(d.key,d)
    }
    for(const d of proposals){
      const ahead=n(proposals,x=>x.rank<d.rank&&x.attempt===d.attempt&&x.available.includes(x.attempt))
      const expected=d.attempt===null?'wait':!d.available.includes(d.attempt)?'blocked':ahead>=d.remaining?'contested':'used'
      eq(d.outcome,expected)
      d.use=expected==='used'?d.attempt:null
      if(!d.use)continue
      const grant=diff.find(([,b,a])=>b===null&&a.from===d.id)
      eq([grant[2].to,grant[2].since],[d.use,d.at])
      const v=byId.get(d.id).v
      d.end=d.at+v.duration
      leases.set(d.id,d)
      interest.set(d.id,Math.max(0,d.interest-(v.fatigue??0)))
    }
    eq(diff.length,n(proposals,d=>d.use))
  }
  eq([leases.size,schedule.size],[0,0])
  return {entries,observations}
}
function publicChoice(d){return {available:d.available,interest:d.interest,attempt:d.attempt,use:d.use,outcome:d.outcome}}
function core(d){return [d.key,d.at,d.available,d.attempt,d.use,d.outcome]}
function signature(entries){return sha([...entries.values()].map(core))}

// Quantity after all events at a boundary, not the first textual log change.
// Initial source deletion is known at T=0 and is recorded separately.
function worldFrames(t){
  const stock={},occupied={}
  for(const e of t.book.entities)if(Object.hasOwn(e.v,'water'))stock['water.'+e.id]=e.v.water
  const frames=[]
  for(let at=0;at<=t.now;at++){
    for(const e of t.events.filter(e=>e.at===at)){
      for(const [k,b,a] of e.changes){
        if(k.startsWith('e:')&&a.v.water!==b.v.water){
          const name='water.'+a.id
          eq(stock[name],b.v.water)
          stock[name]=a.v.water
        }else if(k.startsWith('r:uses:')){
          const name='uses.'+(a??b).from
          eq(occupied[name]??null,b?.to??null)
          if(a)occupied[name]=a.to
          else delete occupied[name]
        }
      }
    }
    frames.push({...stock,...occupied})
  }
  return frames
}
function changes(before,after){
  const fields={}
  for(const k of sorted(new Set([...Object.keys(before),...Object.keys(after)])))
    if(!same(before[k],after[k]))fields[k]=[before[k]??null,after[k]??null]
  return fields
}
function visible(w){
  const {self,public:menu,perceived}=w.input
  const flattened={public:menu}
  for(const [k,v] of Object.entries(self))flattened['self.'+k]=v
  for(const s of perceived)for(const [k,v] of Object.entries(s))if(k!=='slot')flattened['slot.'+s.slot+'.'+k]=v
  return flattened
}
function firstLayer(rows,key){
  const differing=rows.filter(d=>Object.keys(d[key]).length)
  if(!differing.length)return null
  const at=Math.min(...differing.map(d=>d.at))
  return {at,fields:Object.fromEntries(differing.filter(d=>d.at===at).map(d=>[d.key,d[key]]))}
}
function profile(main,alt,common,first){
  eq(main.frames[0],alt.frames[0])
  const physical=main.frames.map((state,at)=>({at,fields:changes(state,alt.frames[at])}))
    .find(row=>Object.keys(row.fields).length)??null
  const rows=common.map(a=>{
    const b=alt.entries.get(a.key)
    eq(a.input.entropy,b.input.entropy)
    eq(a.input.perceived.map(s=>s.slot),b.input.perceived.map(s=>s.slot))
    const input=changes(visible(a),visible(b))
    eq(!!Object.keys(input).length,!same(a.input,b.input))
    const decision=changes(publicChoice(a),publicChoice(b))
    const only=field=>Object.hasOwn(decision,field)?{[field]:decision[field]}:{}
    return {key:a.key,at:a.at,input,decision,attempt:only('attempt'),use:only('use'),outcome:only('outcome')}
  })
  const input=firstLayer(rows,'input'),decision=firstLayer(rows,'decision')
  if(first){
    eq(decision.at,first.at)
    assert.ok(Object.hasOwn(decision.fields,who(first)))
  }else eq(decision,null)
  const order=!input&&!decision?'neither':!input?'decisionOnly':!decision?'inputOnly':
    input.at<decision.at?'inputEarlier':input.at>decision.at?'decisionEarlier':'sameBoundary'
  return {physical,input,decision,attempt:firstLayer(rows,'attempt'),use:firstLayer(rows,'use'),
    outcome:firstLayer(rows,'outcome'),order,downstream:[]}
}
function statsFor(pairs,profiles){
  const out={pairs:pairs.length}
  for(const mode of ['free','fixed']){
    const records=pairs.map(x=>profiles[x[mode]])
    const count=fn=>records.filter(fn).length
    const order={}
    for(const k of ['neither','inputOnly','decisionOnly','inputEarlier','decisionEarlier','sameBoundary'])
      order[k]=count(x=>x.order===k)
    eq(Object.values(order).reduce((a,b)=>a+b,0),records.length)
    const totals={}
    for(const key of ['physical','input','decision','attempt','use','outcome'])totals[key]=count(x=>x[key]!==null)
    const later=x=>x.downstream.flatMap(s=>s.effects)
    const has=field=>x=>later(x).some(d=>Object.hasOwn(d.changes,field))
    out[mode]={...totals,order,
      downstream:{contrasts:count(x=>later(x).length>0),affectedOpportunities:records.reduce((n,x)=>n+new Set(later(x).map(d=>d.key)).size,0),
        availability:count(has('available')),attempt:count(has('attempt')),use:count(has('use')),outcome:count(has('outcome')),
        availabilityOnly:count(x=>later(x).length&&later(x).every(d=>same(Object.keys(d.changes),['available'])))}}
  }
  return out
}
function summarizeProfiles(pairs,profiles){
  const base=pairs.filter(x=>x.case.includes('-none-'))
  const primary=p=>p.prescribed
  const ordinary=base.filter(x=>x.case.endsWith('-ordinary'))
  const summary={}
  for(const [name,list] of Object.entries({all:pairs,prescribed:pairs.filter(primary),additional:pairs.filter(x=>!primary(x)),
    base,ordinary,ordinaryPrescribed:ordinary.filter(primary)}))summary[name]=statsFor(list,profiles)
  return summary
}

function compare(r,v,book,lookup,stats,pairs,profiles){
  const original=lookup(r.trace)
  const proofs=v.proofs
  const prescribed=r.kind==='ordinary'||r.kind==='restore'
  eq(n(proofs,p=>p.prescribed),+prescribed)
  const expected=new Set(v.interactions.flatMap(i=>i.sources.map(s=>s.subject)))
  if(prescribed)expected.add(r.removed)
  eq(sorted(expected),sorted(proofs.map(p=>p.subject)))
  const material=new Set(),repeat=new Set(),pre=new Set(),verified=new Set()
  for(const p of proofs){
    const id=p.subject,deleted=sub(book,new Set([id]))
    const only=sub(book,new Set(book.entities.filter(isPerson).map(e=>e.id).filter(x=>x!==id)))
    stats.ablation++
    eq(lookup(p.deleted).book,deleted)
    eq(lookup(p.fixed).book,deleted)
    eq(lookup(p.alone).book,only)
    if(p.prescribed){
      eq(p.subject,r.removed)
      stats.preAblation++
    }
    const outputs={},profileByMode={}
    eq(p.firstDifference.length,n(['free','fixed'],mode=>p.differences.some(d=>d.variant===mode)))
    for(const [mode,index] of [['free',p.deleted],['fixed',p.fixed]]){
      const other=lookup(index)
      const common=[...original.entries.values()].filter(d=>d.id!==id)
      eq(common.length,other.entries.size)
      const actual=[]
      for(const a of common){
        const b=other.entries.get(a.key)
        eq([a.at,b.mode],[b.at,mode])
        if(mode==='fixed')eq(a.attempt,b.attempt)
        if(b.outcome==='blocked')stats.blocked++
        const pair=[publicChoice(a),publicChoice(b)]
        if(!same(...pair))actual.push(a)
      }
      const written=p.differences.filter(x=>x.variant===mode)
      eq(actual.map(x=>x.key),written.map(who))
      for(const d of written){
        eq(publicChoice(original.entries.get(who(d))),d.ordinary)
        eq(publicChoice(other.entries.get(who(d))),d.alternative)
      }
      const first=p.firstDifference.find(x=>x.variant===mode)
      eq(first,written[0])
      eq(first?.at,actual[0]?.at)

      if(first)stats.changedControls++
      if(first&&actual[0].at!==Math.min(...actual.map(d=>d.at)))throw Error('order')
      profileByMode[mode]=profile(original,other,common,first)
      outputs[mode]=other.entries
    }
    for(const i of v.interactions){
      const own=i.sources.find(s=>s.subject===id)
      if(!own)continue
      const witness=lookup(p.alone)
      const solo=i.kind==='flow'?witness.events.some(e=>e.action.op==='flow'&&e.action.subject===id&&e.at===own.at&&e.result.amount>0):
        witness.entries.get(who(own))?.use===i.target
      eq([i.affected.length,i.sources.length],[1,1])
      const cross=i.affected[0]
      const target=i.target
      const a=original.entries.get(who(cross))
      eq(a.at,i.at)
      eq(cross.at,i.at)
      assert.ok(own.at<=i.at)
      if(i.kind==='flow'){
        assert.ok(original.events.some(e=>e.action.op==='flow'&&e.at===own.at&&
          e.action.subject===id&&e.changes.some(([k,b,c])=>k==='e:'+target&&c.v.water>b.v.water)))
      }else{
        const origin=original.entries.get(who(own))
        eq(origin.use,target)
        if(i.kind==='entry')assert.ok(origin.at===own.at&&origin.at<a.at&&a.at<origin.end)
        else if(i.kind==='release')assert.ok(origin.end===own.at&&origin.end<=a.at)
        else eq([i.kind,origin.at],['competition',a.at])
      }
      const impact=b=>i.kind==='competition'?
        a.outcome==='contested'&&b.outcome==='used'&&a.attempt===target&&b.attempt===target:
        a.available.includes(target)!==b.available.includes(target)
      const valid=solo&&impact(outputs.free.get(a.key))&&impact(outputs.fixed.get(a.key))
      eq(valid,p.interactions.find(x=>x.id===i.id).verified)
      if(!valid)continue
      verified.add(i.id)
      // Verify mediation exclusively by an earlier actual lease on the changed site.
      // No review IDs, declared downstream labels or delta causes are used to build the chain.
      const later={}
      for(const [mode,alt] of Object.entries(outputs)){
        const reached=new Set([a.key])
        const changed=[],effects=[]
        for(const x of original.entries.values()){
          if(x.id===id||x.at<=a.at)continue
          const y=alt.get(x.key)
          const targets=[...new Set([...x.available,...y.available])].filter(q=>x.available.includes(q)!==y.available.includes(q))
          const through=[]
          for(const q of targets)for(const k of reached){
            const left=x.users[q].includes(k),right=y.users[q].includes(k)
            const change=left!==right&&original.entries.get(k).at<x.at
            if(change){
              const active=left?original.entries.get(k):alt.get(k)
              eq(active.use,q)
              assert.ok(active.end>x.at)
              // Releasing only this lease must restore the missing option,
              // even when the two books have different water quantities.
              const blocked=left?x:y,open=left?y:x
              eq([blocked.available.includes(q),open.available.includes(q)],[false,true])
              const station=book.entities.find(e=>e.id===q)
              eq(blocked.users[q].length,station.v.capacity)
              const slot=blocked.input.perceived.find(s=>s.slot===station.v.ticket)
              const self=blocked.input.self
              assert.ok(slot.open&&slot.free===0&&slot.services.includes(self.need)&&
                self.low<=slot.water&&slot.water<=self.high)
              through.push({source:k,site:q,branch:left?'original':mode,from:active.at,until:active.end})
            }
          }
          if(!through.length)continue
          effects.push({key:x.key,at:x.at,changes:changes(publicChoice(x),publicChoice(y)),through})
          reached.add(x.key)
          changed.push(x.key)
        }
        later[mode]=changed
        if(changed.length)profileByMode[mode].downstream.push({cross:i.id,at:a.at,recipient:a.key,effects})
      }
      const reported=p.aftereffects.find(c=>c.id===i.id)
      eq(later.free,reported?.later.map(who)??[])
      if(!later.free.length){eq(later.fixed,[]);continue}
      material.add(i.id)
      eq(later.fixed,reported.fixed.map(who))
      const also=later.free.some(k=>later.fixed.includes(k))
      eq(also,reported.fixedAlso)
      if(also)repeat.add(i.id)
      if(p.prescribed)pre.add(i.id)

    }
    const row={case:r.id,removed:id,prescribed:p.prescribed}
    for(const [mode,record] of Object.entries(profileByMode)){
      let i=profiles.findIndex(q=>same(q,record))
      if(i===-1)i=profiles.push(record)-1
      row[mode]=i
    }
    pairs.push(row)
  }
  eq([r.verified,r.later,r.fixedLater,r.prespecified],[verified.size,material.size,repeat.size,!!pre.size])
  eq(r.label,material.size?'effect':v.interactions.length?'interaction':'quiet')
}

function analyze(version){
  const read=name=>fs.readFileSync('evidence/e22/'+version+'/'+name)
  const json=name=>JSON.parse(read(name+'.json'))
  const {summary,rows}=json('cases')
  const started=json('started'),lock=json('lock'),index=json('deterministic')
  eq(index.lock,hash(read('lock.json')))
  eq(index.lock,started.lock)
  assert.ok(Date.parse(started.start)>Date.parse(lock.sealedAt))
  eq(index.result,hash(read('cases.json')))
  eq(index.reading,hash(read('reading.md')))
  eq(summary,json('metrics'))
  eq(rows.map(({id,input,overlay})=>({id,input,overlay})),lock.trials)
  const archive=JSON.parse(z.gunzipSync(read('evidence.json.gz')))
  eq(sorted(Object.keys(archive)),index.vaultKeys)
  const refs=new Map(),traces=new Map()
  for(const [k,v] of Object.entries(archive)){
    eq(k,sha(v))
    if(!v.book)continue
    const normalizedTrace={...v,events:v.events.map(e=>{
      eq(e.rule,version==='open-1'?'offline/2':'offline/2.2')
      return {...e,rule:'(edition)'}
    })}
    refs.set(k,sha(normalizedTrace))
    traces.set(k,{...v,...reconstruct(v),frames:worldFrames(v)})
  }
  const normalize=x=>JSON.parse(JSON.stringify(x,(k,v)=>refs.get(v)??v))
  for(const [k,v] of Object.entries(archive))if(!v.book)refs.set(k,sha(normalize(v)))
  const lookup=x=>traces.get(x)
  const stats={version,registered:rows.length,archiveObjects:Object.keys(archive).length,traces:traces.size,ablation:0,
    preAblation:0,blocked:0,changedControls:0}
  const pairs=[],profiles=[]
  const rowsById=new Map(rows.map(r=>[r.id,r]))
  eq(rows.flatMap(x=>x.runs).length,index.runs)
  for(const r of rows)for(const run of r.runs){
    const t=lookup(run.id)
    eq([run.bytes,run.events,run.opportunities],[Buffer.byteLength(JSON.stringify(archive[run.id])),t.events.length,t.entries.size])
  }
  for(const r of rows){
    const main=lookup(r.trace)
    eq(r.input,sha(main.book))
    eq(main.entries.size,r.counts.opportunities)
    eq(r.counts.observations,main.observations.length)
    assert.ok([...main.entries.values()].every(d=>d.mode==='free'))
    const base=lookup(rowsById.get([r.domain,r.seed,'none',r.kind].join('-')).trace)
    const residents=new Set(base.book.entities.filter(isPerson).map(e=>e.id))
    const unaltered=x=>[...x.entries.values()].filter(d=>residents.has(d.id)).map(d=>[core(d),d.input])
    eq(unaltered(main),unaltered(base))
    eq(main.observations.filter(v=>residents.has(v.who)),base.observations)
    if(r.kind==='restore')eq(r.trace,rowsById.get(r.group+'-ordinary').trace)
    for(const p of archive[r.review].proofs)if(p.prescribed)eq(p.deleted,rowsById.get(r.group+'-delete').trace)
    compare(r,archive[r.review],main.book,lookup,stats,pairs,profiles)
  }
  const none=rows.filter(x=>x.change==='none')
  const count=list=>{
    const decisions=list.flatMap(r=>[...lookup(r.trace).entries.values()])
    return {runs:list.length,distinctInput:unique(list,r=>r.input).length,structuralInput:unique(list,r=>sha({...lookup(r.trace).book,seed:null})).length,
      realizedDecisionPatterns:unique(list,r=>signature(lookup(r.trace).entries)).length,
      preEffect:n(list,r=>r.prespecified),anyEffect:n(list,r=>r.later>0),fixed:n(list,r=>r.fixedLater>0),
      candidateOnly:n(list,r=>r.interactions>0&&r.verified===0),verifiedNoLater:n(list,r=>r.verified>0&&r.later===0),
      quiet:n(list,r=>!r.interactions),choices:decisions.length,multi:n(decisions,d=>d.available.length>1),
      ties:n(decisions,d=>d.ties>1),contestsLost:n(decisions,d=>d.outcome==='contested'),wait:n(decisions,d=>d.outcome==='wait')}
  }
  stats.all=count(rows)
  stats.base=count(none)
  stats.ordinary=count(none.filter(r=>r.kind==='ordinary'))
  stats.distinctBase=count(unique(none,r=>r.input))
  stats.byFamily=Object.fromEntries(['hydrology','trading','scarcity'].map(k=>[k,count(none.filter(x=>x.kind==='ordinary'&&x.domain===k))]))
  for(const [key,set] of [['all',stats.all],['primary',stats.base],['distinctBase',stats.distinctBase]]){
    const registered=summary[key]
    eq([set.runs,set.preEffect,set.anyEffect,set.fixed,set.candidateOnly+set.verifiedNoLater,set.quiet],
      [registered.runs,registered.registeredEffects,registered.effect,registered.alsoFixed,registered.interaction,registered.quiet])
  }
  eq(pairs.length,stats.ablation)
  const canon=normalize(rows).map(r=>({...r,runs:r.runs.map(({bytes,...record})=>record)}))
  const edition={version,lock:index.lock,deterministic:hash(read('deterministic.json')),cases:index.result,archive:hash(read('evidence.json.gz')),objects:index.vaultKeys.length,traces:traces.size,executionRecords:index.runs}
  return {edition,stats,pairs,profiles,normalized:{runs:sha(canon),rawHashes:sha(sorted(refs.values())),lockTrials:sha(lock.trials),summary:sha(summary)}}
}

const first=analyze('open-1'),second=analyze('open-2')
eq(first.normalized,second.normalized)
eq(first.pairs,second.pairs)
eq(first.profiles,second.profiles)
eq({...first.stats,version:'open-2'},second.stats)
const {pairs,profiles}=second
const totals=summarizeProfiles(pairs,profiles)
const receipt={
  schema:'public-pair-review/1',
  scope:{
    sample:'仅 open-1 与 open-2 已登记公开材料。每版 525 个删因项，按登记与删因主体计，每项各含自由和固定复演。两版共用同一份逐项清单，不能把两次回归相加。',
    chronology:'第 0 段的删项是 removed 指定实体及相连关系。physical 从第 1 段起按每段结束后的水量和实际占用人、场地比较，含被删者的占用。未比较初态以外的版本号、调度、印象、偏好、日志顺序和观察历史。',
    pairing:'输入和决定仅比较未被删去的共同主体，按同一本人和机会序号对齐，同段并列全部保留。input 指交给策略的 input，含公开候选、本人需要与所见场地属性。entropy 与场地代号顺序单独核为相同。未把整份审计、可读历史或其他人的私有信息当作其所见。',
    decision:'decision 为可选项、兴趣、申请、实际使用、裁决结果的首差异，逐一核对原 firstDifference。attempt 为申请，use 为实际取得的场地，outcome 为使用、等待、竞争落空或受阻。竞争可以先改变裁决，再改变更晚时段的输入。',
    method:'直接读取两份压缩证据，独立重建公开输入、资格、局部选择、冲突、占用与归还。交汇候选及删项范围取自原归档，重核候选及其后效。未重新抽样、运行引擎、生成候选外的新题或调用模型。structuralInput 只把种子置空后去重。realizedDecisionPatterns 按本人机会、时间、可选项、申请、实际使用与裁决结果组成的时序去重。',
    effect:'downstream 仅收前因能在单因支出现且交汇在自由和固定两支均核实后，更晚的一次机会因已连接的实际占用而改变可选集合。每个后续变化要能追溯占用者、场地和占用区间。只覆盖本公开样本实际出现的传递方式。',
    references:'pairs 的 free 和 fixed 是 profiles 的零基下标。profile 内各首差异值为 [原局,删因支]，null 表示该层没有差异。没有删因项的平静局不在 pairs 内，仍计入全部登记。统计中的 ordinary 为无干扰普通初态，prescribed 包含还原册。'
  },
  editions:[first.edition,second.edition],
  matched:{normalized:first.normalized,identicalPairs:true,identicalProfiles:true},
  registrations:first.stats.all,base:first.stats.base,distinctBase:first.stats.distinctBase,
  ordinary:first.stats.ordinary,ordinaryByFamily:first.stats.byFamily,
  fixedBlocked:first.stats.blocked,totals,pairs,profiles
}
const json=JSON.stringify(receipt,null,2)+'\n'
const [mode,filename,...bad]=process.argv.slice(2)
assert.ok(!bad.length)
const file='runs/causal-review/paired.json'
if(mode==='--write'){
  assert.ok(!filename)
  fs.mkdirSync('runs/causal-review',{recursive:true})
  fs.writeFileSync(file,json,{flag:'wx'})
}else if(mode==='--verify'){
  const selected=filename??file
  assert.ok(selected===file||/^evidence\/e22\/checks\/[a-zA-Z_0-9-]+\.json$/.test(selected))
  assert.ok(fs.readFileSync(selected).equals(Buffer.from(json)),'receipt differs')
}else assert.ok(mode===undefined&&!filename,'expected --write or --verify [evidence/e22/checks/<name>.json]')
console.log(JSON.stringify({bytes:Buffer.byteLength(json),sha256:hash(json),pairs:pairs.length,profiles:profiles.length,totals:totals.all},null,2))
