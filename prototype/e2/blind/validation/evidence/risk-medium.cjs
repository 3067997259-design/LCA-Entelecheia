'use strict'
// S5 with the S2 material's second stock. No new process type.
const {World,VERSION}=require('../../../engine.cjs')
const P=require('../../../content/paper.cjs')
const {certify}=require('../facts.cjs')
function test(prefix,mode){
  const book=P.melt()
  const src=book.entities.find(e=>e.id==='form')
  src.caps.push('material')
  src.v.solute=src.limits.solute=2
  for(const suffix of ['a','b']){
    const to='cup-'+suffix
    book.entities.push(P.entity(to,'material',{solute:0},{solute:2}))
    P.flow(book,prefix+suffix,'solute','form',to)
  }
  let w=new World(book)
  try{
    if(mode==='split'){
      w.advance(1,{limit:1})
      w=World.restore(w.save())
    }
    w.advance(2)
    const t={book,events:w.events(),now:w.now,next:w.next,tasks:w.tasks(),views:{}}
    return {prefix,mode,solute:w.entity('form').v.solute,phase:w.entity('form').v.phase,
      decisions:t.events.map(r=>r.action),proof:certify(t)}
  }catch(e){return {prefix,mode,error:e.message,stack:e.stack,head:w.head,next:w.next}}
}
console.log(JSON.stringify({version:VERSION,runs:['a','z'].flatMap(p=>['single','split'].map(m=>test(p,m)))},null,2))
