import test from 'node:test';
import assert from 'node:assert/strict';
import { Draft, Tables } from '../kernel/index.ts';
import { setWeather } from '../registry/index.ts';
import {
  acknowledgePromise,
  advanceMessageDelivery,
  agreePromise,
  checkDuePromises,
  countIndependentRootSources,
  deduplicateObservationsByRoot,
  forwardHearsay,
  fulfillPromise,
  listDraftMessages,
  listReadableInbox,
  proposePromise,
  queryObservationsAt,
  recordObservation,
  recordSceneEventObservations,
  reschedulePromise,
  saveDraftMessage,
  sliceForDecision,
  sliceForNeutralLayout,
  sliceForPublicWindow,
  sliceForShot,
  sliceForSpeech,
  submitMessage,
  supersedeObservation,
  TICKS_PER_DAY,
  withdrawMessage,
} from './index.ts';

function commit(tables: Tables, draft: Draft, seq: number, domain = 'epistemic-test'): void {
  draft.invalidate();
  tables.apply(draft.toJournalRow(seq, domain));
}

test('L3 Ledger: asymmetric attention filter, right to be out-of-sorts (不在状态权), blindspots & bandwidth', () => {
  const tables = new Tables();
  const d1 = new Draft(tables, 10, 'att-1');

  d1.spawnEntity({ id: 'bend', label: '缓流回水弯', kind: 'place', caps: ['place', 'anchor'] });
  d1.spawnEntity({
    id: 'raft',
    label: '花筏',
    kind: 'petal_raft',
    caps: ['surface', 'organic'],
    v: { petals: 12 },
  });
  d1.link('at', 'raft', 'bend');

  // Qingxi: artistic interests in flora / color / water_surface
  d1.spawnEntity({
    id: 'q',
    label: '晴汐',
    kind: 'person',
    caps: ['person'],
    attention: {
      interests: ['flora', 'color', 'water_surface'],
      blindspots: ['drainage'],
      distracted: false,
      bandwidth: 2,
    },
  });
  // Shopkeeper: practical interests in stock / drainage / leak, blindspot for flora
  d1.spawnEntity({
    id: 'k',
    label: '画材店主',
    kind: 'person',
    caps: ['person'],
    attention: {
      interests: ['stock', 'drainage', 'leak'],
      blindspots: ['flora'],
      distracted: false,
    },
  });
  // Taozi: currently distracted (不在状态) thinking about afternoon schedule
  d1.spawnEntity({
    id: 't',
    label: '桃子',
    kind: 'person',
    caps: ['person'],
    attention: {
      interests: ['flora', 'books'],
      distracted: true,
    },
  });

  d1.link('at', 'q', 'bend');
  d1.link('at', 'k', 'bend');
  d1.link('at', 't', 'bend');

  // Multi-aspect riverbank scene event (salience = 1)
  const recorded = recordSceneEventObservations(d1, {
    placeId: 'bend',
    subjectId: 'raft',
    topic: 'after_rain_bend',
    salience: 1,
    detail: { weather: 'breeze' },
    aspects: [
      { aspect: 'flora', detail: { hue: 'pale_pink_cluster' } },
      { aspect: 'drainage', detail: { culvert: 'half_clogged' } },
    ],
  });
  commit(tables, d1, 1);

  // Qingxi noticed flora with boosted salience (2) and hue detail, ignored drainage
  const qObs = queryObservationsAt(tables, 'q', 10);
  assert.equal(qObs.length, 1);
  assert.equal(qObs[0].aspect, 'flora');
  assert.equal(qObs[0].salience, 2);
  assert.equal(qObs[0].detail?.hue, 'pale_pink_cluster');

  // Shopkeeper noticed drainage with boosted salience (2) and culvert detail, skipped flora blindspot
  const kObs = queryObservationsAt(tables, 'k', 10);
  assert.equal(kObs.length, 1);
  assert.equal(kObs[0].aspect, 'drainage');
  assert.equal(kObs[0].salience, 2);
  assert.equal(kObs[0].detail?.culvert, 'half_clogged');

  // Distracted Taozi missed subtle salience=1 aesthetic window ("不在状态权")
  const tObs = queryObservationsAt(tables, 't', 10);
  assert.equal(tObs.length, 0);
  assert.equal(recorded.length, 2);

  // Urgent salience >= 2 event breaks through distracted filter
  const d2 = new Draft(tables, 15, 'att-2');
  recordSceneEventObservations(d2, {
    placeId: 'bend',
    subjectId: 'raft',
    topic: 'sudden_wake_splash',
    aspect: 'flora',
    salience: 2,
  });
  commit(tables, d2, 2);
  assert.equal(queryObservationsAt(tables, 't', 15).length, 1);
});

