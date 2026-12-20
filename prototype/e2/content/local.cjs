'use strict'
// Visible public mechanism fixtures only. Free trials load separate literal
// packs. None of these constructors registers policy or action callbacks.
const {book,entity,at,link,person,water,flow}=require('./paper.cjs')
function station(id,ticket,services,props={}){
  const {bound=4,...v}=props
  return entity(id,'station',{ticket,services,active:true,capacity:1,quality:2,water:0,...v},{water:bound})
}
function resident(id,ticket,need,props={}){
  return entity(id,'person routine',{ticket,need,attention:true,interest:3,walk:0,low:0,high:4,
    fatigue:0,delay:1,period:3,duration:2,cycles:2,...props})
}
function market(id,ticket,need,props={}){
  return entity(id,'market',{ticket,need,consent:true,interest:3,units:4,low:0,high:4,
    delay:1,period:4,duration:2,cycles:2,...props},{units:4})
}
function connect(b,id,from,to,distance,active=true){
  b.entities.push(entity(id,'connector',{distance,active}))
  b.links.push(link('endA',id,from),link('endB',id,to))
}
function variant(e,to){
  const {id,...data}=e
  return {...data,...(to?{to}:{})}
}
function crossing({route=true}={}){
  const b=book([entity('bank','place'),entity('islet','place'),entity('path','place'),
    entity('slope','place'),person('builder'),person('visitor'),
    station('seat',12,['rest'],{advertised:true}),resident('walker',31,'rest',{walk:4,delay:2})],
    [...at('bank','builder','visitor','walker'),...at('islet','seat')])
  connect(b,'east','bank','path',4)
  connect(b,'west','path','islet',3)
  b.cells=[{unit:'span',revision:1,source:'bank',trigger:'authorized',
    variants:[variant(entity('possible','connector',{distance:2,active:true}),route?'islet':'slope')]}]
  return b
}
function flowers({consent=true,units=3}={}){
  const b=book([entity('yard','place'),person('keeper'),market('vendor',45,'display',{consent,units,delay:1}),
    station('covered',11,['display','work']),resident('worker',50,'work',{delay:2,cycles:1})],
    at('yard','keeper','vendor','covered','worker'))
  b.entities.find(e=>e.id==='vendor').label='花店'
  return b
}
function fishing({interest=3,fatigue=5,wet=true}={}){
  const b=book([entity('bank','place'),resident('angler',42,'angling',{interest,fatigue,delay:3}),
    water('source',2,2),water('inlet',0,4),person('other')],
    at('bank','angler','inlet','other'))
  flow(b,'current','water','source','inlet',{open:wet})
  b.cells=[{unit:'waterfront',revision:1,source:'bank',trigger:'nature',depends:'inlet',minimum:1,
    variants:[variant(station('site',13,['angling'],{quality:1}))]}]
  return b
}
module.exports={station,resident,market,connect,crossing,flowers,fishing,variant}
