import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  advanceMessageDelivery,
  checkDuePromises,
  compileToRc1Scene,
  connectPlaces,
  createRiverBendSession,
  DEFAULT_CAUSAL_WHITELIST,
  Draft,
  ensurePlace,
  exportVisualSnapshot,
  extractCitedRefKey,
  getAmbientField,
  getCalendarAt,
  getCrossWallState,
  InMemoryCheckpointStore,
  listDraftMessages,
  listPromisesForActor,
  listReadableInbox,
  listScheduleInstancesForActor,
  location,
  ModelCallError,
  ModelGateway,
  PotentialCompiler,
  proposePromise,
  agreePromise,
  reschedulePromise,
  QuantityRegistry,
  recordScheduleInstance,
  registerProcess,
  resolveAppellationAt,
  retireSupport,
  runM2Decision,
  runM5GroundedSpeech,
  saveDraftMessage,
  setAppellation,
  setCrossWallState,
  setWeather,
  sliceForDecision,
  sliceForSpeech,
  SqliteWorldStore,
  submitMessage,
  Tables,
  TICKS_PER_DAY,
  toAtelierW1Draft,
  updateScheduleInstance,
  validateBlueprint,
  VisualProposalRegistry,
  World,
  wrapDelegateResponse,
} from '../index.ts';
import {
  defaultAdvanceTime,
  defaultDrawElement,
} from '../workbench/presets.ts';
import type {
  CompileInput,
  EntityState,
  Rc1TargetSpec,
  WorldPersistenceAdapter,
  WorldScope,
} from '../index.ts';

const VALID_TARGET: Rc1TargetSpec = {
  workspace_id: 'a'.repeat(32),
  release: 'V1',
  epoch: 1,
  mode: 'local',
};

function makeScope(overrides: Partial<WorldScope> = {}): WorldScope {
  return {
    world: 'river-bend-town',
    branch: 'main',
    epoch: 1,
    rulesVersion: '2.0.0',
    policyVersion: 1,
    ...overrides,
  };
}

