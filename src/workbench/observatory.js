import { drawPlate, layout } from './atlas.js';

const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
const strokes = {
  down:'M6 9l6 6 6-6', left:'M15 6l-6 6 6 6', right:'M9 6l6 6-6 6',
  plus:'M4 12h16M12 4v16', minus:'M4 12h16', close:'M5 5l14 14M19 5 5 19',
  list:'M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1',
  frame:'M3 9V4h5M16 4h5v5M21 15v5h-5M8 20H3v-5M9 10h6v4H9Z',
  history:'M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v6l4 2',
  local:'M3 4h18v13H3ZM7 21h10M12 17v4M8 10l3 3 5-5',
  pin:'M12 22S4 14 4 9a8 8 0 0 1 16 0c0 5-8 13-8 13ZM15 9a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  person:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21a8 8 0 0 1 16 0',
  wind:'M2 8h11a3 3 0 1 0-3-3M2 12h17a2.5 2.5 0 1 0-2.5-2.5M5 16h9a2.5 2.5 0 1 1-2.5 2.5',
  sun:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM2 12h2M20 12h2M12 2v2M12 20v2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  rain:'M6 15a4 4 0 1 1 0-8 6 6 0 0 1 11 1 3.5 3.5 0 1 1 1 7ZM8 18l-1 3M13 18l-1 3M18 18l-1 3',
  cloud:'M6 17a4 4 0 1 1 0-8 6 6 0 0 1 11 1 3.5 3.5 0 1 1 1 7Z',
  frost:'M12 2v20M3 7l18 10M21 7 3 17M9 4l3 3 3-3M9 20l3-3 3 3',
  tools:'M3 6h9M17 6h4M3 12h3M11 12h10M3 18h10M18 18h3M17 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M11 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M18 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  refresh:'M20 11a8 8 0 1 0-1 5M20 5v6h-6',
  play:'M7 4l13 8-13 8Z', pause:'M7 5h3v14H7ZM14 5h3v14h-3Z',
  step:'M5 5l10 7-10 7ZM19 5v14',
  pen:'M4 20l5-1L21 7l-4-4L5 15ZM13 7l4 4M5 15l4 4',
  mail:'M3 5h18v14H3ZM3 6l9 7 9-7', frameShot:'M3 6h5l2-3h4l2 3h5v14H3ZM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z',
  book:'M3 4q6-1 9 2 3-3 9-2v15q-6-1-9 2-3-3-9-2ZM12 6v15',
  spark:'M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2Z',
};
const svg = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${strokes[name]}"/></svg>`;
const icon = name => `<i data-icon="${name}">${svg(name)}</i>`;
document.querySelectorAll('i[data-icon]').forEach(el => { el.innerHTML = svg(el.dataset.icon); });
$('tools').setAttribute('aria-label', '工具');

const seasons = {spring:'春', summer:'夏', autumn:'秋', winter:'冬'};
const weatherNames = {clear:'晴', breeze:'微风', overcast:'阴', rain:'雨', frost:'霜'};
const weatherIcons = {clear:'sun', breeze:'wind', overcast:'cloud', rain:'rain', frost:'frost'};
const worldTitles = {
  coast_town: '滨海河湾大学城',
  canal_rain_town: '水巷梅雨学园镇',
  pine_snow_campus: '山麓松林冬雪学园',
  hanaikada: '河湾小镇',
  minimal: '滨海河湾大学城',
};
const plateMeta = {
  hanaikada: ['图 一', '河湾地志'],
  coast_town: ['扉 页 · 甲', '滨海河湾志'],
  minimal: ['扉 页 · 甲', '滨海河湾志'],
  canal_rain_town: ['扉 页 · 乙', '水巷梅雨志'],
  pine_snow_campus: ['扉 页 · 丙', '山麓松雪志'],
};
const startPlaces = {
  hanaikada: 'west-bank',
  coast_town: 'room',
  minimal: 'room',
  canal_rain_town: 'room',
  pine_snow_campus: 'room',
};
const defaultBiomeMenus = [
  { id:'coast_town', label:'滨海河湾大学城', tag:'默认故乡 A', note:'房间、海堤与河湾秋千 · 海风潮汐气候链' },
  { id:'canal_rain_town', label:'水巷梅雨学园镇', tag:'新册风土', note:'房间、多雨石桥与缓流河湾 · 梅雨湿润气候链' },
  { id:'pine_snow_campus', label:'山麓松林冬雪学园', tag:'新册风土', note:'房间、松林坡道与暖炉书廊 · 早霜长雪气候链' },
];

// Ephemeral loopback-only live model debug config: strictly in JS closure memory, never persisted to storage or disk.
const liveDebug = {
  source: 'offline', // 'offline' | 'vault' | 'ephemeral'
  protocol: 'chat-completion',
  endpointUrl: 'https://api.openai.com/v1/chat/completions',
  model: 'gpt-4o-mini',
  ephemeralApiKey: '',
  allowEmptyLocalKey: false,
  confirmed: false,
  crossWallDm: false,
};

const pad = n => String(n).padStart(2,'0');
const stamp = at => pad(Math.floor(at / 60) % 24)+':'+pad(at % 60);
const age = at => state.calendar.day - Math.floor(state.calendar.tick / 1440) + Math.floor(at / 1440);
const formatTime = at => `第 ${age(at)} 日 · ${stamp(at)}`;
const opt = (value,label,selected) => `<option value="${esc(value)}"${selected?' selected':''}>${esc(label)}</option>`;
const placeOptions = id => state.places.map(p => opt(p.id,p.label,p.id===id)).join('');
const placeById = id => state.places.find(p=>p.id===id);
const residentById = id => state.residentSlices.find(r=>r.actorId===id);
const rowById = id => state.ledgerEntities.find(e=>e.id===id);
const roleOf = id => (id === 't' || id === 'taozi') ? 'taozi' : (id === 'q' || id === 'qingxi') ? 'qingxi' : (id === 'k' || id === 'shopkeeper') ? 'keeper' : 'emerged';
const diamondBg = '<svg class="diamond-bg" viewBox="0 0 40 40" aria-hidden="true"><polygon points="20,1.8 38.2,20 20,38.2 1.8,20" fill="#3b1c11" stroke="#fbf2e3" stroke-width="2.4"/><polygon points="20,5.6 34.4,20 20,34.4 5.6,20" fill="none" stroke="#f0d5a8" stroke-width="1.1"/></svg>';
const badge = a => {
  const role = roleOf(a.actorId);
  const glyph = a.label === '画材店主' ? '店' : a.label[0];
  return `<span class="roundel" data-id="${esc(a.actorId)}" data-role="${role}" aria-hidden="true">${role === 'keeper' ? diamondBg : ''}<span>${esc(glyph)}</span></span>`;
};
const position = (x,y) => `left:${x/10}%;top:${y/6.4}%`;
let state, artKey = '', person = null, locationId = '', selectedEvent = null;
let busy = false, playing = false, autoTimer, noticeTimer, tool = 'ink', events = [];
const camera = { zoom:1, x:0, y:0 };
const notes = new Map();
const sandboxIds = new Map();
const draftKey = name => [state.sandboxId,name].join(':');
const isLiveDebugActive = () => liveDebug.source !== 'offline';
const buildRuntimeModelPayload = () => {
  if (!isLiveDebugActive()) return { runtimeModel: { useGateway: false }, extraHeaders: {} };
  if (liveDebug.source === 'vault') {
    return {
      runtimeModel: {
        useGateway: true,
        source: 'vault',
        confirmedByUser: Boolean(liveDebug.confirmed),
      },
      extraHeaders: {},
    };
  }
  return {
    runtimeModel: {
      useGateway: true,
      source: 'ephemeral',
      protocol: liveDebug.protocol,
      endpointUrl: liveDebug.endpointUrl.trim(),
      model: liveDebug.model.trim(),
      allowEmptyLocalKey: Boolean(liveDebug.allowEmptyLocalKey),
      confirmedByUser: Boolean(liveDebug.confirmed),
    },
    extraHeaders: liveDebug.ephemeralApiKey.trim()
      ? { 'x-lca-ephemeral-key': liveDebug.ephemeralApiKey.trim() }
      : {},
  };
};

