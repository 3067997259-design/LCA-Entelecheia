import assert from 'node:assert/strict';
import test from 'node:test';
import {
  advanceMessageDelivery, createMinimalLivingGenesis, Draft, ECOLOGY_HEARTBEAT_KEY,
  EntelecheiaRuntime, executeAction, exportVisualSnapshotV2, runM2Decision, runM5GroundedSpeech, setAppellation,
  queryFactAt, runM6NarrationAndShots, sliceForShot,
  buildVisualConstraintsFromAnchor,
  LIFE_ANCHOR_CATALOG,
  listWorldBiomeSeeds,
  normalizeBuiltinPlaceId,
  getActiveCalendarWave,
  listAppellationsForObserver, ModelCallError, ModelGateway, PotentialCompiler,
  recordObservation, resolveAppellationAt, sliceForDecision, sliceForNeutralLayout,
  sliceForPublicWindow, sliceForSpeech, stepAutonomousEcology, submitMessage,
  syncLivingAppellation, Tables, TAOZI_BASELINE_ANCHOR, wrapDelegateResponse,
  type EntityState,
  type ScheduledTask,
} from '../index.ts';

function fixture() {
  const tables = new Tables();
  const draft = new Draft(tables, 0, 'init');
  draft.spawnEntity({ id: 'room', label: '房间', kind: 'place', caps: ['place', 'anchor'] });
  for (const id of ['t', 'q', 'w']) {
    draft.spawnEntity({ id, label: id, kind: 'person', caps: ['person'] });
    draft.link('at', id, 'room');
  }
  return { tables, draft };
}

function commit(tables: Tables, draft: Draft, seq = 1) {
  draft.invalidate();
  tables.apply(draft.toJournalRow(seq, 'test'));
}

test('M2–M5 reject private markers, nested containers and audience overrides', () => {
  const { tables, draft } = fixture();
  draft.spawnEntity({ id: 'box', label: '盒子', kind: 'box', caps: ['closable'], v: { opened: false } });
  draft.spawnEntity({ id: 'tray', label: '托盘', kind: 'tray', caps: ['portable'] });
  draft.link('at', 'box', 'room');
  draft.link('inside', 'tray', 'box');
  for (const id of ['explicit', 'noOwner', 'nested', 'privateWithAudience']) {
    draft.spawnEntity({
      id, label: 'PRIVATE_' + id, kind: 'stall', caps: ['station', 'surface'],
      v: {
        noteText: 'PRIVATE_' + id,
        ...(id === 'noOwner' ? { private: true } : id === 'nested' ? {} : { privateTo: 'q' }),
      },
    });
    if (id === 'nested') draft.link('inside', id, 'tray');
    else draft.link('at', id, 'room');
    recordObservation(draft, {
      who: 't', mode: 'seen', topic: 'test', subject: id, ref: 'event:' + id,
      detail: { summary: 'PRIVATE_' + id, ...(id === 'privateWithAudience' ? { authorizedAudience: ['w'] } : {}) },
    });
  }
  recordObservation(draft, { who: 't', mode: 'seen', topic: 'public', subject: 'room', ref: 'evt:room' });
  commit(tables, draft);
  assert.ok(sliceForDecision(tables, 'q', 0).visibleEntities.some(e => e.id === 'explicit'));
  assert.deepEqual(sliceForDecision(tables, 'absent', 0).visibleEntities, []);
  for (const view of [
    sliceForDecision(tables, 't', 0),
    sliceForNeutralLayout(tables, 'room', 0),
    sliceForPublicWindow(tables, 'room', 0),
  ]) assert.doesNotMatch(JSON.stringify(view), /PRIVATE_/);
  for (const speech of [sliceForSpeech(tables, 't', ['w'], 'dm', 0), sliceForSpeech(tables, 't', [], 'board', 0)]) {
    assert.deepEqual(speech.shareableWithAudience.map(o => o.topic), ['public']);
    assert.equal(speech.withheldPrivate.length, 4);
    assert.doesNotMatch(JSON.stringify(speech.entityLabels), /PRIVATE_/);
  }
});