// ============================================================================
// P0-1: Atelier W1 Draft & RC1 Scene Contract (`check.py` / `scene_contract.py`)
// ============================================================================
test('P0-1: toAtelierW1Draft & compileToRc1Scene align strictly with Atelier contracts (FP, TP, empty shot & refusals)', () => {
  const tables = new Tables();
  const d = new Draft(tables, 800, 'p0-1-init');
  d.spawnEntity({
    id: 'tea-room',
    label: '临河茶室',
    kind: 'place',
    caps: ['place', 'anchor', 'surface'],
    profile: { orientation: 'north' },
  });
  d.spawnEntity({
    id: 'empty-dock',
    label: '空渡口',
    kind: 'place',
    caps: ['place', 'anchor', 'surface'],
  });
  d.spawnEntity({
    id: 't',
    label: '桃子',
    kind: 'resident',
    caps: ['person'],
    profile: { standingHeightCm: 161, dominantHand: 'right', reachCm: 196 },
  });
  d.spawnEntity({
    id: 'q',
    label: '晴汐',
    kind: 'resident',
    caps: ['person'],
    profile: { standingHeightCm: 155, dominantHand: 'right', reachCm: 189 },
  });
  d.spawnEntity({
    id: 'book-a',
    label: '甲册',
    kind: 'book_copy',
    caps: ['portable'],
    v: { cover_color: '青灰布面', handoffStage: 'offering', offeringTo: 't' },
  });
  d.spawnEntity({
    id: 'mark-1',
    label: '干花书签',
    kind: 'bookmark',
    caps: ['portable'],
  });
  d.spawnEntity({
    id: 'deck-rail',
    label: '木栏杆',
    kind: 'rail',
    caps: ['anchor', 'rigid'],
    v: { rail_top_cm: 105 },
  });
  d.link('at', 't', 'tea-room');
  d.link('at', 'q', 'tea-room');
  d.link('at', 'mark-1', 'tea-room');
  d.link('at', 'deck-rail', 'tea-room');
  d.link('held', 'book-a', 'q');
  d.link('owner', 'book-a', 'q');
  d.link('owner', 'mark-1', 't');
  tables.apply(d.toJournalRow(1, 'init', 'host'));

  const scope = { world: 'river-bend-town', branch: 'main', epoch: 1 };
  const snap = exportVisualSnapshot(tables, {
    scope,
    at: 800,
    placeId: 'tea-room',
    viewMode: 'first_person',
    observer: 't',
    request: '桃子望向晴汐手中的甲册与木栏杆旁的干花书签',
  });

  // Never emits synthetic `hand-*` location; unheld held_by omits `value`
  assert.equal(JSON.stringify(snap).includes('hand-'), false);
  const unheldHeldBy = snap.facts.find(
    (f) => f.subject === 'mark-1' && f.property === 'held_by'
  );
  assert.equal(unheldHeldBy?.status, 'explicitly_absent');
  assert.equal('value' in (unheldHeldBy ?? {}), false);

  // Project onto Atelier W1 draft
  const w1 = toAtelierW1Draft(snap);
  assert.equal(w1.format, 'visual-snapshot-draft/0');
  assert.match(w1.snapshot_id, /^snap_[0-9a-f]{24}$/);
  assert.deepStrictEqual(Object.keys(w1.scope).sort(), ['branch', 'world']);
  assert.deepStrictEqual(Object.keys(w1.moment).sort(), [
    'day',
    'event',
    'history_revision',
    'local_time',
    'step',
  ]);
  assert.deepStrictEqual(Object.keys(w1.scene).sort(), ['id', 'place', 'revision']);
  assert.equal(w1.entities.length, 6);

  const w1BookLoc = w1.facts.find((f) => f.subject === 'book-a' && f.property === 'location');
  const w1BookHeld = w1.facts.find((f) => f.subject === 'book-a' && f.property === 'held_by');
  assert.equal(w1BookHeld?.status, 'confirmed');
  assert.equal(w1BookHeld?.value, 'q');
  assert.equal(w1BookLoc?.value, 'q');

  const w1MarkHeld = w1.facts.find((f) => f.subject === 'mark-1' && f.property === 'held_by');
  const w1MarkLoc = w1.facts.find((f) => f.subject === 'mark-1' && f.property === 'location');
  assert.equal(w1MarkHeld?.status, 'absent');
  assert.equal('value' in (w1MarkHeld ?? {}), false);
  assert.equal(w1MarkLoc?.value, 'tea-room');

  // Character-only / empty-shot RC1 tests
  const t2 = new Tables();
  const d2 = new Draft(t2, 800, 'rc1-init');
  d2.spawnEntity({ id: 'tea-room', label: '临河茶室', kind: 'place', caps: ['place', 'anchor'] });
  d2.spawnEntity({ id: 'empty-dock', label: '空渡口', kind: 'place', caps: ['place', 'anchor'] });
  d2.spawnEntity({ id: 't', label: '桃子', kind: 'resident', caps: ['person'] });
  d2.spawnEntity({ id: 'q', label: '晴汐', kind: 'resident', caps: ['person'] });
  d2.link('at', 't', 'tea-room');
  d2.link('at', 'q', 'tea-room');
  t2.apply(d2.toJournalRow(1, 'init', 'host'));

  // (a) First-person
  const fpSnap = exportVisualSnapshot(t2, {
    scope,
    at: 800,
    placeId: 'tea-room',
    viewMode: 'first_person',
    observer: 't',
    request: '桃子望向窗边的晴汐',
  });
  const fpRes = compileToRc1Scene(fpSnap, {
    target: VALID_TARGET,
    characterActions: { t: '不应出现在观察者身上', q: '倚窗眺望' },
    characterOutfits: { q: 'spring_cardigan' },
  });
  assert.equal(fpRes.status, 'compiled');
  if (fpRes.status === 'compiled') {
    assert.equal(fpRes.payload.workflow, 'lca-scene');
    assert.deepStrictEqual(fpRes.payload.camera, { perspective: 'first_person', observer: 't' });
    const obs = fpRes.payload.characters.find((c) => c.id === 't');
    const q = fpRes.payload.characters.find((c) => c.id === 'q');
    assert.equal(obs?.visible, false);
    assert.equal(obs?.action, undefined);
    assert.equal(q?.visible, true);
    assert.equal(q?.action, '倚窗眺望');
    assert.equal(q?.outfit, 'spring_cardigan');
  }

  // (b) Third-person with characters
  const tpSnap = exportVisualSnapshot(t2, {
    scope,
    at: 800,
    placeId: 'tea-room',
    viewMode: 'third_person',
    request: '茶室午后远景',
  });
  const tpRes = compileToRc1Scene(tpSnap, { target: VALID_TARGET });
  assert.equal(tpRes.status, 'compiled');
  if (tpRes.status === 'compiled') {
    assert.deepStrictEqual(tpRes.payload.camera, { perspective: 'third_person' });
    assert.equal(tpRes.payload.characters.length, 2);
  }

  // (c) Third-person empty shot (`characters: []`)
  const emSnap = exportVisualSnapshot(t2, {
    scope,
    at: 800,
    placeId: 'empty-dock',
    viewMode: 'third_person',
    request: '空渡口雨后远景',
  });
  const emRes = compileToRc1Scene(emSnap, { target: VALID_TARGET });
  assert.equal(emRes.status, 'compiled');
  if (emRes.status === 'compiled') {
    assert.deepStrictEqual(emRes.payload.characters, []);
    assert.deepStrictEqual(emRes.payload.camera, { perspective: 'third_person' });
  }

  // (d) Refusals: missing/invalid target, reserved ext_id, invalid outfit
  const badTarget = compileToRc1Scene(tpSnap);
  assert.equal(badTarget.status, 'refused_local_only');
  const badOutfit = compileToRc1Scene(fpSnap, {
    target: VALID_TARGET,
    characterOutfits: { q: 'constructor' },
  });
  assert.equal(badOutfit.status, 'refused_local_only');
});

