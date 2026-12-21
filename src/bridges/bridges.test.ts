import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import type {
  EntityState,
  HostGrantV2,
  HostRequestV2,
  ObservationRecord,
  WorldScope,
} from '../types.ts';
import {
  Draft,
  InMemoryCheckpointStore,
  SqliteWorldStore,
  Tables,
} from '../kernel/index.ts';
import {
  applyHandoffAction,
  compareEntityIdentity,
  compileToRc1Scene,
  createBridgeFromV1Initial,
  executeV1OnHostBridge,
  exportVisualSnapshot,
  LcaHostBridge,
  queryFactAt,
  verifyLateRenderDelivery,
  VisualProposalRegistry,
  WallClockMapper,
} from './index.ts';
import type { HostGrantV1, HostResultV1, V1SyntheticInitial } from './v1-compat.ts';
import {
  runWorkbenchProbe,
  startWorkbenchServer,
} from '../workbench/index.ts';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO_ROOT = join(HERE, '..', '..');

function makeScope(overrides: Partial<WorldScope> = {}): WorldScope {
  return {
    world: 'river-bend',
    branch: 'main',
    epoch: 1,
    rulesVersion: '2.0.0',
    policyVersion: 1,
    ...overrides,
  };
}

describe('Entelecheia Host Contract v2 & WallClockMapper', () => {
  it('validates contracts/v2 Draft 2020-12 JSON schema files and README', () => {
    const reqSchemaRaw = readFileSync(
      join(REPO_ROOT, 'contracts', 'v2', 'request.schema.json'),
      'utf8'
    );
    const resSchemaRaw = readFileSync(
      join(REPO_ROOT, 'contracts', 'v2', 'result.schema.json'),
      'utf8'
    );
    const readmeRaw = readFileSync(
      join(REPO_ROOT, 'contracts', 'v2', 'README.md'),
      'utf8'
    );

    const reqSchema = JSON.parse(reqSchemaRaw) as Record<string, unknown>;
    const resSchema = JSON.parse(resSchemaRaw) as Record<string, unknown>;

    assert.equal(reqSchema.$schema, 'https://json-schema.org/draft/2020-12/schema');
    assert.equal(resSchema.$schema, 'https://json-schema.org/draft/2020-12/schema');
    assert.ok(readmeRaw.includes('2.0.0'));
    assert.ok(readmeRaw.includes('visual-snapshot/1'));
    assert.ok(readmeRaw.includes('lca.scene/1'));
  });

  it('passes all 41 official contracts/v1 test vectors via v1-compat without modifying contracts/v1', () => {
    const vectorsRaw = readFileSync(
      join(REPO_ROOT, 'contracts', 'v1', 'vectors.json'),
      'utf8'
    );
    const vectors = JSON.parse(vectorsRaw) as Array<{
      id: string;
      initial: V1SyntheticInitial;
      grant: HostGrantV1;
      setup: Array<{ grant: HostGrantV1; request: unknown }>;
      request: unknown;
      expected: HostResultV1;
    }>;

    assert.equal(vectors.length, 41);
    for (const vec of vectors) {
      const { bridge, policyTag } = createBridgeFromV1Initial(vec.initial);
      for (const step of vec.setup) {
        executeV1OnHostBridge(bridge, step.grant, step.request, policyTag);
      }
      const actual = executeV1OnHostBridge(bridge, vec.grant, vec.request, policyTag);
      assert.deepStrictEqual(actual, vec.expected, `v1 vector failed: ${vec.id}`);
    }

    // Verify unknown op returns op: null, code: 'shape', data: null
    const { bridge } = createBridgeFromV1Initial(vectors[0].initial);
    const unknownRes = executeV1OnHostBridge(bridge, vectors[0].grant, {
      version: '1.0.0',
      op: 'teleport_secret',
    });
    assert.deepStrictEqual(unknownRes, {
      version: '1.0.0',
      op: null,
      status: 'rejected',
      code: 'shape',
      data: null,
    });
  });

  it('handles UTC+8 WallClockMapper, Pomodoro focus quiet companionship, and lights-out freeze', () => {
    // 2026-04-13 13:00 UTC+8 -> 2026-04-13 05:00 UTC
    const baseWallMs = Date.UTC(2026, 3, 13, 5, 0, 0);
    const mapper = new WallClockMapper({
      anchorWallMs: baseWallMs,
      anchorTick: 780,
      msPerTick: 60_000,
    });

    assert.equal(mapper.formatUtc8(baseWallMs), '2026-04-13 13:00 UTC+8');

    // Pomodoro focus suppresses normal notifications while allowing urgent & approval_required
    mapper.setPomodoroPhase('focus', baseWallMs);
    const n1 = mapper.evaluateNotification({
      id: 'notif-routine',
      atWallMs: baseWallMs + 60_000,
      atTick: 781,
      urgency: 'normal',
      summary: '河岸微风起',
    });
    assert.equal(n1.deliverNow, false);
    assert.equal(n1.reason, 'quiet_focus_queued');

    const nUrgent = mapper.evaluateNotification({
      id: 'notif-urgent',
      atWallMs: baseWallMs + 120_000,
      atTick: 782,
      urgency: 'urgent',
      summary: '紧急校务通知',
    });
    assert.equal(nUrgent.deliverNow, true);

    const nApproval = mapper.evaluateNotification({
      id: 'notif-approval',
      atWallMs: baseWallMs + 120_000,
      atTick: 782,
      urgency: 'approval_required',
      summary: '等待你批准的终端操作',
    });
    assert.equal(nApproval.deliverNow, true);
    assert.equal(mapper.getSuppressedCount(), 1);

    // Quiet companionship still advances background ticks calmly within budget
    const tables = new Tables();
    const scope = makeScope();
    const store = new InMemoryCheckpointStore({ epoch: 1, initialAt: 780 });
    const bridge = new LcaHostBridge({ scope, tables, store, clockMapper: mapper });

    const clockGrant: HostGrantV2 = {
      scope,
      actor: 'clock',
      channel: 'clock',
      audience: [],
      purpose: 'settle',
      trustedClock: true,
      until: 900,
    };

    const focusAdvance = bridge.execute(clockGrant, {
      version: '2.0.0',
      id: 'adv-focus-1',
      op: 'advance',
      at: 780,
      payload: {
        continuity: 'trusted',
        wallClockMs: baseWallMs + 10 * 60_000,
        until: 900,
      },
    });
    assert.equal(focusAdvance.status, 'ok');
    assert.equal(focusAdvance.data?.settled, 790);
    assert.equal(focusAdvance.data?.quietMode, true);
    assert.equal(focusAdvance.data?.suppressedInterrupts, 1);

    // Switching to break releases queued focus notifications
    const breakTransition = mapper.setPomodoroPhase('break', baseWallMs + 10 * 60_000);
    assert.equal(breakTransition.releasedNotifications.length, 1);
    assert.equal(breakTransition.releasedNotifications[0].id, 'notif-routine');

    // Lights-out freezes cursor for 8 hours without manufacturing events or jumping ticks on wake
    const lightsOutAt = baseWallMs + 10 * 60_000;
    mapper.setLightsOut(true, lightsOutAt);
    const rowsBeforeSleep = store.listRows().length;

    const sleepAdvance = bridge.execute(clockGrant, {
      version: '2.0.0',
      id: 'adv-sleep-1',
      op: 'advance',
      at: 790,
      payload: {
        continuity: 'trusted',
        lightsOut: true,
        wallClockMs: lightsOutAt + 8 * 3600_000,
        until: 2000,
      },
    });
    assert.equal(sleepAdvance.status, 'ok');
    assert.equal(sleepAdvance.code, 'frozen');
    assert.equal(sleepAdvance.data?.settled, 790);
    assert.equal(sleepAdvance.data?.paused, true);
    assert.equal(bridge.getCursor(), 790);
    // Only the idempotency ledger entry was recorded; zero world entity events manufactured
    const sleepRows = store.listRows(rowsBeforeSleep + 1);
    for (const r of sleepRows) {
      assert.ok(r.changes.every(([k]) => k.startsWith('host:idem:')));
    }

    // Wake after 8 hours, then 5 minutes pass -> cursor advances from 790 to 795 (not +480!)
    const wakeAt = lightsOutAt + 8 * 3600_000;
    mapper.setLightsOut(false, wakeAt);
    const postWake = bridge.execute(clockGrant, {
      version: '2.0.0',
      id: 'adv-wake-1',
      op: 'advance',
      at: 790,
      payload: {
        continuity: 'trusted',
        wallClockMs: wakeAt + 5 * 60_000,
        until: 2000,
      },
    });
    assert.equal(postWake.status, 'ok');
    assert.equal(postWake.data?.settled, 795);
  });

  it('supports multi-actor v2 world books, preReads concurrency, Sqlite epoch recovery, and zero-leak', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'lca-bridge-v2-'));
    const dbPath = join(tmpDir, 'world.sqlite');

    try {
      const initTables = new Tables();
      const gDraft = new Draft(initTables, 100, 'genesis');
      gDraft.spawnEntity({
        id: 'pier',
        label: '河湾渡口',
        kind: 'place',
        caps: ['place', 'anchor', 'surface'],
      });
      gDraft.spawnEntity({
        id: 'angler-lin',
        label: '钓客老林',
        kind: 'resident',
        caps: ['person'],
      });
      gDraft.spawnEntity({
        id: 'florist-mira',
        label: '花匠米拉',
        kind: 'resident',
        caps: ['person'],
      });
      gDraft.spawnEntity({
        id: 'stool-1',
        label: '折叠木凳',
        kind: 'stool',
        caps: ['portable', 'surface'],
        v: { mass: 1, area: 1, limit: 10, stateRevision: 1 },
      });
      gDraft.link('at', 'angler-lin', 'pier');
      gDraft.link('at', 'florist-mira', 'pier');
      gDraft.link('on', 'stool-1', 'pier');
      initTables.apply(gDraft.toJournalRow(1, 'genesis', 'host', 'seed'));

      const scope1 = makeScope({ epoch: 1 });
      const sqlite1 = SqliteWorldStore.open(dbPath, {
        scope: scope1,
        initialAt: 100,
        initialTables: initTables.toSnapshot(),
      });
      const bridge1 = new LcaHostBridge({
        scope: scope1,
        tables: initTables,
        store: sqlite1,
      });

      bridge1.registerWindow({
        ref: 'win-mira-1',
        actor: 'florist-mira',
        from: 100,
        until: 105,
        objects: ['stool-1'],
        allowedActions: ['take'],
      });

      const miraActGrant: HostGrantV2 = {
        scope: scope1,
        actor: 'florist-mira',
        channel: 'local',
        audience: [],
        purpose: 'act',
        materials: ['stool-1'],
        until: 105,
      };

      // 1. Stale preReads optimistic concurrency check fails without consuming window
      const staleAttempt = bridge1.execute(miraActGrant, {
        version: '2.0.0',
        id: 'act-take-stale',
        op: 'attempt',
        at: 100,
        payload: {
          window: 'win-mira-1',
          action: 'take',
          object: 'stool-1',
          preReads: [['e:stool-1', 999]],
        },
      });
      assert.equal(staleAttempt.status, 'rejected');
      assert.equal(staleAttempt.code, 'precondition');

      // 2. Accurate preReads succeeds and consumes window
      const currentRev = initTables.rev('e:stool-1');
      const goodAttemptReq: HostRequestV2 = {
        version: '2.0.0',
        id: 'act-take-1',
        op: 'attempt',
        at: 100,
        payload: {
          scope: scope1,
          window: 'win-mira-1',
          action: 'take',
          object: 'stool-1',
          preReads: [['e:stool-1', currentRev]],
        },
      };
      const okAttempt = bridge1.execute(miraActGrant, goodAttemptReq);
      assert.equal(okAttempt.status, 'ok');
      assert.equal(okAttempt.code, 'taken');

      // 3. Conflicting payload on same id (with valid permit) returns id-conflict
      const conflictAttempt = bridge1.execute(miraActGrant, {
        version: '2.0.0',
        id: 'act-take-1',
        op: 'attempt',
        at: 100,
        payload: {
          window: 'win-mira-1',
          action: 'reach',
          object: 'stool-1',
        },
      });
      assert.equal(conflictAttempt.status, 'rejected');
      assert.equal(conflictAttempt.code, 'id-conflict');

      // 4. Unknown op returns op: null, rejected('shape'), data: null
      const unknownOpRes = bridge1.execute(miraActGrant, {
        version: '2.0.0',
        id: 'bad-op-1',
        op: 'x_ray_pouch',
        at: 100,
        payload: {},
      });
      assert.deepStrictEqual(unknownOpRes, {
        version: '2.0.0',
        id: 'bad-op-1',
        op: null,
        status: 'rejected',
        code: 'shape',
        cursor: 100,
        data: null,
      });

      // 5. Simulate process restart: reopen SqliteWorldStore -> increments epoch to 2!
      sqlite1.close();
      const sqlite2 = SqliteWorldStore.open(dbPath);
      assert.equal(sqlite2.epoch, 2);
      const recovered = sqlite2.reconstructTablesAt(sqlite2.getCursor());
      const scope2 = makeScope({ epoch: sqlite2.epoch });
      const bridge2 = new LcaHostBridge({
        scope: scope2,
        tables: recovered.tables,
        store: sqlite2,
      });

      // Replaying with stale epoch=1 grant is rejected with 'scope'
      const staleEpochReplay = bridge2.execute(miraActGrant, goodAttemptReq);
      assert.equal(staleEpochReplay.status, 'rejected');
      assert.equal(staleEpochReplay.code, 'scope');

      // Replaying with fresh epoch=2 grant & updated payload.scope.epoch=2 returns cached idempotent receipt!
      const freshGrant2: HostGrantV2 = {
        ...miraActGrant,
        scope: scope2,
      };
      const replayReq2: HostRequestV2 = {
        ...goodAttemptReq,
        payload: {
          ...goodAttemptReq.payload,
          scope: scope2,
        },
      };
      const seqBeforeReplay = sqlite2.getLatestSeq();
      const idempotentReplay = bridge2.execute(freshGrant2, replayReq2);
      assert.equal(idempotentReplay.status, 'ok');
      assert.equal(idempotentReplay.code, 'taken');
      assert.equal(sqlite2.getLatestSeq(), seqBeforeReplay);

      // 6. Unauthorized secret query leaks zero existence difference
      bridge2.registerSource({
        ref: 'secret-src',
        revision: 1,
        from: 'angler-lin',
        to: 'florist-mira',
        channel: 'dm',
        topic: 'hidden-spot',
      });
      const unauthGrantExisting: HostGrantV2 = {
        scope: scope2,
        actor: 'angler-lin',
        channel: 'self',
        audience: [],
        purpose: 'decide',
        materials: [], // neither secret-src nor nonexistent-src permitted
      };
      const guessExisting = bridge2.execute(unauthGrantExisting, {
        version: '2.0.0',
        id: 'guess-1',
        op: 'context',
        at: 100,
        payload: { subject: 'angler-lin', materials: ['secret-src'] },
      });
      const guessNonExistent = bridge2.execute(unauthGrantExisting, {
        version: '2.0.0',
        id: 'guess-2',
        op: 'context',
        at: 100,
        payload: { subject: 'angler-lin', materials: ['nonexistent-src'] },
      });
      assert.equal(guessExisting.status, 'rejected');
      assert.equal(guessExisting.code, 'permit');
      assert.deepStrictEqual(
        { ...guessExisting, id: 'x' },
        { ...guessNonExistent, id: 'x' }
      );

      sqlite2.close();
    } finally {
      try {
        rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // Ignore Windows SQLite WAL handle release delay in temp dir
      }
    }
  });
});

