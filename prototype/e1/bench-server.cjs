'use strict';
const {createServer}=require('node:http');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {randomUUID}=require('node:crypto');
const {Trial,fresh,seed}=require('./bench-core.cjs');
const {check,instruction}=require('./providers.cjs');
const assets=new Map(Object.entries({
  '/':'bench.html','/bench.css':'bench.css','/book.css':'../book.css',
  '/bench.js':'bench.js','/room.js':'room.js'
}).map(([url,name])=>[url,{mime:{css:'text/css',html:'text/html',js:'text/javascript'}[name.split('.').at(-1)],
  data:readFileSync(join(__dirname,name))}]));
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  'Cross-Origin-Resource-Policy':'same-origin','X-Frame-Options':'DENY',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"};
async function body(req){
  const pieces=[];let size=0;
  for await(const chunk of req){
    size+=chunk.length;check(size<=8192);pieces.push(chunk);
  }
  const v=JSON.parse(Buffer.concat(pieces).toString('utf8'));
  check(v&&Object.getPrototypeOf(v)===Object.prototype);
  return v;
}
function serve({send,idle=0,pulse=20000,now=Date.now}={}){
  const table=new Map();
  let active=false,last=now();
  const server=createServer({maxHeaderSize:8192,requestTimeout:15000,headersTimeout:10000},async(req,res)=>{
    const reply=(status,x)=>{
      if(!res.destroyed){
        if(!res.headersSent)res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
        res.end(JSON.stringify(x));
      }
    };
    for(const [k,v] of Object.entries(headers))res.setHeader(k,v);
    const host='127.0.0.1:'+req.socket.localPort;
    if(req.headers.host!==host)return reply(403,{error:'origin'});
    if(req.method==='GET'&&assets.has(req.url)){
      const file=assets.get(req.url);
      last=now();
      res.writeHead(200,{'Content-Type':file.mime+'; charset=utf-8'});res.end(file.data);return;
    }
    if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['x-e1']!=='blind-1'
       ||req.headers['content-type']!=='application/json')return reply(403,{error:'origin'});
    try{
      const data=await body(req);
      last=now();
      for(const [id,t] of table)if(!t.lease.inFlight&&last-t.lease.touched>3600000)table.delete(id);
      if(req.url==='/init')return reply(200,{seed,instruction,input:fresh(),state:new Trial({mode:"local",cap:24}).state()});
      if(req.url==='/join'||req.url==='/pair'){
        const pair=req.url==='/pair';
        check(table.size+(pair?2:1)<=64,'full');
        // Validate both independently before publishing either. Neither client
        // history nor requested overrides can affect the other arm or its seed.
        const both=(pair?['A','B']:[data.arm]).map(arm=>new Trial({...data,arm},send));
        const records=both.map(t=>({id:randomUUID(),config:t.c,state:t.state()}));
        // A long run must not expire its untouched partner. Only the lease
        // is shared. Prompts, attempts, counters and receipts remain separate.
        const lease={touched:last,inFlight:false};
        both.forEach((t,i)=>{t.lease=lease;table.set(records[i].id,t);});
        return reply(200,pair?{runs:records}:records[0]);
      }
      const trial=table.get(data.id);
      check(trial,'expired');
      if(req.url==='/forget'){
        check(!trial.busy,'busy');table.delete(data.id);return reply(200,{ok:true});
      }
      check(req.url==='/step');
      check(!active,'busy');
      active=true;trial.lease.inFlight=true;
      const controller=new AbortController();
      res.on('close',()=>{if(!res.writableEnded)controller.abort();});
      // Keep long local POSTs alive with JSON whitespace only. This is not
      // another provider request. Stop waiting if the browser disconnects.
      const beat=setInterval(()=>{
        if(!res.destroyed&&!res.writableEnded){
          if(!res.headersSent)res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});
          res.write(' \n');
        }
      },pulse);
      try{
        const out=await trial.step(data.index,data.key,controller.signal);
        last=trial.lease.touched=now();
        if(trial.end)table.delete(data.id);
        reply(200,out);
      }finally{clearInterval(beat);active=false;trial.lease.inFlight=false;}
    }catch(e){
      const known=['model','endpoint','configuration','origin','full','expired','stale','busy','key'];
      reply(400,{error:known.includes(e.message)?e.message:'configuration'});
    }
  });
  if(idle){
    const timer=setInterval(()=>{
      if(!active&&now()-last>idle){server.close();clearInterval(timer);}
    },30000);
    timer.unref();server.on('close',()=>clearInterval(timer));
  }
  return server;
}
module.exports={serve};
if(require.main===module){
  const server=serve({idle:3600000});
  server.on('error',()=>{console.error('Loopback unavailable. Close this window and start again.');process.exitCode=1;});
  server.listen(0,'127.0.0.1',()=>{
    const address='http://127.0.0.1:'+server.address().port+'/';
    console.log('\n  E1.2  |  Model comparison\n\n  '+address+'\n\n  Keep this window open. Ctrl+C to stop.\n  Idle shutdown after 60 min. No model calls until you confirm.\n');
    if(process.argv.includes('--open')&&process.platform==='win32'){
      const launcher=join(process.env.SystemRoot,'System32','rundll32.exe');
      const child=require('node:child_process').spawn(launcher,['url.dll,FileProtocolHandler',address],{stdio:'ignore',windowsHide:true});
      child.on('error',()=>console.log('Open the address above in your browser.'));
      child.unref();
    }
  });
}
