import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  Tables,
  Draft,
  deterministicTieBreak,
  deriveLocalCode,
  visible,
  checkPlace,
  validateSupports,
  retireSupport,
  transfer,
  divide,
  SqliteWorldStore,
  InMemoryCheckpointStore,
} from './index.ts';

function commitDraft(
  tables: Tables,
  draft: Draft,
  seq: number,
  domain = 'test',
  store?: SqliteWorldStore | InMemoryCheckpointStore
): void {
  draft.invalidate();
  const row = draft.toJournalRow(seq, domain);
  tables.apply(row);
  store?.appendRow(row, tables.toSnapshot());
}

test('L0 Store: monotonic creationSeq, Unicode labels, watch wakeup, and historical retirement (Bug #1 fix)', () => {
  const tables = new Tables();
  const store = new InMemoryCheckpointStore({ checkpointInterval: 2 });

  // Tick 10: spawn entities without manual ticket, record observation, put watcher to sleep
  const d1 = new Draft(tables, 10, 'tx-1');
  const place = d1.spawnEntity({
    id: 'west-bank',
    label: '河湾西岸',
    kind: 'place',
    caps: ['place', 'anchor'],
  });
  const qingxi = d1.spawnEntity({
    id: 'q',
    label: '晴汐',
    kind: 'person',
    caps: ['person'],
  });
  const cherry = d1.spawnEntity({
    label: '野樱树（春栽）',
    kind: 'cherry_tree',
    caps: ['flora', 'anchor'],
    v: { blossoms: 10 },
    limits: { blossoms: 50 },
  });
  assert.equal(place.creationSeq, 1);
  assert.equal(qingxi.creationSeq, 2);
  assert.equal(cherry.creationSeq, 3);
  assert.match(cherry.id, /^cherry_tree_3$/);

  d1.link('at', 'q', 'west-bank');
  d1.link('at', cherry.id, 'west-bank');
  d1.notice({
    who: 'q',
    placeId: 'west-bank',
    mode: 'seen',
    topic: 'bloom',
    subject: cherry.id,
    ref: 'msg-hana-1',
  });
  // Sleeping watcher waiting on blossoms value change
  d1.schedule('p:wind:' + cherry.id, null, [`v:${cherry.id}:blossoms`], {
    kind: 'equilibrate',
    subject: cherry.id,
  });
  commitDraft(tables, d1, 1, 'genesis', store);

  assert.equal(tables.nextDue(), null);

  // Tick 15: blossoms change -> sleeping watcher automatically wakes at tick 16!
  const d2 = new Draft(tables, 15, 'tx-2');
  d2.alter(cherry.id, { blossoms: 8 });
  commitDraft(tables, d2, 2, 'wind', store);
  assert.equal(tables.nextDue(), 16);

  // Tick 20: message `msg-hana-1` is withdrawn/retired
  const d3 = new Draft(tables, 20, 'tx-3');
  d3.retireRecord('msg-hana-1', 'sender-withdrew');
  commitDraft(tables, d3, 3, 'withdraw', store);

  // Historical snapshot at T=12 MUST NOT treat msg-hana-1 as retired (Bug #1 fix)!
  const past12 = store.reconstructTablesAt(12).tables;
  assert.equal(past12.isRetiredAt('msg-hana-1', 12), false);

  // Present snapshot at T=20 sees msg-hana-1 retired at T=20 (and still false if queried for at=15)
  assert.equal(tables.isRetiredAt('msg-hana-1', 15), false);
  assert.equal(tables.isRetiredAt('msg-hana-1', 20), true);

  // Deterministic tie-break & observer-scoped local codes are stable across runs
  assert.equal(
    deterministicTieBreak('seed-17', 15, 3, 'action'),
    deterministicTieBreak('seed-17', 15, 3, 'action')
  );
  assert.notEqual(
    deriveLocalCode('seed-17', 'q', cherry.id),
    deriveLocalCode('seed-17', 't', cherry.id)
  );
});

