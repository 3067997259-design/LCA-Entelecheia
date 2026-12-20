const {World}=require('../../prototype/e2/engine.cjs')
const P=require('../../prototype/e2/content/paper.cjs')
const item=(b,id)=>b.entities.find(e=>e.id===id)
function record(...x){console.log(JSON.stringify(x))}
{
const b=P.support()
b.links=b.links.filter(l=>!(l.kind==='held'&&l.from==='second'))
b.links.push(P.link('inside','second','first'))
const w=new World(b)
record('S1 inside load',w.do('artist',{op:'take',item:'board'},'take'),w.do('artist',{op:'place',item:'board',on:'stand'},'mount'),w.do('artist',{op:'place',item:'first',on:'board'},'load'),w.links('on'),w.links('inside'),w.entity('stand').v.limit)
}
{
const b=P.support()
b.links=b.links.filter(l=>!(l.kind==='at'&&l.from==='board'))
b.links.push(P.link('inside','board','first'))
item(b,'board').caps.push('anchor')
const w=new World(b)
record('S1 cycle',w.do('artist',{op:'place',item:'first',on:'board'},'mount'),w.links('on'),w.links('inside'))
}
{
const b=P.support()
b.entities.push(P.entity('elsewhere','place'))
b.links.find(l=>l.kind==='at'&&l.from==='owner').to='elsewhere'
const w=new World(b)
record('S1 remote',w.do('artist',{op:'take',item:'board'},'take'),w.do('artist',{op:'place',item:'board',on:'stand'},'mount'),w.do('owner',{op:'remove',item:'board'},'remove'),w.links('on'))
}
{
const b=P.steep()
b.entities.push(P.entity('elsewhere','place'))
b.links.find(l=>l.kind==='at'&&l.from==='maker').to='elsewhere'
const w=new World(b)
record('S2 remote',w.do('maker',{op:'separate',item:'extract',to:'cup'},'remove'),w.links('contact'))
}
{
const b=P.spring()
item(b,'loose').limits.units=0
const w=new World(b)
w.advance(800)
record('S4 full',w.do('pilot',{op:'disperse',item:'bend',tool:'hull',to:'loose'},'dispatch'),w.entity('bend').v,w.entity('loose').v)
}