test('inspect preserves the ledger but sends only scoped labels and public traits to models and visual snapshots', async () => {
  const { tables, draft } = fixture();
  draft.alter('q', {
    secretNote: 'PRIVATE_SECRET', privateNote: 'PRIVATE_NOTE', internalThought: 'PRIVATE_THOUGHT', note: 'VISIBLE',
  }, { label: 'PRIVATE_NAME' });
  setAppellation(draft, 't', 'q', { appellation: '初识旅人', recognized: false, basis: 'r0_initial' });
  const inspected = executeAction(draft, 't', 'inspect', { targetId: 'q' });
  commit(tables, draft);
  assert.match(JSON.stringify(inspected), /VISIBLE/);
  assert.doesNotMatch(JSON.stringify(inspected), /PRIVATE_/);
  const slice = sliceForDecision(tables, 't', 0);
  const speechSlice = sliceForSpeech(tables, 't', ['w'], 'dm', 0);
  const snapshot = exportVisualSnapshotV2(tables, {
    scope: { world: 'world', branch: 'main', epoch: 1 }, at: 0, viewMode: 'first_person', observer: 't',
  });
  const outgoing: unknown[] = [];
  const gateway = new ModelGateway({ mode: 'delegate' }, {
    delegate: req => {
      outgoing.push(req.userPayload);
      return req.task === 'M2' ? { op: 'wait', args: {} } : { text: '好。', citations: [] };
    },
  });
  await runM2Decision({ slice, availableVerbs: [{ op: 'wait', requiredFields: [] }] }, gateway);
  for (const promptMode of ['legacy_v1', 'living_v2'] as const) {
    await runM5GroundedSpeech({ speechSlice, promptOrQuestion: '日常' }, gateway, { promptMode });
  }
  assert.equal(outgoing.length, 3);
  for (const data of [snapshot, slice, speechSlice.shareableWithAudience, ...outgoing]) {
    assert.doesNotMatch(JSON.stringify(data), /PRIVATE_/);
    assert.match(JSON.stringify(data), /初识旅人/);
  }
  const raw = [...tables.records].filter(([k]) => k.startsWith('o:'));
  assert.match(JSON.stringify(raw), /PRIVATE_NOTE/);
});

test('a later public revision cannot declassify an observation from the private period', () => {
  const { tables, draft } = fixture();
  draft.spawnEntity({ id: 'badge', kind: 'portable', label: '饰品', v: { privateTo: 'q' }, caps: ['portable'] });
  draft.link('at', 'badge', 'room');
  draft.notice({ who: 'q', subject: 'badge', topic: 'inspect', mode: 'seen', detail: { summary: 'PRIVATE_NOTE' } });
  commit(tables, draft);
  const release = new Draft(tables, 2, 'release');
  release.alter('badge', { privateTo: null });
  release.notice({ who: 'q', subject: 'badge', topic: 'release', mode: 'seen', detail: { summary: 'PUBLIC_NOTE' } });
  commit(tables, release, 2);
  const speech = sliceForSpeech(tables, 'q', ['w'], 'dm', 2);
  assert.match(JSON.stringify(speech.shareableWithAudience), /PUBLIC_NOTE/);
  assert.doesNotMatch(JSON.stringify(speech.shareableWithAudience), /PRIVATE_NOTE/);
  assert.match(JSON.stringify(sliceForDecision(tables, 'q', 2).observations), /PRIVATE_NOTE/);
});