// ============================================================================
// P0-3: Speech Slice Privacy & Snapshot Private V-Key / Revision Isolation
// ============================================================================
test('P0-3: sliceForSpeech zero unseen/pouch leak; exportVisualSnapshot strips private keys & avoids global seq drift', () => {
  const world = new World({ initialAt: 800, scope: makeScope() });
  world.mutate('init', (d) => {
    ensurePlace(d, { id: 'west-bank', label: '河湾西岸' });
    ensurePlace(d, { id: 'tea-room', label: '临河茶室' });
    d.spawnEntity({ id: 't', label: '桃子', kind: 'resident', caps: ['person'] });
    d.spawnEntity({ id: 'q', label: '晴汐', kind: 'resident', caps: ['person'] });
    d.spawnEntity({ id: 'pouch', label: '牛皮纸袋', kind: 'pouch', caps: ['portable', 'pouch'] });
    d.spawnEntity({
      id: 'secret-note',
      label: '晴汐私密日记纸条',
      kind: 'note',
      caps: ['portable'],
      v: { privateTo: 'q', secretNote: '绝密内容', diaryText: '不可外泄' },
    });
    d.spawnEntity({
      id: 'far-relic',
      label: '茶室深处古董钟',
      kind: 'clock',
      caps: ['anchor'],
    });
    d.link('at', 't', 'west-bank');
    d.link('at', 'q', 'west-bank');
    d.link('at', 'far-relic', 'tea-room');
    d.link('held', 'pouch', 'q');
    d.link('inside', 'secret-note', 'pouch');
  });

  // Speech slice for Taozi must NEVER mention secret-note or unseen far-relic
  const speech = sliceForSpeech(world.tables, 't', ['w'], 'dm', 800);
  const speechJson = JSON.stringify(speech);
  assert.equal(speechJson.includes('secret-note'), false);
  assert.equal(speechJson.includes('晴汐私密日记纸条'), false);
  assert.equal(speechJson.includes('far-relic'), false);
  assert.equal(speechJson.includes('茶室深处古董钟'), false);

  // Snapshot before writing an unrelated private record at another place
  const snapBefore = exportVisualSnapshot(world.tables, {
    scope: { world: 'river-bend-town', branch: 'main', epoch: 1 },
    at: 800,
    placeId: 'west-bank',
    viewMode: 'first_person',
    observer: 't',
  });
  const snapBeforeJson = JSON.stringify(snapBefore);
  assert.equal(snapBeforeJson.includes('secretNote'), false);
  assert.equal(snapBeforeJson.includes('diaryText'), false);
  assert.equal(snapBeforeJson.includes('privateTo'), false);

  // Mutate an unrelated entity & write a private diary record elsewhere -> global seq advances,
  // but west-bank public snapshot revisions MUST stay strictly unchanged!
  world.mutate('unrelated-private-write', (d) => {
    d.alter('far-relic', { secretDiary: '只有茶室里有' });
    d.write('diary:private:1', { text: 'private entry' });
  });

  const snapAfter = exportVisualSnapshot(world.tables, {
    scope: { world: 'river-bend-town', branch: 'main', epoch: 1 },
    at: 800,
    placeId: 'west-bank',
    viewMode: 'first_person',
    observer: 't',
  });
  assert.equal(snapAfter.scene.revision, snapBefore.scene.revision);
  assert.equal(snapAfter.moment.history_revision, snapBefore.moment.history_revision);
});

// ============================================================================
// P0-4: ModelGateway Host Delegate Forwarding, AbortSignal & Error Passthrough
// ============================================================================
test('P0-4: ModelGateway forwards delegate context, enforces AbortSignal/disallowNativeNetwork, and tasks rethrow delegate failures', async () => {
  // 1. disallowNativeNetwork blocks HTTP endpoints cleanly
  const blockedHttp = new ModelGateway({
    mode: 'chat-completion',
    url: 'https://api.example.com/v1/chat/completions',
    model: 'gpt-test',
    apiKey: 'sk-test-secret-key',
    disallowNativeNetwork: true,
  });
  await assert.rejects(
    () =>
      blockedHttp.callJson({
        task: 'M5',
        systemPrompt: 'sys',
        userPayload: {},
        confirmedByUser: true,
      }),
    (err: unknown) => err instanceof ModelCallError && err.code === 'configuration'
  );

  // 2. Delegate forwards signal, maxOutputTokens, actorId, bucket, purpose & honors disableBuiltinBudget
  const seenCalls: Array<Record<string, unknown>> = [];
  const ac = new AbortController();
  const gw = new ModelGateway(
    { mode: 'delegate', model: 'host-routed', disableBuiltinBudget: true },
    {
      budget: { maxRequests: 1, maxTotalTokens: 10 },
      delegate: async (req) => {
        seenCalls.push({
          task: req.task,
          hasSignal: Boolean(req.signal),
          maxOutputTokens: req.maxOutputTokens,
          actorId: req.actorId,
          bucket: req.bucket,
          purpose: req.purpose,
        });
        return wrapDelegateResponse(
          { utterance: '来自宿主代理的回应', citedRefs: [] },
          { inputTokens: 50, outputTokens: 50, totalTokens: 100 },
          'host-req-1'
        );
      },
    }
  );

  // Can exceed local maxRequests=1 because disableBuiltinBudget=true
  for (let i = 0; i < 2; i++) {
    await gw.callJson({
      task: 'M5',
      systemPrompt: 'sys',
      userPayload: { i },
      signal: ac.signal,
      maxOutputTokens: 300,
      actorId: 't',
      bucket: 'work',
      purpose: 'chat_reply',
    });
  }
  assert.equal(seenCalls.length, 2);
  assert.equal(seenCalls[0].hasSignal, true);
  assert.equal(seenCalls[0].maxOutputTokens, 300);
  assert.equal(seenCalls[0].actorId, 't');
  assert.equal(seenCalls[0].bucket, 'work');
  assert.equal(seenCalls[0].purpose, 'chat_reply');

  // 3. Aborted signal throws cancelled error & tasks MUST rethrow instead of faking offline fallback
  ac.abort();
  const world = new World({ initialAt: 800, scope: makeScope() });
  world.mutate('init', (d) => {
    ensurePlace(d, { id: 'tea-room', label: '临河茶室' });
    d.spawnEntity({ id: 't', label: '桃子', kind: 'resident', caps: ['person'] });
    d.link('at', 't', 'tea-room');
  });
  const speechSlice = sliceForSpeech(world.tables, 't', ['w'], 'dm', 800);
  await assert.rejects(
    () =>
      runM5GroundedSpeech(
        { speechSlice, promptOrQuestion: '你好' },
        gw,
        { signal: ac.signal, actorId: 't', bucket: 'work' }
      ),
    (err: unknown) => err instanceof ModelCallError && err.code === 'cancelled'
  );

  // 4. Delegate transport/runtime failure in runM2Decision MUST rethrow (never silently fake offline)
  const failingGw = new ModelGateway(
    { mode: 'delegate', model: 'host-routed' },
    {
      delegate: async () => {
        throw new Error('HOST_BUDGET_GATE_DENIED');
      },
    }
  );
  const actorSlice = sliceForDecision(world.tables, 't', 800);
  await assert.rejects(
    () =>
      runM2Decision(
        { slice: actorSlice, availableVerbs: [] },
        failingGw,
        { actorId: 't', bucket: 'autonomous' }
      ),
    /HOST_BUDGET_GATE_DENIED/
  );
});

