// Optional end-to-end check. Uses an already installed browser and an isolated, temporary vault.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startWorkbenchServer } from '../src/workbench/server.ts';

const fromHere = createRequire(import.meta.url);
const fromHost = createRequire(new URL('../../love,%20college&agent/package.json', import.meta.url));
function findPlaywright() {
  for (const load of [fromHere, fromHost]) {
    try { return load('playwright'); } catch { /* Optional in the independent kernel. */ }
  }
  throw new Error('Playwright is required only for this smoke check. Try the LCA workspace installation.');
}

const { chromium } = findPlaywright();
const executablePath = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  chromium.executablePath(),
].find(p=>p && existsSync(p));
if (!executablePath) throw new Error('Set CHROME_PATH to an existing Chromium browser.');
const output = process.argv.includes('--screenshots')
  ? resolve(fileURLToPath(new URL('../', import.meta.url)), 'runs/observatory')
  : null;
if (output) mkdirSync(output, {recursive:true});
const server = await startWorkbenchServer({port:0});
let browser;
try {
  browser = await chromium.launch({ executablePath, headless:true, args:['--disable-background-networking','--no-first-run'] });
  const context = await browser.newContext({viewport:{width:1440,height:900}, locale:'zh-CN', serviceWorkers:'block', reducedMotion:'reduce'});
  const outside = [], errors = [];
  await context.route('**/*', route=>{
    const url = new URL(route.request().url());
    if (url.origin === server.url) return route.continue();
    outside.push(url.protocol);
    return route.abort();
  });
  context.on('page', p=>p.on('pageerror', e=>errors.push(e.message)));
  const page = await context.newPage();
  page.setDefaultTimeout(7500);
  const by = sel=>page.locator(sel);
  const click = sel=>by(sel).click();
  const content = sel=>by(sel).innerText();
  const shot = async name=>{
    if (output) await page.screenshot({path:join(output,name+'.png'),fullPage:true});
  };
  const ready = ()=>by('#tools:enabled').waitFor();
  const waitForText = (sel, expected)=>page.waitForFunction(([id,s])=>document.querySelector(id)?.innerText.includes(s),[sel,expected]);
  const action = async (sel, api, status=200)=>{
    const res = page.waitForResponse(r=>r.url()===server.url+'/api/'+api);
    await click(sel);
    const response = await res;
    assert.equal(response.status(), status, api);
    await response.finished();
    await ready();
    return response.json();
  };
  const tick = ()=>server.getSession().store.getCursor();
  const scene = async (width,height)=>{
    await page.setViewportSize({width,height});
    const problems = await page.evaluate(async ()=>{
      await document.fonts.ready;
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const issues = [];
      if (document.body.scrollWidth > innerWidth) issues.push('horizontal overflow');
      const pins = [...document.querySelectorAll('.pin')].map(el=>[el.getAttribute('aria-label'),el.getBoundingClientRect()]);
      for (const [i,[a,p]] of pins.entries()) {
        for (const [b,q] of pins.slice(i+1)) {
          if (Math.min(p.right,q.right)-Math.max(p.left,q.left)>1 && Math.min(p.bottom,q.bottom)-Math.max(p.top,q.top)>1) issues.push(a+' / '+b);
        }
      }
      return issues;
    });
    assert.deepEqual(problems,[],String(width));
    await shot('world-'+width);
  };

  await page.goto(server.url);
  await ready();
  assert.equal(await by('.pin[data-place]').count(),5);
  assert.equal(await by('.pin[data-person]').count(),3);
  assert.equal(await by('#play').getAttribute('aria-pressed'),'false');
  const mapA11y = await page.evaluate(() => {
    const parseRgb = str => (str.match(/\d+(\.\d+)?/g) || [0,0,0]).slice(0,3).map(Number);
    const toLStar = ([r, g, b]) => {
      const lin = [r, g, b].map(v => {
        const s = v / 255;
        return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      const y = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
      const f = y > 216 / 24389 ? Math.cbrt(y) : (24389 / 27 * y + 16) / 116;
      return 116 * f - 16;
    };
    const tBadge = document.querySelector('.pin[data-person="t"] .roundel');
    const qBadge = document.querySelector('.pin[data-person="q"] .roundel');
    const kPoly = document.querySelector('.pin[data-person="k"] .roundel polygon');
    const modeHeldL = toLStar(parseRgb(getComputedStyle(document.querySelector('#mode')).backgroundColor));
    const tL = toLStar(parseRgb(getComputedStyle(tBadge).backgroundColor));
    const qL = toLStar(parseRgb(getComputedStyle(qBadge).backgroundColor));
    return {
      roundelDeltaL: Math.abs(qL - tL),
      hasDiamondKeeper: Boolean(kPoly),
      modeHeldL,
    };
  });
  assert.ok(mapA11y.roundelDeltaL >= 30, `roundel ΔL*=${mapA11y.roundelDeltaL}`);
  assert.equal(mapA11y.hasDiamondKeeper, true);
  assert.ok(mapA11y.modeHeldL > 80);
  const start = tick();
  for (const pair of [[1440,900],[1366,768],[1024,768],[810,1080],[393,852],[360,740]]) await scene(...pair);
  await click('#notebook-toggle');
  assert.equal(await by('#leaf').isVisible(),false);
  await click('.pin[data-place="tea-room"]');
  assert.equal(await by('#leaf h2').innerText(),'临河茶室');
  await page.setViewportSize({width:1440,height:900});
  await click('#zoom-in');
  const transform = ()=>by('#camera').evaluate(e=>e.style.transform);
  const zoom = await transform();
  assert.match(zoom,/scale\(1\.5\)/);
  await click('#perspective [data-person="q"]');
  assert.match(await content('#leaf'),/亲见/);
  await click('#perspective [data-person="t"]');
  assert.equal(await transform(),zoom);
  assert.doesNotMatch(await content('#leaf'),/西岸水面细碎|纸袋|便笺/);
  await click('#recenter');
  await click('#events .event:last-child');
  assert.match(await content('#leaf'),/返回居民见闻/);
  await click('[data-close-event]');
  assert.equal(tick(),start);
  console.log('OK · six layouts, camera, event details and resident views');

  await action('#step','advance');
  assert.equal(tick(),start+15);
  await click('#play');
  await waitForText('#clock','13:30');
  await click('#play');
  const paused = tick();
  assert.equal(paused,start+30);
  await click('#play');
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
  assert.equal(await by('#play').getAttribute('aria-pressed'),'false');
  await page.waitForTimeout(5200);
  assert.equal(tick(),paused);
  await click('#play');
  await click('#tools');
  assert.equal(await by('#play').getAttribute('aria-pressed'),'false');
  await by('#preset').selectOption('spring-cherry');
  assert.equal(await by('#brush-place').inputValue(),'west-bank');
  await action('#brush button[type=submit]','draw');
  await waitForText('#feedback','春日野樱');
  await click('#close');
  await action('#step','advance');
  await click('#perspective [data-person="q"]');
  await waitForText('#leaf','花筏');
  await shot('world-spring');
  await click('#perspective [data-person="t"]');
  assert.doesNotMatch(await content('#leaf'),/花筏/);
  assert.equal(await by('.petals').count(),0);
  console.log('OK · manual, automatic, pause, blur, brush and visibility');

  await click('#tools');
  await click('[data-tool=dm]');
  await by('#recipient').selectOption('t');
  await by('#message').fill('留作草稿甲');
  await by('#recipient').selectOption('q');
  assert.equal(await by('#message').inputValue(),'');
  await by('#recipient').selectOption('t');
  assert.equal(await by('#message').inputValue(),'留作草稿甲');
  await action('#dm [value=draft_only]','dm');
  await waitForText('#feedback','草稿已保存');
  assert.doesNotMatch(await content('#leaf'),/留作草稿甲/);
  await by('#message').fill('西岸有落花乙');
  await action('#dm [value=deliver_and_read]','dm');
  await waitForText('#feedback','阅读回执');
  assert.match(await content('#leaf'),/听说[\s\S]*西岸有落花乙/);
  const witnessA11y = await page.evaluate(() => {
    const parseRgb = str => (str.match(/\d+(\.\d+)?/g) || [0,0,0]).slice(0,3).map(Number);
    const toLStar = ([r, g, b]) => {
      const lin = [r, g, b].map(v => {
        const s = v / 255;
        return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      const y = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
      const f = y > 216 / 24389 ? Math.cbrt(y) : (24389 / 27 * y + 16) / 116;
      return 116 * f - 16;
    };
    const seenEl = document.querySelector('.witness.seen');
    const heardEl = document.querySelector('.witness.heard');
    const seenL = toLStar(parseRgb(getComputedStyle(seenEl).backgroundColor));
    const heardL = toLStar(parseRgb(getComputedStyle(heardEl).backgroundColor));
    const heardStyle = getComputedStyle(heardEl).borderTopStyle;
    const seenStyle = getComputedStyle(seenEl).borderTopStyle;
    return {
      witnessDeltaL: Math.abs(heardL - seenL),
      witnessLineDiff: heardStyle !== seenStyle,
    };
  });
  assert.ok(witnessA11y.witnessDeltaL >= 30, `witness ΔL*=${witnessA11y.witnessDeltaL}`);
  assert.equal(witnessA11y.witnessLineDiff, true);
  await click('[data-tool=snapshot]');
  await by('#snapshot select[name=place]').selectOption('west-bank');
  await by('#snapshot select[name=view]').selectOption('taoziFirstPerson');
  await action('#snapshot button[type=submit]','snapshot');
  await waitForText('#feedback','不在所选地点');
  assert.equal(await by('#download').count(),0);
  await by('#snapshot select[name=place]').selectOption('tea-room');
  await action('#snapshot button[type=submit]','snapshot');
  await by('#download').waitFor();
  const json = await content('#snapshot-result pre');
  assert.doesNotMatch(json,/sketch-note|saved-petal|留作草稿甲/);
  assert.ok(JSON.parse(json));
  const download = page.waitForEvent('download');
  await click('#download');
  const artifact = await download;
  assert.match(artifact.suggestedFilename(),/taoziFirstPerson\.json$/);
  const stream = await artifact.createReadStream();
  let payload = '';
  stream.setEncoding('utf8');
  for await (const part of stream) payload+=part;
  assert.deepEqual(JSON.parse(payload),JSON.parse(json));
  console.log('OK · per-recipient drafts, heard vs seen, wrong location and JSON export');

  await click('[data-tool=config]');
  await by('#tier').selectOption('L4');
  await click('#policy button');
  await waitForText('#feedback','单独确认');
  assert.notEqual(server.getSession().policy.ceiling,'L4');
  await by('#tier').selectOption('L1');
  await action('#policy button','policy');
  assert.equal(server.getSession().policy.ceiling,'L1');
  const frozen = tick();
  page.once('dialog', d=>d.dismiss());
  await click('#reset');
  assert.equal(tick(),frozen);
  await click('[data-tool=ink]');
  await by('#brush-description').fill('河湾未寄出的草图');
  await click('#close');
  await click('#world');
  await action('[data-world=coast_town]','world');
  await waitForText('#world-name','滨海河湾大学城');
  assert.equal(await by('.pin[data-person]').count(),1);
  await click('#world');
  await action('[data-world=canal_rain_town]','world');
  await waitForText('#world-name','水巷梅雨学园镇');
  await click('#world');
  await action('[data-world=pine_snow_campus]','world');
  await waitForText('#world-name','山麓松林冬雪学园');
  await click('#world');
  await action('[data-world=coast_town]','world');
  await waitForText('#world-name','滨海河湾大学城');
  await click('#tools');
  assert.equal(await by('#brush-description').inputValue(),'');
  await click('[data-tool=dm]');
  assert.match(await content('#tool-body'),/缺少同城发信人/);
  await click('[data-tool=config]');
  await click('a[href="/advanced#settings"]');
  await page.locator('#page-policy').waitFor();
  await waitForText('#clock-badge','Tick');
  assert.equal(await by('#pov-btn-q').evaluate(el=>el.style.display),'none');
  assert.equal(await by('#snap-place-select option').count(),3);
  assert.equal(await by('#brush-place option').count(),3);
  await click('a[href="/"]');
  await ready();
  await click('#world');
  await action('[data-world=hanaikada]','world');
  assert.equal(tick(),frozen);
  console.log('OK · policy consent, cancelled reset, independent worlds and advanced configuration');

  await click('#tools');
  await by('#brush-description').fill('另一窗口重置前的草稿');
  await click('#close');
  const peer = await context.newPage();
  await peer.goto(server.url);
  await peer.locator('#tools:enabled').click();
  await peer.locator('[data-tool=config]').click();
  peer.once('dialog', d=>d.accept());
  const reset = peer.waitForResponse(r=>r.url()===server.url+'/api/reset');
  await peer.locator('#reset').click();
  assert.equal((await reset).status(),200);
  await peer.close();
  await page.bringToFront();
  await action('#step','advance',409);
  await waitForText('#failure','世界已有变化');
  await action('#recover','state');
  assert.equal(tick(),start);
  await click('#tools');
  assert.equal(await by('#brush-description').inputValue(),'');
  assert.equal(server.getSession().chatLog.length,0);
  assert.deepEqual(outside,[]);
  assert.deepEqual(errors,[]);
  console.log('OK · stale tab rejected, new sandbox retires drafts, no external requests or page errors');
} finally {
  await browser?.close();
  await server.close();
}
