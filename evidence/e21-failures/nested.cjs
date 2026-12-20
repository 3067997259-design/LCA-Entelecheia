const {World}=require('../../prototype/e2/engine.cjs')
const P=require('../../prototype/e2/content/paper.cjs')
const item=(b,id)=>b.entities.find(e=>e.id===id)
function nested(outer=true,inner=true,position='inside'){
  const b=P.support()
  b.links=b.links.filter(l=>!(l.kind==='held'&&l.from==='second')&&!(l.kind==='at'&&l.from==='board'))
  b.links.push(P.link('inside','second','first'),P.link('inside','board','second'))
  item(b,'first').v.opened=outer
  item(b,'second').v.opened=inner
  item(b,'board').caps.push('anchor')
  b.entities.push(P.entity('token','portable',{mass:1,area:1}),P.entity('tag','portable',{mass:1,area:1}))
  b.links.push(P.link('held','token','artist'),P.link(position,'tag','board'))
  return b
}
for(const [outer,inner,position] of [[false,true,'inside'],[true,false,'inside'],[true,true,'inside'],[false,true,'on'],[true,false,'fixed']]){
const w=new World(nested(outer,inner,position))
const report=(actor,a,id)=>console.log(actor,a,w.do(actor,a,id))
console.log({outer,inner,position})
report('artist',{op:'inspect',item:'board'},'inspect')
report('artist',{op:'reach',item:'board'},'reach')
for(const op of ['inspect','take','reach'])report('owner',{op,item:'tag'},'try-'+op)
for(const on of ['board','missing'])report('artist',{op:'place',item:'token',on},'try-'+on)
console.log(w.view('owner'))
}
const b=P.support()
b.links=b.links.filter(l=>l.kind!=='at'||!['artist','owner'].includes(l.from))
b.links.push(P.link('offered','first','owner'))
try {new World(b);console.log('missing holder accepted')}catch(e){ console.log(e.message) }
