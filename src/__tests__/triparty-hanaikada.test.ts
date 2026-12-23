import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  createRiverBendHanaikadaWorld,
  exportVisualSnapshotV2,
  HANAIKADA_DAY13_1300,
  ModelGateway,
  resolveTablesAtTick,
  sliceForSpeech,
  TICKS_PER_DAY,
} from '../index.ts';

describe('Triparty contracts v2, visual-snapshot/2, and declarative Hanaikada', () => {
  it('contracts/v2 schemas declare visual-snapshot/2 and all 4 RC1 page payload fields', () => {
    const reqSchema = JSON.parse(
      readFileSync(resolve('contracts/v2/request.schema.json'), 'utf8')
    );
    const resSchema = JSON.parse(
      readFileSync(resolve('contracts/v2/result.schema.json'), 'utf8')
    );
    const pageProps = reqSchema.$defs.pagePayload.properties;
    assert.ok(pageProps.format.enum.includes('visual-snapshot/2'));
    assert.equal(pageProps.request.maxLength, 8192);
    assert.ok(pageProps.target);
    assert.ok(pageProps.encounter);
    assert.ok(pageProps.characterActions);
    assert.ok(pageProps.characterOutfits);

    const formats = resSchema.$defs.pageData.oneOf.map(
      (item: { properties: { format: { const: string } } }) => item.properties.format.const
    );
    assert.ok(formats.includes('visual-snapshot/2'));
  });

  it('ModelGateway delegate rolls back requestsUsed on error or abort', async () => {
    let calls = 0;
    const gw = new ModelGateway(
      { mode: 'delegate', model: 'mock-delegate' },
      {
        budget: { maxRequests: 2, maxTotalTokens: 2000, requireExplicitConfirmation: false },
        delegate: async () => {
          calls += 1;
          throw new Error('simulated transient upstream failure');
        },
      }
    );

    await assert.rejects(() =>
      gw.callJson({
        task: 'M2',
        systemPrompt: 'sys',
        userPayload: { test: 1 },
      })
    );
    assert.equal(calls, 1);
    assert.equal(gw.getBudgetStatus().requestsUsed, 0);
  });

  it('H01/H08/H10 declarative Hanaikada: raft forms, ferry disperses, pouch hides petal, day-64 dries', async () => {
    const h = createRiverBendHanaikadaWorld();
    // Advance 10 min (13:00 -> 13:10): sakura petals flow into slow-bend and form a raft
    await h.world.advance(HANAIKADA_DAY13_1300 + 10);
    assert.equal(h.tables.getRecord<{ v: { raftFormed: boolean } }>('e:slow-bend')?.v.raftFormed, true);

    // 13:14 Qingxi walks to slow-bend and scoops one petal into her opaque paper-bag (H08)
    h.world.mutate('move-qingxi-slow-bend', (d) => {
      d.unlink('at', 'qingxi', null);
      d.link('at', 'qingxi', 'slow-bend');
    });
    const scoop = h.scoopPetalIntoBag('qingxi');
    assert.equal(scoop.ok, true);
    const petalId = scoop.petalId!;

    // Verify Taozi's visual-snapshot/2 and speech slice NEVER leak enclosed petal contents
    const snapV2Taozi = exportVisualSnapshotV2(h.tables, {
      scope: h.scope,
      at: h.world.now,
      placeId: 'slow-bend',
      viewMode: 'first_person',
      observer: 'taozi',
      intent: 'event',
      event: 'hanaikada_spring',
      step: 1,
    });
    assert.equal(snapV2Taozi.format, 'visual-snapshot/2');
    assert.equal(
      snapV2Taozi.entities.some((e) => e.id === petalId),
      false
    );
    const serial = JSON.stringify(snapV2Taozi);
    assert.equal(serial.includes(petalId), false);
    assert.equal(serial.includes('捞起的樱花瓣'), false);

    const speech = sliceForSpeech(h.tables, 'taozi', ['qingxi'], 'dm', h.world.now);
    assert.equal(JSON.stringify(speech).includes(petalId), false);

    // Verify Qingxi's view sees her own raft phenomenon declaratively
    const snapV2Qingxi = exportVisualSnapshotV2(h.tables, {
      scope: h.scope,
      at: h.world.now,
      placeId: 'slow-bend',
      viewMode: 'first_person',
      observer: 'qingxi',
      intent: 'event',
      event: 'hanaikada_spring',
      step: 2,
    });
    assert.ok(snapV2Qingxi.entities.some((e) => e.role === 'phenomenon' && e.archetype === 'petal_raft'));
    assert.ok(snapV2Qingxi.shot.must_show.includes('petal_raft_slow-bend'));
    assert.ok(snapV2Qingxi.entities.some((e) => e.id === 'paper-bag' && e.opacity === 'opaque'));
    // H08/H10: Even in Qingxi's own first-person scene camera, an unopened opaque pouch NEVER exposes enclosed petals outside the bag
    assert.equal(
      snapV2Qingxi.entities.some((e) => e.id === petalId),
      false
    );
    const qingxiSerial = JSON.stringify(snapV2Qingxi);
    assert.equal(qingxiSerial.includes(petalId), false);
    assert.equal(qingxiSerial.includes('捞起的樱花瓣'), false);

    // 13:20 Ferry passage disperses raft downstream to wood-bridge
    await h.world.advance(HANAIKADA_DAY13_1300 + 20);
    const wake = h.runFerryPassage();
    assert.equal(wake.passed, true);
    assert.equal(wake.raftFormedAfter, false);
    assert.ok(wake.downstreamScattered > 0);

    // Day 13 -> Day 64: specimen dries out via native `organic_moisture_evaporation`; Day 13 still resolves fresh
    const day13Tick = h.world.now;
    await h.world.advance(day13Tick + 60 * TICKS_PER_DAY);
    const driedNow = h.tables.getRecord<{ v: { state?: string; water?: number }; stateRevision?: number }>(`e:${petalId}`);
    assert.equal(driedNow?.v.state, 'dried');
    assert.equal(driedNow?.v.water, 0);
    assert.ok((driedNow?.stateRevision ?? 1) >= 2);

    const day13Tables = resolveTablesAtTick(h.tables, day13Tick);
    const freshAt13 = day13Tables.getRecord<{ v: { state?: string; water?: number } }>(`e:${petalId}`);
    assert.equal(freshAt13?.v.state, 'fresh');

    const snapDay13 = exportVisualSnapshotV2(h.tables, {
      scope: h.scope,
      at: day13Tick,
      placeId: 'west-bank',
      viewMode: 'first_person',
      observer: 'qingxi',
      intent: 'memory',
      event: 'hanaikada_spring',
      step: 1,
    });
    assert.equal(snapDay13.view.observer, 'qingxi');
  });

  it('H02 rapid current prevents raft; H03 rerouted ferry preserves raft; H06 empty scoop blocks', async () => {
    const h02 = createRiverBendHanaikadaWorld({ rapidCurrent: true });
    await h02.world.advance(HANAIKADA_DAY13_1300 + 12);
    assert.equal(h02.tables.getRecord<{ v: { raftFormed: boolean } }>('e:slow-bend')?.v.raftFormed, false);

    const h03 = createRiverBendHanaikadaWorld({ ferryRerouted: true });
    await h03.world.advance(HANAIKADA_DAY13_1300 + 20);
    const wake = h03.runFerryPassage();
    assert.equal(wake.passed, false);
    assert.equal(wake.reason, 'rerouted');
    assert.equal(wake.raftFormedAfter, true);

    const h06 = createRiverBendHanaikadaWorld({ initialTreePetals: 0 });
    await h06.world.advance(HANAIKADA_DAY13_1300 + 10);
    const emptyScoop = h06.scoopPetalIntoBag('qingxi');
    assert.equal(emptyScoop.ok, false);
  });
});