test('L3 Ledger: 3-hop rumor forwarding rootSourceId deduplication, historical supersession & memory decay', () => {
  const tables = new Tables();
  const d1 = new Draft(tables, 10, 'rumor-1');

  for (const id of ['q', 'a', 'b', 'c', 't']) {
    d1.spawnEntity({ id, label: id, kind: 'person', caps: ['person'] });
  }

  // Root eyewitness by q at T=10 (salience=1 so routine memory decay applies later)
  const rootObs = recordObservation(d1, {
    who: 'q',
    mode: 'seen',
    topic: 'petal_raft',
    subject: 'slow-bend',
    ref: 'evt:bend:1',
    rootSourceId: 'root:bend:petals:1',
    salience: 1,
    precision: 'minute',
  });

  // q -> a, q -> b, b -> c, and then a, b, c all forward the rumor to t!
  const obsA = forwardHearsay(d1, { fromActor: 'q', toActor: 'a', sourceObservation: rootObs, ref: 'talk:qa' });
  const obsB = forwardHearsay(d1, { fromActor: 'q', toActor: 'b', sourceObservation: rootObs, ref: 'talk:qb' });
  const obsC = forwardHearsay(d1, { fromActor: 'b', toActor: 'c', sourceObservation: obsB, ref: 'talk:bc' });

  forwardHearsay(d1, { fromActor: 'a', toActor: 't', sourceObservation: obsA, ref: 'talk:at' });
  forwardHearsay(d1, { fromActor: 'b', toActor: 't', sourceObservation: obsB, ref: 'talk:bt' });
  forwardHearsay(d1, { fromActor: 'c', toActor: 't', sourceObservation: obsC, ref: 'talk:ct' });
  commit(tables, d1, 1);

  const rawTaozi = queryObservationsAt(tables, 't', 12);
  assert.equal(rawTaozi.length, 3);
  assert.ok(rawTaozi.every((o) => o.rootSourceId === 'root:bend:petals:1' && o.mode === 'heard'));

  // Deduplicating by rootSourceId collapses 3 intermediaries into 1 root source, still mode === 'heard'!
  const deduped = deduplicateObservationsByRoot(rawTaozi);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].mode, 'heard');
  assert.equal(countIndependentRootSources(rawTaozi, { topic: 'petal_raft' }), 1);

  // At T=50, Taozi arrives at the bend and sees petals already dispersed, superseding her first hearsay belief
  const d2 = new Draft(tables, 50, 'falsify-1');
  const seenDispersed = recordObservation(d2, {
    who: 't',
    mode: 'seen',
    topic: 'petal_raft',
    subject: 'slow-bend',
    detail: { dispersed: true },
    ref: 'evt:bridge:50',
    salience: 2,
  });
  supersedeObservation(d2, rawTaozi[0].id, seenDispersed.id);
  commit(tables, d2, 2);

  // Querying historical tick at=30 MUST still include the superseded observation as active!
  const at30 = queryObservationsAt(tables, 't', 30);
  assert.equal(at30.length, 3);
  assert.ok(at30.some((o) => o.id === rawTaozi[0].id && o.supersededBy === null));

  // Querying at=50 excludes the superseded observation
  const at50 = queryObservationsAt(tables, 't', 50);
  assert.equal(at50.some((o) => o.id === rawTaozi[0].id), false);
  assert.equal(at50.some((o) => o.id === seenDispersed.id), true);

  // Memory Precision Decay: routine salience<=1 memory degrades minute -> day (>=30d) -> season (>=90d)
  const qAt35Days = queryObservationsAt(tables, 'q', 10 + TICKS_PER_DAY * 35);
  assert.equal(qAt35Days[0].precision, 'day');

  const qAt95Days = queryObservationsAt(tables, 'q', 10 + TICKS_PER_DAY * 95);
  assert.equal(qAt95Days[0].precision, 'season');

  // High-salience (salience=2) eyewitness memory preserves minute precision across seasons
  const tAt95Days = queryObservationsAt(tables, 't', 50 + TICKS_PER_DAY * 95);
  const tVivid = tAt95Days.find((o) => o.id === seenDispersed.id);
  assert.equal(tVivid?.precision, 'minute');
});

