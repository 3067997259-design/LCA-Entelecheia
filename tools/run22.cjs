'use strict'
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path')
const {gzipSync,gunzipSync}=require('node:zlib')
const {filename,verify,inputs,digest,bytes}=require('./lock22.cjs')

function archive(file){
  const data=JSON.parse(gunzipSync(fs.readFileSync(file)))
  for(const [k,v] of Object.entries(data))assert.equal(digest(JSON.stringify(v)),k)
  return data
}
function readme(rows,look){
  const sheets=rows.filter(r=>r.change==='none').map(r=>[digest('reading|'+r.id).slice(0,10),r])
  const lines=['# 时间切片 · 待人工阅读','',
    '每页均从第 0 至第 12 个时段。先看共同资源和各自想做的事，再看选择及结束。匿名代号限本页。时间单位为合成离散段。没有叙述润色。',
    '请单独记录哪处变化有意思、谁原本想做什么、哪里显得被安排，也可写“真实但很平常”。不预设评分。','']
  const titles={work:'工作',reading:'阅读',display:'经营陈列',rest:'歇脚',angling:'垂钓',wash:'清洗'}
  for(const [key,r] of sheets.sort(([a],[b])=>a<b?-1:1)){
    lines.push('## '+key,'')
    if(!r.trace){lines.push('本局无完整记录。','');continue}
    const t=look(r.trace)
    const names=new Map(),byId=new Map(t.book.entities.map(e=>[e.id,e]))
    const name=id=>{
      if(!names.has(id))names.set(id,(byId.get(id)?.caps.includes('station')?'场地':'参与方')+(names.size+1))
      return names.get(id)
    }
    for(const e of t.book.entities)if(e.caps.includes('station')){
      lines.push('- '+name(e.id)+'可供'+e.v.services.map(k=>titles[k]).join('、')+'，起初有 '+e.v.capacity+' 个位置，水量 '+e.v.water+'。')
    }
    lines.push('')
    for(const row of t.events){
      const when='- 第 '+row.at+' 段，'
      for(const [k,b,a] of row.changes)if(k.startsWith('e:')&&a.caps.includes('station')&&b.v.water!==a.v.water)
        lines.push(when+name(a.id)+'的水量从 '+b.v.water+' 变为 '+a.v.water+'。')
      for(const w of row.audit?.windows??[]){
        const option=w.available.map(name).join('、')||'无'
        const decision=w.outcome==='used'?'使用了'+name(w.attempt):
          w.outcome==='contested'?'同时申请'+name(w.attempt)+'，本次没有取得位置':
          w.outcome==='wait'?'这次没有行动':'没有得到有效决定'
        lines.push(when+name(w.subject)+'想'+titles[w.input.self.need]+'。可用场地为'+option+'。'+decision+'。')
      }
      if(row.action.op==='release')lines.push(when+name(row.action.subject)+'结束使用。')
    }
    lines.push('')
  }
  return lines.join('\n')
}
function run(version,mode){
  const lockFile=filename(version)
  const cold=mode==='--cold'
  const check=cold||mode==='--verify'
  assert.ok(check||mode==='--run')
  const lock=verify(lockFile)
  assert.deepEqual(inputs(),lock.trials)
  const {plan,register,simulate,windows}=require('../prototype/e2/growth/experiment.cjs')
  const {inspect,summarize}=require('../prototype/e2/growth/assessment.cjs')
  const {hash}=require('../prototype/e2/kernel/store.cjs')
  const target=path.dirname(lockFile)
  const scratch='runs/free-22'
  fs.mkdirSync(scratch,{recursive:true})
  const log=fs.mkdtempSync(scratch+'/'+version+'-')
  const output=(key,data)=>fs.writeFileSync(target+'/'+key,data,{flag:'wx'})
  const started={lock:bytes(lockFile),start:new Date().toISOString(),node:process.version}
  if(!check)output('started.json',JSON.stringify(started,null,2)+'\n')
  const vault=Object.create(null)
  const look=k=>{assert.ok(k&&Object.hasOwn(vault,k),'missing raw trace');return vault[k]}
  function store(data){
    const k=hash(data)
    if(!vault[k])vault[k]=data
    return k
  }
  let n=0
  const timings=[]
  function execute(r,name,book,options){
    const before=performance.now()
    let id,elapsed,raw,displays
    try{
      const result=simulate(book,options)
      raw=JSON.stringify(result.trace)
      const size=Buffer.byteLength(raw)
      elapsed=performance.now()-before
      id=store(result.trace)
      displays=result.displays
      const row={id,bytes:size,events:result.trace.events.length,opportunities:windows(result.trace).length}
      r.runs.push({name,...row})
      if(elapsed>plan.limits.ms)throw Error('timeout')
      for(const k of ['bytes','events','opportunities'])if(row[k]>plan.limits[k])throw Error('budget')
      return {id,displays}
    }finally{
      timings.push([r.id,name,elapsed??performance.now()-before])
      n++
    }
  }
  function fail(r,e){
    const error=String(e.message).slice(0,220)
    r.label=['budget','timeout'].includes(error)?error:'failed'
    r.failure=error
    fs.appendFileSync(log+'/errors.txt',r.id+' '+String(e.stack)+'\n')
  }
  // No grading data are consulted until every registered initial run is over.
  const rows=[]
  for(const {book,...r} of register()){
    r.runs=[]
    try{
      const {id,displays}=execute(r,'original',book,{overlay:r.overlay})
      r.trace=id
      r.displays=displays
    }catch(e){fail(r,e)}
    rows.push(r)
    fs.writeFileSync(log+'/'+r.id+'.json',JSON.stringify({r,raw:r.runs[0]?look(r.runs[0].id):null}),{flag:'wx'})
  }
  for(const r of rows){
    if(!r.trace)continue
    try{
      const test=(b,name,options={})=>execute(r,name,b,options).id
      const evidence=inspect(rows,r,look,test)
      r.review=store(evidence)
      r.comparison=evidence.consensus
      Object.assign(r,evidence.verdict)
    }catch(e){fail(r,e)}
  }
  verify(lockFile)
  const summary=summarize(rows)
  const results={summary,rows}
  const resultsData=JSON.stringify(results)
  const text=readme(rows,look)
  const indexed={lock:bytes(lockFile),runs:n,vaultKeys:Object.keys(vault).sort(),
    result:digest(resultsData),reading:digest(text)}
  const keys=Object.keys(vault)
  const receipt={...started,end:new Date().toISOString(),runs:n,objects:keys.length,
    outcomes:summary.all,noModelCalls:true,wallClockUnit:'ms',timings}
  fs.writeFileSync(log+'/runtime.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx'})
  if(check){
    assert.deepEqual(JSON.parse(fs.readFileSync(target+'/deterministic.json','utf8')),indexed)
    if(cold)fs.writeFileSync(log+'/evidence.json.gz',gzipSync(JSON.stringify(vault),{level:9}),{flag:'wx'})
    assert.deepEqual(Object.keys(archive((cold?log:target)+'/evidence.json.gz')).sort(),indexed.vaultKeys)
    assert.equal(bytes(target+'/cases.json'),indexed.result)
    assert.equal(bytes(target+'/reading.md'),indexed.reading)
    assert.deepEqual(JSON.parse(fs.readFileSync(target+'/metrics.json','utf8')),summary)
  }else{
    output('cases.json',resultsData)
    output('metrics.json',JSON.stringify(summary,null,2)+'\n')
    output('reading.md',text)
    output('runtime.json',JSON.stringify(receipt,null,2)+'\n')
    output('evidence.json.gz',gzipSync(JSON.stringify(vault),{level:9}))
    output('deterministic.json',JSON.stringify(indexed,null,2)+'\n')
  }
  console.log(JSON.stringify({target,log,all:summary.all,primary:summary.primary,discovery:summary.discovery,
    issues:[...new Set(summary.hardFailures.map(f=>f[1]))].slice(0,12),result:indexed.result,runs:n},null,2))
  if(!summary.discovery)process.exitCode=1
}
function show(version,id){
  const root=path.dirname(filename(version))
  const index=JSON.parse(fs.readFileSync(root+'/deterministic.json','utf8'))
  assert.equal(bytes(root+'/cases.json'),index.result)
  const rows=JSON.parse(fs.readFileSync(root+'/cases.json','utf8')).rows
  const row=rows.find(x=>x.id===id)
  assert.ok(row,'unknown replay id')
  const data=archive(root+'/evidence.json.gz')
  assert.deepEqual(Object.keys(data).sort(),index.vaultKeys)
  console.log(JSON.stringify({row,trace:data[row.trace],review:data[row.review]},null,2))
}
if(require.main===module){
  const [version,mode,id]=process.argv.slice(2)
  if(mode==='--show')show(version,id)
  else run(version,mode)
}
module.exports={archive,readme}
