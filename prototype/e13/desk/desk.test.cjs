'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {once,EventEmitter}=require('node:events')
const {project}=require('./projection.cjs')
const {runArm}=require('../people/experiment.cjs')
const {createDesk}=require('./server.cjs')
const expected=require('./expectations.json')

async function listen(t,options) {
  const server=createDesk(options)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const base='http://127.0.0.1:'+server.address().port
  const close=async()=>{
    if (!server.listening) return
    server.closeAllConnections()
    await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()))
  }
  t.after(close)
  const request=(arm,options={})=>fetch(base+'/run/'+arm,{method:'POST',
    headers:{Origin:base,'X-E13-Desk':'offline'},...options})
  return {base,request,close}
}
function normalize(page){
  const result=structuredClone(page)
  delete result.metrics.wallMs
  return result
}
test('Projection only accepts page. Unknown values or nested metadata cannot propagate',async()=>{
  const {page,check}=await runArm('11')
  assert.deepEqual(project('11',page),page)
  assert.throws(()=>project('00',page))
  assert.throws(()=>project('11',{page,check}))
  const secret='restricted-marker'
  for(const mutate of [
    x=>x.audit=secret,
    x=>x.rounds[0].action.side=secret,
    x=>x.checkpoint.recent=secret,
    x=>x.rounds.at(-1).reason=secret,
    x=>x.rounds.find(r=>r.kind==='say').delivery=secret,
    x=>x.metrics.wireBytes=secret,
    x=>x.summary.scope.book=secret,
    x=>x.metrics.valid++,
    x=>x.externalCalls=1,
    x=>x.summary.choices++,
    x=>x.rounds[0].action.ids[0]='i5'
  ]) {
    const x=structuredClone(page)
    mutate(x)
    assert.throws(()=>project('11',x))
  }
})
test('Worker output matches pristine in-process projection for all arms and repeat',async t=>{
  const {request}=await listen(t)
  const rows=[]
  for(const arm of [...expected.arms,'00']) {
    const response=await request(arm)
    assert.equal(response.status,200)
    assert.equal(response.headers.get('cache-control'),'no-store')
    const received=await response.json()
    const clean=(await runArm(arm)).page
    assert.deepEqual(normalize(received),normalize(clean))
    assert.deepEqual([received.checkpoint.visibleOverload,received.checkpoint.visibleExchange],expected.visible[arm])
    assert.deepEqual(received.checkpoint.wet,expected.fixed.wet)
    assert.equal(received.checkpoint.work,expected.fixed.work)
    assert.equal(received.checkpoint.recent,expected.fixed.recent)
    assert.equal(received.prefix,expected.fixed.prefix)
    assert.equal(received.seed,expected.fixed.seed)
    assert.equal(received.externalCalls,0)
    rows.push(received)
  }
  assert.ok(rows.every(x=>x.firstInputSha256===rows[0].firstInputSha256))
  assert.deepEqual(normalize(rows[0]),normalize(rows.at(-1)))
})
test('Static allowlist, same origin, exact arm and no body; no fallback execution',async t=>{
  let calls=0
  const {request,base}=await listen(t,{launch:()=>{calls++;throw Error('raw exception')}})
  for (const path of ['/','/desk.js','/desk.css']) {
    const response=await fetch(base+path)
    assert.equal(response.status,200)
    assert.match(response.headers.get('content-security-policy'),/connect-src 'self'/)
  }
  for(const path of ['/runner.cjs','/server.cjs','/projection.cjs','/experiment.cjs','/run/00','/desk.js?x','/expectations.json']) {
    assert.equal((await fetch(base+path)).status,404)
  }
  for (const id of ['22','0','11?key=x','00/extra']) assert.equal((await request(id)).status,404)
  for (const headers of [{},{Origin:'null'},{Origin:base},{Origin:'http://localhost','X-E13-Desk':'offline'}])
    assert.equal((await request('11',{headers})).status,403)
  assert.equal((await request('11',{body:'{}'})).status,403)
  assert.equal(calls,0)
  const failed=await request('11')
  assert.equal(failed.status,503)
  assert.equal(await failed.text(),'')
})
test('Cancellation ends only the in-flight worker; later runs use a new worker',async t=>{
  const made=new EventEmitter()
  const workers=[]
  const {request}=await listen(t,{launch:arm=>{
    const w=new EventEmitter()
    w.terminate=async()=>{w.ended=true; made.emit('ended',arm)}
    workers.push(w)
    made.emit('launch',arm)
    return w
  }})
  const ready=once(made,'launch',{signal:AbortSignal.timeout(5000)})
  const controller=new AbortController()
  const pending=request('00',{signal:controller.signal})
  assert.deepEqual(await ready,['00'])
  const ended=once(made,'ended',{signal:AbortSignal.timeout(5000)})
  controller.abort()
  await assert.rejects(pending,{name:'AbortError'})
  assert.deepEqual(await ended,['00'])
  workers[0].emit('message',{secret:'marker'})
  const later=once(made,'launch',{signal:AbortSignal.timeout(5000)})
  const run=request('11')
  assert.deepEqual(await later,['11'])
  const {page}=await runArm('11')
  workers[1].emit('message',page)
  assert.deepEqual(await (await run).json(),page)
  assert.equal(workers.length,2)
  assert.ok(workers.every(w=>w.ended))
})
test('No worker diagnostic or unapproved message is projected',async t=>{
  for (const event of ['error','message']) {
    const {request}=await listen(t,{launch:()=>{
      const w=new EventEmitter()
      w.terminate=async()=>{}
      setImmediate(()=>w.emit(event,{secret:'never-on-wire'}))
      return w
    }})
    const r=await request('10')
    assert.equal(r.status,500)
    assert.equal(await r.text(),'')
  }
})

test('Two ephemeral servers can be restarted separately without sharing origins or results',async t=>{
  const a=await listen(t),b=await listen(t)
  assert.notEqual(a.base,b.base)
  assert.equal((await b.request('11',{headers:{Origin:a.base,'X-E13-Desk':'offline'}})).status,403)
  const [one,two]=await Promise.all([a.request('11'),b.request('00')])
  const [first,baseline]=await Promise.all([one.json(),two.json()])
  assert.equal(first.arm,'11')
  assert.equal(baseline.arm,'00')
  await a.close()
  const c=await listen(t)
  const [stillThere,restarted]=await Promise.all([b.request('00'),c.request('11')])
  assert.deepEqual(normalize(await restarted.json()),normalize(first))
  assert.deepEqual(normalize(await stillThere.json()),normalize(baseline))
})
