'use strict'
// Separate declarative checks for book/1. Deliberately has no access to a
// live World, its validation helpers, its selectors or any trial registry.
const {must,equal,nat,hash}=require('../../review/ledger.cjs')
const cap=(e,c)=>!!e&&e.v.phase!=='ended'&&(!c||e.caps.includes(c))
const word=x=>typeof x==='string'&&/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(x)&&!Object.hasOwn(Object.prototype,x)
const number=n=>nat(n)&&n<=1e6
const available=['rest','display','work','angling','shelter','wash','trade','reading']
const stock=['water','units','solute']
const discrete={need:available,seat:['paired','flat','slope'],medium:stock,condition:['always','exposed','melt','contact'],
  phase:['ice','solid','liquid','ended'],work:['due','delayed','finished']}
const switches='folded opened crease attention active consent open air advertised onChange'.split(' ')
const measure='mass area limit warmth threshold rate period cycles delay arrival capacity ticket distance low high interest duration walk fatigue quality'.split(' ')
const cadence='ticket need low high interest duration period delay cycles'
const profile={place:'',person:'attention',anchor:'',portable:'mass area',surface:'area limit',rigid:'',articulated:'opened',
  flow:'medium rate period cycles open condition',cooling:'warmth',aggregate:'units threshold',work:'work',
  catcher:'',displacer:'',material:'',liquid:'water',solid:'water phase',connector:'distance active',
  station:'active quality ticket services water capacity',routine:cadence+' attention walk fatigue',market:cadence+' consent units'}
const endpoints={at:[null,'place'],enroute:['person','place'],on:['portable','surface'],held:['portable','person'],
  fixed:['portable','anchor'],offered:['portable','person'],requested:[null,'person'],permit:[null,'person'],
  owner:[],inside:[],path:[],contact:[],requires:['work'],inlet:['flow'],outlet:['flow'],bypass:['flow'],
  channel:['person','person'],sight:['person'],controls:['person'],landing:['portable','surface'],
  endA:['connector','place'],endB:['connector','place'],uses:[null,'station']}
