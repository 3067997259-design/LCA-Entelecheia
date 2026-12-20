'use strict'
// Independent auditor. Reconstruct the quantities from the published book
// and the actual row deltas, never reading World or an engine success flag.
const assert=require('node:assert/strict')
const {isDeepStrictEqual:equal}=require('node:util')
const quantities=['water','solute','units']
function audit(trace){
  const objects=new Map(trace.book.entities.map(e=>[e.id,e]))
  const edges=new Set(trace.book.links.map(r=>['r',r.kind,r.from,r.to].join(':')))
  const all=new Map(),ids=new Set()
  const totals=()=>quantities.map(k=>[...objects.values()].reduce((s,e)=>s+(e.v[k]??0),0))
  const start=totals()
  let cursor=trace.book.start,seq=1
  for(const row of trace.events){
    assert.equal(row.seq,++seq)
    assert.ok(!ids.has(row.id)&&row.at>=cursor)
    ids.add(row.id);cursor=row.at
    const changed=new Set()
    for(const [k,old,value] of row.changes){
      assert.ok(!changed.has(k));changed.add(k)
      if(k.startsWith('e:')){
        const id=k.slice(2)
        assert.deepEqual(old,objects.get(id)??null)
        assert.equal(value.id,id)
        for(const kind of quantities){
          if(value.v[kind]!=null)assert.ok(value.v[kind]>=0&&value.v[kind]<=value.limits[kind])
        }
        if(!old)assert.ok(value.origin.via===row.id)
        objects.set(id,value)
      }else if(k.startsWith('r:')){
        assert.equal(edges.has(k),old!==null)
        const r=value??old
        assert.equal(k,['r',r.kind,r.from,r.to].join(':'))
        if(value){
          assert.equal(value.since,row.at)
          assert.equal(value.via,row.id)
          edges.add(k)
        }else edges.delete(k)
      }else{
        if(k.startsWith('o:')&&value.mode==='heard'&&value.ref.startsWith('mail-')){
          const message='mail:'+value.ref.slice(5)
          const [,prior,now]=row.changes.find(x=>x[0]===message)
          assert.equal(prior.stage,'delivered')
          assert.equal(now.stage,'read')
          assert.equal(value.who,now.to)
        }
        // Process origins are created at book load.
        if(all.has(k)&&!equal(all.get(k),old))throw Error('stale delta '+k)
        all.set(k,value)
      }
    }
    assert.deepEqual(totals(),start)
    for(const id of objects.keys()){
      const supports=[...edges].filter(k=>['held','on','inside','at'].some(role=>k.startsWith('r:'+role+':'+id+':')))
      assert.ok(supports.length<=1)
    }
    if(row.result.status==='blocked')assert.equal(row.changes.length,0)
    if(row.action.op==='collect'&&row.changes.length){
      const from=row.action.item,to=row.action.to
      const delta=id=>{const [,b,a]=row.changes.find(x=>x[0]==='e:'+id);return a.v.units-b.v.units}
      assert.equal(delta(from),-1)
      assert.equal(delta(to),1)
      assert.ok(edges.has('r:inside:'+row.action.instance+':'+to))
    }
  }
  assert.ok(trace.now>=cursor)
  return {events:ids.size,stocks:totals(),until:cursor}
}
module.exports={audit}
