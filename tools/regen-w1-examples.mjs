/**
 * Regenerates the 12 W1 offline draft snapshots inside `examples/e1-atelier-w1.json`
 * strictly through Core v1 `applyHandoffAction` -> `exportVisualSnapshot` -> `toAtelierW1Draft`,
 * matching Atelier's frozen `visual-snapshot-draft/0` contract (`world-kit/check.py`).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyHandoffAction,
  Draft,
  exportVisualSnapshot,
  Tables,
  toAtelierW1Draft,
} from '../dist/esm/index.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TARGET = resolve(ROOT, 'examples', 'e1-atelier-w1.json');

function buildSnapshots() {
  const tables = new Tables();
  const scope = {
    world: 'synthetic-library',
    branch: 'trial',
    epoch: 1,
    rulesVersion: '2.0.0',
    policyVersion: 1,
  };

  // Initial library state at tick 962 (Day 1, 16:02)
  const t0 = 962;
  const g = new Draft(tables, t0, 'w1-genesis');
  g.spawnEntity({
    id: 'library-a',
    label: '图书馆书架区',
    kind: 'place',
    caps: ['place', 'anchor', 'surface'],
    precision: 'P3',
    v: { stateRevision: 1 },
  });
  g.spawnEntity({
    id: 'qingxi',
    label: '晴汐',
    kind: 'person',
    caps: ['person'],
    precision: 'P3',
    v: { stateRevision: 1 },
    profile: { standingHeightCm: 155, reachCm: 189 },
  });
  g.spawnEntity({
    id: 'taozi',
    label: '桃子',
    kind: 'person',
    caps: ['person'],
    precision: 'P3',
    v: { stateRevision: 1 },
    profile: { standingHeightCm: 161, reachCm: 196 },
  });
  g.spawnEntity({
    id: 'copy-a',
    label: '甲册',
    kind: 'book_copy',
    caps: ['portable'],
    precision: 'P3',
    v: { stateRevision: 1, edition: '春之卷', cornerFolded: true, creased: false },
  });
  g.link('at', 'qingxi', 'library-a');
  g.link('at', 'taozi', 'library-a');
  g.link('at', 'copy-a', 'library-a');
  g.link('owner', 'copy-a', 'library-a');
  tables.apply(g.toJournalRow(1, 'w1-genesis', 'host', 'W1 图书馆初态'));

  const stages = [
    { step: 1, op: 'reach', at: 962, req: '晴汐踮脚伸手，书仍在架上。' },
    { step: 2, op: 'take', at: 963, req: '晴汐取下甲册，准备递出。' },
    { step: 3, op: 'offer', at: 964, req: '晴汐将甲册递向桃子，尚未交接完毕。' },
    { step: 4, op: 'receive', at: 965, req: '桃子接稳甲册，原架位已空。' },
  ];

  const snapshots = [];
  let seq = 2;
  let prevIdByView = {};

  for (const st of stages) {
    const d = new Draft(tables, st.at, `w1-stage-${st.step}`);
    applyHandoffAction(d, {
      actorId: st.op === 'receive' ? 'taozi' : 'qingxi',
      op: st.op,
      itemId: 'copy-a',
      ...(st.op === 'offer' ? { targetActorId: 'taozi' } : {}),
      basisId: `visit-${st.step}`,
    });
    tables.apply(d.toJournalRow(seq++, 'w1-handoff', 'host', st.req));

    const views = [
      { key: 'taozi', mode: 'first_person', observer: 'taozi' },
      { key: 'qingxi', mode: 'first_person', observer: 'qingxi' },
      { key: 'public', mode: 'third_person', observer: undefined },
    ];
    for (const v of views) {
      const snapV1 = exportVisualSnapshot(tables, {
        scope,
        at: st.at,
        placeId: 'library-a',
        viewMode: v.mode,
        observer: v.observer,
        intent: 'event',
        event: 'visit-02',
        step: st.step,
        sceneId: 'aisle-handoff',
        sceneRevision: st.step,
        request: st.req,
        previousSnapshotId: prevIdByView[v.key],
        previousEntityIds: ['copy-a'],
        calendarResolver: () => ({
          day: 13,
          localTime: `16:${String(st.at - 960).padStart(2, '0')}`,
        }),
      });
      const draft = toAtelierW1Draft(snapV1);
      prevIdByView[v.key] = draft.snapshot_id;
      snapshots.push(draft);
    }
  }
  return snapshots;
}

const existing = JSON.parse(readFileSync(TARGET, 'utf8'));
existing.snapshots = buildSnapshots();
writeFileSync(TARGET, JSON.stringify(existing, null, 2) + '\n', 'utf8');
console.log(`Regenerated ${existing.snapshots.length} W1 snapshots in ${TARGET}`);