test('a public camera never borrows another viewpoint and M6 stays within the selected moment', async () => {
  const { tables, draft } = fixture();
  draft.spawnEntity({ id: 'den', kind: 'place', label: 'PRIVATE_DEN', caps: ['place'], v: { privateTo: 'q' } });
  draft.spawnEntity({ id: 'badge', kind: 'portable', label: 'PRIVATE_PROP', caps: ['portable'], v: { privateTo: 'q' } });
  draft.link('at', 'badge', 'room');
  draft.spawnEntity({ id: 'safe', kind: 'safe', label: '储物箱', caps: ['closable'], v: { opened: false } });
  draft.link('at', 'safe', 'room');
  draft.spawnEntity({ id: 'stamp', kind: 'portable', label: '邮票', caps: ['portable'], v: { note: 'PRIVATE_NOTE' } });
  draft.link('inside', 'stamp', 'safe');
  const msg = submitMessage(draft, { from: 't', to: 'q', channel: 'dm', body: 'PRIVATE_DM' });
  for (const stage of ['sent', 'delivered', 'read'] as const) advanceMessageDelivery(draft, msg.id, stage);
  commit(tables, draft);
  const shot = { at: 0, placeId: 'room', observerId: 'q', viewMode: 'first_person' as const };
  const first = sliceForShot(tables, shot);
  assert.match(JSON.stringify(first), /PRIVATE_PROP/);
  assert.doesNotMatch(JSON.stringify(first), /PRIVATE_DM/);
  assert.doesNotMatch(JSON.stringify(sliceForShot(tables, { ...shot, viewMode: 'third_person' })), /PRIVATE_/);
  assert.equal(queryFactAt(tables, { at: 0, subject: 'stamp', property: 'note' }).status, 'unknown');
  assert.throws(() => sliceForNeutralLayout(tables, 'den', 0), /missing-place/);
  assert.throws(() => sliceForPublicWindow(tables, 'den', 0), /missing-place/);
  assert.throws(() => exportVisualSnapshotV2(tables, {
    scope: { world: 'test', branch: 'main', epoch: 1 }, at: 0, viewMode: 'third_person', placeId: 'den',
  }), /invalid-place/);
  const moment = { ...shot, observerId: 't', motifKey: 'view', summary: '普通瞬间' };
  for (const observerId of ['q', 'absent', 't']) {
    const gateway = new ModelGateway({ mode: 'delegate' }, {
      delegate: () => ({
        chapterTitle: '日常', summaryLines: ['普通瞬间'], shotCandidates: [{
          momentAt: 0, placeId: 'room', observerId, viewMode: 'first_person', motifKey: 'view', requestSummary: '书房',
        }],
      }),
    });
    const result = await runM6NarrationAndShots({ tables, at: 0, moments: [moment] }, gateway);
    assert.equal(result.receipt.fallbackUsed, observerId !== 't');
    assert.equal(result.output.shotCandidates[0].observerId, 't');
    assert.ok(!result.output.shotCandidates[0].mustShow.includes('badge'));
    await assert.rejects(runM6NarrationAndShots({ tables, at: 0, moments: [{ ...moment, placeId: 'den' }] }, gateway), /missing-place/);
    assert.equal(gateway.getBudgetStatus().requestsUsed, 1);
  }
});

test('V2 retains complete forbidden traits and rejects a shot that cannot fit the Atelier limits', () => {
  const visual = structuredClone(TAOZI_BASELINE_ANCHOR.visual);
  visual.antiClicheForbid = Array.from({ length: 8 }, (_, i) => '合成描述'.repeat(10) + i);
  const lines = buildVisualConstraintsFromAnchor('旅人', visual).forbid;
  assert.ok(lines.length > 1 && lines.every(line => Array.from(line).length <= 320));
  assert.ok(visual.antiClicheForbid.every(item => lines.some(line => line.includes(item))));
  assert.match(lines.join(''), /大众鹅蛋脸/);
  visual.antiClicheForbid = ['长'.repeat(330)];
  assert.throws(() => buildVisualConstraintsFromAnchor('旅人', visual), /禁画约束/);
  for (const count of [32, 33, 49]) {
    const { tables, draft } = fixture();
    for (let i = 0; i < Math.ceil(count / 2); i++) {
      const id = 'book_' + i;
      draft.spawnEntity({ id, kind: 'prop', label: '册子', caps: ['portable'],
        v: { handoffStage: 2 * i + 1 === count ? 'taken' : 'received' } });
      draft.link('at', id, 'room');
    }
    commit(tables, draft);
    const exportShot = () => exportVisualSnapshotV2(tables, {
      scope: { world: 'test', branch: 'main', epoch: 1 }, at: 0, placeId: 'room', viewMode: 'third_person',
    });
    if (count === 32) assert.equal(exportShot().shot.must_not_show.length, count);
    else assert.throws(exportShot, /禁画约束/);
    assert.ok(sliceForDecision(tables, 't', 0).visibleEntities.some(e => e.id === 'book_0'));
  }
});