const setNotebook = expanded => {
  $('notebook').toggleAttribute('data-collapsed',!expanded);
  const toggle=$('notebook-toggle');
  toggle.setAttribute('aria-expanded',String(expanded));
  toggle.title=expanded?'收起观察栏':'展开观察栏';
  toggle.setAttribute('aria-label',toggle.title);
};
$('notebook-toggle').onclick=()=>setNotebook($('notebook').hasAttribute('data-collapsed'));
matchMedia('(max-width:960px)').addEventListener('change',()=>setNotebook(true));
const drawer = $('drawer');
const api = async (path, body, extraHeaders = {}) => {
  const headers = {'content-type':'application/json', ...extraHeaders};
  if (body && state) headers['x-workbench-version'] = state.viewVersion;
  const res = await fetch('/api/'+path, {
    method:body?'POST':'GET', headers, body:body ? JSON.stringify(body) : undefined, cache:'no-store',
    signal:AbortSignal.timeout(18000),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    if (data.error?.errorCode==='VIEW_CHANGED') drawer.close();
    throw new Error(data.error?.summary || '操作未完成，请刷新后查看。');
  }
  return data;
};
function notice(text, bad = false) {
  clearTimeout(noticeTimer);
  if (drawer.open) {
    $('feedback').toggleAttribute('data-error',bad);
    $('feedback').textContent = text;
    $('feedback').hidden = false;
  } else if (bad) {
    $('failure').querySelector('span').textContent = text;
    $('failure').hidden = false;
  } else {
    $('notice').textContent = text;
    $('notice').hidden = false;
    noticeTimer = setTimeout(()=>$('notice').hidden = true,3200);
  }
}
function updateModeBadge() {
  if (!state) return;
  const modeEl = $('mode');
  if (isLiveDebugActive()) {
    modeEl.removeAttribute('data-held');
    modeEl.dataset.state = 'live';
    $('mode-label').textContent = '◆ 单步待命 · 真模型调试';
    modeEl.title = '已开启本机真模型单步与私信调试；连续推进自动锁定。';
    return;
  }
  if (playing) {
    modeEl.removeAttribute('data-held');
    modeEl.dataset.state = 'running';
    $('mode-label').textContent = '● 运行中 · 离线演练';
    modeEl.title = '每 5 秒自动推进一步；本机离线规则运行，零外部请求。';
    return;
  }
  modeEl.setAttribute('data-held', '');
  modeEl.dataset.state = 'paused';
  $('mode-label').textContent = state.automaticAllowed ? '■ 已暂停 · 离线演练' : '◆ 单步待命 · 槽位受控';
  modeEl.title = '默认离线安全模式。可在工具设置中按需开启本机真模型单步调试。';
}
function controls() {
  const locked = busy || !state;
  const autoReady = Boolean(state?.automaticAllowed && !isLiveDebugActive());
  $('world').disabled = $('tools').disabled = locked;
  $('refresh').disabled = busy;
  $('step').disabled = $('minutes').disabled = locked || playing;
  $('step').innerHTML = icon(isLiveDebugActive() ? 'spark' : 'step') + (isLiveDebugActive() ? '真模型单步' : '单步推进');
  $('play').disabled = !playing && (locked || !autoReady);
  $('play').title = autoReady ? '每 5 秒推进一步，离开页面自动暂停' : '仅限离线且未暂停的世界';
  $('play').setAttribute('aria-pressed',String(playing));
  $('play').innerHTML = playing ? icon('pause')+'暂停' : icon('play')+'连续推进';
  $('timeline-status').textContent = busy
    ? '正在读取…'
    : playing
      ? '运行中 · 每 5 秒推进一步'
      : isLiveDebugActive()
        ? '真模型单步待命（连续推进已锁）'
        : state && !state.automaticAllowed
          ? '连续推进已停用'
          : '已暂停';
  updateModeBadge();
  drawer.querySelectorAll('button[type=submit],button[data-action]').forEach(b=>b.disabled=locked);
}
function pause() {
  playing = false;
  clearTimeout(autoTimer);
  controls();
}
async function transact(path,body,after,extraHeaders={}) {
  if (busy) return;
  busy = true;
  $('failure').hidden = $('notice').hidden = $('feedback').hidden = true;
  controls();
  try {
    const response = await api(path,body,extraHeaders);
    const changed = state?.sandboxId !== response.state.sandboxId;
    state = response.state;
    const previous = sandboxIds.get(state.cartridge);
    if (previous && previous !== state.sandboxId) {
      for (const k of notes.keys()) if (k.startsWith(previous+':')) notes.delete(k);
    }
    sandboxIds.set(state.cartridge,state.sandboxId);
    if (changed) {
      setNotebook(true);
      locationId = startPlaces[state.cartridge] ?? state.places[0].id;
      person = null;
      resetCamera();
    }
    if (!state.automaticAllowed || isLiveDebugActive()) pause();
    if (!residentById(person)) person = null;
    if (!placeById(locationId)) locationId = state.places[0]?.id;
    selectedEvent = null;
    render();
    after?.(response);
  } catch (error) {
    pause();
    const reason = error.name === 'TimeoutError' || error instanceof TypeError
      ? '与本机服务的连接中断。请刷新确认进展，操作没有自动重试。' : error.message;
    notice(reason,true);
  } finally {
    busy = false;
    controls();
  }
}
async function step(automatic = false) {
  if (!state || busy) return;
  if (!automatic && isLiveDebugActive()) {
    const { runtimeModel, extraHeaders } = buildRuntimeModelPayload();
    await transact(
      'advance',
      { minutes: Number($('minutes').value), automatic: false, runtimeModel, ...(person ? { debugActorId: person } : {}) },
      res => {
        if (res.liveStepSummary) notice('真模型单步完成：' + res.liveStepSummary);
      },
      extraHeaders
    );
    return;
  }
  await transact('advance',{minutes:Number($('minutes').value),automatic});
  if (playing && automatic) autoTimer = setTimeout(()=>step(true),5000);
}
$('play').onclick = () => {
  if (playing) return pause();
  if (busy || !state?.automaticAllowed || isLiveDebugActive() || document.hidden) return;
  playing = true;
  controls();
  autoTimer = setTimeout(()=>step(true),5000);
};
$('step').onclick=()=>step();
$('dismiss').onclick=()=>$('failure').hidden=true;
$('recover').onclick=$('refresh').onclick=()=>{ pause(); void transact('state'); };
document.addEventListener('visibilitychange',()=>{if(document.hidden) pause();});
window.addEventListener('pagehide',pause);
window.addEventListener('blur',pause);

function closeMenus() {
  for (const [button,list] of [['directory','directory-list'],['world','world-list']]) {
    $(list).hidden = true;
    $(button).setAttribute('aria-expanded','false');
  }
}
for (const [button,list] of [['directory','directory-list'],['world','world-list']]) {
  $(button).onclick = ()=>{
    const wasClosed=$(list).hidden;
    closeMenus();
    if (wasClosed && state) {
      pause();
      $(list).hidden=false;
      $(button).setAttribute('aria-expanded','true');
      $(list).querySelector('button')?.focus({preventScroll:true});
    }
  };
}
document.addEventListener('click',e=>{
  if (!e.target.closest('#directory,#world,.popover')) closeMenus();
});
document.addEventListener('keydown',e=>{
  if (e.key !== 'Escape' || drawer.open) return;
  const opener = document.querySelector('#world[aria-expanded=true],#directory[aria-expanded=true]');
  closeMenus(); opener?.focus();
});
function renderHeader() {
  const {calendar,cartridge,ambient}=state;
  const effectiveId = cartridge === 'minimal' ? 'coast_town' : cartridge;
  $('world-name').textContent = worldTitles[cartridge] || '世界观察台';
  const biomeItems = (state.biomeSeeds?.length ? state.biomeSeeds.map(b => ({
    id: b.id,
    label: b.label,
    tag: b.id === 'coast_town' ? '默认故乡 A' : '新册风土',
    note: b.subtitle.replace(/^[^·]+·\s*/, '') + ' · ' + (b.id === 'coast_town' ? '海风潮汐气候链' : b.id === 'canal_rain_town' ? '梅雨湿润气候链' : '早霜长雪气候链'),
  })) : defaultBiomeMenus);

  $('world-list').innerHTML =
    `<div class="popover-group">新册扉页 · 风土引子</div>` +
    biomeItems.map(item => {
      const active = effectiveId === item.id;
      return `<button type="button" data-world="${esc(item.id)}" aria-pressed="${active}">
        <span>${esc(item.label)}${active ? ' · 在看' : ''}</span>
        <span class="seed-tag">${esc(item.tag)}</span>
        <small>${esc(item.note)}</small>
      </button>`;
    }).join('') +
    `<div class="popover-group">多居民沙盒联调</div>` +
    `<button type="button" data-world="hanaikada" aria-pressed="${cartridge === 'hanaikada'}">
      <span>河湾小镇${cartridge === 'hanaikada' ? ' · 在看' : ''}</span>
      <span class="seed-tag">花筏沙盒</span>
      <small>临河五处，桃子、晴汐与画材店主同场</small>
    </button>`;

  $('day').textContent = seasons[calendar.season]+' · 第 '+calendar.day+' 日';
  $('clock').textContent = stamp(calendar.tick);
  $('weather').textContent = (weatherNames[ambient.weather] || '天气不详')+'  '+ambient.temperatureC+'°C';
  $('weather-icon').innerHTML = svg(weatherIcons[ambient.weather]||'cloud');
  updateModeBadge();
}
$('world-list').onclick=e=>{
  const id=e.target.closest('button[data-world]')?.dataset.world;
  if (!id) return;
  closeMenus(); $('world').focus();
  const currentId = state.cartridge === 'minimal' ? 'coast_town' : state.cartridge;
  if (id!==currentId) void transact('world',{cartridge:id},()=>notice('已切至「'+(worldTitles[id]||id)+'」。另一份世界保留在本次会话中。'));
};

// Scaling or looking through another resident's eyes never recentres the atlas.
function updateCamera() {
  const box = $('atlas-window');
  const scale = camera.zoom;
  const clamp = (x,max) => Math.max(-max,Math.min(max,x));
  camera.x=clamp(camera.x,box.clientWidth*(scale-1)/2);
  camera.y=clamp(camera.y,box.clientHeight*(scale-1)/2);
  $('camera').style.transform=`translate(${camera.x}px,${camera.y}px) scale(${scale})`;
  $('camera').style.setProperty('--inv',1/scale);
  box.toggleAttribute('data-zoomed',scale>1);
  $('zoom-in').disabled=scale>=2.5;
  $('zoom-out').disabled=scale<=1;
}
function resetCamera() { Object.assign(camera,{zoom:1,x:0,y:0}); updateCamera(); }
$('zoom-in').onclick=()=>{camera.zoom=Math.min(2.5,camera.zoom+.5);updateCamera();};
$('zoom-out').onclick=()=>{camera.zoom=Math.max(1,camera.zoom-.5);updateCamera();};
$('recenter').onclick=resetCamera;
const viewport=$('atlas-window');
let drag;
viewport.onpointerdown=e=>{
  if (camera.zoom<=1 || e.target.closest('button') || e.button!==0) return;
  viewport.setPointerCapture(e.pointerId);
  drag={x:e.clientX-camera.x,y:e.clientY-camera.y};
  viewport.setAttribute('data-dragging','');
};
viewport.onpointermove=e=>{
  if (!drag || !viewport.hasPointerCapture(e.pointerId)) return;
  camera.x=e.clientX-drag.x; camera.y=e.clientY-drag.y; updateCamera();
};
viewport.onlostpointercapture=()=>{drag=null;viewport.removeAttribute('data-dragging');};
viewport.onkeydown=e=>{
  const delta={ArrowUp:[0,48],ArrowDown:[0,-48],ArrowLeft:[48,0],ArrowRight:[-48,0]}[e.key];
  if (!delta || camera.zoom<=1) return;
  e.preventDefault(); camera.x+=delta[0]; camera.y+=delta[1]; updateCamera();
};
new ResizeObserver(updateCamera).observe(viewport);

function renderMap() {
  const {cartridge,places,residentSlices}=state;
  const observer = residentById(person);
  const bloom = state.ledgerEntities.some(e=>e.placeId==='west-bank' && e.lifecycle==='active'
    && e.kind==='cherry_tree' && e.v?.bloom>0 && (!observer || observer.visibleEntities.some(v=>v.id===e.id)));
  const key = cartridge+':'+bloom;
  if (artKey !== key) {
    $('plate').innerHTML=drawPlate(cartridge,bloom);
    const [pIdx, pCap] = plateMeta[cartridge] || ['图 一', '河湾地志'];
    $('plate-index').textContent = pIdx;
    $('plate-caption').textContent = pCap;
    artKey=key;
  }
  const coords = layout(state);
  const visible = a => !observer || a.actorId===person || observer.visibleEntities.some(e=>e.id===a.actorId);
  const positions = new Map();
  const pins = places.map(p=>{
    const [x,y]=coords.get(p.id);
    const active = observer ? p.id===observer.placeId : p.id===locationId;
    return `<button type="button" class="pin" data-place="${esc(p.id)}" style="${position(x,y)}" aria-pressed="${active}" aria-label="查看地点 ${esc(p.label)}"><i class="diamond"></i>${esc(p.label)}</button>`;
  });
  for (const a of residentSlices.filter(visible)) {
    if (!coords.has(a.placeId)) continue;
    const [,,x,y]=coords.get(a.placeId);
    const offset=positions.get(a.placeId)||0;
    positions.set(a.placeId,offset+1);
    const px = x + (offset % 2 ? (x > 680 ? -104 : 104) : 0);
    const py = y - Math.floor(offset/2)*80;
    pins.push(`<button type="button" class="pin person" data-person="${esc(a.actorId)}" style="${position(px,Math.max(66,py))}" aria-pressed="${person===a.actorId}" aria-label="观察居民 ${esc(a.label)}">${badge(a)}<b>${esc(a.label)}</b></button>`);
  }
  if (placeById('slow-bend')?.traits.raftFormed && (!observer || ['west-bank','slow-bend','wood-bridge'].includes(observer.placeId) && observer.observations.some(o=>o.mode==='seen' && o.at===state.calendar.tick && o.subject==='slow-bend'))) {
    const petals=Array.from({length:30},(_,i)=>`<ellipse cx="${14 + (i*47)%109}" cy="${22+Math.sin(i*2)*11+i%9}" rx="4" ry="2" fill="${i%2 ? '#fcf1dc':'#e5a489'}"/>`).join('');
    pins.unshift(`<svg class="petals" style="${position(539,352)}" viewBox="0 0 140 50" aria-hidden="true">${petals}</svg>`);
  }
  $('markers').innerHTML=pins.join('');
  $('directory-list').innerHTML='<p>地点</p>'+places.map(p=>`<button data-place="${esc(p.id)}"><i class="diamond"></i>${esc(p.label)}</button>`).join('')+
    '<p>居民</p>'+residentSlices.map(a=>`<button data-person="${esc(a.actorId)}"><i class="${roleOf(a.actorId)==='qingxi'||roleOf(a.actorId)==='emerged'?'square-chip':'circle'}"></i>${esc(a.label)}</button>`).join('');
}

const placeChapters = {
  'west-bank': t => [t.waterSurface && '水面泛着'+t.waterSurface,t.drainage && '岸边排水'+t.drainage],
  'slow-bend': t => [t.waterSurface,t.raftFormed ? '水面已经聚起花筏' : '水面还没有聚起花筏'],
  'wood-bridge': t => [t.bridgeDeck && '脚下是'+t.bridgeDeck,t.railingHeightCm && '栏杆高 '+t.railingHeightCm+' 厘米'],
  'art-shop': t => [t.open ? '画材铺开着门' : '画材铺已打烊',t.drainage,t.stock!=null && '架上有 '+t.stock+' 卷画布'],
  'tea-room': t => [t.open?'茶室开着门':'茶室已歇业',t.windowSeatFree && '临窗的座位还空着',t.teaWarmthC && '茶温 '+t.teaWarmthC+'°C'],
  room: t => [t.indoor && '窗边的书桌在室内',t.haven && '这里是可以安心休息的地方'],
  coast: t => [t.coastal && '海堤临海而筑，潮风往复',t.outdoor && '这里是露天的'],
  swing: t => [t.river && '秋千靠近河湾缓流',t.outdoor && '这里是露天的'],
  stone_bridge: t => [t.bridge && '青石桥拱横跨水巷',t.railingHeightCm && '石栏高 '+t.railingHeightCm+' 厘米'],
  canal_bend: t => [t.river && '水巷在此收成缓流河湾',t.outdoor && '石阶埠头临水敞开'],
  pine_slope: t => [t.pine_forest && '山麓松林夹道成荫',t.trail && '石板坡道通向校舍高处'],
  hearth_gallery: t => [t.warm_hearth && '室内备有松木暖炉与长阅览桌',t.indoor && '可避风雪安静温书'],
};
function describe(p) {
  const parts = placeChapters[p.id]?.(p.traits)?.filter(Boolean) ?? [];
  return parts.length ? parts.join('，')+'。' : '随步履新展开的街巷角落。更多细节待下一次驻足观察。';
}
function chapter(label,body,count) {
  return `<section class="chapter"><h3>${esc(label)}${count==null?'':'<small> / '+count+'</small>'}</h3>${body}</section>`;
}
function placeLink(p) {
  return `<button type="button" data-place="${esc(p.id)}">${esc(p.label)}${icon('right')}</button>`;
}
function residentLink(a) {
  const activity=rowById(a.actorId)?.v;
  const raw=activity?.activity || activity?.currentActivity;
  const text=raw==='daily_errand_and_stroll'?'日常杂事与散步':raw && !/^[a-z0-9_-]+$/i.test(raw)?raw:'在'+a.placeLabel;
  return `<button type="button" class="resident" data-person="${esc(a.actorId)}">${badge(a)}<span><b>${esc(a.label)}</b><small>${esc(text)}</small></span>${icon('right')}</button>`;
}
function placeLeaf() {
  const p=placeById(locationId);
  if (!p) return '<p>暂无可观察的地点。</p>';
  const people=state.residentSlices.filter(a=>a.placeId===p.id);
  const others=state.ledgerEntities.filter(e=>e.lifecycle==='active' && e.placeId===p.id && !residentById(e.id) && e.kind!=='frontier_anchor' && !e.holderId);
  const destinations=p.adjacentTo.map(placeById).filter(Boolean);
  const biomeNote = state.biomeSeedId && p.id === 'room'
    ? (state.biomeSeeds?.find(b => b.id === state.biomeSeedId)?.frontispieceNote || '')
    : '';
  return `<div class="eyebrow">${icon('pin')}地方志</div>
    <div class="figure-title"><h2>${esc(p.label)}</h2></div>
    <p class="caption">${esc(describe(p))}</p>
    ${biomeNote ? `<p class="sub" style="margin-top:8px">${esc(biomeNote)}</p>` : ''}
    ${chapter('在这里的居民',people.map(residentLink).join('')||'<p class="sub">此刻没有居民停留。</p>',people.length)}
    ${others.length?chapter('眼前风物','<div class="places">'+others.map(e=>'<span>'+esc(e.label)+'</span>').join('')+'</div>'):''}
    ${destinations.length?chapter('通往','<div class="places">'+destinations.map(placeLink).join('')+'</div>'):''}`;
}
const witnessNames = { seen:'亲见',heard:'听说',self:'亲历',inferred:'推断',missed:'错过',told:'转述',memory:'记得' };
function subjectText(o) {
  if (o.mode!=='seen') return o.topic;
  if (o.topic==='grant') return '眼前多了一件新事物';
  if (o.topic==='flora_bloom') return '看见花开了';
  return o.topic;
}
const witness = mode => {
  const cls = mode === 'heard' ? 'heard' : mode === 'seen' ? 'seen' : 'other';
  const sym = mode === 'seen' ? '●' : mode === 'heard' ? '◆' : '◇';
  return `<span class="witness ${cls}">${sym} ${witnessNames[mode]||'记录'}</span>`;
};
function residentLeaf(a) {
  const seen = a.observations;
  const places = a.visibleEntities.map(e=>`<span>${esc(e.label)}</span>`).join('');
  return `<div class="eyebrow">${icon('book')}居民见闻</div>
    <div class="figure-title">${badge(a)}<h2>${esc(a.label)}</h2></div>
    <div class="meta"><span>${icon('pin')}${esc(a.placeLabel)}</span><span>仅显示本人视角</span></div>
    ${chapter('知道的事',seen.map(o=>`<div class="evidence">${witness(o.mode)}<time>${formatTime(o.at)}</time><p>${esc(subjectText(o))}</p></div>`).join('') || '<p class="sub">还没有记下见闻。</p>')}
    ${chapter('此刻看得见',places?'<div class="places">'+places+'</div>':'<p class="sub">这里没有可列出的物件。</p>')}
    <button type="button" class="return" data-place="${esc(a.placeId)}">切至${esc(a.placeLabel)}全景 ${icon('right')}</button>`;
}
function renderLeaf(reset = false) {
  if (reset) setNotebook(true);
  const oldScroll=$('leaf').scrollTop;
  const a=residentById(person);
  $('perspective').innerHTML=[{actorId:'',label:'全景'},...state.residentSlices].map(r=>
    `<button type="button" aria-pressed="${r.actorId===(person||'')}" data-person="${esc(r.actorId)}">${esc(r.label)}</button>`).join('');
  const e=selectedEvent;
  $('leaf').innerHTML = e ? `<div class="eyebrow">${icon('history')}${esc(e.type)}</div>
    <div class="figure-title"><h2>${esc(formatTime(e.at))}</h2></div>
    ${e.mode?witness(e.mode):''}<p class="caption">${esc(e.summary)}</p>
    <p class="meta">${esc(e.detail || '')}</p>
    <button type="button" class="return" data-close-event>返回${a?'居民见闻':'地方志'}${icon('right')}</button>`
    : a?residentLeaf(a):placeLeaf();
  $('leaf').scrollTop = reset ? 0 : oldScroll;
}

function entries() {
  const a=residentById(person);
  if (a) {
    const rows = [...a.observations].reverse().map(o=>({ at:o.at, summary:subjectText(o), mode:o.mode, type:a.label+' · '+(witnessNames[o.mode]||'记录') }));
    return rows.length? rows : [{at:state.calendar.tick,type:'此刻',summary:a.label+'在'+a.placeLabel,detail:'还没有可回看的见闻。'}];
  }
  const records=[];
  for (const row of [...state.recentJournal].reverse()) {
    const {summary:s,at,domain}=row;
    if (['policy-physics','genesis-minimal','register-source','input','settle'].includes(domain) || /^register-source:/.test(s)) continue;
    let summary=s, type='世界记录';
    if (domain==='delivery') {
      if (!s.endsWith(':read')) continue;
      summary='一封私信已读'; type='私信回执';
    } else if (domain==='m2-live-step') {
      type='真模型单步'; summary=s;
    } else if (domain==='world-advance') {
      type='时刻'; summary = s.split('至 ')[0];
    } else if (domain==='ambient') {
      type='环境'; summary='天气与季节有调整';
    } else if (domain==='grant' || domain.includes('blueprint') || s.startsWith('blueprint')) {
      const place=placeById(s.split('@')[1]);
      type='落笔'; summary=(place?.label||'此地')+'添了新风物';
    } else if (domain==='policy') {
      type='后果设置'; summary='调整了世界后果上限';
    } else if (/^[a-z_:-]+/i.test(s)) {
      summary=domain.includes('ecology')?'周围的环境有了变化':'世界记下新的变化';
    }
    records.push({at,summary,type,detail:'记录 '+row.seq+' · '+row.changesCount+' 处变化'});
  }
  const now=state.calendar.tick;
  if (placeById('slow-bend')?.traits.raftFormed) records.push({at:now,type:'此刻的环境',summary:'回水弯水面聚起花筏',detail:'来自缓流回水弯的当前记录。'});
  if (!records.length) records.push({at:now, type:'此刻的环境',summary:seasons[state.calendar.season]+'日 · '+weatherNames[state.ambient.weather]+' '+state.ambient.temperatureC+'°C',detail:'来自世界此刻的环境记录。'});
  if (records.length<4) {
    for (const a of state.residentSlices) {
      records.push({at:now, type:'此刻的位置', summary:a.label+'在'+a.placeLabel, detail: '居民所在地点。没有据此推定其见闻。'});
    }
  } else if (records.at(-1).at!==now) records.push({at:now,type:'时刻',summary:'时间向前，暂无新事'});
  return records;
}

function updateArrows() {
  const el=$('events');
  $('older').disabled=el.scrollLeft<2;
  $('newer').disabled=el.scrollLeft+el.clientWidth>=el.scrollWidth-2;
}
function renderTimeline() {
  events=entries();
  $('events').innerHTML=events.map((e,i)=>`<button type="button" class="event" data-event="${i}" aria-pressed="false">
    <time>第 ${age(e.at)} 日 <strong>${stamp(e.at)}</strong></time><span class="summary">${esc(e.summary)}</span></button>`).join('');
  $('events').scrollLeft=$('events').scrollWidth;
  updateArrows();
}
$('events').onscroll=updateArrows;
new ResizeObserver(updateArrows).observe($('events'));
for (const [id,direction] of [['older',-1],['newer',1]]) {
  $(id).onclick=()=>{ $('events').scrollLeft+=direction*$('events').clientWidth*.8; };
}
$('events').onclick=e=>{
  const btn=e.target.closest('button[data-event]');
  if (!btn) return;
  pause(); selectedEvent=events[Number(btn.dataset.event)];
  $('events').querySelectorAll('.event').forEach(b=>b.setAttribute('aria-pressed',String(btn===b)));
  renderLeaf(true);
  $('notebook').focus({preventScroll:true});
  if (matchMedia('(max-width:960px)').matches) $('notebook').scrollIntoView({block:'nearest'});
};
document.querySelector('.spread').addEventListener('click',e=>{
  const btn=e.target.closest('button[data-person],button[data-place],button[data-close-event]');
  if (!btn || !state) return;
  const fromTabs = btn.closest('#perspective');
  const fromMap = btn.closest('#markers');
  const fromDirectory = btn.closest('#directory-list');
  closeMenus();
  if (btn.hasAttribute('data-place')) {
    locationId=btn.dataset.place;
    person=null;
  } else if (btn.hasAttribute('data-person')) {
    person=btn.dataset.person || null;
    locationId=residentById(person)?.placeId || locationId;
  }
  selectedEvent=null;
  renderMap(); renderLeaf(true); renderTimeline();
  if (fromTabs || fromMap) {
    const group=fromTabs?$('perspective'):$('markers');
    const match=[...group.querySelectorAll('button')].find(b=>
      (btn.hasAttribute('data-place') && b.dataset.place===btn.dataset.place) ||
      (btn.hasAttribute('data-person') && b.dataset.person===btn.dataset.person));
    match?.focus({preventScroll:true});
  } else {
    $('notebook').focus({preventScroll:true});
  }
  if ((fromMap || fromDirectory) && matchMedia('(max-width:960px)').matches) $('notebook').scrollIntoView({block:'nearest'});
});
function render() {
  renderHeader(); renderMap(); renderLeaf(); renderTimeline(); updateCamera();
}

const toolTabs = { ink:['pen','落笔'],dm:['mail','私信'],snapshot:['frameShot','快照'],config:['tools','设置'] };
function inkForm() {
  const options = state.brushPresets.filter(p=>placeById(p.defaultPlaceId));
  return `<form id="brush">
    <h3>给这片地方添一笔</h3>
    <p class="sub">在这份沙盒中添加一件事物。落笔之后，它会按自身的规律变化。</p>
    <label>落笔地点<select id="brush-place" name="place">${placeOptions(locationId)}</select></label>
    <label>选择事物<select id="preset" name="preset">
      <option value="">自己描述</option>${options.map(p=>opt(p.key,p.label,false)).join('')}
    </select></label>
    <p id="preset-info" class="sub" hidden></p>
    <label id="description">简短描述<textarea id="brush-description" name="description" placeholder="例如，临水的岸边长出一株野樱树。" required maxlength="400">${esc(notes.get(draftKey('ink')))}</textarea></label>
    <button type="submit" class="filled">${icon('pen')}落笔入场</button>
  </form>`;
}
function senderFor(a) {
  if (a.actorId === state.taoziSlice.actorId) {
    return residentById('q') || state.residentSlices.find(r => r.actorId !== a.actorId) || null;
  }
  return residentById(state.taoziSlice.actorId) || state.residentSlices.find(r => r.actorId !== a.actorId) || null;
}
function lettersForm() {
  const peerRecipients = state.residentSlices.filter(a=>senderFor(a));
  const allowSoloDebug = peerRecipients.length === 0 && (isLiveDebugActive() || liveDebug.crossWallDm);
  const recipients = allowSoloDebug ? state.residentSlices : peerRecipients;
  const target = recipients.find(a=>a.actorId===(notes.get(draftKey('to')) || person)) || recipients[0];
  const modePill = isLiveDebugActive()
    ? `<span class="debug-pill">◆ 真模型回信已启用（${liveDebug.source === 'vault' ? '本机连接库槽位' : '内存态临时配置'}）</span>`
    : `<span class="debug-pill" data-offline>■ 离线规则回信（可在「设置」开启真模型调试）</span>`;
  const history=[...state.chatLog].reverse().map(e=>`<div class="letter">
    <time>${formatTime(e.at)}</time>
    <p><b>${e.stage==='draft'?'草稿 · 未送出':esc(e.from)+' → '+esc(e.toLabel)+' · 已读'}</b>${e.modelMode==='gateway'?' <span class="seed-tag">真模型</span>':''}</p>
    <p>${esc(e.userText)}</p>${e.replyText?`<p class="sub">${e.modelMode==='gateway'?'真模型回信':'模拟回信'} · ${esc(e.replyText)}</p>`:''}</div>`).join('');

  const form = target ? `<form id="dm">
    <h3>${isLiveDebugActive() ? '私信与真模型见闻调优' : '模拟一封来信'}</h3>
    ${modePill}
    <p class="sub">${isLiveDebugActive() ? '按收信人当前时刻的真实亲见/听说切片（M5）调用本机所选模型回复；未授权或失败时零状态污染。' : '使用这本世界中的居民身份。草稿留在此处，投递会写入收件人的听说记录。'}</p>
    <label>发信人与收信人<select name="to" id="recipient">${recipients.map(a=>{
      const s = senderFor(a);
      return opt(a.actorId, (s ? s.label : '观察台调试') + ' → ' + a.label, a===target);
    }).join('')}</select></label>
    <label>正文<textarea name="text" id="message" required maxlength="1200" placeholder="写点想告诉对方的事……">${esc(notes.get(draftKey('dm:'+target.actorId)))}</textarea></label>
    ${isLiveDebugActive() ? `<label><input type="checkbox" id="dm-confirm-live" ${liveDebug.confirmed ? 'checked' : ''}>确认授权本次私信发起真实模型请求（仅限 127.0.0.1 回环）</label>` : ''}
    <button class="outlined" type="submit" value="draft_only">只记草稿</button>
    <button class="filled" type="submit" value="deliver_and_read">${icon(isLiveDebugActive() ? 'spark' : 'mail')}${isLiveDebugActive() ? '真模型投递并回信' : '模拟投递并已读'}</button>
  </form>` : `<div class="tool-section"><h3>私信演练</h3>
    ${modePill}
    <p>这册风土初始只有一位居民，缺少同城发信人。可推进时间等待新居民涌现、切换到河湾小镇，或勾选下方观察台跨墙调试来信。</p>
    <label><input type="checkbox" id="enable-solo-dm" ${liveDebug.crossWallDm ? 'checked' : ''}>开启单人风土观察台调试来信（可配合真模型测试桃子 M5 回复）</label>
  </div>`;
  return form+`<div class="tool-section"><h3>本次往来</h3>${history||'<p class="sub">还没有信件。</p>'}</div>`;
}
function snapshotForm() {
  return `<form id="snapshot">
    <h3>留下这一刻</h3>
    <p class="sub">从选定视角导出场景记录，用来核对画面中可以出现的事物。格式为 visual-snapshot/1，不发往画室。</p>
    <label>地点<select name="place">${placeOptions(locationId)}</select></label>
    <label>镜头<select name="view">
      ${opt('thirdPerson','第三人称 · 公开画面', !person)}
      ${opt('taoziFirstPerson','桃子所见', person===state.taoziSlice.actorId)}
      ${residentById('q')?opt('qingxiFirstPerson','晴汐所见', person==='q'):''}
    </select></label>
    <p class="sub">只有本人身在此处时，才能导出其第一人称快照。</p>
    <button class="filled" type="submit">${icon('frameShot')}查看快照</button>
    <div id="snapshot-result"></div>
  </form>`;
}
function settingsForm() {
  const tiers={L1:'L1 · 轻微波动', L2:'L2 · 日用温暖', L3:'L3 · 较重后果', L4:'L4 · 不可逆后果'};
  const protocols = {
    'chat-completion': 'OpenAI Chat Completions (/v1/chat/completions)',
    responses: 'OpenAI Responses (/v1/responses)',
    messages: 'Anthropic Messages (/v1/messages)',
    gemini: 'Gemini GenerateContent',
  };
  const usage = state.modelGateway?.usage || { requestsUsed: 0, tokensUsed: 0 };
  return `<div class="tool-section"><h3>本机真模型调试（可选 · 默认离线）</h3>
    <div class="debug-box">
      <label>调试模式
        <select id="live-source">
          ${opt('offline', '离线规则演练（默认安全启动，零网络请求）', liveDebug.source === 'offline')}
          ${opt('vault', '读取本机已配高级槽位（连接库三槽）' + (state.hasVaultLiveSlot ? ' · 已就绪' : ''), liveDebug.source === 'vault')}
          ${opt('ephemeral', '内存态临时端点与密钥（仅驻留内存，绝不写磁盘）', liveDebug.source === 'ephemeral')}
        </select>
      </label>
      <div id="ephemeral-fields" ${liveDebug.source === 'ephemeral' ? '' : 'hidden'}>
        <label>协议<select id="live-protocol">${Object.entries(protocols).map(([k,l])=>opt(k,l,k===liveDebug.protocol)).join('')}</select></label>
        <label>Endpoint URL<input type="url" id="live-url" value="${esc(liveDebug.endpointUrl)}" placeholder="https://api.openai.com/v1/chat/completions"></label>
        <label>模型名称<input type="text" id="live-model" value="${esc(liveDebug.model)}" placeholder="gpt-4o-mini"></label>
        <label>内存态临时 API Key（关闭页面即焚）<input type="password" id="live-key" autocomplete="off" value="${esc(liveDebug.ephemeralApiKey)}" placeholder="sk-...（不会写入磁盘或连接库）"></label>
        <label><input type="checkbox" id="live-local-nokey" ${liveDebug.allowEmptyLocalKey ? 'checked' : ''}>本机回环免密钥模型（如 Ollama / vLLM 127.0.0.1）</label>
      </div>
      <label id="live-confirm-wrap" ${liveDebug.source === 'offline' ? 'hidden' : ''}>
        <input type="checkbox" id="live-confirm" ${liveDebug.confirmed ? 'checked' : ''}>
        确认授权在点击「真模型单步」或「真模型投递」时发起真实请求（已用 ${usage.requestsUsed} 次 / ${usage.tokensUsed} tokens）
      </label>
    </div>
    <a href="/advanced#settings">连接库、三槽路由与详细记录 ↗</a>
    <p class="sub">连续推进每 5 秒走一步，仅在离线模式可用；开启真模型调试后仅响应手动单步与私信。</p>
  </div>
  <form id="environment"><h3>环境</h3>
    <label>季节<select name="season">${Object.entries(seasons).map(([v,l])=>opt(v,l,v===state.calendar.season)).join('')}</select></label>
    <label>天气<select name="weather">${Object.entries(weatherNames).map(([v,l])=>opt(v,l,v===state.ambient.weather)).join('')}</select></label>
    <button class="outlined" type="submit">调整环境并推进一步</button>
  </form>
  <form id="policy">
    <h3>世界后果上限</h3>
    <label>档位<select name="tier" id="tier">${Object.entries(tiers).map(([v,l])=>opt(v,l,v===state.policy.ceiling)).join('')}</select></label>
    <label id="tier-agree" ${state.policy.ceiling==='L4'?'':'hidden'}><input type="checkbox" id="tier-check">确认允许本次沙盒发生不可逆的严重后果</label>
    <button class="outlined" type="submit">应用档位</button>
  </form>
  <div class="tool-section">
    <h3>重新开始</h3><p class="sub">只清空「${worldTitles[state.cartridge] || state.cartridge}」的本次进展。切换世界可以保留进展。</p>
    <button type="button" class="danger outlined" data-action="reset" id="reset">重置这份世界</button>
  </div>`;
}
function renderTools() {
  $('feedback').hidden=true;
  $('tool-tabs').innerHTML=Object.entries(toolTabs).map(([k,[sym,title]])=>
    `<button type="button" data-tool="${k}" aria-pressed="${tool===k}">${icon(sym)}${title}</button>`).join('');
  $('tool-body').innerHTML=({ink:inkForm,dm:lettersForm,snapshot:snapshotForm,config:settingsForm})[tool]();
  $('tool-body').scrollTop=0;
  if (tool==='ink') {
    $('preset').onchange=()=>{
      const preset=state.brushPresets.find(p=>p.key===$('preset').value);
      $('description').hidden=!!preset;
      $('brush-description').required=!preset;
      $('preset-info').hidden=!preset;
      if (preset) {
        $('preset-info').textContent=preset.description;
        $('brush-place').value=preset.defaultPlaceId;
      }
    };
    $('brush-description').oninput=e=>notes.set(draftKey('ink'),e.target.value);
  } else if (tool==='dm') {
    if ($('enable-solo-dm')) {
      $('enable-solo-dm').onchange=e=>{
        liveDebug.crossWallDm = e.target.checked;
        renderTools();
      };
    }
    if ($('dm-confirm-live')) {
      $('dm-confirm-live').onchange=e=>{
        liveDebug.confirmed = e.target.checked;
      };
    }
    if ($('recipient')) {
      $('recipient').onchange=e=>{
        notes.set(draftKey('to'),e.target.value);
        $('message').value=notes.get(draftKey('dm:'+e.target.value))||'';
      };
      $('message').oninput=e=>notes.set(draftKey('dm:'+$('recipient').value),e.target.value);
    }
  } else if (tool==='snapshot') {
    $('snapshot').onchange=()=>{ $('snapshot-result').replaceChildren(); };
  } else if (tool==='config') {
    $('live-source').onchange=e=>{
      liveDebug.source = e.target.value;
      if (liveDebug.source === 'offline') {
        liveDebug.confirmed = false;
      } else {
        pause();
      }
      renderTools();
      controls();
    };
    if ($('live-protocol')) $('live-protocol').onchange=e=>{ liveDebug.protocol = e.target.value; };
    if ($('live-url')) $('live-url').oninput=e=>{ liveDebug.endpointUrl = e.target.value; };
    if ($('live-model')) $('live-model').oninput=e=>{ liveDebug.model = e.target.value; };
    if ($('live-key')) $('live-key').oninput=e=>{ liveDebug.ephemeralApiKey = e.target.value; };
    if ($('live-local-nokey')) $('live-local-nokey').onchange=e=>{ liveDebug.allowEmptyLocalKey = e.target.checked; };
    if ($('live-confirm')) $('live-confirm').onchange=e=>{ liveDebug.confirmed = e.target.checked; };
    $('tier').onchange=()=>{
      $('tier-agree').hidden=$('tier').value!=='L4';
      $('tier-check').checked=false;
    };
    $('reset').onclick=()=>{
      const key=state.cartridge;
      if (!confirm('重置「'+(worldTitles[key]||key)+'」？本次落笔、进展和往来记录将清空。')) return;
      void transact('reset',{cartridge:key},()=>{
        renderTools(); notice('这份世界已回到初始时刻。');
      });
    };
  }
  controls();
}
$('tools').onclick=()=>{pause();closeMenus();renderTools();drawer.showModal();};
$('close').onclick=()=>drawer.close();
drawer.onclick=e=>{if(e.target===drawer && e.clientX<drawer.getBoundingClientRect().left) drawer.close();};
$('tool-tabs').onclick=e=>{
  const key=e.target.closest('button[data-tool]')?.dataset.tool;
  if (key&&!busy) {
    tool=key; renderTools();
    $('tool-tabs').querySelector('[aria-pressed=true]').focus();
  }
};
$('tool-body').onsubmit=e=>{
  e.preventDefault();
  if (busy) return;
  const form=e.target, fields=new FormData(form), placeId=fields.get('place');
  if (form.id==='brush') {
    const presetKey=fields.get('preset');
    const description=fields.get('description').trim();
    if (!presetKey && !description) return notice('请写下想添加的事物。',true);
    void transact('draw',{placeId,...(presetKey?{presetKey}:{description})},result=>{
      if (!result.spawnedIds.length) return notice('没有新增事物。',true);
      if (!presetKey && $('brush-description').value.trim()===description) {
        $('brush-description').value=''; notes.delete(draftKey('ink'));
      }
      locationId=placeId; person=null; render();
      notice('已在'+placeById(placeId).label+'添入'+result.spawnedIds.map(id=>rowById(id)?.label||'新事物').join('、')+'。');
    });
  } else if (form.id==='dm') {
    const to=fields.get('to'),text=fields.get('text').trim(),key=draftKey('dm:'+to);
    const deliveryMode=e.submitter?.value || 'draft_only';
    if (!text) return notice('请先写信。',true);
    const { runtimeModel, extraHeaders } = deliveryMode === 'draft_only'
      ? { runtimeModel: { useGateway: false }, extraHeaders: {} }
      : buildRuntimeModelPayload();
    const needsCrossWall = !senderFor(residentById(to));
    void transact('dm',{to,text,deliveryMode,allowCrossWallWriter:needsCrossWall,runtimeModel},result=>{
      if (notes.get(key)?.trim()===text) notes.delete(key);
      renderTools();
      notice(result.entry.stage==='draft'
        ? '草稿已保存，收件人还看不到。'
        : result.entry.modelMode === 'gateway'
          ? '已收到真模型回信并记入往来。'
          : '已收到阅读回执。往来记录已更新。');
    }, extraHeaders);
  } else if (form.id==='snapshot') {
    const view=fields.get('view');
    $('snapshot-result').replaceChildren();
    void transact('snapshot',{placeId,at:state.calendar.tick},({snapshots})=>{
      if (form.elements.place.value!==placeId || form.elements.view.value!==view) return;
      const record=snapshots[view]?.snapshot;
      if (!record) return notice('这位居民不在所选地点，请切换地点或镜头。',true);
      const output=JSON.stringify(record,null,2);
      $('snapshot-result').innerHTML=`<p>${esc(snapshots.placeLabel)} · ${formatTime(snapshots.at)}</p><pre tabindex="0">${esc(output)}</pre><button class="outlined" type="button" id="download">下载 JSON</button>`;
      $('download').onclick=()=>{
        const url=URL.createObjectURL(new Blob([output],{type:'application/json'}));
        const a=document.createElement('a');
        a.download='scene-'+state.cartridge+'-'+snapshots.at+'-'+view+'.json';
        a.href=url; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1500);
      };
    });
  } else if (form.id==='policy') {
    const ceiling=fields.get('tier');
    if (ceiling==='L4' && !$('tier-check').checked) return notice('这个档位需要单独确认。',true);
    void transact('policy',{ceiling,l4Confirmed:ceiling==='L4'},()=>{
      $('tier-check').checked=false; notice('已设置为 '+state.policy.ceiling+'。');
    });
  } else if (form.id==='environment') {
    const weather=fields.get('weather'),toSeason=fields.get('season');
    void transact('advance',{weather,toSeason,minutes:Number($('minutes').value)},()=>notice('已推进到'+formatTime(state.calendar.tick)+'。'));
  }
};
void transact('state');