// ============================================================================
// P0-5 #1–#7: Write-Before-Apply, answerBorrow, retireSupport, Historical Queries,
//             VisualProposalRegistry, Promise History, Season Anchors & Guards
// ============================================================================
test('P0-5: fixes all 7 kernel/simulation/bridge integrity defects', () => {
  // #1 Write-before-apply rollback on failing persistence store
  const baseStore = new InMemoryCheckpointStore({ initialAt: 100 });
  const failingStore: WorldPersistenceAdapter = {
    epoch: baseStore.epoch,
    checkpointInterval: baseStore.checkpointInterval,
    appendRow() {
      throw new Error('DISK_FULL_SIMULATED');
    },
    advanceIdleCursor(at) {
      baseStore.advanceIdleCursor(at);
    },
    getCursor: () => baseStore.getCursor(),
    getLatestSeq: () => baseStore.getLatestSeq(),
    loadSnapshotAt: (at) => baseStore.loadSnapshotAt(at),
    loadSnapshotAtSeq: (seq) => baseStore.loadSnapshotAtSeq(seq),
    listRows: (a, b) => baseStore.listRows(a, b),
    close: () => baseStore.close(),
  };
  const failWorld = new World({ store: failingStore });
  assert.throws(() => {
    failWorld.mutate('should-rollback', (d) => {
      ensurePlace(d, { id: 'ghost-place', label: '幽灵地点' });
    });
  }, /DISK_FULL_SIMULATED/);
  assert.equal(failWorld.tables.getRecord('e:ghost-place'), null);
  assert.equal(failWorld.seq, 0);

  // #2 answerBorrow decline + missing decision rejection + borrow fromId alias
  // #3 retireSupport single-support landing
  // #4 historical at < now auto-rollback
  // #6 promise historical dueAt/placeId rollback & by:'clock'
  // #7 non-retroactive seasonAnchors
  const world = new World({ initialAt: 800, scope: makeScope() });
  world.mutate('setup', (d) => {
    setWeather(d, { startSeason: 'spring', season: 'spring', weather: 'clear' });
    ensurePlace(d, { id: 'west-bank', label: '河湾西岸' });
    ensurePlace(d, { id: 'tea-room', label: '临河茶室' });
    connectPlaces(d, { from: 'west-bank', to: 'tea-room', travelTicks: 5, bidirectional: true });
    d.spawnEntity({ id: 't', label: '桃子', kind: 'resident', caps: ['person'] });
    d.spawnEntity({ id: 'q', label: '晴汐', kind: 'resident', caps: ['person'] });
    d.spawnEntity({
      id: 'table-1',
      label: '木桌',
      kind: 'table',
      caps: ['surface', 'anchor', 'rigid'],
      v: { area: 4, limit: 50, seat: 'flat' },
    });
    d.spawnEntity({
      id: 'cup-1',
      label: '茶杯',
      kind: 'cup',
      caps: ['portable'],
      v: { mass: 1, area: 1 },
    });
    d.link('at', 't', 'west-bank');
    d.link('at', 'q', 'west-bank');
    d.link('at', 'table-1', 'west-bank');
    d.link('on', 'cup-1', 'table-1');
    d.link('owner', 'cup-1', 'q');
  });

  // Borrow via `fromId` alias -> missing decision rejected -> decline does NOT grant loan
  const bBorrow = world.bind('t');
  const borrowRes = world.dispatch(bBorrow, {
    op: 'borrow',
    args: { itemId: 'cup-1', fromId: 'q' },
  });
  assert.equal(borrowRes.status, 'ok');
  const reqId = (borrowRes.data as { requestId: string }).requestId;

  const bMissingDecision = world.bind('q');
  const missingDec = world.dispatch(bMissingDecision, {
    op: 'answerBorrow',
    args: { requestId: reqId },
  });
  assert.equal(missingDec.status, 'rejected');

  const bDecline = world.bind('q');
  const declined = world.dispatch(bDecline, {
    op: 'answerBorrow',
    args: { requestId: reqId, decision: 'decline' },
  });
  assert.equal(declined.status, 'ok');
  assert.equal(world.tables.listGroup('g:loan:cup-1:*').length, 0);

  // #3 retireSupport drops single-support item cleanly onto place
  world.mutate('retire-table', (d) => {
    retireSupport(d, 'table-1');
  });
  const checkAfterRetire = new Draft(world.tables, world.now, 'chk');
  assert.equal(checkAfterRetire.first('on', 'cup-1'), null);
  assert.equal(location(checkAfterRetire, 'cup-1'), 'west-bank');

  // #6 Promise history + reschedule + clock expiry
  let promId = '';
  world.mutate('propose-and-agree', (d) => {
    const p = proposePromise(d, {
      proposer: 'q',
      counterparty: 't',
      content: '一起看花',
      placeId: 'west-bank',
      dueAt: 850,
    });
    promId = p.id;
    agreePromise(d, promId, 't');
  });

  // Move Taozi to tea-room and reschedule promise at tick 820, AND switch season to winter at 820
  world.mutate(
    'later-changes',
    (d) => {
      d.unlink('at', 't', null);
      d.link('at', 't', 'tea-room');
      reschedulePromise(d, promId, 'q', 900, { newPlaceId: 'tea-room' });
      setWeather(d, { season: 'winter' });
    },
    { at: 820 }
  );

  // #4 Historical rollback at tick 800 still sees Taozi at west-bank!
  const histSlice = sliceForDecision(world.tables, 't', 800);
  assert.equal(histSlice.placeId, 'west-bank');
  const histSnap = exportVisualSnapshot(world.tables, {
    scope: { world: 'river-bend-town', branch: 'main', epoch: 1 },
    at: 800,
    placeId: 'west-bank',
    viewMode: 'first_person',
    observer: 't',
  });
  assert.ok(histSnap.entities.some((e) => e.id === 't'));

  // #6 Historical promise at tick 800 sees old dueAt=850 & placeId='west-bank'
  const histProm = listPromisesForActor(world.tables, 't', 800).find((p) => p.id === promId);
  assert.equal(histProm?.dueAt, 850);
  assert.equal(histProm?.placeId, 'west-bank');

  // #6 Expiry via checkDuePromises sets by='clock'
  world.mutate(
    'expire-prom',
    (d) => {
      checkDuePromises(d);
    },
    { at: 910 }
  );
  const expiredProm = listPromisesForActor(world.tables, 't', 910).find((p) => p.id === promId);
  assert.equal(expiredProm?.stage, 'missed');
  assert.equal(expiredProm?.history[expiredProm.history.length - 1]?.by, 'clock');

  // #7 Non-retroactive seasonAnchors: tick 800 is still 'spring', tick 820 is 'winter'!
  assert.equal(getCalendarAt(world.tables, 800).season, 'spring');
  assert.equal(getCalendarAt(world.tables, 820).season, 'winter');

  // #5 VisualProposalRegistry createEntitySpec links `at(placeId)` & validates placeId
  const registry = new VisualProposalRegistry({ enabled: true });
  const propScope = { world: 'river-bend-town', branch: 'main' };
  registry.adoptImageToAlbum({
    imageRef: 'img-1',
    snapshotId: 'snap_1',
    adoptedBy: 'author',
    at: world.now,
    reusableAsReference: true,
  });
  registry.adoptImageToAlbum({
    imageRef: 'img-2',
    snapshotId: 'snap_1',
    adoptedBy: 'author',
    at: world.now,
    reusableAsReference: true,
  });
  const badProp = registry.submitVisualProposal({
    proposalId: 'prop-no-place',
    scope: propScope,
    imageRef: 'img-1',
    basisSnapshotId: 'snap_1',
    basisRevision: 1,
    targetEntityId: 'new-lantern',
    effectiveAt: world.now,
    mode: 'new_change',
    createEntitySpec: { label: '石灯笼', kind: 'lantern', caps: ['anchor'] },
  });
  const badRec = registry.decideVisualProposal(
    badProp.proposalId,
    'approve',
    world.tables,
    world.store,
    makeScope(),
    { allowExplicitEntityCreation: true }
  );
  assert.equal(badRec.status, 'rejected');

  const goodProp = registry.submitVisualProposal({
    proposalId: 'prop-with-place',
    scope: propScope,
    imageRef: 'img-2',
    basisSnapshotId: 'snap_1',
    basisRevision: world.seq,
    targetEntityId: 'new-lantern',
    effectiveAt: world.now,
    mode: 'new_change',
    createEntitySpec: {
      label: '石灯笼',
      kind: 'lantern',
      caps: ['anchor'],
      placeId: 'west-bank',
    },
  });
  const goodRec = registry.decideVisualProposal(
    goodProp.proposalId,
    'approve',
    world.tables,
    world.store,
    makeScope(),
    { allowExplicitEntityCreation: true }
  );
  assert.equal(goodRec.status, 'approved');
  const checkLantern = new Draft(world.tables, world.now, 'chk-lantern');
  assert.equal(location(checkLantern, 'new-lantern'), 'west-bank');

  // #7 Conservation guard: equilibrate on conserved stock without ambient_rain source never conjures stock
  world.mutate('bad-conservation', (d) => {
    d.alter('west-bank', { water: 0 });
    registerProcess(d, {
      id: 'illegal_water_gen',
      kind: 'equilibrate',
      subjectId: 'west-bank',
      quantity: 'water',
      targetValue: 10,
      ratePerStep: 2,
      intervalTicks: 10,
    });
  });
  world.stepUntilDecision(world.now + 30);
  const wbAfter = world.tables.getRecord<EntityState>('e:west-bank');
  assert.equal(wbAfter?.v.water, 0, 'Conserved water must never be conjured without ambient_rain source');
});