test('L3 Inbox & Promises: bodiless writer w, draft isolation (H05), delivered-unread (H02), read->heard, withdrawal & promise lifecycle', () => {
  const tables = new Tables();
  const d1 = new Draft(tables, 10, 'mail-1');

  // Save isolated drafts from q -> t (dm), q -> t (letter), and bodiless writer w -> t (dm)
  const draftDmToT = saveDraftMessage(d1, {
    book: 'river-town',
    branch: 'main',
    channel: 'dm',
    from: 'q',
    to: 't',
    body: '回水弯聚了一片花筏。',
  });
  saveDraftMessage(d1, {
    book: 'river-town',
    branch: 'main',
    channel: 'letter',
    from: 'q',
    to: 't',
    body: '改天一起去写生。',
  });
  const writerDraft = saveDraftMessage(d1, {
    book: 'river-town',
    branch: 'main',
    channel: 'dm',
    from: 'w',
    to: 't',
    body: '你今天去河边了吗？',
  });
  commit(tables, d1, 1);

  // H05: Drafts are strictly isolated by (from, to, channel) and NEVER appear in t's inbox or heard ledger
  assert.equal(listDraftMessages(tables, 'q', 't', 'dm').length, 1);
  assert.equal(listDraftMessages(tables, 'q', 't', 'letter').length, 1);
  assert.equal(listDraftMessages(tables, 'w', 't', 'dm').length, 1);
  assert.equal(listDraftMessages(tables, 'q', 'w', 'dm').length, 0);
  assert.equal(listReadableInbox(tables, 't', 10).length, 0);
  assert.equal(queryObservationsAt(tables, 't', 10).length, 0);

  // H02: Advance writer's DM through accepted -> sent -> unknown -> delivered (unread!)
  const d2 = new Draft(tables, 20, 'mail-2');
  submitMessage(d2, writerDraft.id);
  advanceMessageDelivery(d2, writerDraft.id, 'sent');
  advanceMessageDelivery(d2, writerDraft.id, 'unknown');
  // Cannot jump unknown -> read directly!
  assert.throws(() => advanceMessageDelivery(d2, writerDraft.id, 'read'), /invalid-delivery-transition/);
  advanceMessageDelivery(d2, writerDraft.id, 'delivered');
  commit(tables, d2, 2);

  // Delivered unread: in t's inbox as 'delivered', ZERO heard observations!
  assert.equal(listReadableInbox(tables, 't', 20).length, 1);
  assert.equal(listReadableInbox(tables, 't', 20)[0].stage, 'delivered');
  assert.equal(queryObservationsAt(tables, 't', 20).length, 0);

  // At T=25, t reads w's message -> creates mode: 'heard' observation at readAt=25
  const d3 = new Draft(tables, 25, 'mail-3');
  advanceMessageDelivery(d3, writerDraft.id, 'read');
  // Also submit and deliver+read q's DM
  submitMessage(d3, draftDmToT.id);
  advanceMessageDelivery(d3, draftDmToT.id, 'sent');
  advanceMessageDelivery(d3, draftDmToT.id, 'delivered');
  advanceMessageDelivery(d3, draftDmToT.id, 'read');
  commit(tables, d3, 3);

  assert.equal(queryObservationsAt(tables, 't', 20).length, 0);
  assert.equal(queryObservationsAt(tables, 't', 25).length, 2);

  // At T=40, w withdraws the message -> blocked at T>=40, intact at T=30!
  const d4 = new Draft(tables, 40, 'mail-4');
  withdrawMessage(d4, writerDraft.id);
  commit(tables, d4, 4);

  assert.equal(queryObservationsAt(tables, 't', 30).length, 2);
  assert.equal(queryObservationsAt(tables, 't', 40).length, 1);
  assert.equal(listReadableInbox(tables, 't', 30).length, 2);
  assert.equal(listReadableInbox(tables, 't', 40).length, 1);

  // Promise lifecycle: proposed -> acknowledged -> agreed -> due -> missed -> rescheduled -> fulfilled
  const d5 = new Draft(tables, 50, 'prom-1');
  const prom = proposePromise(d5, {
    proposer: 'q',
    counterparty: 't',
    content: '下午在木桥会合',
    placeId: 'wood-bridge',
    dueAt: 80,
  });
  acknowledgePromise(d5, prom.id, 't');
  agreePromise(d5, prom.id, 't');
  commit(tables, d5, 5);
  assert.equal(tables.dueKeysAt(80).includes(`p:promise:${prom.id}`), true);

  const d6 = new Draft(tables, 80, 'prom-2');
  const dueList = checkDuePromises(d6);
  assert.equal(dueList[0].stage, 'due');
  commit(tables, d6, 6);

  const d7 = new Draft(tables, 85, 'prom-3');
  const missedList = checkDuePromises(d7);
  assert.equal(missedList[0].stage, 'missed');
  const resched = reschedulePromise(d7, prom.id, 't', 120, '改约傍晚');
  assert.equal(resched.stage, 'rescheduled');
  commit(tables, d7, 7);

  const d8 = new Draft(tables, 115, 'prom-4');
  const fulfilled = fulfillPromise(d8, prom.id, 'q');
  assert.equal(fulfilled.stage, 'fulfilled');
  commit(tables, d8, 8);
  assert.equal(tables.dueKeysAt(120).includes(`p:promise:${prom.id}`), false);
});

