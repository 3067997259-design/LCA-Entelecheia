'use strict'
// Conservative provenance on a certified trace. Index reads, bystanders,
// suspended streams and unrelated decisions in a common row do not provide
// a witness. A participating role is necessary, not a counterfactual proof.
const {must}=require('./bytes.cjs')
const relation=(from,to,kind)=>'r:'+kind+':'+from+':'+to
function roles(book,row,target){
  const action=row.action,op=action.op
  const ids=new Set(),units=new Set()
  const edges=row.reads.filter(([k,n])=>n&&k.startsWith('r:')).map(([k])=>k.split(':').slice(1))
  const changes=row.changes.filter(([k])=>k.startsWith('r:')).map(([k])=>k.split(':').slice(1))
  const add=(...xs)=>{for(const x of xs)if(x&&!x.startsWith('@'))ids.add(x)}
  const supportChain=()=>{
    // Only follow the load toward its support. Do not pull in everyone who
    // was in the room or other items merely seen on a supporting surface.
    for(const id of ids)for(const [kind,from,to] of edges){
      if(id===from&&['on','fixed','inside'].includes(kind))add(to)
    }
  }
  if(op==='resolve'||op==='flow'){
    const ended=new Set(),attached=new Set()
    for(const [k,old,next] of row.changes)if(k.startsWith('e:')&&old?.v.phase==='ice'&&next?.v.phase==='ended'){
      ended.add(next.id)
    }
    if(target.relation){
      add(target.from,target.to)
      for(const [kind,from,to] of changes)if(from===target.from&&['on','fixed'].includes(kind)&&ended.has(to)){
        attached.add(to)
      }
    }
    const streams=op==='resolve'?row.audit.streams:[{
      result:row.result,subject:action.subject,
      changes:row.changes.filter(([k,b,a])=>k.startsWith('e:')&&b&&a&&
        b.v[row.result.medium]!==a.v[row.result.medium]).map(([,b,a])=>
        [a.id,row.result.medium,a.v[row.result.medium]-b.v[row.result.medium]])
    }]
    for(const s of streams){
      if(s.result.status!=='ok')continue
      const active=s.changes.filter(([,m,n])=>m===s.result.medium&&n!==0)
      const affects=active.some(([x,m])=>x===target.entity&&(!target.field||target.field===m||
        target.field==='phase'&&ended.has(x)&&m==='water')||m==='water'&&attached.has(x))
      if(!affects)continue
      add(s.subject,...active.map(([id])=>id))
    }
    supportChain()
  }else if(op==='window'){
    const focus=new Set([target.entity,target.from,target.to])
    if(target.relation==='offered')for(const [kind,item,who] of edges)if(kind==='held'&&item===target.from)focus.add(who)
    for(const r of row.audit.windows)if(r.outcome==='used'&&focus.has(r.subject)){
      add(r.subject,r.attempt)
      for(const [k,x,y] of changes)if(k==='at'&&x===r.subject)add(y)
    }
  }else if(['emerge','survey','install'].includes(op)){
    const unit=action.unit??action.subject
    const cell=book.cells.find(x=>x.unit===unit)
    must(cell,'missing-cell')
    units.add(unit)
    add(row.actor,cell.depends)
  }else if(op==='compete'){
    for(const x of row.audit.receipts)if(x.result.code==='taken')add(x.actor,action.attempts[0].action.item)
  }else{
    add(row.actor,action.subject,action.item,action.on,action.to,action.tool)
    for(const [kind,from,to] of changes){
      if(from===action.subject||from===action.item||from===target.from&&kind===target.relation)add(from,to)
    }
    if(op==='work')for(const [kind,from,to] of edges)if(kind==='requires'&&from===action.subject)add(to)
    if(['take','place','open','remove','receive','giveBack','offer'].includes(op))supportChain()
  }
  return {ids,units}
}
function support(trace,inputs,reading,components,query){
  const book=trace.book,keys=new Set(),commands=new Set(),visited=new Set(),paths=new Set()
  const last=reading.seq.at(-1),todo=[[last,query]]
  const direct=new Set()
  while(todo.length){
    const [seq,focus]=todo.pop()
    const at=seq+'|'+JSON.stringify(focus)
    if(paths.has(at))continue
    paths.add(at)
    visited.add(seq)
    const row=trace.events[seq-2]
    must(row?.seq===seq,'support')
    const {ids,units}=roles(book,row,focus)
    if(ids.size||units.size)commands.add(row.id)
    for(const [key,rev] of row.reads){
      if(!rev)continue
      const [prefix,id,from,to]=key.split(':')
      if(!(prefix==='e'&&ids.has(id)||prefix==='r'&&ids.has(from)&&ids.has(to)||
        prefix==='x'&&units.has(id)))continue
      if(seq===last)direct.add(key)
      if(rev===1){keys.add(key);continue}
      must(rev<seq,'forward-read')
      if(prefix==='r'){
        // A remembered version can refer to a deletion. A reader of absence
        // is not a holder of the old connection.
        const change=trace.events[rev-2]?.changes.find(v=>v[0]===key)
        if(change?.[2])todo.push([rev,{relation:id,from,to}])
      }else if(prefix==='e'){
        const prior=trace.events[rev-2]?.changes.find(v=>v[0]===key)
        if(!prior?.[2])continue
        let field=focus.entity===id?focus.field:undefined
        if(!field&&['flow','resolve'].includes(row.action.op)){
          const used=row.changes.find(v=>v[0]===key)
          const delta=['water','solute','units'].filter(m=>used?.[1]?.v[m]!==used?.[2]?.v[m])
          if(delta.length===1)field=delta[0]
        }
        if(field&&prior[1]&&prior[1].v[field]===prior[2].v[field])continue
        todo.push([rev,{entity:id,field}])
      }
    }
  }
  const facts=components.map(ref=>{
    const [kind,i]=ref.split('/')
    if(kind==='input'){
      const key=inputs[i].id
      return {ref,key,read:commands.has(key),direct:trace.events[last-2].id===key}
    }
    const link=book.links[i]
    const key=kind==='entity'?'e:'+book.entities[i].id:
      kind==='cell'?'x:'+book.cells[i].unit:relation(link.from,link.to,link.kind)
    return {ref,key,read:keys.has(key),direct:direct.has(key)}
  })
  const delayed=query.kind==='state'&&query.field==='work'&&reading.value==='delayed'
  return {facts,events:[...visited].sort((a,b)=>a-b),effectAt:last,
    traceable:!delayed&&facts.every(x=>x.read)&&facts.some(x=>x.direct),
    limitation:delayed?'delay-only':'mechanical-participation-only'}
}
module.exports={support}