test('L0 Mechanics: holder-accessible pouch vs outsider privacy (Bug #2 fix) & multi-support mechanics', () => {
  const tables = new Tables();
  const d1 = new Draft(tables, 100, 'mech-1');

  d1.spawnEntity({ id: 'bend', label: '缓流回水弯', kind: 'place', caps: ['place', 'anchor'] });
  d1.spawnEntity({ id: 'q', label: '晴汐', kind: 'person', caps: ['person'] });
  d1.spawnEntity({ id: 't', label: '桃子', kind: 'person', caps: ['person'] });
  d1.link('at', 'q', 'bend');
  d1.link('at', 't', 'bend');

  // Qingxi's personal paper bag (`catcher` + `pouch`, non-closable)
  d1.spawnEntity({
    id: 'paper-bag',
    label: '随身纸袋',
    kind: 'bag',
    caps: ['portable', 'pouch', 'catcher'],
    v: { mass: 1, area: 1 },
  });
  d1.link('held', 'paper-bag', 'q');

  // Collected cherry petal inside Qingxi's paper bag
  d1.spawnEntity({
    id: 'petal-1',
    label: '樱花瓣',
    kind: 'petal',
    caps: ['portable', 'material', 'organic'],
    v: { water: 2, mass: 0, area: 1 },
    limits: { water: 2 },
  });
  d1.link('inside', 'petal-1', 'paper-bag');

  // Bug #2 fix: Qingxi CAN see & retrieve the petal inside her own paper bag!
  assert.equal(visible(d1, 'q', 'petal-1'), true);
  // Privacy (E06/H07): Taozi standing right next to Qingxi CANNOT x-ray inside Qingxi's paper bag!
  assert.equal(visible(d1, 't', 'petal-1'), false);

  // Multi-point support: two sawhorses (`leg-a`, `leg-b`) each limit=6 supporting a rigid board mass=10
  d1.spawnEntity({ id: 'floor', label: '地面', kind: 'floor', caps: ['surface', 'anchor'], v: { seat: 'flat', area: 20, limit: 100 } });
  d1.link('at', 'floor', 'bend');
  d1.spawnEntity({ id: 'leg-a', label: '木马甲', kind: 'trestle', caps: ['portable', 'surface'], v: { seat: 'flat', mass: 2, area: 4, limit: 6 } });
  d1.spawnEntity({ id: 'leg-b', label: '木马乙', kind: 'trestle', caps: ['portable', 'surface'], v: { seat: 'flat', mass: 2, area: 4, limit: 6 } });
  d1.link('on', 'leg-a', 'floor');
  d1.link('on', 'leg-b', 'floor');

  d1.spawnEntity({ id: 'plank', label: '长木板', kind: 'board', caps: ['portable', 'surface', 'rigid'], v: { seat: 'flat', mass: 10, area: 4, limit: 12 } });
  // Single leg overloads (10 > 6)
  assert.equal(checkPlace(d1, 'plank', 'leg-a'), 'overload');
  // Dual legs share mass (10 / 2 = 5 <= 6) -> stable!
  assert.equal(checkPlace(d1, 'plank', ['leg-a', 'leg-b']), 'stable');
  d1.link('on', 'plank', 'leg-a');
  d1.link('on', 'plank', 'leg-b');
  validateSupports(d1);
  commitDraft(tables, d1, 1);

  // Retiring leg-a destabilizes plank cleanly onto floor fallback
  const d2 = new Draft(tables, 105, 'mech-2');
  d2.link('landing', 'plank', 'floor');
  retireSupport(d2, 'leg-a');
  validateSupports(d2);
  commitDraft(tables, d2, 2);
  assert.equal(tables.getRecord<{ to: string }>('r:on:plank:floor')?.to, 'floor');
});

test('L0 Conservation: proportional divide preserves solute ratio and copies warmth intensity without halving', () => {
  const tables = new Tables();
  const d = new Draft(tables, 50, 'div-1');

  d.spawnEntity({
    id: 'teapot',
    label: '热茶壶',
    kind: 'vessel',
    caps: ['vessel', 'liquid'],
    v: { water: 10, solute: 20, warmth: 80 },
    limits: { water: 20, solute: 40 },
  });
  d.spawnEntity({
    id: 'cup',
    label: '空茶杯',
    kind: 'vessel',
    caps: ['vessel', 'liquid'],
    v: { water: 0, solute: 0, warmth: 20 },
    limits: { water: 5, solute: 20 },
  });
  d.link('path', 'teapot', 'cup');

  const res = divide(d, 'teapot', 'cup', 3);
  assert.equal(res.status, 'ok');
  assert.equal(d.entity('teapot')?.v.water, 7);
  assert.equal(d.entity('cup')?.v.water, 3);
  // Solute split proportionally: 20 * (3/10) = 6
  assert.equal(d.entity('teapot')?.v.solute, 14);
  assert.equal(d.entity('cup')?.v.solute, 6);
  // Intensity inherited without halving: cup gets warmth=80, teapot keeps warmth=80!
  assert.equal(d.entity('teapot')?.v.warmth, 80);
  assert.equal(d.entity('cup')?.v.warmth, 80);

  // Unknown (`null`) stock suspends as `null` / `pending` instead of fabricating 0
  d.alter('cup', { water: null });
  assert.equal(transfer(d, 'water', 'teapot', 'cup', 1), null);
  assert.equal(divide(d, 'teapot', 'cup', 1).status, 'pending');
});

test('L0 SQLite Persistence: periodic checkpoints, bounded O(delta) historical replay, and epoch writer fencing', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'entelecheia-l0-'));
  const dbPath = path.join(tmpDir, 'world.sqlite');

  try {
    const tables = new Tables();
    const store1 = SqliteWorldStore.open(dbPath, {
      initialAt: 0,
      checkpointInterval: 4,
    });
    assert.equal(store1.epoch, 1);

    // Commit 10 sequential transitions across ticks 10..100
    for (let seq = 1; seq <= 10; seq++) {
      const at = seq * 10;
      const d = new Draft(tables, at, `step-${seq}`);
      if (seq === 1) {
        d.spawnEntity({
          id: 'counter',
          label: '计数器',
          kind: 'gauge',
          caps: ['anchor'],
          v: { count: 1 },
        });
      } else {
        d.alter('counter', { count: seq });
      }
      commitDraft(tables, d, seq, 'tick', store1);
    }

    // Checkpoints created at seq=0 (genesis), seq=4, seq=8 -> 3 checkpoints total
    assert.equal(store1.countCheckpoints(), 3);

    // Reconstruct at tick 65 (between seq=6 at=60 and seq=7 at=70):
    // Must load checkpoint seq=4 (at=40) and replay ONLY seq=5,6 (replayedCount === 2, NOT 6!)
    const snap65 = store1.reconstructTablesAt(65);
    assert.equal(snap65.checkpointSeq, 4);
    assert.equal(snap65.replayedCount, 2);
    assert.equal(
      snap65.tables.getRecord<{ v: { count: number } }>('e:counter')?.v.count,
      6
    );

    // Reopening increments epoch to 2 and fences store1 (`stale-writer`)
    const store2 = SqliteWorldStore.open(dbPath);
    assert.equal(store2.epoch, 2);
    assert.throws(() => store1.advanceIdleCursor(120), /stale-writer/);

    store2.advanceIdleCursor(120);
    assert.equal(store2.getCursor(), 120);

    store1.close();
    store2.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