function schema(e,row){
  const {v,caps,limits={}}=e
  must(word(e.id)&&Array.isArray(caps)&&caps.length>0&&new Set(caps).size===caps.length&&
    Object.keys(e).every(k=>['id','caps','label','v','limits','origin'].includes(k))&&
    (!Object.hasOwn(e,'label')||typeof e.label==='string'&&e.label.length<=80),'instance',row)
  for(const c of caps){
    must(Object.hasOwn(profile,c),'capability',row)
    for(const k of profile[c].split(' ').filter(Boolean))must(Object.hasOwn(v,k),'missing-field',row)
  }
  for(const [k,n] of Object.entries(limits))must(stock.includes(k)&&number(n)&&Object.hasOwn(v,k),'limit',row)
  for(const [k,x] of Object.entries(v)){
    let legal=false
    if(stock.includes(k))legal=number(limits[k])&&(x===null||number(x)&&x<=limits[k])
    else if(x===null)legal=['area','limit','mass','warmth','seat'].includes(k)
    else if(switches.includes(k))legal=typeof x==='boolean'
    else if(measure.includes(k))legal=number(x)
    else if(Object.hasOwn(discrete,k))legal=discrete[k].includes(x)
    else if(k==='services')legal=Array.isArray(x)&&x.length>0&&x.every(y=>available.includes(y))&&new Set(x).size===x.length
    must(legal,'field-'+k,row)
  }
  if(caps.includes('aggregate'))must(v.threshold>0,'threshold',row)
  if(caps.includes('flow'))must(v.rate>0&&v.period>0&&v.cycles>0,'flow-time',row)
  const domain=caps.filter(k=>['station','connector','market','routine'].includes(k))
  if(domain.length){
    const [key]=domain
    const optional={station:['advertised'],connector:[],market:[],routine:['onChange']}[key]
    must(domain.length===1&&(key==='routine'?caps.includes('person')&&caps.length===2:caps.length===1)&&
      Object.keys(v).every(k=>profile[key].split(' ').includes(k)||optional.includes(k)),'capability-mix',row)
    if(key==='connector')must(v.distance>0&&v.distance<=64,'span',row)
    else must(v.ticket>0,'ticket',row)
    if(key==='station')must(v.quality<=16&&v.capacity>=1&&v.capacity<=8,'station',row)
    if(key==='market'||key==='routine'){
      must(v.duration>0&&v.period>=v.duration&&v.delay>0&&v.cycles>0&&v.cycles<=128&&v.interest<=100&&
        v.low<=v.high&&(key==='market'||v.walk<=64&&v.fatigue<=100),'cadence',row)
    }
  }
}
function validLink(t,link,row){
  const {kind,from,to}=link
  must(Object.hasOwn(endpoints,kind)&&from!==to&&(row||kind!=='uses'),'relation',row)
  const [source,dest]=endpoints[kind]
  must(cap(t.entity(from),source)&&cap(t.entity(to),dest),'endpoint',row)
}
function initial(t,book){
  must(word(book.book)&&word(book.branch)&&book.start<=1e8&&book.entities.length<=256&&book.links.length<=1024&&
    (!Object.hasOwn(book,'seed')||number(book.seed))&&(!Object.hasOwn(book,'policy')||book.policy==='daily-2')&&
    Object.keys(book).every(k=>['book','branch','format','start','entities','links','seed','policy','cells'].includes(k)),
  'initial-scope')
  const tickets=new Set()
  for(const e of book.entities){
    schema(e)
    must(!Object.hasOwn(e,'origin'),'initial-origin')
    if(e.caps.some(c=>['market','station','routine'].includes(c))){
      must(t.first('at',e.id)&&!t.first('inside',e.id)&&!t.first('owner',e.id),'nonpublic')
      tickets.add(e.v.ticket)
    }
    if(e.caps.includes('connector'))must(t.first('endA',e.id)&&t.first('endB',e.id)&&
      t.first('endA',e.id)!==t.first('endB',e.id),'connector')
    if(e.caps.includes('flow')){
      const inId=t.first('inlet',e.id),outId=t.first('outlet',e.id),alt=t.first('bypass',e.id)
      const refs=[inId,outId,...(alt?[alt]:[])]
      must(new Set(refs).size===refs.length&&refs.every(id=>id&&Object.hasOwn(t.entity(id).v,e.v.medium)),'stock-route')
      if(e.v.condition==='melt')must(cap(t.entity(inId),'solid')&&t.entity(inId).v.phase==='ice'&&
        cap(t.entity(outId),'liquid')&&e.v.medium==='water','melt-route')
      if(e.v.condition==='exposed')must(e.v.medium==='water'&&[inId,outId].some(id=>cap(t.entity(id),'articulated')),'exposed-route')
    }
    if(e.caps.includes('work'))must(t.first('requires',e.id),'work-dependency')
  }
  for(const link of book.links){
    validLink(t,link)
    must(equal(Object.keys(link).sort(),['from','kind','to']),'relation-fields')
    if(link.kind==='enroute')must(!t.first('at',link.from)&&t.entity(link.from).v.arrival>0,'enroute')
    if(link.kind==='offered'){
      const holder=t.first('held',link.from),place=t.first('at',holder)
      must(place&&place===t.first('at',link.to),'offer-position')
    }
  }
  const reserved=new Map(),units=new Set()
  must(!Object.hasOwn(book,'cells')||Array.isArray(book.cells)&&book.cells.length<=64,'cells')
  for(const c of book.cells??[]){
    must(word(c.unit)&&!units.has(c.unit)&&cap(t.entity(c.source),'place')&&c.revision===1&&
      ['action','nature','authorized'].includes(c.trigger)&&Array.isArray(c.variants)&&
      c.variants.length>0&&c.variants.length<=8,'cell')
    units.add(c.unit)
    const keys=['source','unit','revision','trigger','variants']
    if(c.trigger==='nature'){
      keys.push('depends','minimum')
      const src=t.entity(c.depends)
      must((cap(src,'material')||cap(src,'station'))&&t.first('at',c.depends)===c.source&&
        number(c.minimum)&&c.minimum>0&&src.limits?.water>=c.minimum,'cell-condition')
    }
    must(equal(Object.keys(c).sort(),keys.sort()),'cell-shape')
    const identity='x-'+hash([c.source,c.unit,c.revision]).slice(0,24)
    must(!t.entity(identity),'reserved')
    const options=new Set()
    for(const option of c.variants){
      if(option===null){
        must(c.trigger!=='authorized'&&!options.has(null),'empty-cell')
        options.add(null);continue
      }
      must(Object.keys(option).every(k=>['caps','v','limits','to'].includes(k)),'cell-fields')
      const {to,...attrs}=option
      schema({id:identity,...attrs})
      const station=attrs.caps[0]==='station'
      if(station){
        const n=attrs.v.ticket
        must(!Object.hasOwn(option,'to')&&!tickets.has(n)&&(!reserved.has(n)||reserved.get(n)===c.unit),'cell-ticket')
        reserved.set(n,c.unit)
      }else must(attrs.caps[0]==='connector'&&to!==c.source&&cap(t.entity(to),'place'),'cell-route')
      const fields=station?{...attrs.v,advertised:!!attrs.v.advertised,services:[...attrs.v.services].sort()}:{...attrs.v}
      if(station)delete fields.ticket
      const signature=hash([attrs.caps,to??null,Object.entries(fields).sort(),Object.entries(attrs.limits??{}).sort()])
      must(!options.has(signature),'cell-duplicate')
      options.add(signature)
    }
  }
}
module.exports={schema,validLink,initial,cap,word,stock}