test('a public citation retains the heard fact without forwarding third-party DM text', () => {
  const { tables, draft } = fixture();
  const fact = recordObservation(draft, {
    who: 'q', mode: 'seen', topic: 'petal_raft', subject: 'room', ref: 'evt:room',
  });
  for (const ref of ['o:' + fact.id, 'o:unknown']) {
    const msg = submitMessage(draft, {
      from: 'q', to: 't', channel: 'dm', body: 'PRIVATE_DM_' + ref, citedRefs: [ref],
    });
    for (const stage of ['sent', 'delivered', 'read'] as const) advanceMessageDelivery(draft, msg.id, stage);
  }
  commit(tables, draft);
  const speech = sliceForSpeech(tables, 't', ['w'], 'dm', 0);
  assert.deepEqual(speech.shareableWithAudience.map(o => [o.topic, o.mode]), [['petal_raft', 'heard']]);
  assert.doesNotMatch(JSON.stringify(speech.shareableWithAudience), /PRIVATE_DM_/);
  assert.match(JSON.stringify(sliceForSpeech(tables, 't', ['q'], 'dm', 0).shareableWithAudience), /PRIVATE_DM_/);
});

test('a shared delivery has independent read times for each recipient', () => {
  const { tables, draft } = fixture();
  const msg = submitMessage(draft, {
    from: 'q', to: 'w', recipients: ['t'], channel: 'group', body: 'GROUP_MESSAGE',
  });
  for (const stage of ['sent', 'delivered', 'read'] as const) {
    advanceMessageDelivery(draft, msg.id, stage, { readerId: 'w' });
  }
  commit(tables, draft);
  assert.equal(sliceForDecision(tables, 'w', 0).readMessages.length, 1);
  assert.equal(sliceForDecision(tables, 't', 0).readMessages.length, 0);
  const later = new Draft(tables, 2, 'read-later');
  advanceMessageDelivery(later, msg.id, 'read', { readerId: 't' });
  commit(tables, later, 2);
  assert.equal(sliceForDecision(tables, 't', 1).readMessages.length, 0);
  assert.equal(sliceForDecision(tables, 't', 2).readMessages[0].readAt, 2);
  assert.equal(sliceForDecision(tables, 't', 2, { maxReadMessages: 0 }).readMessages.length, 0);
});

test('older host appellations remain readable when the next encounter grows a bond', () => {
  const { tables, draft } = fixture();
  draft.spawnEntity({ id: 'neighbor', kind: 'person', label: '邻居', caps: ['person'], identityAnchor: TAOZI_BASELINE_ANCHOR });
  draft.write('appellation:t:neighbor', {
    observerId: 't', actorId: 'neighbor',
    history: [{ atTick: 0, label: '那位来客' }, { atTick: 1, label: '后来的称呼' }],
  });
  commit(tables, draft);
  const later = new Draft(tables, 2, 'encounter');
  syncLivingAppellation(later, 't', 'neighbor', { tier: 'R3', eventBasis: 'visit' });
  commit(tables, later, 2);
  assert.equal(resolveAppellationAt(tables, 't', 'neighbor', 0).label, '那位来客');
  assert.equal(listAppellationsForObserver(tables, 't', 1)[0].resolved.label, '后来的称呼');
});

