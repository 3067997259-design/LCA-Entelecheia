'use strict'
// The two selectors take materialized input only. No handles to tables,
// character names, file system, private messages, readers or future windows.
const {createHash}=require('node:crypto')
const draw=key=>createHash('sha256').update(JSON.stringify(key)).digest('hex')
function publicOptions(postings){
  const menu=new Map()
  for(const {slot,open,free} of postings)if(open&&free>0)menu.set(slot,{slot})
  return [...menu.values()].sort((a,b)=>a.slot-b.slot).slice(0,2).map(x=>x.slot)
}
function choose({self,perceived,entropy}){
  const options=new Map()
  for(const {slot,quality,distance,eligible} of perceived){
    if(!eligible||options.has(slot))continue
    const value=self.interest+quality-distance-1
    if(self.interest>0&&value>0)options.set(slot,{slot,value,rank:draw([entropy,slot])})
  }
  const best=[...options.values()].sort((a,b)=>b.value-a.value||(a.rank<b.rank?-1:1))[0]
  return best?{kind:'use',slot:best.slot}:{kind:'wait'}
}
module.exports={choose,publicOptions}