// ============================================================================
// P1-1..P1-8: Persistence Seed, Historical Fork, Occupation/Attendance, Pencil Drafts,
//             Appellations, Group/Scoped Messages, Schedule/CrossWall, Fast-Forward & Workbench
// ============================================================================
test('P1-1..P1-7: SQLite worldSeed, historical fork, occupation/attendance, pencil drafts, appellations, inbox, schedule/crossWall & 100-day perf', () => {
  // P1-1: SQLite worldSeed persists across close & reopen + historical world.fork({ at })
  const dir = mkdtempSync(join(tmpdir(), 'entelecheia-p1-'));
  try {
    const dbPath = join(dir, 'world.sqlite');
    const store1 = SqliteWorldStore.open(dbPath, {
      scope: makeScope(),
      initialAt: 100,
      worldSeed: 'custom-seed-999',
    });
    const w1 = new World({ store: store1, scope: makeScope(), seed: 'custom-seed-999' });
    w1.mutate('step1', (d) => {
      ensurePlace(d, { id: 'p1', label: '广场' });
      ensurePlace(d, { id: 'p2', label: '书铺' });
      connectPlaces(d, { from: 'p1', to: 'p2', travelTicks: 4, bidirectional: true });
      d.spawnEntity({ id: 't', label: '桃子', kind: 'resident', caps: ['person'] });
      d.spawnEntity({ id: 'q', label: '晴汐', kind: 'resident', caps: ['person'] });
      d.link('at', 't', 'p1');
      d.link('at', 'q', 'p1');
    });
    w1.mutate(
      'step2',
      (d) => {
        d.unlink('at', 't', null);
        d.link('at', 't', 'p2');
      },
      { at: 200 }
    );
    store1.close();

    const store2 = SqliteWorldStore.open(dbPath, { scope: makeScope() });
    const w2 = new World({ store: store2, scope: makeScope() });
    assert.equal(w2.seed, 'custom-seed-999');

    // Historical fork at tick 100 sees Taozi back at p1!
    const forkedPast = w2.fork('alt-past', { at: 100 });
    assert.equal(forkedPast.now, 100);
    assert.equal(location(new Draft(forkedPast.tables, 100, 'chk'), 't'), 'p1');
    store2.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // P1-2: Occupation lock + Attendance 3-stage co-move + chat preserves attendance
  const world = new World({ initialAt: 800, scope: makeScope() });
  world.mutate('init', (d) => {
    ensurePlace(d, { id: 'p1', label: '西岸' });
    ensurePlace(d, { id: 'p2', label: '木桥' });
    connectPlaces(d, { from: 'p1', to: 'p2', travelTicks: 5, bidirectional: true });
    d.spawnEntity({ id: 't', label: '桃子', kind: 'resident', caps: ['person', 'routine'], precision: 'P3' });
    d.spawnEntity({ id: 'q', label: '晴汐', kind: 'resident', caps: ['person', 'routine'], precision: 'P3' });
    d.link('at', 't', 'p1');
    d.link('at', 'q', 'p1');
  });

  world.setOccupation('t', { kind: 'host_focus', since: 800, lockAutonomousMove: true });
  assert.equal(world.getOccupation('t')?.lockAutonomousMove, true);
  // Chat still succeeds under occupation lock!
  assert.equal(
    world.dispatch(world.bind('t'), { op: 'chat', args: { targetActorId: 'q', topic: '专注间隙' } }).status,
    'ok'
  );
  world.clearOccupation('t');

  // Attendance lifecycle: inviteAttendance -> acceptAttendance -> move drags companion -> chat preserves -> leaveAttendance
  const invRes = world.dispatch(world.bind('t'), {
    op: 'inviteAttendance',
    args: { inviteeId: 'q', placeId: 'p2' },
  });
  assert.equal(invRes.status, 'ok');
  const attendId = (invRes.data as { attendanceId: string }).attendanceId;
  assert.equal(
    world.dispatch(world.bind('q'), { op: 'acceptAttendance', args: { attendanceId: attendId } }).status,
    'ok'
  );
  assert.equal(
    world.dispatch(world.bind('t'), { op: 'move', args: { toPlaceId: 'p2' } }).status,
    'ok'
  );
  world.stepUntilDecision(810);
  const chkAttend = new Draft(world.tables, 810, 'chk-att');
  assert.equal(location(chkAttend, 't'), 'p2');
  assert.equal(location(chkAttend, 'q'), 'p2');
  assert.equal(
    world.dispatch(world.bind('t'), { op: 'chat', args: { targetActorId: 'q', topic: '桥上吹风' } }).status,
    'ok'
  );
  assert.equal(world.listAttendance('t')[0]?.stage, 'co_attending');
  assert.equal(
    world.dispatch(world.bind('q'), { op: 'leaveAttendance', args: { attendanceId: attendId } }).status,
    'ok'
  );
  assert.equal(world.listAttendance('t')[0]?.stage, 'ended');

  // P1-3: Two-stage pencil world draft create -> invisible -> erase; create -> commit -> visible
  const compiler = new PotentialCompiler();
  const benchBp = compiler.compileSync({
    elementDescription: '河岸木长椅',
    placeId: 'p1',
    adjacentPlaces: [],
    calendar: getCalendarAt(world.tables, world.now),
    ambient: getAmbientField(world.tables, world.now),
    registeredQuantities: QuantityRegistry.fromTables(world.tables).list(),
    consequenceCeiling: 'L2',
    causalWhitelist: [...DEFAULT_CAUSAL_WHITELIST],
  }).blueprint;

  const wd1 = world.createWorldDraft('p1', benchBp, '铅笔草稿一');
  assert.equal(world.listWorldDrafts('p1').length, 1);
  // Draft entity does NOT exist in entities:all or snapshots yet
  assert.equal(
    world.tables.listGroup<EntityState>('entities:all').some((e) => e.kind === 'bench'),
    false
  );
  assert.equal(world.eraseWorldDraft(wd1.id), true);
  assert.equal(world.listWorldDrafts('p1').length, 0);

  const wd2 = world.createWorldDraft('p1', benchBp, '定稿长椅');
  const committed = world.commitWorldDraft(wd2.id);
  assert.equal(committed.spawnedIds.length, 1);
  assert.equal(world.listWorldDrafts('p1').length, 0);
  assert.equal(
    world.tables.listGroup<EntityState>('entities:all').some((e) => e.kind === 'bench'),
    true
  );

  // P1-4: Per-observer appellations across Day 13 vs Day 68 + todayMarginalia
  const day13 = 13 * TICKS_PER_DAY + 600;
  const day68 = 68 * TICKS_PER_DAY + 600;
  world.mutate(
    'appellation-day13',
    (d) => {
      setAppellation(d, 't', 'q', {
        appellation: '河边画画的女生',
        basis: '远望见其带速写本',
        sinceAt: day13,
        recognized: false,
      });
    },
    { at: day13 }
  );
  world.mutate(
    'appellation-day68',
    (d) => {
      setAppellation(d, 't', 'q', {
        appellation: '晴汐',
        basis: '茶室互通姓名',
        sinceAt: day68,
        recognized: true,
      });
    },
    { at: day68 }
  );
  const res13 = resolveAppellationAt(world.tables, 't', 'q', day13, { currentAt: day68 });
  assert.equal(res13.label, '河边画画的女生');
  assert.equal(res13.todayMarginalia?.label, '晴汐');
  const res68 = resolveAppellationAt(world.tables, 't', 'q', day68, { currentAt: day68 });
  assert.equal(res68.label, '晴汐');

  // P1-5: Structured citedRefs, group fan-out, scoped & historical draft isolation
  assert.equal(extractCitedRefKey({ ref: 'obs_1', entityId: 'q' }), 'obs_1');
  let draftMsgId = '';
  let grpMsgId = '';
  world.mutate('inbox-p1-5', (d) => {
    const dmDraft = saveDraftMessage(d, {
      from: 'w',
      to: 't',
      channel: 'dm',
      body: '未发送草稿',
      book: 'book-a',
      branch: 'main',
      seatActorId: 'seat-1',
    });
    draftMsgId = dmDraft.id;

    const grp = submitMessage(d, {
      from: 'w',
      to: 't',
      recipients: ['t', 'q'],
      channel: 'group',
      body: '河湾群聊公告',
      citedRefs: [{ ref: 'ref-1', entityId: 'p1', atTick: d.at }],
    });
    grpMsgId = grp.id;
    advanceMessageDelivery(d, grpMsgId, 'sent');
    advanceMessageDelivery(d, grpMsgId, 'delivered');
  });
  // Scoped draft isolation
  assert.equal(listDraftMessages(world.tables, 'w', 't', 'dm', { book: 'book-a', seatActorId: 'seat-1' }).length, 1);
  assert.equal(listDraftMessages(world.tables, 'w', 't', 'dm', { book: 'book-b' }).length, 0);
  // Group fan-out visible to BOTH t and q
  assert.ok(listReadableInbox(world.tables, 't', world.now).some((m) => m.id === grpMsgId));
  assert.ok(listReadableInbox(world.tables, 'q', world.now).some((m) => m.id === grpMsgId));

  // Historical draft query before submission still sees draft even after later submission
  const beforeSubmit = world.now;
  world.mutate('submit-later', (d) => {
    submitMessage(d, draftMsgId);
  }, { at: beforeSubmit + 10 });
  assert.equal(listDraftMessages(world.tables, 'w', 't', 'dm', { at: beforeSubmit }).length, 1);
  assert.equal(listDraftMessages(world.tables, 'w', 't', 'dm', { at: beforeSubmit + 10 }).length, 0);

  // P1-6: Single-actor schedule instances + cross-wall epistemic flags
  world.mutate('p1-6', (d) => {
    const sched = recordScheduleInstance(d, {
      actorId: 't',
      title: '河湾写生午茶',
      placeId: 'p1',
      dueAt: d.at + 60,
    });
    updateScheduleInstance(d, sched.id, { status: 'happened', artifactRef: 'sketch-1' });
    setCrossWallState(d, 't', {
      knowsWriterExists: { sinceAt: d.at, basis: '书外纸条笔迹' },
      willingToTalkToWriter: true,
    });
  });
  const scheds = listScheduleInstancesForActor(world.tables, 't');
  assert.equal(scheds.length, 1);
  assert.equal(scheds[0].status, 'happened');
  assert.equal(getCrossWallState(world.tables, 't').willingToTalkToWriter, true);
  assert.equal(getCrossWallState(world.tables, 'q').knowsWriterExists, null);

  // P1-7: 100-day fast-forward benchmark (< 500ms) + single-settlement idempotent settleOfflineCatchup
  const perfSession = createRiverBendSession();
  defaultDrawElement(perfSession, { description: '河岸边的晚樱树', placeId: 'west-bank' });
  const target100d = perfSession.world.now + 100 * TICKS_PER_DAY;
  const t0 = performance.now();
  const catchup1 = perfSession.world.settleOfflineCatchup(target100d);
  const elapsedMs = performance.now() - t0;
  assert.equal(catchup1.alreadySettled, false);
  assert.ok(elapsedMs < 500, `100-day fast-forward took ${elapsedMs.toFixed(1)}ms (>500ms)`);
  // Calling again at same tick MUST return alreadySettled: true without double-settling!
  const catchup2 = perfSession.world.settleOfflineCatchup(target100d);
  assert.equal(catchup2.alreadySettled, true);
});

// ============================================================================
// P2-1 & P2-2: Open-World Archetypes + Non-Cherry E2E Storylines + Workbench Rewire
// ============================================================================
test('P2-1 & P2-2: 4 open-world archetypes, subject-phrase extraction, coastal rainy trail footprints & stray cat E2E', async () => {
  const world = new World({ initialAt: 10 * TICKS_PER_DAY + 480, scope: makeScope() });
  world.mutate('init-coast', (d) => {
    setWeather(d, { startSeason: 'autumn', season: 'autumn', weather: 'clear', temperatureC: 15 });
    ensurePlace(d, { id: 'seawall', label: '海堤北侧' });
    ensurePlace(d, { id: 'old-street', label: '旧书店街角' });
    connectPlaces(d, { from: 'seawall', to: 'old-street', travelTicks: 6, bidirectional: true });
    d.spawnEntity({ id: 't', label: '桃子', kind: 'resident', caps: ['person'], precision: 'P3' });
    d.spawnEntity({ id: 'q', label: '晴汐', kind: 'resident', caps: ['person'], precision: 'P3' });
    d.link('at', 't', 'old-street');
    d.link('at', 'q', 'seawall');
  });

  const compiler = new PotentialCompiler();
  const makeCompileInput = (desc: string, placeId: string): CompileInput => ({
    elementDescription: desc,
    placeId,
    adjacentPlaces: [],
    calendar: getCalendarAt(world.tables, world.now),
    ambient: getAmbientField(world.tables, world.now),
    registeredQuantities: world.quantityRegistry.list(),
    consequenceCeiling: 'L2',
    causalWhitelist: [...DEFAULT_CAUSAL_WHITELIST],
  });

  // 1. Trail archetype
  const trailRes = compiler.compileSync(makeCompileInput('海堤北侧的海岸小径', 'seawall'));
  assert.equal(trailRes.validation.valid, true);
  assert.equal(trailRes.blueprint.entities[0].kind, 'trail');
  assert.equal(trailRes.blueprint.entities[0].caps.includes('portable'), false);
  assert.ok((trailRes.blueprint.routes?.length ?? 0) >= 1);
  assert.ok((trailRes.blueprint.traceEmitters?.length ?? 0) >= 1);

  // 2. Lighthouse landmark archetype
  const lighthouseRes = compiler.compileSync(makeCompileInput('河口老灯塔', 'seawall'));
  assert.equal(lighthouseRes.validation.valid, true);
  assert.equal(lighthouseRes.blueprint.entities[0].kind, 'lighthouse');
  assert.equal(lighthouseRes.blueprint.entities[0].caps.includes('portable'), false);
  assert.ok(lighthouseRes.blueprint.customQuantities?.some((q) => q.name === 'beacon_lux'));

  // 3. Living creature with subject-phrase disambiguation ("旧书店门口的流浪猫" -> stray_cat, NOT bookstore!)
  const catRes = compiler.compileSync(makeCompileInput('旧书店门口的流浪猫', 'old-street'));
  assert.equal(catRes.validation.valid, true);
  assert.equal(catRes.blueprint.entities[0].kind, 'stray_cat');
  assert.equal(catRes.blueprint.entities[0].caps.includes('creature'), true);
  assert.equal(catRes.blueprint.entities[0].caps.includes('portable'), false);
  assert.ok(catRes.blueprint.customQuantities?.some((q) => q.name === 'affinity'));

  // 4. Fixed bench archetype (NO portable)
  const benchRes = compiler.compileSync(makeCompileInput('河岸木长椅', 'old-street'));
  assert.equal(benchRes.validation.valid, true);
  assert.equal(benchRes.blueprint.entities[0].kind, 'bench');
  assert.equal(benchRes.blueprint.entities[0].caps.includes('portable'), false);

  // Grant all 4 into world
  const trailGrant = world.grantBlueprint(trailRes.blueprint, 'seawall');
  const trailId = trailGrant.entityMap.trail_1;
  const lhGrant = world.grantBlueprint(lighthouseRes.blueprint, 'seawall');
  const lighthouseId = lhGrant.entityMap.landmark_1;
  const catGrant = world.grantBlueprint(catRes.blueprint, 'old-street');
  const catId = catGrant.entityMap.creature_1;
  world.grantBlueprint(benchRes.blueprint, 'old-street');

  // Storyline A: Rain fills coastal trail puddle & lights lighthouse beacon; Qingxi walks onto wet trail leaving footprints invisible to Taozi!
  world.mutate('rain-starts', (d) => {
    setWeather(d, { weather: 'rain', temperatureC: 12 });
  });
  world.stepUntilDecision(world.now + 180, { fastForwardQuietIntervals: true });

  const wetTrail = world.tables.getRecord<EntityState>(`e:${trailId}`);
  assert.ok((wetTrail?.v.water as number) >= 2, 'Rain must accumulate puddle water on trail');
  assert.equal(wetTrail?.v.surface_wet, true, 'Trail surface_wet bifurcation must latch');

  const litLighthouse = world.tables.getRecord<EntityState>(`e:${lighthouseId}`);
  assert.equal(litLighthouse?.v.beacon_lit, true, 'Lighthouse beacon must light up in rain');

  // Qingxi walks onto the wet trail -> emits footprint trace entity at trailId
  const moveQ = world.dispatch(world.bind('q'), { op: 'move', args: { toPlaceId: trailId } });
  assert.equal(moveQ.status, 'ok');
  world.stepUntilDecision(world.now + 10);

  const footprints = world.tables
    .listGroup<EntityState>('entities:all')
    .filter((e) => e.kind === 'footprint');
  assert.ok(footprints.length >= 1, 'Walking onto wet trail must emit wet footprint trace');

  // Taozi at old-street CANNOT see Qingxi's footprint on the coastal trail!
  const taoziSliceFar = sliceForSpeech(world.tables, 't', ['w'], 'dm', world.now);
  assert.equal(JSON.stringify(taoziSliceFar).includes(footprints[0].id), false);

  // Storyline B: Stray cat affinity rises -> bifurcates into friendly=true
  world.mutate('feed-stray-cat', (d) => {
    d.alter(catId, { affinity: 70 });
  });
  world.stepUntilDecision(world.now + 60, { fastForwardQuietIntervals: true });
  const friendlyCat = world.tables.getRecord<EntityState>(`e:${catId}`);
  assert.equal(friendlyCat?.v.friendly, true);
  assert.equal(friendlyCat?.v.shy, false);
  assert.ok(friendlyCat?.tags?.includes('approaches_people'));

  // P1-8: Workbench session is backed by real World + PotentialCompiler + ModelGateway
  const wb = createRiverBendSession();
  assert.ok(wb.world instanceof World);
  assert.ok(wb.compiler instanceof PotentialCompiler);
  assert.ok(wb.gateway instanceof ModelGateway);
  const drawnCat = defaultDrawElement(wb, {
    description: '旧书店门口的流浪猫',
    placeId: 'art-shop',
  });
  assert.equal(drawnCat.spawnedIds.length, 1);
  const wbCat = wb.tables.getRecord<EntityState>(`e:${drawnCat.spawnedIds[0]}`);
  assert.equal(wbCat?.kind, 'stray_cat');
  defaultAdvanceTime(wb, { minutes: 10 });
  assert.equal(wb.world.now, wb.store.getCursor());

  // Validate compiled blueprint sanity explicitly
  assert.equal(validateBlueprint(catRes.blueprint, makeCompileInput('旧书店门口的流浪猫', 'old-street')).valid, true);
});