describe('Atelier Multi-POV Snapshot, RC1 Compiler & Visual Proposals (E01-E12)', () => {
  it('E01: preserves instance identity across label/slot swaps and returns unknown when ID missing', () => {
    const tables = new Tables();
    const d1 = new Draft(tables, 10, 'init-books');
    d1.spawnEntity({
      id: 'library-a',
      label: '图书馆',
      kind: 'place',
      caps: ['place', 'anchor', 'surface'],
    });
    d1.spawnEntity({
      id: 'slot-1',
      label: '一号书格',
      kind: 'shelf_slot',
      caps: ['surface', 'anchor'],
    });
    d1.spawnEntity({
      id: 'slot-2',
      label: '二号书格',
      kind: 'shelf_slot',
      caps: ['surface', 'anchor'],
    });
    d1.spawnEntity({
      id: 'copy-a',
      label: '甲册',
      kind: 'book_copy',
      caps: ['portable'],
      v: { edition: '春之卷', folded_corner: true, crease: false, stateRevision: 1 },
    });
    d1.spawnEntity({
      id: 'copy-b',
      label: '乙册',
      kind: 'book_copy',
      caps: ['portable'],
      v: { edition: '春之卷', folded_corner: false, crease: false, stateRevision: 1 },
    });
    d1.link('at', 'slot-1', 'library-a');
    d1.link('at', 'slot-2', 'library-a');
    d1.link('on', 'copy-a', 'slot-1');
    d1.link('on', 'copy-b', 'slot-2');
    tables.apply(d1.toJournalRow(1, 'init', 'host'));

    // Swap labels and shelf slots!
    const d2 = new Draft(tables, 11, 'swap-slots');
    d2.unlink('on', 'copy-a', null);
    d2.unlink('on', 'copy-b', null);
    d2.link('on', 'copy-a', 'slot-2');
    d2.link('on', 'copy-b', 'slot-1');
    d2.alter('copy-a', { stateRevision: 2 }, { label: '乙册' });
    d2.alter('copy-b', { stateRevision: 2 }, { label: '甲册' });
    tables.apply(d2.toJournalRow(2, 'swap', 'host'));

    const snap = exportVisualSnapshot(tables, {
      scope: { world: 'synthetic-library', branch: 'trial', epoch: 1 },
      at: 11,
      placeId: 'library-a',
      viewMode: 'third_person',
    });

    const cornerA = snap.facts.find(
      (f) => f.subject === 'copy-a' && f.property === 'folded_corner'
    );
    const cornerB = snap.facts.find(
      (f) => f.subject === 'copy-b' && f.property === 'folded_corner'
    );
    const locA = snap.facts.find((f) => f.subject === 'copy-a' && f.property === 'location');
    assert.equal(cornerA?.value, true);
    assert.equal(cornerB?.value, false);
    assert.equal(locA?.value, 'slot-2');

    assert.equal(
      compareEntityIdentity(tables, { id: 'copy-a' }, { id: 'copy-a', label: '乙册' }),
      'same'
    );
    assert.equal(
      compareEntityIdentity(tables, { id: 'copy-a' }, { id: 'copy-b' }),
      'different'
    );
    assert.equal(
      compareEntityIdentity(tables, { edition: '春之卷', slot: 'slot-1' }, { id: 'copy-a' }),
      'unknown'
    );
  });

  it('E02 & E03: atomic 4-step handoff (reach->take->offer->receive) + Day 100 historical page isolation', () => {
    const tables = new Tables();
    const store = new InMemoryCheckpointStore({ epoch: 1, initialAt: 960, checkpointInterval: 2 });

    const d0 = new Draft(tables, 960, 'catalog-01');
    d0.spawnEntity({
      id: 'library-a',
      label: '图书馆',
      kind: 'place',
      caps: ['place', 'anchor', 'surface'],
    });
    d0.spawnEntity({
      id: 'slot-1',
      label: '一层架位',
      kind: 'shelf',
      caps: ['surface', 'anchor'],
    });
    d0.spawnEntity({
      id: 'qingxi',
      label: '晴汐',
      kind: 'person',
      caps: ['person'],
    });
    d0.spawnEntity({
      id: 'taozi',
      label: '桃子',
      kind: 'person',
      caps: ['person'],
    });
    d0.spawnEntity({
      id: 'copy-a',
      label: '甲册',
      kind: 'book_copy',
      caps: ['portable'],
      v: {
        folded_corner: true,
        crease: false,
        cover_color: null, // unknown at Day 13
        stateRevision: 1,
        lastBasis: 'catalog-01',
      },
    });
    d0.link('at', 'slot-1', 'library-a');
    d0.link('at', 'qingxi', 'library-a');
    d0.link('at', 'taozi', 'library-a');
    d0.link('on', 'copy-a', 'slot-1');
    d0.link('owner', 'copy-a', 'library-a');
    const r0 = d0.toJournalRow(1, 'init', 'host');
    tables.apply(r0);
    store.appendRow(r0, tables.toSnapshot());

    // Step 1 (962): reach -> still on slot-1
    const d1 = new Draft(tables, 962, 'visit-1');
    const s1 = applyHandoffAction(d1, { actorId: 'qingxi', op: 'reach', itemId: 'copy-a' });
    assert.equal(s1.status, 'ok');
    assert.equal(s1.data?.holder, null);
    assert.equal(s1.data?.support, 'slot-1');
    const r1 = d1.toJournalRow(2, 'handoff', 'qingxi');
    tables.apply(r1);
    store.appendRow(r1, tables.toSnapshot());

    // Step 2 (963): take -> held by qingxi
    const d2 = new Draft(tables, 963, 'visit-2');
    const s2 = applyHandoffAction(d2, { actorId: 'qingxi', op: 'take', itemId: 'copy-a' });
    assert.equal(s2.status, 'ok');
    assert.equal(s2.data?.holder, 'qingxi');
    const r2 = d2.toJournalRow(3, 'handoff', 'qingxi');
    tables.apply(r2);
    store.appendRow(r2, tables.toSnapshot());

    // Step 3 (964): offer -> STILL held by qingxi, must_not_show includes "桃子已接稳(copy-a)"
    const d3 = new Draft(tables, 964, 'visit-3');
    const s3 = applyHandoffAction(d3, {
      actorId: 'qingxi',
      op: 'offer',
      itemId: 'copy-a',
      targetActorId: 'taozi',
    });
    assert.equal(s3.status, 'ok');
    assert.equal(s3.data?.holder, 'qingxi');
    const r3 = d3.toJournalRow(4, 'handoff', 'qingxi');
    tables.apply(r3);
    store.appendRow(r3, tables.toSnapshot());

    const offerSnapAt964 = exportVisualSnapshot(tables, {
      scope: { world: 'synthetic-library', branch: 'trial', epoch: 1 },
      at: 964,
      placeId: 'library-a',
      viewMode: 'third_person',
      event: 'visit-02',
      step: 3,
    });
    assert.ok(offerSnapAt964.shot.must_not_show.some((s) => s.includes('桃子已接稳')));
    assert.equal(
      offerSnapAt964.facts.find((f) => f.subject === 'copy-a' && f.property === 'held_by')
        ?.value,
      'qingxi'
    );

    // Step 4 (965): receive -> held by taozi; duplicate receive blocked; owner unchanged!
    const d4 = new Draft(tables, 965, 'visit-4');
    const s4 = applyHandoffAction(d4, { actorId: 'taozi', op: 'receive', itemId: 'copy-a' });
    assert.equal(s4.status, 'ok');
    assert.equal(s4.data?.holder, 'taozi');
    const dupReceive = applyHandoffAction(d4, {
      actorId: 'taozi',
      op: 'receive',
      itemId: 'copy-a',
    });
    assert.equal(dupReceive.status, 'blocked');
    const r4 = d4.toJournalRow(5, 'handoff', 'taozi');
    tables.apply(r4);
    store.appendRow(r4, tables.toSnapshot());

    // E03: Day 64 (tick 92160) add crease=true; Day 100 (tick 144000) inspect historical tick 964!
    const dDay64 = new Draft(tables, 92160, 'day64-crease');
    dDay64.alter('copy-a', { crease: true, stateRevision: 4, lastBasis: 'day64-crease' });
    const r5 = dDay64.toJournalRow(6, 'wear', 'taozi');
    tables.apply(r5);
    store.appendRow(r5, tables.toSnapshot());
    store.advanceIdleCursor(144000);

    // Reconstruct historical Tables at tick 964 on Day 100
    const { tables: historical964 } = store.reconstructTablesAt(964);
    const oldPageRequeried = exportVisualSnapshot(historical964, {
      scope: { world: 'synthetic-library', branch: 'trial', epoch: 1 },
      at: 964,
      placeId: 'library-a',
      viewMode: 'third_person',
      event: 'visit-02',
      step: 3,
    });
    const oldCrease = oldPageRequeried.facts.find(
      (f) => f.subject === 'copy-a' && f.property === 'crease'
    );
    const oldCover = oldPageRequeried.facts.find(
      (f) => f.subject === 'copy-a' && f.property === 'cover_color'
    );
    const oldOwner = oldPageRequeried.facts.find(
      (f) => f.subject === 'copy-a' && f.property === 'owner'
    );
    assert.equal(oldCrease?.value, false, 'Day 64 crease must NOT pollute Day 13 historical page');
    assert.equal(oldCover?.status, 'unknown', 'Unknown cover color must NOT be guessed as fact');
    assert.equal(oldOwner?.value, 'library-a', 'Ownership must remain library-a');
  });

  it('E04 & E09: isolates forked branches on late render delivery and leaves world history untouched', () => {
    const tablesA = new Tables();
    const d0 = new Draft(tablesA, 100, 'init');
    d0.spawnEntity({ id: 'west-bank', label: '西岸', kind: 'place', caps: ['place', 'anchor'] });
    d0.spawnEntity({ id: 'q', label: '晴汐', kind: 'resident', caps: ['person'] });
    d0.link('at', 'q', 'west-bank');
    const r0 = d0.toJournalRow(1, 'init', 'host');
    tablesA.apply(r0);

    const storeA = new InMemoryCheckpointStore({
      epoch: 1,
      initialAt: 100,
      initialTables: tablesA.toSnapshot(),
    });
    const storeB = storeA.fork(1);
    const tablesB = tablesA.clone();
    const snapshotDigestBefore = JSON.stringify(tablesB.toSnapshot());

    const scopeB = makeScope({ world: 'river-bend', branch: 'branch-b', epoch: 2 });

    // 1. Late delivery from Branch A after switching to Branch B -> isolated!
    const crossBranchVerdict = verifyLateRenderDelivery(
      scopeB,
      tablesB,
      {
        world: 'river-bend',
        branch: 'branch-a',
        epoch: 1,
        sceneId: 'west-bank-scene',
        sceneRevision: 1,
        intentId: 'intent-a1',
        snapshotId: 'snap-a1',
        imageRef: 'img-a1.png',
        deliveredAtTick: 120,
      },
      {
        sceneId: 'west-bank-scene',
        currentSceneRevision: 1,
        activeIntentId: 'intent-b1',
      }
    );
    assert.equal(crossBranchVerdict.disposition, 'isolated_other_branch');
    assert.equal(crossBranchVerdict.applyToCurrentView, false);
    assert.equal(crossBranchVerdict.worldHistoryMutated, false);

    // 2. Late delivery from previous epoch on same branch -> archived to historical log only, never overwrites active view
    const prevEpochVerdict = verifyLateRenderDelivery(
      scopeB,
      tablesB,
      {
        world: 'river-bend',
        branch: 'branch-b',
        epoch: 1,
        sceneId: 'west-bank-scene',
        sceneRevision: 1,
        intentId: 'intent-b1',
        snapshotId: 'snap-b0',
        imageRef: 'img-b0.png',
        deliveredAtTick: 125,
      },
      {
        sceneId: 'west-bank-scene',
        currentSceneRevision: 2,
        activeIntentId: 'intent-b2',
      }
    );
    assert.equal(prevEpochVerdict.disposition, 'archived_previous_epoch');
    assert.equal(prevEpochVerdict.applyToCurrentView, false);
    assert.equal(prevEpochVerdict.archiveToHistoricalPage, true);

    // 3. Same world/branch/epoch but missing activeSlot -> archived only, never applied to active view
    const noSlotVerdict = verifyLateRenderDelivery(
      scopeB,
      tablesB,
      {
        world: 'river-bend',
        branch: 'branch-b',
        epoch: 2,
        sceneId: 'west-bank-scene',
        sceneRevision: 2,
        intentId: 'intent-b2',
        snapshotId: 'snap-b2',
        imageRef: 'img-b2.png',
        deliveredAtTick: 126,
      }
    );
    assert.equal(noSlotVerdict.disposition, 'archived_superseded_intent');
    assert.equal(noSlotVerdict.applyToCurrentView, false);
    assert.equal(noSlotVerdict.archiveToHistoricalPage, true);

    // 4. Same world/branch/epoch but activeSlot points to a different scene -> archived only
    const otherSceneVerdict = verifyLateRenderDelivery(
      scopeB,
      tablesB,
      {
        world: 'river-bend',
        branch: 'branch-b',
        epoch: 2,
        sceneId: 'west-bank-scene',
        sceneRevision: 2,
        intentId: 'intent-b2',
        snapshotId: 'snap-b2',
        imageRef: 'img-b2.png',
        deliveredAtTick: 127,
      },
      {
        sceneId: 'wood-bridge-scene',
        currentSceneRevision: 1,
        activeIntentId: 'intent-bridge-1',
      }
    );
    assert.equal(otherSceneVerdict.disposition, 'archived_superseded_intent');
    assert.equal(otherSceneVerdict.applyToCurrentView, false);
    assert.equal(otherSceneVerdict.archiveToHistoricalPage, true);

    // 5. Same sceneId with revision mismatch (both older and newer) -> archived only
    for (const badRev of [1, 3]) {
      const revMismatch = verifyLateRenderDelivery(
        scopeB,
        tablesB,
        {
          world: 'river-bend',
          branch: 'branch-b',
          epoch: 2,
          sceneId: 'west-bank-scene',
          sceneRevision: badRev,
          intentId: 'intent-b2',
          snapshotId: `snap-b2-r${badRev}`,
          imageRef: `img-b2-r${badRev}.png`,
          deliveredAtTick: 128,
        },
        {
          sceneId: 'west-bank-scene',
          currentSceneRevision: 2,
          activeIntentId: 'intent-b2',
        }
      );
      assert.equal(revMismatch.disposition, 'archived_superseded_intent');
      assert.equal(revMismatch.applyToCurrentView, false);
      assert.equal(revMismatch.archiveToHistoricalPage, true);
    }

    // 6. Exact match on (world, branch, epoch, sceneId, currentSceneRevision, activeIntentId) -> accepted_current
    const exactVerdict = verifyLateRenderDelivery(
      scopeB,
      tablesB,
      {
        world: 'river-bend',
        branch: 'branch-b',
        epoch: 2,
        sceneId: 'west-bank-scene',
        sceneRevision: 2,
        intentId: 'intent-b2',
        snapshotId: 'snap-b2',
        imageRef: 'img-b2.png',
        deliveredAtTick: 129,
      },
      {
        sceneId: 'west-bank-scene',
        currentSceneRevision: 2,
        activeIntentId: 'intent-b2',
      }
    );
    assert.equal(exactVerdict.disposition, 'accepted_current');
    assert.equal(exactVerdict.applyToCurrentView, true);
    assert.equal(exactVerdict.archiveToHistoricalPage, true);

    // World history and storeB remain 100% identical (E09)
    assert.equal(JSON.stringify(tablesB.toSnapshot()), snapshotDigestBefore);
    assert.equal(storeB.getLatestSeq(), 0);
  });

  it('E05: distinguishes all 6 FactStatus categories without fabricating substitutes', () => {
    const tables = new Tables();
    const d = new Draft(tables, 50, 'seed-e05');
    d.spawnEntity({
      id: 'library-a',
      label: '图书馆',
      kind: 'place',
      caps: ['place', 'anchor'],
    });
    d.spawnEntity({
      id: 'shelf-main',
      label: '主书架',
      kind: 'shelf',
      caps: ['surface', 'anchor'],
      v: {
        slot_confirmed: 'copy-a',
        slot_unregistered: null,
      },
      meta: {
        clearedProperties: { slot_cleared: 'cleared-at-step-4' },
        conflicts: { slot_disputed: 'catalog-vs-return-slip' },
      },
    });
    d.spawnEntity({ id: 'taozi', label: '桃子', kind: 'person', caps: ['person'] });
    d.link('at', 'shelf-main', 'library-a');
    d.link('at', 'taozi', 'library-a');
    d.notice({
      who: 'taozi',
      at: 48,
      mode: 'heard',
      topic: 'piano_in_backroom',
      subject: 'shelf-main',
      aspect: 'rumored_note',
      ref: 'msg-q-1',
      detail: { value: '夹着书签' },
    });
    tables.apply(d.toJournalRow(1, 'init', 'host'));

    assert.equal(
      queryFactAt(tables, { subject: 'shelf-main', property: 'slot_confirmed', at: 50 }).status,
      'confirmed'
    );
    assert.equal(
      queryFactAt(tables, { subject: 'shelf-main', property: 'slot_unregistered', at: 50 }).status,
      'unknown'
    );
    assert.equal(
      queryFactAt(tables, { subject: 'shelf-main', property: 'slot_cleared', at: 50 }).status,
      'explicitly_absent'
    );
    assert.equal(
      queryFactAt(tables, {
        subject: 'shelf-main',
        property: 'rumored_note',
        at: 50,
        observer: 'taozi',
      }).status,
      'reported_only'
    );
    assert.equal(
      queryFactAt(tables, { subject: 'shelf-main', property: 'slot_disputed', at: 50 }).status,
      'conflict'
    );
    assert.equal(
      queryFactAt(tables, {
        subject: 'shelf-main',
        property: 'slot_cleared',
        at: 50,
        indexBehind: true,
      }).status,
      'unavailable'
    );
    // Once index catches up (`indexBehind: false`), resolves back to `explicitly_absent`
    assert.equal(
      queryFactAt(tables, {
        subject: 'shelf-main',
        property: 'slot_cleared',
        at: 50,
        indexBehind: false,
      }).status,
      'explicitly_absent'
    );
  });

  it('E06: enforces zero leak of Qingxi pouch petal & secret note into Taozi POV or must_not_show', () => {
    function buildSceneWithSecret(secretText: string | null): Tables {
      const tables = new Tables();
      const d = new Draft(tables, 794, 'river-scene');
      d.spawnEntity({
        id: 'west-bank',
        label: '河湾西岸',
        kind: 'place',
        caps: ['place', 'anchor', 'surface'],
      });
      d.spawnEntity({ id: 't', label: '桃子', kind: 'resident', caps: ['person'] });
      d.spawnEntity({ id: 'q', label: '晴汐', kind: 'resident', caps: ['person'] });
      d.spawnEntity({
        id: 'paper-bag',
        label: '牛皮纸袋',
        kind: 'bag',
        caps: ['portable', 'pouch'],
      });
      d.link('at', 't', 'west-bank');
      d.link('at', 'q', 'west-bank');
      d.link('held', 'paper-bag', 'q');
      d.link('owner', 'paper-bag', 'q');

      if (secretText !== null) {
        d.spawnEntity({
          id: 'saved-petal',
          label: '拾起的花瓣',
          kind: 'petal',
          caps: ['portable', 'organic'],
          v: { moisture: 3 },
        });
        d.spawnEntity({
          id: 'secret-note',
          label: '私人便笺',
          kind: 'note',
          caps: ['portable'],
          v: { noteText: secretText, privateTo: 'q' },
        });
        d.link('inside', 'saved-petal', 'paper-bag');
        d.link('inside', 'secret-note', 'paper-bag');
      }
      tables.apply(d.toJournalRow(1, 'init', 'host'));
      return tables;
    }

    const tablesWithNoteA = buildSceneWithSecret('给晴汐自己的速写草稿A');
    const tablesWithNoteB = buildSceneWithSecret('完全不同的秘密字条B');
    const tablesWithoutSecrets = buildSceneWithSecret(null);

    const scope = { world: 'river-bend', branch: 'main', epoch: 1 };

    const qingxiSnap = exportVisualSnapshot(tablesWithNoteA, {
      scope,
      at: 794,
      placeId: 'west-bank',
      viewMode: 'first_person',
      observer: 'q',
    });
    // Qingxi sees her own pouch contents, and she herself is visible: false / inFrame: false in her 1st-person view
    assert.ok(qingxiSnap.entities.some((e) => e.id === 'saved-petal'));
    assert.ok(qingxiSnap.entities.some((e) => e.id === 'secret-note'));
    assert.equal(qingxiSnap.entities.find((e) => e.id === 'q')?.inFrame, false);
    assert.ok(!qingxiSnap.shot.must_show.includes('q'));

    const taoziSnapA = exportVisualSnapshot(tablesWithNoteA, {
      scope,
      at: 794,
      placeId: 'west-bank',
      viewMode: 'first_person',
      observer: 't',
    });
    const taoziSnapB = exportVisualSnapshot(tablesWithNoteB, {
      scope,
      at: 794,
      placeId: 'west-bank',
      viewMode: 'first_person',
      observer: 't',
    });
    const taoziSnapEmpty = exportVisualSnapshot(tablesWithoutSecrets, {
      scope,
      at: 794,
      placeId: 'west-bank',
      viewMode: 'first_person',
      observer: 't',
    });

    // Zero leak: Taozi's snapshot is byte-for-byte identical whether Qingxi's pouch has note A, note B, or nothing!
    assert.deepStrictEqual(taoziSnapA, taoziSnapB);
    assert.deepStrictEqual(taoziSnapA, taoziSnapEmpty);
    const serializedTaozi = JSON.stringify(taoziSnapA);
    assert.ok(!serializedTaozi.includes('saved-petal'));
    assert.ok(!serializedTaozi.includes('secret-note'));
    assert.ok(!serializedTaozi.includes('速写草稿'));
  });

  it('E07 & E08: exports physical heights, camera-invariant wall orientation, intrinsic left/right, and reach deficits', () => {
    const tables = new Tables();
    const d = new Draft(tables, 200, 'scale-reach');
    d.spawnEntity({
      id: 'art-shop',
      label: '街角画材铺',
      kind: 'place',
      caps: ['place', 'anchor', 'surface'],
      v: { railingHeightCm: 105 },
      profile: {
        referencePlane: 'shop_floor_0',
        heightAbovePlaneCm: 0,
        orientation: 'west',
      },
    });
    d.spawnEntity({
      id: 'high-shelf',
      label: '西墙高架',
      kind: 'shelf',
      caps: ['surface', 'anchor'],
      profile: {
        referencePlane: 'shop_floor_0',
        heightAbovePlaneCm: 198,
        orientation: 'west',
      },
    });
    d.spawnEntity({
      id: 'step-stool',
      label: '木踏台',
      kind: 'stool',
      caps: ['portable', 'surface', 'anchor'],
      profile: {
        referencePlane: 'shop_floor_0',
        heightAbovePlaneCm: 25,
      },
    });
    d.spawnEntity({
      id: 't',
      label: '桃子',
      kind: 'resident',
      caps: ['person'],
      profile: {
        standingHeightCm: 161,
        heightBasis: 'profile-sheet',
        dominantHand: 'right',
        reachCm: 196,
        referencePlane: 'shop_floor_0',
        features: [{ name: 'ribbon', side: 'left', detail: '浅色发带', since: 0, basis: 'sheet' }],
      },
    });
    d.spawnEntity({
      id: 'q',
      label: '晴汐',
      kind: 'resident',
      caps: ['person'],
      v: { reachingFor: 'high-shelf' },
      profile: {
        standingHeightCm: 155,
        heightBasis: 'profile-sheet',
        dominantHand: 'right',
        reachCm: 188,
        referencePlane: 'shop_floor_0',
        features: [{ name: 'smudge', side: 'right', detail: '群青颜料痕', since: 0, basis: 'sheet' }],
      },
    });
    d.link('at', 'high-shelf', 'art-shop');
    d.link('at', 'step-stool', 'art-shop');
    d.link('at', 't', 'art-shop');
    d.link('at', 'q', 'art-shop');
    tables.apply(d.toJournalRow(1, 'init', 'host'));

    const scope = { world: 'river-bend', branch: 'main', epoch: 1 };
    const snapFromT = exportVisualSnapshot(tables, {
      scope,
      at: 200,
      placeId: 'art-shop',
      viewMode: 'first_person',
      observer: 't',
    });
    const snapThird = exportVisualSnapshot(tables, {
      scope,
      at: 200,
      placeId: 'art-shop',
      viewMode: 'third_person',
    });

    // World wall orientation (`west_wall`) is invariant across camera modes/observers (E07)
    assert.equal(snapFromT.scene.orientation?.['high-shelf'], 'west_wall');
    assert.equal(snapThird.scene.orientation?.['high-shelf'], 'west_wall');

    // Standing heights & character-intrinsic left/right features
    const tHeight = snapThird.facts.find(
      (f) => f.subject === 't' && f.property === 'standing_height_cm'
    );
    const qHeight = snapThird.facts.find(
      (f) => f.subject === 'q' && f.property === 'standing_height_cm'
    );
    const tRibbon = snapThird.facts.find(
      (f) => f.subject === 't' && f.property === 'feature:ribbon'
    );
    assert.equal(tHeight?.value, 161);
    assert.equal(qHeight?.value, 155);
    assert.deepStrictEqual(tRibbon?.value, { side: 'character_left', detail: '浅色发带' });

    // Reach deficit without step stool: 188cm < 198cm -> deficit_cm=10 in hard_constraints (E08)
    assert.ok(
      snapFromT.shot.hard_constraints?.some((c) =>
        c.includes('reach_deficit:q->high-shelf:deficit_cm=10')
      )
    );
    assert.ok(
      snapFromT.shot.hard_constraints?.some((c) => c.includes('railing_height_cm:art-shop=105'))
    );

    // Step onto 25cm step-stool -> effective reach becomes 188 + 25 = 213cm >= 198cm, deficit cleared!
    const dStep = new Draft(tables, 201, 'step-on-stool');
    dStep.unlink('at', 'q', null);
    dStep.link('on', 'q', 'step-stool');
    tables.apply(dStep.toJournalRow(2, 'step', 'q'));

    const snapOnStool = exportVisualSnapshot(tables, {
      scope,
      at: 201,
      placeId: 'art-shop',
      viewMode: 'third_person',
    });
    const effReach = snapOnStool.facts.find(
      (f) => f.subject === 'q' && f.property === 'effective_reach_cm'
    );
    assert.equal(effReach?.value, 213);
    assert.ok(
      !snapOnStool.shot.hard_constraints?.some((c) => c.includes('reach_deficit:q->high-shelf'))
    );
  });

  it('E10 & E11: VisualProposalRegistry separates album adoption, applies idempotently without backfill, and detects staleness/revocation', () => {
    const tables = new Tables();
    const d0 = new Draft(tables, 300, 'init-tea');
    d0.spawnEntity({
      id: 'tea-room',
      label: '临河茶室',
      kind: 'place',
      caps: ['place', 'anchor'],
      v: { door_color: null },
    });
    d0.spawnEntity({ id: 't', label: '桃子', kind: 'resident', caps: ['person'] });
    d0.link('at', 't', 'tea-room');
    const r0 = d0.toJournalRow(1, 'init', 'host');
    tables.apply(r0);

    const store = new InMemoryCheckpointStore({
      epoch: 1,
      initialAt: 300,
      initialTables: tables.toSnapshot(),
    });
    const scope = makeScope({ world: 'river-bend', branch: 'main', epoch: 1 });
    const registry = new VisualProposalRegistry(); // default enabled: false!
    assert.equal(registry.enabled, false);

    // 1. Adopting image to album makes ZERO world fact or observation changes
    registry.adoptImageToAlbum({
      imageRef: 'img-tea-01',
      snapshotId: 'snap-300',
      adoptedBy: 'author',
      at: 300,
      reusableAsReference: true,
    });
    assert.equal(store.getLatestSeq(), 0);
    assert.equal(tables.getRecord<EntityState>('e:tea-room')?.v.door_color, null);

    // 2. While disabled, deciding a proposal returns 'disabled'
    const doorBasisRev = tables.rev('e:tea-room');
    registry.submitVisualProposal({
      proposalId: 'prop-door-green',
      scope: { world: 'river-bend', branch: 'main' },
      targetEntityId: 'tea-room',
      property: 'door_color',
      value: 'dark_green',
      basisSnapshotId: 'snap-300',
      basisRevision: doorBasisRev,
      imageRef: 'img-tea-01',
      effectiveAt: 305,
      mode: 'fill_unknown',
    });
    const disabledRes = registry.decideVisualProposal(
      'prop-door-green',
      'approve',
      tables,
      store,
      scope
    );
    assert.equal(disabledRes.status, 'disabled');

    // 3. Enable registry -> approve door_color: 'dark_green' at 305
    registry.setEnabled(true);
    store.advanceIdleCursor(305);
    const approvedRes = registry.decideVisualProposal(
      'prop-door-green',
      'approve',
      tables,
      store,
      scope
    );
    assert.equal(approvedRes.status, 'approved');
    assert.equal(tables.getRecord<EntityState>('e:tea-room')?.v.door_color, 'dark_green');

    // Replay same proposal -> 'duplicate' (at most once!)
    const replayRes = registry.decideVisualProposal(
      'prop-door-green',
      'approve',
      tables,
      store,
      scope
    );
    assert.equal(replayRes.status, 'duplicate');

    // Zero retroactive sensory memories for Taozi ("Taozi heard windchime earlier" forbidden!)
    const taoziObs = tables.listGroup<ObservationRecord>('eyes:t');
    assert.equal(taoziObs.length, 0);

    // 4. Rejects cat background -> entity auto-promotion unless explicitly approved as separate entity creation
    registry.submitVisualProposal({
      proposalId: 'prop-bg-cat',
      scope: { world: 'river-bend', branch: 'main' },
      createEntitySpec: {
        label: '屋檐花猫',
        kind: 'cat',
        caps: ['organic'],
      },
      basisSnapshotId: 'snap-300',
      basisRevision: doorBasisRev,
      imageRef: 'img-tea-01',
      effectiveAt: 306,
      mode: 'new_change',
    });
    const catAutoPromote = registry.decideVisualProposal(
      'prop-bg-cat',
      'approve',
      tables,
      store,
      scope
    );
    assert.equal(catAutoPromote.status, 'rejected');

    // 5. E11: Staleness when target entity's property changed after basisRevision
    registry.adoptImageToAlbum({
      imageRef: 'img-tea-02',
      snapshotId: 'snap-305',
      adoptedBy: 'author',
      at: 305,
    });
    const basisBeforeRepaint = tables.rev('e:tea-room');
    registry.submitVisualProposal({
      proposalId: 'prop-door-blue-stale',
      scope: { world: 'river-bend', branch: 'main' },
      targetEntityId: 'tea-room',
      property: 'door_color',
      value: 'slate_blue',
      basisSnapshotId: 'snap-305',
      basisRevision: basisBeforeRepaint,
      imageRef: 'img-tea-02',
      effectiveAt: 310,
      mode: 'new_change',
    });

    // World repaints door at tick 308
    const dRepaint = new Draft(tables, 308, 'shop-repaint');
    dRepaint.alter('tea-room', { door_color: 'warm_walnut' });
    const repaintSeq = store.getLatestSeq() + 1;
    const repaintRow = dRepaint.toJournalRow(repaintSeq, 'world', 'k');
    tables.apply(repaintRow);
    store.appendRow(repaintRow, tables.toSnapshot());

    const staleRes = registry.decideVisualProposal(
      'prop-door-blue-stale',
      'approve',
      tables,
      store,
      scope
    );
    assert.equal(staleRes.status, 'stale');
    assert.equal(tables.getRecord<EntityState>('e:tea-room')?.v.door_color, 'warm_walnut');

    // 6. E11: Revoking image reuse license invalidates pending proposals citing that imageRef
    registry.revokeImageLicense('img-tea-02');
    registry.submitVisualProposal({
      proposalId: 'prop-signboard-revoked-img',
      scope: { world: 'river-bend', branch: 'main' },
      targetEntityId: 'tea-room',
      property: 'signboard_wood',
      value: 'cedar',
      basisSnapshotId: 'snap-308',
      basisRevision: tables.rev('e:tea-room'),
      imageRef: 'img-tea-02',
      effectiveAt: 312,
      mode: 'fill_unknown',
    });
    const revokedImgRes = registry.decideVisualProposal(
      'prop-signboard-revoked-img',
      'approve',
      tables,
      store,
      scope
    );
    assert.equal(revokedImgRes.status, 'stale');
  });

  it('E12: compiles eligible character-only shots to strict 7-field lca.scene/1 and honestly refuses lossy item/constraint shots', () => {
    const tables = new Tables();
    const d = new Draft(tables, 800, 'scene-e12');
    d.spawnEntity({
      id: 'tea-room',
      label: '临河茶室',
      kind: 'place',
      caps: ['place', 'anchor'],
    });
    d.spawnEntity({ id: 't', label: '桃子', kind: 'resident', caps: ['person'] });
    d.spawnEntity({ id: 'q', label: '晴汐', kind: 'resident', caps: ['person'] });
    d.link('at', 't', 'tea-room');
    d.link('at', 'q', 'tea-room');
    tables.apply(d.toJournalRow(1, 'init', 'host'));

    const scope = makeScope();
    const charOnlySnap = exportVisualSnapshot(tables, {
      scope,
      at: 800,
      placeId: 'tea-room',
      viewMode: 'first_person',
      observer: 't',
      request: '桃子望向窗边的晴汐',
    });
    assert.equal(charOnlySnap.distribution, 'atelier_rc1_eligible');

    const compiled = compileToRc1Scene(charOnlySnap, {
      target: {
        workspace_id: 'a'.repeat(32),
        release: 'V1',
        epoch: 1,
        mode: 'local',
      },
    });
    assert.equal(compiled.status, 'compiled');
    if (compiled.status === 'compiled') {
      assert.deepStrictEqual(Object.keys(compiled.payload).sort(), [
        'camera',
        'characters',
        'request',
        'scene',
        'schema',
        'target',
        'workflow',
      ]);
      assert.equal(compiled.payload.schema, 'lca.scene/1');
      assert.equal(compiled.payload.workflow, 'lca-scene');
      assert.equal(compiled.payload.camera.perspective, 'first_person');
      if (compiled.payload.camera.perspective === 'first_person') {
        assert.equal(compiled.payload.camera.observer, 't');
      }
      const obsChar = compiled.payload.characters.find((c) => c.id === 't');
      const qChar = compiled.payload.characters.find((c) => c.id === 'q');
      assert.equal(obsChar?.visible, false);
      assert.equal(obsChar?.action, undefined);
      assert.equal(qChar?.visible, true);
    }

    // Add specific book copy instance with handoff must_not_show -> compileToRc1Scene honestly refuses!
    const dBook = new Draft(tables, 801, 'add-copy');
    dBook.spawnEntity({
      id: 'copy-a',
      label: '甲册',
      kind: 'book_copy',
      caps: ['portable'],
      v: { folded_corner: true, handoffStage: 'offering', offeringTo: 't' },
    });
    dBook.link('held', 'copy-a', 'q');
    tables.apply(dBook.toJournalRow(2, 'offer', 'q'));

    const itemSnap = exportVisualSnapshot(tables, {
      scope,
      at: 801,
      placeId: 'tea-room',
      viewMode: 'first_person',
      observer: 't',
    });
    assert.equal(itemSnap.distribution, 'local_only');
    const refused = compileToRc1Scene(itemSnap);
    assert.equal(refused.status, 'refused_local_only');
    if (refused.status === 'refused_local_only') {
      assert.equal(refused.preservedSnapshotId, itemSnap.snapshot_id);
      assert.ok(
        refused.missingCapabilities.some((c) => c.startsWith('item_instance_identity:copy-a'))
      );
      assert.ok(refused.missingCapabilities.includes('must_not_show_disambiguation'));
    }

    // Also verify LcaHostBridge `page` operation across all 3 formats ('slice', 'visual-snapshot/1', 'lca.scene/1')
    const store = new InMemoryCheckpointStore({
      epoch: 1,
      initialAt: 801,
      initialTables: tables.toSnapshot(),
    });
    const bridge = new LcaHostBridge({
      scope,
      tables,
      store,
      externalExportAllowed: true,
    });
    const pageGrant: HostGrantV2 = {
      scope,
      actor: 't',
      channel: 'page',
      audience: ['t'],
      purpose: 'display',
      materials: [],
      display: true,
    };

    const snapPageRes = bridge.execute(pageGrant, {
      version: '2.0.0',
      id: 'page-vsnap-1',
      op: 'page',
      at: 801,
      payload: {
        observer: 't',
        permit: 'local',
        format: 'visual-snapshot/1',
        viewMode: 'first_person',
      },
    });
    assert.equal(snapPageRes.status, 'ok');
    assert.equal(snapPageRes.code, 'snapshot');

    const rc1RefusedPageRes = bridge.execute(pageGrant, {
      version: '2.0.0',
      id: 'page-rc1-lossy',
      op: 'page',
      at: 801,
      payload: {
        observer: 't',
        permit: 'external',
        format: 'lca.scene/1',
        viewMode: 'first_person',
      },
    });
    assert.equal(rc1RefusedPageRes.status, 'unavailable');
    assert.equal(rc1RefusedPageRes.code, 'capacity');
  });
});

