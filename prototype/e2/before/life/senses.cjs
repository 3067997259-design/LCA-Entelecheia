'use strict'
// Host-only projection. The actor receives plain visible values. Coordinates in
// the journal, source versions, other people's reservations and the raw ledger
// stay outside that packet.
const {Tables,Draft,edge,range,copy,demand}=require('../../kernel/store.cjs')
const {load,capable}=require('../../rules/ordinary.cjs')
const {visible,grounded,chain,location}=require('../../kernel/mechanics.cjs')
const {start}=require('../../rules/processes.cjs')
const X=require('../../rules/expansion.cjs')
const {roles}=require('./shape.cjs')

function index(book,events=[]){
  const tables=new Tables()
  const t=new Draft(tables,book.start,'origin')
  load(t,book)
  X.load(t,book.cells??[],book.seed)
  for(const e of book.entities)start(t,e)
  tables.apply({seq:1,reads:[],changes:t.changes()})
  for(const event of events)tables.apply(event)
  return tables
}

function sense(tables,at,profile,mask) {
  const id=profile.id
  const t=new Draft(tables,at,'local')
  const who=t.entity(id),here=location(t,id)
  const attention=who.v.attention&&!!here
  const observations=[],reads=new Map()
  const note=k=>{reads.set(k,tables.rev(k));return [k,tables.rev(k)]}
  for (const k of roles)reads.set('life/'+id+'/'+k,1)
  note('e:'+id)
  note(range('at',id))
  if(here)note(edge('at',id,here))
  const near=x=>attention&&location(t,x)===here&&visible(t,id,x)
  const own=x=>t.first('owner',x)===id
  const ref=(kind,from,to)=>note(edge(kind,from,to))
  const personal=(mode,topic,subject,value,source)=>{
    observations.push({at,mode,topic,subject,value,source})
  }
  const denied=[]
  for(const x of t.entries('eyes:'+id)){
    if(x.mode!=='heard'||!['lent','refused'].includes(x.topic)||x.ref.startsWith('mail-')||
       t.read('retired:'+x.ref))continue
    const source=note('o:'+id+':'+x.ref+':'+x.mode+':'+x.topic+':'+x.subject)
    personal('heard','response',x.subject,x.topic,source)
    if(x.topic==='refused'&&!denied.includes(x.subject))denied.push(x.subject)
  }
  const goods=[],surfaces=[],requests=[],grants=[]
  // Permissions remain obligations even after a temporary goal disappears or
  // the counterparty leaves. A standing initial access right has no loan event.
  for(const p of t.links('permit',null,id)){
    if(p.via==='origin')continue
    const source=ref('permit',p.from,id)
    grants.push(p.from)
    personal('own','permission',p.from,true,source)
  }
  if(attention){
    for(const item of t.byCap('portable')){
      const x=item.id
      if(!capable(item,'articulated')||!Object.hasOwn(item.v,'water')||!near(x))continue
      const holder=t.first('held',x),mine=own(x)
      if(!mine&&holder!==id)continue
      if(holder&&holder!==id)continue
      const source=note('e:'+x)
      if(mine)ref('owner',x,id)
      if(holder)ref('held',x,id)
      const on=t.first('on',x)
      if(on)ref('on',x,on)
      const measurable=!mask.some(m=>m.subject===id&&m.item===x)
      const water=measurable?item.v.water:null
      if(measurable)personal('seen','moisture',x,water,source)
      const canLift=!holder&&!t.first('fixed',x)&&!t.first('inside',x)&&
        !t.links('on',null,x).some(z=>near(z.from))
      goods.push({id:x,held:holder===id,on,canLift,opened:item.v.opened,area:item.v.area,water})
    }
    for(const s of t.byCap('surface')){
      const x=s.id
      if(!near(x))continue
      const source=note('e:'+x)
      const owner=t.first('owner',x)
      const close=!!owner&&near(owner)
      const permission=t.links('permit',x,id).length>0
      const requested=t.links('requested',x,id).length>0
      if(owner)ref('owner',x,owner)
      if(permission)ref('permit',x,id)
      if(requested)ref('requested',x,id)
      const access=!owner||owner===id||permission?'allowed':requested?'pending':
        denied.includes(x)?'declined':close?'ask':'private'
      // Air, support and occupied area can be observed. A load limit is
      // deliberately not exposed until adjudication or a later explicit survey.
      const stack=chain(t,x)
      const air=grounded(t,x)&&t.entity(stack.at(-1)).v.air===true
      const used=[]
      for(const {from} of t.links('on',null,x))if(near(from)){
        ref('on',from,x)
        note('e:'+from)
        used.push(t.entity(from).v.area)
      }
      const remaining=s.v.area===null||used.some(n=>n===null)?null:
        s.v.area-used.reduce((n,a)=>a+n,0)
      const row={id:x,air,flat:s.v.seat==='flat',remaining,busy:used.length>0,access,returnable:close&&permission}
      surfaces.push(row)
      personal('seen','support',x,copy(row),source)
      if(owner===id)for(const req of t.links('requested',x)){
        if(!near(req.to))continue
        requests.push({item:x,from:req.to})
        personal('heard','request',x,req.to,ref('requested',x,req.to))
      }
    }
  }
  demand(reads.size<=4096,'local-reads')
  const self={need:who.v.need,interest:who.v.interest,care:profile.care,share:profile.share,reserve:profile.reserve}
  return {body:{self,goods,surfaces,requests,grants},observations,reads:[...reads]}
}

function obligations(events) {
  const loans=[]
  // Read journal edges, not the number of historical placements. A borrower
  // can put two articles on the same support or return one and use it again.
  // A later placement by somebody else is not this borrower's second use.
  const occupied=new Map()
  for(const row of events){
    for(const [k,b,a] of row.changes){
      if(!k.startsWith('r:'))continue
      const rel=a??b
      if(rel.kind==='permit'){
        if(a&&row.action.op==='answer'&&row.action.allow){
          loans.push({item:a.from,by:row.actor,to:a.to,grant:row.seq,asOf:row.at,
            occupied:[],released:[],returned:null,phase:'permitted'})
          occupied.set(loans.at(-1),new Set())
        }else if(!a){
          const live=loans.find(x=>x.item===b.from&&x.to===b.to&&!x.returned)
          if(live){
            demand(occupied.get(live).size===0,'returned-occupied-support')
            live.returned=row.seq
            live.phase='returned'
          }
        }
      }
      if(rel.kind==='on'){
        for(const live of loans.filter(x=>x.item===rel.to&&!x.returned)){
          const active=occupied.get(live)
          if(a&&!b&&row.actor===live.to){
            demand(!active.has(a.from),'duplicate-occupation')
            active.add(a.from)
            live.occupied.push({item:a.from,seq:row.seq})
            live.phase='in-use'
          }else if(!a&&active.delete(b.from)){
            live.released.push({item:b.from,seq:row.seq})
            live.phase=active.size?'in-use':'clear'
          }
        }
      }
    }
  }
  return loans
}
module.exports={index,sense,obligations}