test('a later host transaction drains one overdue heartbeat at the new cursor', () => {
  const world = createMinimalLivingGenesis({ initialAt: 0 });
  world.mutate('wake', d => d.write('wake', true), { at: 2880 });
  world.stepUntilDecision(2880, { fastForwardQuietIntervals: true, isOfflineCatchup: true });
  assert.equal(world.tables.getRecord('meta:ecologyHeartbeatPendingAt'), 2880);
  assert.equal(world.tables.getRecord<ScheduledTask>(ECOLOGY_HEARTBEAT_KEY)?.due, 3240);
  const settled = world.seq;
  world.stepUntilDecision(2880, { fastForwardQuietIntervals: true });
  assert.equal(world.seq, settled);
  assert.throws(() => world.mutate('same-time', d => d.schedule('p:test', d.at)), /non-progress/);
});

test('offline catch-up blocks both decision calls and frontier compilation', async () => {
  for (const options of [{ isOfflineCatchup: true }, { fastForwardQuietIntervals: true }, { isOfflineCatchup: false }]) {
    const world = createMinimalLivingGenesis({ initialAt: 0 });
    world.mutate('discover', d => { d.alter('frontier_old_lane', { discoveryFootfall: 3 }); });
    const calls: string[] = [];
    const gateway = new ModelGateway({ mode: 'delegate' }, {
      delegate: req => { calls.push(req.task); return req.task === 'M2' ? { op: 'wait', args: {} } : {}; },
    });
    const runtime = new EntelecheiaRuntime({ gateway, store: world.store, tables: world.tables });
    runtime.world.scheduleWindow({ at: 30, actorId: 'taozi' });
    const res = await runtime.advanceWithAgents(360, options);
    assert.equal(res.cursor, 360);
    assert.deepEqual(calls, options.isOfflineCatchup === false ? ['M2', 'COMPILE'] : []);
  }
});

test('a cancelled frontier compilation cannot install a late fallback or export private traits', async () => {
  const world = createMinimalLivingGenesis({ initialAt: 0 });
  const controller = new AbortController();
  world.mutate('ready', d => {
    d.alter('frontier_old_lane', { discoveryFootfall: 3 });
    for (const id of ['room', 'coast', 'swing']) d.alter(id, { secretNote: 'PRIVATE_NOTE' });
  });
  let atDispatch: number | undefined;
  const gateway = new ModelGateway({ mode: 'delegate' }, {
    delegate: request => {
      assert.doesNotMatch(JSON.stringify(request.userPayload), /PRIVATE_NOTE/);
      atDispatch = world.seq;
      return {};
    },
  });
  await assert.rejects(stepAutonomousEcology(world, new PotentialCompiler({ gateway }), {
    allowLlmCompile: true, signal: controller.signal,
    onCompileResult: () => controller.abort(),
  }), { name: 'AbortError' });
  assert.equal(world.seq, atDispatch);
});