describe('River-Bend Town Workbench Server, Accessibility & Anti-Cliché Guards (L7)', () => {
  it('enforces color-weakness accessible palette, badges, Cherry Studio details, and zero AI-cliché copy in ui.html', () => {
    const uiHtml = readFileSync(
      join(REPO_ROOT, 'src', 'workbench', 'ui.html'),
      'utf8'
    );
    const v2Readme = readFileSync(
      join(REPO_ROOT, 'contracts', 'v2', 'README.md'),
      'utf8'
    );

    // 1. Required accessible palette & shape+border+Chinese badges
    assert.ok(uiHtml.includes('#0f172a'));
    assert.ok(uiHtml.includes('#1d4ed8'));
    assert.ok(uiHtml.includes('#b45309'));
    assert.ok(uiHtml.includes('[● 亲见 SEEN]'));
    assert.ok(uiHtml.includes('[◆ 听说 HEARD]'));
    assert.ok(uiHtml.includes('[■ 活跃 ACTIVE]'));
    assert.ok(uiHtml.includes('[◇ 退场化石 RETIRED]'));
    assert.ok(uiHtml.includes('[L2 · 日用温暖保护封顶]'));
    assert.ok(uiHtml.includes('<details id="error-details">'));

    // 2. Strictly zero red-vs-green / pink-vs-mint hex codes
    const forbiddenHueOnlyHex = /#(ef4444|dc2626|22c55e|16a34a|10b981|ec4899|f43f5e)/i;
    assert.equal(forbiddenHueOnlyHex.test(uiHtml), false, 'Found forbidden red/green/pink/mint hex');

    // 3. Strictly zero banned AI-cliché copy in ui.html & contracts/v2/README.md
    const bannedClichePattern = /不会[\s\S]{0,20}也不会|不代表|以[\s\S]{0,12}为准|当前|尚未|仍|请核对/;
    const matchUi = bannedClichePattern.exec(uiHtml);
    assert.equal(
      matchUi,
      null,
      `Found banned cliché phrase in ui.html: ${matchUi ? matchUi[0] : ''}`
    );
    const matchReadme = bannedClichePattern.exec(v2Readme);
    assert.equal(
      matchReadme,
      null,
      `Found banned cliché phrase in contracts/v2/README.md: ${matchReadme ? matchReadme[0] : ''}`
    );
  });

  it('serves all River-Bend Town HTTP endpoints, enforces L4 & budget guards, and scrubs ephemeral API keys', async () => {
    const probe = await runWorkbenchProbe();
    assert.equal(probe.ok, true);
    assert.equal(probe.placesCount, 5);
    assert.equal(probe.taoziSnapshotClean, true);

    const srv = await startWorkbenchServer({ port: 0, host: '127.0.0.1' });
    try {
      // GET /
      const htmlRes = await fetch(`${srv.url}/`);
      assert.equal(htmlRes.status, 200);
      const htmlText = await htmlRes.text();
      assert.ok(htmlText.includes('河湾小镇沙盒'));

      // GET /api/state
      const stRes = await fetch(`${srv.url}/api/state`);
      assert.equal(stRes.status, 200);
      const stJson = (await stRes.json()) as {
        ok: boolean;
        state: { places: Array<{ id: string }>; policy: { ceiling: string } };
      };
      assert.equal(stJson.ok, true);
      assert.deepStrictEqual(
        stJson.state.places.map((p) => p.id),
        ['west-bank', 'slow-bend', 'wood-bridge', 'art-shop', 'tea-room']
      );
      assert.equal(stJson.state.policy.ceiling, 'L2');

      // POST /api/draw (angler + spring-cherry)
      const drawRes = await fetch(`${srv.url}/api/draw`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ presetKey: 'angler', placeId: 'west-bank' }),
      });
      assert.equal(drawRes.status, 200);
      const drawJson = (await drawRes.json()) as { ok: boolean; spawnedIds: string[] };
      assert.equal(drawJson.ok, true);
      assert.equal(drawJson.spawnedIds.length, 2);

      // Causal whitelist rejection returns Cherry Studio structured error
      const badDrawRes = await fetch(`${srv.url}/api/draw`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ description: '想念使书变干', placeId: 'west-bank' }),
      });
      assert.equal(badDrawRes.status, 422);
      const badDrawJson = (await badDrawRes.json()) as {
        ok: boolean;
        error: { errorCode: string; requestId: string };
      };
      assert.equal(badDrawJson.ok, false);
      assert.equal(badDrawJson.error.errorCode, 'CAUSAL_WHITELIST_REJECTED');
      assert.ok(badDrawJson.error.requestId.length > 0);

      // POST /api/advance (retires angler under L2 while preserving stool fossil!)
      const advRes = await fetch(`${srv.url}/api/advance`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ minutes: 20, weather: 'rain' }),
      });
      assert.equal(advRes.status, 200);
      const advJson = (await advRes.json()) as {
        ok: boolean;
        state: { ledgerEntities: Array<{ kind: string; lifecycle: string }> };
      };
      const anglerEnt = advJson.state.ledgerEntities.find((e) => e.kind === 'angler');
      const stoolEnt = advJson.state.ledgerEntities.find((e) => e.kind === 'stool');
      assert.equal(anglerEnt?.lifecycle, 'retired');
      assert.equal(stoolEnt?.lifecycle, 'active');

      // POST /api/policy: L4 without secondary confirmation is rejected (400)
      const l4Unconfirmed = await fetch(`${srv.url}/api/policy`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ceiling: 'L4', l4Confirmed: false }),
      });
      assert.equal(l4Unconfirmed.status, 400);

      // POST /api/dm: live gateway without user confirmation is blocked before network call & never echoes secret key!
      const fakeSecret = 'sk-SUPERSECRETKEY99887766';
      const unconfirmedGwRes = await fetch(`${srv.url}/api/dm`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-lca-ephemeral-key': fakeSecret,
        },
        body: JSON.stringify({
          to: 't',
          text: '你好桃子',
          runtimeModel: {
            useGateway: true,
            confirmedByUser: false,
            endpointUrl: `http://127.0.0.1:9/v1/chat/completions?key=${fakeSecret}`,
          },
        }),
      });
      assert.equal(unconfirmedGwRes.status, 403);
      const rawErrText = await unconfirmedGwRes.text();
      assert.equal(rawErrText.includes(fakeSecret), false, 'API key must NEVER be echoed');

      // POST /api/snapshot & POST /api/reset
      const snapRes = await fetch(`${srv.url}/api/snapshot`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ placeId: 'tea-room' }),
      });
      assert.equal(snapRes.status, 200);

      const resetRes = await fetch(`${srv.url}/api/reset`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(resetRes.status, 200);
    } finally {
      await srv.close();
    }
  });
});
