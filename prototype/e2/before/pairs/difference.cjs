'use strict'
// Review-only entry, for *certified* complete traces. Semantic changes are
// measured from states and proposals, never from a success flag.
const {requireValue:ok,plain,smallInt}=require('./stable.cjs')
const {differences}=require('./ledger.cjs')
const {assessRead}=require('./reads.cjs')
function compare(left,right,options={}){
  ok(plain(options)&&Object.keys(options).every(k=>k==='paths'),'comparison-options')
  const paths=options.paths??[]
  ok(Array.isArray(paths)&&paths.length<=128&&new Set(paths).size===paths.length,'comparison-paths')
  for(const t of [left,right]){
    ok(plain(t)&&plain(t.book)&&Array.isArray(t.events)&&plain(t.views)&&
      smallInt(t.book.start)&&smallInt(t.now)&&t.now>=t.book.start&&
      (t.next===null||smallInt(t.next)&&t.next>t.now),'trace')
  }
  ok(left.book.seed===right.book.seed,'seed')
  ok(left.book.start===right.book.start&&left.now===right.now,'horizon')
  const summary=differences(left,right)
  const {first,differences:delta,excluded,net}=summary
  const reads=[...paths].sort().map(path=>assessRead(left,right,path,summary))
  return structuredClone({seed:left.book.seed??17,start:left.book.start,until:left.now,
    first,differences:delta,excluded,net,reads})
}
module.exports={compare}
