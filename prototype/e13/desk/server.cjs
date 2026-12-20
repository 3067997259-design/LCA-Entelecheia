'use strict'
const { createServer } = require('node:http')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { Worker } = require('node:worker_threads')
const { project } = require('./projection.cjs')
const mime={ '/':'text/html', '/desk.js':'text/javascript', '/desk.css':'text/css' }
const common={
  'cache-control':'no-store',
  'x-content-type-options':'nosniff',
  'referrer-policy':'no-referrer',
  'cross-origin-resource-policy':'same-origin',
  'content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
}
function createDesk({idle=0,launch=arm=>new Worker(join(__dirname,'runner.cjs'),{workerData:arm})}={}) {
  const assets=new Map(Object.keys(mime).map(url=>[url,
    readFileSync(join(__dirname,url==='/'?'index.html':url.slice(1)))]))
  let last=Date.now()
  const active=new Set()
  const server=createServer({maxHeaderSize:8192,requestTimeout:10000,headersTimeout:8000},(req,res)=>{
    function reply(status,content='',type='application/json') {
      if (res.destroyed || res.writableEnded) return
      res.writeHead(status,{...common,'content-type':type+'; charset=utf-8'})
      res.end(content)
    }
    const host='127.0.0.1:'+server.address().port
    if (req.headers.host!==host) return reply(403)
    if (req.method==='GET' && assets.has(req.url)) {
      last=Date.now()
      return reply(200,assets.get(req.url),mime[req.url])
    }
    const match=/^\/run\/([01]{2})$/.exec(req.url)
    if (!match || req.method!=='POST') return reply(404)
    if (req.headers.origin!=='http://'+host || req.headers['x-e13-desk']!=='offline' ||
      req.headers['transfer-encoding']!==undefined || req.headers['content-length']!=='0') return reply(403)
    if (active.size>=4) return reply(429)
    last=Date.now()
    let worker
    try { worker=launch(match[1]) } catch { return reply(503) }
    active.add(worker)
    const timer=setTimeout(()=>finish(504),20000)
    function finish(status,data='') {
      if (!active.delete(worker)) return
      clearTimeout(timer)
      worker.terminate().catch(()=>{})
      if (status) reply(status,data)
    }
    res.once('close',()=>finish(0))
    worker.once('error',()=>finish(500))
    worker.once('exit',()=>finish(500))
    worker.once('message',page=>{
      try { finish(200,JSON.stringify(project(match[1],page))) } catch { finish(500) }
    })
  })
  if (idle) {
    const handle=setInterval(()=>{
      if (!active.size && Date.now()-last>=idle) server.close()
    },15000)
    handle.unref()
    server.once('close',()=>clearInterval(handle))
  }
  return server
}
if (require.main===module) {
  const server=createDesk({idle:3600000})
  server.listen(0,'127.0.0.1',()=>console.log('http://127.0.0.1:'+server.address().port+'/'))
}
module.exports={createDesk}