test('queued and simultaneous requests recheck limits, pause, cancellation and route before dispatch', async () => {
  for (const mode of ['simultaneous', 'requests', 'tokens', 'pause', 'cancel', 'route', 'unlimited']) {
    let calls = 0;
    let paused = false;
    let start!: () => void;
    let finish!: () => void;
    const started = new Promise<void>(resolve => { start = resolve; });
    const delayed = new Promise<void>(resolve => { finish = resolve; });
    const gateway = new ModelGateway({ mode: 'delegate' }, {
      maxParallel: mode === 'simultaneous' ? 2 : 1,
      budget: { maxRequests: ['simultaneous', 'requests'].includes(mode) ? 1 : 5, maxTotalTokens: mode === 'tokens' ? 5 : 100 },
      isPaused: () => paused,
      delegate: async () => {
        if (++calls === 1) { start(); await delayed; }
        return wrapDelegateResponse({}, { totalTokens: 5 });
      },
    });
    const controller = new AbortController();
    const req = { task: 'M2' as const, systemPrompt: 'test', userPayload: {} };
    const first = gateway.callJson(req);
    const second = gateway.callJson({ ...req, signal: controller.signal }).then(
      () => 'ok',
      error => { assert.ok(error instanceof ModelCallError); return error.code; }
    );
    await started;
    if (mode === 'pause') paused = true;
    if (mode === 'cancel') controller.abort();
    if (mode === 'route') gateway.updateConfig({ mode: 'offline' });
    if (mode === 'unlimited') gateway.setMaxParallel(0);
    finish();
    await first;
    const expected = mode === 'unlimited' ? 'ok' :
      mode === 'tokens' ? 'budget_tokens_exceeded' :
      mode === 'pause' ? 'paused' :
      mode === 'cancel' || mode === 'route' ? 'cancelled' : 'budget_requests_exceeded';
    assert.equal(await second, expected, mode);
    assert.equal(calls, mode === 'unlimited' ? 2 : 1, mode);
    assert.equal(gateway.getBudgetStatus().requestsUsed, calls);
  }
});

test('V2 folds 4-actor soft anti-cliche forbids within 32 slots while never dropping hard forbids and decoupling rc1Compat/distributionPolicy', () => {
  const tables = new Tables();
  const draft = new Draft(tables, 120, 'group-shot');
  draft.spawnEntity({ id: 'coast', label: '海堤', kind: 'place', caps: ['place', 'anchor'] });

  const anchors = [
    TAOZI_BASELINE_ANCHOR,
    LIFE_ANCHOR_CATALOG[0],
    LIFE_ANCHOR_CATALOG[1],
    LIFE_ANCHOR_CATALOG[2],
  ];
  anchors.forEach((baseAnchor, idx) => {
    const cloned = structuredClone(baseAnchor);
    cloned.visual.antiClicheForbid = [
      '白衬衫',
      '百褶裙',
      '针织开衫',
      ...Array.from({ length: 9 }, (_, j) => `角色${idx + 1}专属反套路特征描述项${j + 1}_${'细节'.repeat(12)}`),
    ];
    const id = `actor_${idx + 1}`;
    draft.spawnEntity({
      id,
      label: `居民${idx + 1}`,
      kind: 'person',
      caps: ['person'],
      identityAnchor: cloned,
    });
    draft.link('at', id, 'coast');
  });

  // Add 14 handoff items generating 28 Tier-1 hard must_not_show constraints -> only 4 slots left for 4 actors' soft forbids!
  for (let i = 0; i < 14; i++) {
    const pid = `handoff_prop_${i}`;
    draft.spawnEntity({
      id: pid,
      label: `测绘册${i}`,
      kind: 'prop',
      caps: ['portable'],
      v: { handoffStage: 'received' },
    });
    draft.link('at', pid, 'coast');
  }
  commit(tables, draft);

  const snap = exportVisualSnapshotV2(tables, {
    scope: { world: 'coast-book', branch: 'main', epoch: 1 },
    at: 120,
    placeId: 'coast',
    viewMode: 'third_person',
  });

  assert.ok(snap.shot.must_not_show.length <= 32);
  assert.equal(snap.shot.must_not_show.length, 32);
  assert.ok(snap.shot.must_not_show.every((line) => Array.from(line).length <= 320));
  for (let i = 0; i < 14; i++) {
    assert.ok(snap.shot.must_not_show.includes(`原架位重复出现同一实例(handoff_prop_${i})`));
    assert.ok(snap.shot.must_not_show.includes(`递出方继续握持同一实例(handoff_prop_${i})`));
  }
  // Public scene with V2 forbids & props: lossy for legacy RC1, but external distribution allowed!
  assert.equal(snap.rc1Compat, 'lossy_v2_only');
  assert.equal(snap.distributionPolicy, 'external_allowed');
  assert.equal(snap.distribution, 'local_only');

  // Adding a private item visible in first-person flips distributionPolicy to 'local_only'
  const dPriv = new Draft(tables, 121, 'private-prop');
  dPriv.spawnEntity({
    id: 'private_letter',
    label: '私密信笺',
    kind: 'note',
    caps: ['portable'],
    v: { privateTo: 'actor_1' },
  });
  dPriv.link('at', 'private_letter', 'coast');
  commit(tables, dPriv, 2);

  const fpPrivateSnap = exportVisualSnapshotV2(tables, {
    scope: { world: 'coast-book', branch: 'main', epoch: 1 },
    at: 121,
    placeId: 'coast',
    viewMode: 'first_person',
    observer: 'actor_1',
  });
  assert.equal(fpPrivateSnap.distributionPolicy, 'local_only');
  assert.equal(fpPrivateSnap.distribution, 'local_only');

  // Pure RC1-eligible public scene without V2 anchors or props stays rc1Compat='eligible' & external_allowed
  const cleanTables = new Tables();
  const cleanDraft = new Draft(cleanTables, 10, 'clean-rc1');
  cleanDraft.spawnEntity({ id: 'hall', label: '走廊', kind: 'place', caps: ['place', 'anchor'] });
  cleanDraft.spawnEntity({ id: 'p1', label: '甲', kind: 'person', caps: ['person'] });
  cleanDraft.link('at', 'p1', 'hall');
  commit(cleanTables, cleanDraft);
  const rc1Snap = exportVisualSnapshotV2(cleanTables, {
    scope: { world: 'coast-book', branch: 'main', epoch: 1 },
    at: 10,
    placeId: 'hall',
    viewMode: 'third_person',
  });
  assert.equal(rc1Snap.rc1Compat, 'eligible');
  assert.equal(rc1Snap.distributionPolicy, 'external_allowed');
  assert.equal(rc1Snap.distribution, 'atelier_rc1_eligible');
});

