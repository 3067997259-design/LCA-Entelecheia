'use strict'
// Explicit paper exercise for the reviewer. These are supplied observations
// and choices, never a simulation, a policy or a discovery result.
const {createHash}=require('node:crypto')
const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
function mechanism({direct=false,market=false,abundant=false}={}){
  const thing=(id,caps,v={},limits)=>({id,caps,v,...(limits?{limits}:{})})
  const at=from=>({kind:'at',from,to:'pool'})
  const station=(id,ticket,services,quality)=>thing(id,['station'],
    {ticket,services,quality,water:0,capacity:abundant?2:1,active:true},{water:2})
  const person=(id,ticket,delay,need)=>thing(id,['person','routine'],
    {ticket,need,low:0,high:0,interest:1,duration:5,period:6,cycles:1,delay,fatigue:0,attention:true,walk:0})
  const actor=market?thing('u',['market'],{ticket:100,need:'shelter',low:0,high:0,
    interest:2,duration:5,period:6,delay:1,cycles:1,consent:true,units:1},{units:1}):
    thing('u',['flow'],{rate:1,medium:'water',condition:'always',open:true,cycles:1,period:1})
  const book={format:'book/1',book:'review-calibration',branch:'counter',start:0,seed:61937,
    entities:[thing('pool',['place']),thing('stock',['material'],{water:1},{water:1}),
      station('x',97,['work','shelter'],4),station('y',98,['work','reading'],3),
      actor,person('a',101,2,'work'),person('b',102,3,direct?'shelter':'reading')],
    links:[...['x','y','a','b'].map(at),...(market?[at('u')]:
      [{kind:'inlet',from:'u',to:'stock'},{kind:'outlet',from:'u',to:'x'}])]}
  return book
}
function without(book,ids){
  const b=structuredClone(book)
  b.entities=b.entities.filter(e=>!ids.includes(e.id))
  b.links=b.links.filter(e=>!ids.includes(e.from)&&!ids.includes(e.to))
  return b
}
function hand(book,script,{fixed=false,now=3,next=null}={}){
  const entity=id=>book.entities.find(e=>e.id===id)
  const leases=new Map(),versions=new Map()
  let wet=false
  const events=[]
  for(const [at,subject,available,attempt,outcome] of script){
    const seq=2+events.length,id='op-'+seq
    const row={seq,at,id,actor:'@community',action:{op:'window'},result:{status:'ok',code:'adjudicated'},
      changes:[],reads:[],audit:{}}
    if(subject==='flow'){
      Object.assign(row,{actor:'@nature',action:{op:'flow',subject:'u'},audit:null,
        result:{status:'ok',code:'flow',amount:1,alternate:0,medium:'water'}})
      row.reads=[['e:u',1],['e:stock',1],['e:x',1],['r:inlet:u:stock',1],['r:outlet:u:x',1],['p:flow:u',1]]
      for(const [ref,water] of [['stock',0],['x',1]]){
        const e=entity(ref)
        row.changes.push(['e:'+ref,e,{...e,v:{...e.v,water}}])
        versions.set('e:'+ref,seq)
      }
      row.changes.push(['p:flow:u',{kind:'flow',subject:'u',remaining:1,due:at,watch:[]},null])
      wet=true
    }else{
      const v=entity(subject).v
      const reads=[['e:'+subject,1]]
      const publicIds=[],publicSlots=[],postings=[]
      const perceived=['x','y'].map(target=>{
        const s=entity(target).v
        const slot=s.ticket,water=target==='x'&&wet?1:0,services=[...s.services].sort()
        const free=s.capacity-(leases.get(target)??0),open=true
        const group='g:uses:*:'+target
        reads.push(['e:'+target,versions.get('e:'+target)??1],[group,versions.get(group)??0])
        postings.push({slot,open,free,services})
        if(free){publicIds.push(target);publicSlots.push(slot)}
        return {slot,water,free,open,distance:0,quality:s.quality,services,eligible:available.includes(target)}
      })
      reads.push(['p:window:'+subject,1])
      row.reads=[...reads]
      row.audit.edition=1
      row.audit.conflicts=[]
      const input={self:{need:v.need,interest:v.interest,low:v.low,high:v.high},perceived,
        entropy:sha([book.seed,v.ticket,1]),public:publicSlots}
      row.audit.windows=[{subject,ordinal:1,attempt,outcome,available,reads,mode:fixed?'fixed':'free',
        failure:null,input,public:publicIds,postings}]
      if(outcome==='used'){
        const link={kind:'uses',from:subject,to:attempt,since:at,via:id}
        row.changes.push(['r:uses:'+subject+':'+attempt,null,link])
        row.reads.push(['p:release:'+subject,0])
        row.changes.push(['p:release:'+subject,null,
          {kind:'release',subject,target:attempt,via:id,due:at+v.duration,watch:[]}])
        leases.set(attempt,1+(leases.get(attempt)??0))
        versions.set('g:uses:*:'+attempt,seq)
      }
      row.changes.push(['p:window:'+subject,{kind:'window',subject,ordinal:1,remaining:1,due:at,watch:[]},null])
      if(entity(subject).caps.includes('routine')){
        const note=(topic,target)=>row.changes.push([['o',subject,id,'seen',topic,target].join(':'),null,
          {who:subject,at,ref:id,mode:'seen',topic,subject:target}])
        note('station','x');note('station','y')
        if(outcome==='used')note('using',attempt)
      }
    }
    events.push(row)
  }
  return JSON.parse(JSON.stringify({book,events,now,next}))
}
function example({direct=false,market=false}={}){
  const book=mechanism({direct,market}),cut=without(book,['u'])
  const start=market?[1,'u',['x'],'x','used']:[1,'flow']
  const last=direct?'x':'y'
  return {
    removed:'u',
    ordinary:hand(book,[start,[2,'a',['y'],'y','used'],[3,'b',[],null,'wait']],{next:market?6:7}),
    alone:hand(without(book,['a','b']),[start],{next:market?6:null}),
    deleted:hand(cut,[[2,'a',['x','y'],'x','used'],direct?[3,'b',[],null,'wait']:[3,'b',['y'],'y','used']],{next:7}),
    fixed:hand(cut,[[2,'a',['x','y'],'y','used'],[3,'b',direct?[last]:[],null,'wait']],{fixed:true,next:7})
  }
}
module.exports={mechanism,without,hand,example}