test('L3 Views: 5 isolated slicers (M2 local codes & pouch privacy, M5 third-party DM stripping, M3 F34 neutrality, M4 public window, M6 first-person POV)', () => {
  const tables = new Tables();
  const d = new Draft(tables, 100, 'views-1');

  d.spawnEntity({
    id: 'bend',
    label: '缓流回水弯',
    kind: 'river_bend',
    caps: ['place', 'anchor'],
    v: { water: 1, crowdDensity: 4 },
  });
  d.spawnEntity({
    id: 'shop',
    label: '临河书店',
    kind: 'bookstore',
    caps: ['station', 'surface', 'market', 'anchor'],
    tags: ['community_venue'],
    v: { viability: 88, area: 8, limit: 40, seat: 'flat' },
  });
  d.link('at', 'shop', 'bend');

  d.spawnEntity({
    id: 'q',
    label: '晴汐',
    kind: 'person',
    caps: ['person'],
    profile: { standingHeightCm: 155, heightBasis: 'character_sheet' },
  });
  d.spawnEntity({
    id: 't',
    label: '桃子',
    kind: 'person',
    caps: ['person'],
    profile: { standingHeightCm: 161, heightBasis: 'character_sheet' },
  });
  d.spawnEntity({ id: 'k', label: '画材店主', kind: 'person', caps: ['person'] });
  d.link('at', 'q', 'bend');
  d.link('at', 't', 'bend');
  d.link('bonded', 'q', 't');

  // Qingxi's paper bag with private petal inside (H08 / E06)
  d.spawnEntity({
    id: 'paper-bag',
    label: '随身纸袋',
    kind: 'bag',
    caps: ['portable', 'pouch', 'catcher'],
    v: { mass: 0, area: 1 },
  });
  d.link('held', 'paper-bag', 'q');
  d.spawnEntity({
    id: 'secret-petal',
    label: '收藏樱瓣',
    kind: 'petal',
    caps: ['portable', 'organic'],
    v: { water: 2, mass: 0, area: 1 },
  });
  d.link('inside', 'secret-petal', 'paper-bag');

  // Public eyewitness observation by t + private third-party DM from k -> t
  recordObservation(d, {
    who: 't',
    placeId: 'bend',
    mode: 'seen',
    topic: 'bookstore_open',
    subject: 'shop',
    ref: 'evt:shop:100',
  });
  const secretDm = submitMessage(d, {
    book: 'river-town',
    branch: 'main',
    channel: 'dm',
    from: 'k',
    to: 't',
    body: '库房夹层里留了旧账册，别外传。',
  });
  advanceMessageDelivery(d, secretDm.id, 'sent');
  advanceMessageDelivery(d, secretDm.id, 'delivered');
  advanceMessageDelivery(d, secretDm.id, 'read');

  const prom = proposePromise(d, {
    proposer: 'q',
    counterparty: 't',
    content: '回桥头碰面',
    dueAt: 125,
  });
  agreePromise(d, prom.id, 't');
  commit(tables, d, 1);

  // 1. M2 Decision Slice: q sees her own petal; t CANNOT see secret-petal; deadlineTicks === 25
  const qDec = sliceForDecision(tables, 'q', 100, { worldSeed: 's1' });
  const tDec = sliceForDecision(tables, 't', 100, { worldSeed: 's1' });
  assert.equal(qDec.accessiblePouchContents.some((e) => e.id === 'secret-petal'), true);
  assert.equal(tDec.visibleEntities.some((e) => e.id === 'secret-petal'), false);
  assert.equal(tDec.deadlineTicks, 25);
  assert.notEqual(qDec.entityToLocalCode['shop'], tDec.entityToLocalCode['shop']);

  // 2. M5 Speech Slice: t talking to k can reference k's DM; t talking to w strips k's private DM!
  const tToK = sliceForSpeech(tables, 't', ['k'], 'dm', 100);
  const tToW = sliceForSpeech(tables, 't', ['w'], 'dm', 100);
  assert.equal(tToK.shareableWithAudience.length, 2);
  assert.equal(tToW.shareableWithAudience.length, 1);
  assert.equal(tToW.withheldPrivate.length, 1);
  assert.equal(tToW.withheldPrivate[0].ref, `m:${secretDm.id}`);

  // 3. M3 Neutral Layout Slice: zero person entities, zero secret-petal, zero social info
  const layout = sliceForNeutralLayout(tables, 'bend', 100);
  assert.equal(layout.fixtures.some((f) => f.id === 'q' || f.id === 't'), false);
  assert.equal(layout.fixtures.some((f) => f.id === 'secret-petal'), false);
  assert.equal(layout.fixtures.some((f) => f.id === 'shop'), true);

  // 4. M4 Public Window Slice: detects community_venue shop & crowdDensity
  const pubWin = sliceForPublicWindow(tables, 'bend', 100);
  assert.equal(pubWin.crowdDensity, 4);
  assert.equal(pubWin.publicVenues.length, 1);
  assert.equal(pubWin.publicVenues[0].id, 'shop');

  // 5. M6 Shot POV Slice: Taozi first_person excludes Taozi from mustShow & excludes Qingxi's secret-petal!
  const tShot = sliceForShot(tables, {
    observerId: 't',
    viewMode: 'first_person',
    placeId: 'bend',
    at: 100,
  });
  assert.equal(tShot.mustShow.includes('t'), false);
  assert.equal(tShot.entities.find((e) => e.id === 't')?.inFrame, false);
  assert.equal(tShot.mustShow.includes('q'), true);
  assert.equal(tShot.entities.some((e) => e.id === 'secret-petal'), false);
});

test('L3 M4 PublicWindow: inferSeasonAndWeather aligns with setWeather sinceAt/dayIndex anchors (winter/rain)', () => {
  const tables = new Tables();
  const d1 = new Draft(tables, 780, 'm4-winter-rain');
  d1.spawnEntity({
    id: 'seawall',
    label: '海堤',
    kind: 'coastal_seawall',
    caps: ['place', 'anchor'],
    v: { crowdDensity: 3 },
  });
  setWeather(d1, {
    startSeason: 'spring',
    season: 'winter',
    weather: 'rain',
    temperatureC: 5,
  });
  commit(tables, d1, 1);

  const winterWin = sliceForPublicWindow(tables, 'seawall', 780);
  assert.equal(winterWin.season, 'winter');
  assert.equal(winterWin.weather, 'rain');

  // After 31 days (crossing 30-day season boundary into spring), unpinned winter rain resets to spring default
  const springTick = 780 + TICKS_PER_DAY * 31;
  const springWin = sliceForPublicWindow(tables, 'seawall', springTick);
  assert.equal(springWin.season, 'spring');
  assert.equal(springWin.weather, 'breeze');
});