test('Biome soil seeds (coast_town, canal_rain_town, pine_snow_campus) lock slice-of-life ontology, P0/R0 emergence, and builtin near-place mapping', () => {
  const seeds = listWorldBiomeSeeds();
  assert.deepEqual(seeds.map((s) => s.id), ['coast_town', 'canal_rain_town', 'pine_snow_campus']);
  for (const s of seeds) {
    assert.equal(s.settingOntology, 'modern_coastal_university_town');
  }

  assert.equal(normalizeBuiltinPlaceId('lca.place.rooftop'), 'rooftop');
  assert.equal(normalizeBuiltinPlaceId('lca.place.library'), 'library');
  assert.equal(normalizeBuiltinPlaceId('lca.place.coast'), 'coast');

  const canalWorld = createMinimalLivingGenesis({
    seed: 'canal-seed-1',
    biomeSeedId: 'canal_rain_town',
    includeBuiltinNearPlaces: ['lca.place.rooftop', 'lca.place.library'],
  });
  const canalPlaces = canalWorld.tables.listGroup<EntityState>('cap:place').map((p) => p.id).sort();
  assert.deepEqual(canalPlaces, ['canal_bend', 'library', 'rooftop', 'room', 'stone_bridge']);
  assert.deepEqual(canalWorld.tables.listGroup<EntityState>('cap:person').map((p) => p.id), ['taozi']);

  const pineWorld = createMinimalLivingGenesis({
    seed: 'pine-seed-1',
    biomeSeedId: 'pine_snow_campus',
  });
  const pinePlaces = pineWorld.tables.listGroup<EntityState>('cap:place').map((p) => p.id).sort();
  assert.deepEqual(pinePlaces, ['hearth_gallery', 'pine_slope', 'room']);
  assert.equal(pineWorld.tables.getRecord('meta:biomeSeedId'), 'pine_snow_campus');
  const pineWave = getActiveCalendarWave(pineWorld.tables, pineWorld.seed, pineWorld.now);
  assert.equal(pineWave.season, 'winter');
});
