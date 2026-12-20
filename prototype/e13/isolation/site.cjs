'use strict';
const assert=require('node:assert/strict');
const { once }=require('node:events');
const http=require('node:http');
const { Worker }=require('node:worker_threads');
const { serve }=require('../../e1/bench-server.cjs');
const { createDesk }=require('../desk/server.cjs');
const { loadPage }=require('./page.cjs');

async function openSite(old) {
  let external=0,hold,arrival;
  const workers=[],pending=new Set(),requests=[],ids=[];
  const server=old?serve({
    // The sole path to the old provider adapter is cut even if the caller
    // violates the independent mode check below.
    send:()=>{external++;throw Error('external disabled');}
  }):createDesk({
    launch:arm=>{
      const worker=new Worker(require.resolve('../desk/runner.cjs'),{workerData:arm,env:{}});
      const exit=new Promise(resolve=>worker.once('exit',resolve));
      workers.push({arm,exit});
      if(arrival) {const event=arrival;arrival=null;event.resolve();}
      return worker;
    }
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const {address,port}=server.address();
  assert.equal(address,'127.0.0.1');
  const origin='http://127.0.0.1:'+port;
  const getPaths=old?['/','/bench.js','/room.js']:['/','/desk.js'];
  async function close() {
    if(server.listening) {
      const closed=new Promise(resolve=>server.close(resolve));
      server.closeAllConnections();
      await closed;
    }
    await Promise.all(workers.map(w=>w.exit));
    assert.equal(external,0);
  }
  // No proxy, DNS resolution, redirect, arbitrary port, credentials or global
  // transport patch. An already closed test server cannot be a request target.
  function local(route,{method='GET',body='',signal,headers={}}={}) {
    assert.equal(server.listening,true);
    assert.equal(server.address().port,port);
    assert.equal(server.address().address,address);
    let pause;
    if(method==='GET') assert.ok(getPaths.includes(route));
    else {
      assert.equal(method,'POST');
      if(old) {
        assert.ok(['/init','/pair','/forget','/step'].includes(route));
        const data=JSON.parse(body);
        if(route==='/pair') assert.deepEqual(data,{cap:24,mode:'local',basis:'original',timeoutSeconds:240});
        if(route==='/step') {
          assert.equal(data.key,'');
          if(hold) {pause=hold;hold=null;}
        }
        assert.equal(headers['X-E1'],'blind-1');
      } else {
        assert.match(route,/^\/run\/[01]{2}$/);
        assert.equal(body,'');
        assert.equal(headers['X-E13-Desk'],'offline');
      }
    }
    requests.push(route);
    return new Promise((resolve,reject)=>{
      const req=http.request({
        host:address,port,path:route,method,agent:false,signal,
        headers:{...headers,Origin:origin,'Content-Length':Buffer.byteLength(body)}
      },response=>{
        const chunks=[];
        response.on('data',chunk=>chunks.push(chunk));
        response.once('error',reject);
        response.once('end',()=>{
          const text=Buffer.concat(chunks).toString('utf8');
          const status=response.statusCode;
          resolve({status,ok:status===200,text,json:async()=>{
            const data=JSON.parse(text);
            if(route==='/pair') ids.push(...data.runs.map(row=>row.id));
            return data;
          }});
        });
      });
      req.once('error',reject);
      req.setTimeout(10000,()=>req.destroy(Error('test timeout')));
      if(pause) {
        // Local Trial.step is synchronous. Cancel a real, incomplete loopback
        // POST after the server begins reading it and before dispatch.
        server.once('request',incoming=>{
          assert.equal(incoming.url,'/step');
          assert.equal(incoming.complete,false);
          pause.resolve();
        });
        req.flushHeaders();
      } else req.end(body);
    });
  }
  function post(route,options) {
    const p=local(route,options);
    pending.add(p);
    const release=()=>pending.delete(p);
    p.then(release,release);
    return p;
  }
  const site={
    old,port,requests,workers,ids,close,
    get:async route=>{
      const response=await local(route);
      assert.equal(response.status,200);
      return response.text;
    },
    post,
    async idle(){while(pending.size) await Promise.allSettled([...pending]);},
    async forget(id) {
      assert.equal(old,true);
      const response=await post('/forget',{method:'POST',body:JSON.stringify({id}),
        headers:{'Content-Type':'application/json','X-E1':'blind-1'}});
      return {status:response.status,data:await response.json()};
    },
    beforeDispatch() {
      assert.equal(old,true);
      assert.ok(!hold);
      hold=Promise.withResolvers();
      return hold.promise;
    },
    beforeResult() {
      assert.equal(old,false);
      assert.ok(!arrival);
      arrival=Promise.withResolvers();
      return arrival.promise;
    },
    get external(){return external;}
  };
  try {
    site.page=await loadPage(site);
    return site;
  } catch(e) {
    await close();
    throw e;
  }
}
module.exports={openSite};
