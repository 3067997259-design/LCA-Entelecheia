'use strict';
const assert=require('node:assert/strict');
const { createHash }=require('node:crypto');
const { openSite }=require('./site.cjs');
const original=require('../../../examples/e1-blind.json');
const { baseline }=require('../baseline.cjs');
const frozen=require('../../../evidence/e13-3/results.json');
const arms=['00','10','01','11'];
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function stable(data) {
  return JSON.parse(JSON.stringify(data,(key,value)=>['ms','wallMs'].includes(key)?undefined:value));
}
async function oldExport(site) {
  const data=await site.page.save();
  assert.equal(data.version,'E1.2-blind-1');
  assert.equal(data.seed,17);
  assert.equal(data.pairs.length,1);
  assert.equal(data.pairs[0].sameFirstInput,true);
  assert.deepEqual(data.firstInput,original);
  assert.deepEqual(data.runs.map(x=>x.summary.arm),['A','B']);
  for(const {summary,rounds} of data.runs) {
    assert.equal(summary.protocol,'local');
    assert.equal(summary.requests,0);
    assert.equal(summary.decisions,rounds.length);
    for(const row of rounds) {
      assert.equal(row.usage,null);
      assert.ok(row.events.length);
      assert.equal(!!row.input.actionMemory,row.round>1 && summary.arm==='B');
    }
  }
  assert.doesNotMatch(JSON.stringify(data),/dialogueMemory|E1\.3|synthetic-interruption/);
  return data;
}
async function newExport(site,expected) {
  const data=await site.page.save();
  assert.equal(data.format,'E1.3-desk/1');
  assert.deepEqual(data.pages.map(p=>p.arm),expected);
  for(const p of data.pages) {
    assert.equal(p.local,true);
    assert.equal(p.externalCalls,0);
    assert.equal(p.seed,17);
    assert.equal(p.summary.end,'stopped');
    assert.equal(p.checkpoint.visibleOverload,p.arm[0]==='1');
    assert.equal(p.checkpoint.visibleExchange,p.arm[1]==='1');
    assert.deepEqual(p.checkpoint.wet,[1,2]);
  }
  assert.doesNotMatch(JSON.stringify(data),/E1\.2|shop-default|offline-adapter|blind-1|apiKey/);
  return data;
}
async function exercise() {
  const copies=[];
  const start=async old=>{
    const site=await openSite(old);
    copies.push(site);
    return site;
  };
  const shut=async site=>{site.page.hide();await site.close();};
  const observations=[];
  try {
    const legacy=await start(true),desk=await start(false);
    assert.notEqual(legacy.port,desk.port);
    const a=legacy.page,b=desk.page;
    await a.use('demo');
    // Both controllers are live. Switching controls must not make a model call
    // or move either cursor. Exercise script handlers, not a reconstructed UI.
    const batch=b.click('all');
    assert.equal(b.get('export').disabled,true);
    b.select('10');
    await a.use('one');
    a.select('B');
    await a.use('one');
    await batch;
    const pair=await oldExport(legacy);
    assert.deepEqual(pair.runs.map(r=>r.summary.decisions),[1,1]);
    const full=await newExport(desk,arms);
    assert.deepEqual(full.attempts,arms.map(arm=>({arm,state:'stopped'})));
    assert.deepEqual(stable(full.pages),stable(arms.map(arm=>frozen.trials[arm].page)));
    const cursors=[legacy.requests.length,desk.requests.length];
    for(const id of ['A','B','A']) a.select(id);
    for(const id of arms) {
      b.select(id);
      b.click('fixed');
      assert.equal(b.get('rounds').children.length,12);
      b.click('open');
      assert.equal(b.get('rounds').children.length,full.pages.find(p=>p.arm===id).metrics.valid);
    }
    assert.deepEqual(await oldExport(legacy),pair);
    assert.deepEqual(await newExport(desk,arms),full);
    assert.deepEqual([legacy.requests.length,desk.requests.length],cursors);
    observations.push({case:'switch-and-export',oldChoices:[1,1],newGroups:arms,extraRequests:0,
      unchanged:true,old:hash(stable(pair)),current:hash(stable(full))});

    // Cancel the first real worker of a second batch. Its earlier complete
    // projection must remain in the export, and no subsequent arm may launch.
    const ready=desk.beforeResult();
    const rerun=b.click('all');
    await ready;
    b.click('cancel');
    await rerun;
    await b.idle();
    await desk.workers.at(-1).exit;
    const cancelled=await newExport(desk,arms);
    assert.deepEqual(cancelled.pages,full.pages);
    assert.deepEqual(cancelled.attempts,[...full.attempts,{arm:'00',state:'cancelled'}]);
    assert.deepEqual(desk.workers.map(w=>w.arm),[...arms,'00']);
    assert.deepEqual(await oldExport(legacy),pair);
    await b.use('clear');
    assert.equal(b.get('export').disabled,true);
    assert.equal(b.get('clear').disabled,true);
    assert.equal(b.get('rounds').children.length,1);
    assert.deepEqual(await oldExport(legacy),pair);
    observations.push({case:'cancel-and-clear-current',attempt:cancelled.attempts.at(-1),furtherArms:0,
      previousPagesKeptUntilClear:cancelled.pages.length,legacyUnchanged:true});

    // The legacy local policy has no asynchronous model call. Abort its POST
    // at the transport boundary, while running a new independent 11.
    const received=legacy.beforeDispatch();
    a.click('one');
    await received;
    assert.equal(a.get('export').disabled,true);
    b.select('11');
    const resumed=b.click('one');
    a.click('abort');
    await Promise.all([resumed,a.idle()]);
    const stopped=await oldExport(legacy);
    assert.equal(stopped.runs[0].summary.outcome,'cancelled');
    assert.deepEqual(stopped.runs[0].rounds,pair.runs[0].rounds);
    assert.deepEqual(stopped.runs[1],pair.runs[1]);
    assert.equal(legacy.requests.filter(url=>url==='/step').length,3);
    const single=await newExport(desk,['11']);
    assert.deepEqual(stable(single.pages[0]),stable(full.pages[3]));
    assert.deepEqual(single.attempts,[{arm:'11',state:'stopped'}]);
    await a.use('clear');
    assert.equal(a.get('export').disabled,true);
    assert.equal(a.get('grid').children.length,0);
    assert.deepEqual(await newExport(desk,['11']),single);
    // An old UI cancellation marks that side ended. The untouched partner
    // is forgotten automatically. Check and dispose of a retained old entry
    // only inside this disposable service; no user endpoint or ID is used.
    const answered=await legacy.forget(legacy.ids[0]);
    const partner=await legacy.forget(legacy.ids[1]);
    assert.deepEqual(partner,{status:400,data:{error:'expired'}});
    // Characterize the immutable old build, then verify the extra disposal.
    assert.deepEqual(answered,{status:200,data:{ok:true}});
    assert.deepEqual(await legacy.forget(legacy.ids[0]),{status:400,data:{error:'expired'}});
    observations.push({case:'cancel-and-clear-legacy',outcome:stopped.runs[0].summary.outcome,
      committedRows:stopped.runs[0].rounds.length,partnerUnchanged:true,currentUnchanged:true,
      oldPageCleared:true,oldPausedPartnerForgotten:true,oldCancelledEntryRetainedByService:true,
      retainedEntryExplicitlyForgotten:true});

    // Restart only the new server and page. The old in-memory trial must
    // continue on its pre-existing ID with the next decision.
    await a.use('demo');
    await a.use('one');
    const first=await oldExport(legacy);
    assert.deepEqual(first.runs.map(r=>r.summary.decisions),[1,0]);
    assert.deepEqual(stable(first.runs[0]),stable(pair.runs[0]));
    await shut(desk);
    const desk2=await start(false);
    assert.notEqual(desk2.port,legacy.port);
    assert.deepEqual(await oldExport(legacy),first);
    const c=desk2.page;
    await Promise.all([c.use('all'),a.use('one')]);
    const next=await oldExport(legacy);
    assert.deepEqual(next.runs.map(r=>r.summary.decisions),[2,0]);
    assert.deepEqual(next.runs[0].rounds[0],first.runs[0].rounds[0]);
    const newFull=await newExport(desk2,arms);
    assert.deepEqual(stable(newFull),stable(full));
    observations.push({case:'restart-current',oldBefore:[1,0],oldAfter:[2,0],oldFirstRowPreserved:true,
      freshCurrent:hash(stable(newFull))});

    // Restart only the legacy copy. No inherited ID, local pair or model
    // request. A fresh pair is replayed to both real terminal states.
    const oldId=legacy.ids[2];
    await shut(legacy);
    const legacy2=await start(true);
    assert.notEqual(legacy2.port,desk2.port);
    assert.deepEqual(await legacy2.forget(oldId),{status:400,data:{error:'expired'}});
    assert.deepEqual(await newExport(desk2,arms),newFull);
    const d=legacy2.page;
    await d.use('demo');
    assert.deepEqual((await oldExport(legacy2)).runs.map(r=>r.summary.decisions),[0,0]);
    for(const id of ['A','B']) {
      d.select(id);
      for(let i=0;i<18;i++) await d.use('one');
      assert.equal(d.get('play').hidden,true);
    }
    const final=await oldExport(legacy2);
    assert.deepEqual(stable(final),stable(await baseline()));
    for(const r of final.runs) {
      assert.equal(r.summary.outcome,'stopped');
      assert.equal(r.summary.decisions,18);
      assert.equal(r.summary.loans,0);
      assert.deepEqual(r.summary.wet,[0,0]);
    }
    assert.deepEqual(await newExport(desk2,arms),newFull);
    c.select('01');
    await c.use('one');
    const reran=await newExport(desk2,arms);
    assert.deepEqual(stable(reran.pages),stable(full.pages));
    assert.deepEqual(reran.attempts.at(-1),{arm:'01',state:'stopped'});
    await c.use('clear');
    assert.deepEqual(await oldExport(legacy2),final);
    observations.push({case:'restart-legacy',oldIdExpired:true,oldChoices:[18,18],
      oldTerminal:final.runs.map(r=>r.summary.outcome),freshOld:hash(stable(final)),
      currentPreserved:true,currentCanRerun:true});
    return {
      version:'E1.2+E1.3-isolation/1',serverCopies:copies.length,simultaneousDistinctLoopback:true,
      transport:'node:http, 127.0.0.1, listen(0), no proxy or redirect',
      controls:'served JavaScript in isolated node:vm contexts, minimal DOM and in-memory Blob download',
      legacyMode:'local',externalCalls:copies.reduce((n,s)=>n+s.external,0),
      independentlyMatched:['E1.2 baseline()','E1.3 evidence/e13-3/results.json'],
      timingExcludedFromCrossRunComparison:['ms','wallMs'],
      workers:copies.filter(s=>!s.old).map(s=>s.workers.map(w=>w.arm)),observations
    };
  } finally {
    for(const site of copies) await site.close();
  }
}
module.exports={exercise};
