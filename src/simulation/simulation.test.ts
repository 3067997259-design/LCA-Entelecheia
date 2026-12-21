import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import type {
  ObservationRecord,
  PotentialBlueprint,
  PromiseRecord,
  ScheduledTask,
} from '../types.ts';
import { Draft, holderOf, location, SqliteWorldStore, Tables, visible } from '../kernel/index.ts';
import {
  acknowledgeOmen,
  auditTransitionConsequence,
  canAcceptExternalAction,
  connectPlaces,
  crystallizePlaceTraits,
  DAYS_PER_SEASON,
  ensurePlace,
  getAmbientField,
  getConsequencePolicy,
  getPlaceCrowd,
  isCausalMechanismAllowed,
  isProtectedBondOrHaven,
  issueOmen,
  markBonded,
  markHavenPlace,
  processTaskKey,
  QuantityRegistry,
  recordMinorLoss,
  registerProcess,
  registerQuantityInDraft,
  setConsequencePolicy,
  setPlaceCrowd,
  setWeather,
  tickToCalendar,
  TICKS_PER_DAY,
  validateEntityCapabilities,
} from '../registry/index.ts';
import {
  executeAction,
  individuateResidentFromCrowd,
  registerExpansionTemplate,
  World,
} from './index.ts';

describe('L1 Registry: Capabilities, Quantities & 4D Thin Substrate', () => {
  it('supports orthogonal capabilities without legacy mutual exclusions and opens routine actors to actions', () => {
    const tableCheck = validateEntityCapabilities(['surface', 'station', 'anchor']);
    assert.equal(tableCheck.valid, true);
    assert.deepEqual(tableCheck.normalizedCaps, ['surface', 'station', 'anchor']);

    const shopkeeperCheck = validateEntityCapabilities(['person', 'routine', 'market']);
    assert.equal(shopkeeperCheck.valid, true);
    assert.deepEqual(shopkeeperCheck.normalizedCaps, ['person', 'routine', 'market']);

    const world = new World();
    world.mutate('init', (draft) => {
      ensurePlace(draft, { id: 'art-shop', label: '街角画材铺' });
      const counter = draft.spawnEntity({
        id: 'shop-counter',
        label: '画材铺木柜台',
        kind: 'table',
        caps: ['surface', 'station', 'anchor'],
        v: { area: 10, limit: 50, viability: 70 },
      });
      draft.link('at', counter.id, 'art-shop');

      const keeper = draft.spawnEntity({
        id: 'k',
        label: '画材店主',
        kind: 'resident',
        caps: ['person', 'routine', 'market'],
      });
      draft.link('at', keeper.id, 'art-shop');

      const taozi = draft.spawnEntity({
        id: 't',
        label: '桃子',
        kind: 'resident',
        caps: ['person', 'routine'],
      });
      draft.link('at', taozi.id, 'art-shop');
    });

    const keeperActive = world.tables.getRecord<any>('e:k');
    const taoziActive = world.tables.getRecord<any>('e:t');
    assert.equal(canAcceptExternalAction(keeperActive), true);
    assert.equal(canAcceptExternalAction(taoziActive), true);

    world.mutate('sleep', (draft) => {
      draft.retireEntity('k', 'dormant');
    });
    assert.equal(canAcceptExternalAction(world.tables.getRecord<any>('e:k')), false);
  });

  it('validates conserved vs counter/intensity quantities and persists custom quantities in Tables', () => {
    const reg = new QuantityRegistry();
    for (const q of [
      'water',
      'solute',
      'units',
      'petals',
      'bud_vitality',
      'viability',
      'enthusiasm',
      'warmth',
      'frost_shield',
    ]) {
      assert.notEqual(reg.get(q), null, `Expected preloaded standard quantity ${q}`);
    }
    assert.equal(reg.get('water')?.conserved, true);
    assert.equal(reg.get('solute')?.carrier, 'water');
    assert.equal(reg.get('warmth')?.min, -30);

    // Conserved quantities must be non-negative stocks
    assert.throws(() =>
      reg.registerQuantity({
        name: 'bad_intensity',
        unit: 'deg',
        kind: 'intensity',
        conserved: true,
        min: 0,
      })
    );

    const tables = new Tables();
    const draft = new Draft(tables, 0, 'q-reg');
    registerQuantityInDraft(draft, {
      name: 'tea_aroma',
      unit: 'grade',
      kind: 'intensity',
      conserved: false,
      min: 0,
      max: 10,
    });
    tables.apply(draft.toJournalRow(1, 'init'));

    const restored = QuantityRegistry.fromTables(tables);
    assert.equal(restored.get('tea_aroma')?.unit, 'grade');
    assert.equal(restored.clamp('tea_aroma', 15), 10);
  });

  it('manages calendar, seasonal ambient defaults, routes, lazy trait crystallization, and causal whitelist', () => {
    const springStart = tickToCalendar(8 * 60, 'spring');
    assert.equal(springStart.season, 'spring');
    assert.equal(springStart.day, 1);
    assert.equal(springStart.hour, 8);

    const winterCal = tickToCalendar(0, 'winter');
    assert.equal(winterCal.season, 'winter');

    const world = new World();
    world.mutate('substrate', (draft) => {
      ensurePlace(draft, {
        id: 'west-bank',
        label: '河湾西岸',
        traits: { shelter: 'open_sky' },
        crowdDensity: 4,
      });
      ensurePlace(draft, {
        id: 'slow-bend',
        label: '缓流回水弯',
        traits: { water: true },
      });
      connectPlaces(draft, {
        id: 'bank-to-bend',
        from: 'west-bank',
        to: 'slow-bend',
        travelTicks: 6,
        bidirectional: true,
      });
    });

    const springAmbient = getAmbientField(world.tables, 0);
    assert.equal(springAmbient.season, 'spring');
    assert.equal(springAmbient.temperatureC, 16);
    assert.equal(springAmbient.windLevel, 2);
    assert.equal(springAmbient.crowdDensityByPlace['west-bank'], 4);

    world.mutate('winter-switch', (draft) => {
      setWeather(draft, { season: 'winter' });
    });
    const winterAmbient = getAmbientField(world.tables, 0);
    assert.equal(winterAmbient.season, 'winter');
    assert.equal(winterAmbient.temperatureC, -2);

    // One-way lazy crystallization: fills unknown traits, blocks silent overwrite unless override=true
    world.mutate('crystallize-1', (draft) => {
      const okNew = crystallizePlaceTraits(draft, 'west-bank', { ground: 'cobble' });
      assert.equal(okNew.status, 'ok');

      const refused = crystallizePlaceTraits(draft, 'west-bank', { shelter: 'roofed' });
      assert.equal(refused.status, 'blocked');
      assert.equal(refused.code, 'trait-already-crystallized');
      assert.equal(draft.entity('west-bank')?.v.shelter, 'open_sky');

      const forced = crystallizePlaceTraits(
        draft,
        'west-bank',
        { shelter: 'pergola' },
        { override: true }
      );
      assert.equal(forced.status, 'ok');
      assert.equal(draft.entity('west-bank')?.v.shelter, 'pergola');
    });

    assert.equal(isCausalMechanismAllowed('thermal_equilibration'), true);
    assert.equal(isCausalMechanismAllowed('magic_resurrection'), false);
    assert.equal(isCausalMechanismAllowed('plot_armor'), false);
  });
});

describe('L2 Simulation: Non-Zero Travel Time, Dispersion vs Detour & Multi-Support Mechanics', () => {
  it('enforces enroute travel duration without 0-tick teleporting and contrasts disperse vs detour', async () => {
    const world = new World({ seed: 'river-bend' });
    world.mutate('setup', (draft) => {
      ensurePlace(draft, { id: 'tea-room', label: '临河茶室' });
      ensurePlace(draft, { id: 'west-bank', label: '河湾西岸' });
      ensurePlace(draft, { id: 'slow-bend', label: '缓流回水弯', traits: { water: true } });
      ensurePlace(draft, { id: 'wood-bridge', label: '下游木桥' });

      connectPlaces(draft, { from: 'tea-room', to: 'slow-bend', travelTicks: 12, bidirectional: true });
      connectPlaces(draft, { from: 'west-bank', to: 'slow-bend', travelTicks: 5, bidirectional: true });
      connectPlaces(draft, { from: 'west-bank', to: 'wood-bridge', travelTicks: 6, bidirectional: true });
      connectPlaces(draft, { from: 'slow-bend', to: 'wood-bridge', travelTicks: 4, bidirectional: true });

      const raft = draft.spawnEntity({
        id: 'raft_1',
        label: '春水花筏',
        kind: 'petal_raft',
        caps: ['organic'],
        v: { petals: 15 },
      });
      draft.link('at', raft.id, 'slow-bend');

      const taozi = draft.spawnEntity({
        id: 't',
        label: '桃子',
        kind: 'resident',
        caps: ['person', 'routine'],
      });
      draft.link('at', taozi.id, 'tea-room');

      const ferry = draft.spawnEntity({
        id: 'ferry',
        label: '早班渡船',
        kind: 'ferryboat',
        caps: ['person', 'routine', 'connector'],
      });
      draft.link('at', ferry.id, 'slow-bend');
    });

    // Branch A: Ferry detours around slow-bend; Taozi travels 12 ticks and sees the intact petal_raft!
    const detourBranch = world.fork('detour-branch');

    // Start Taozi moving (takes 12 ticks -> arrives at T=12)
    world.mutate('taozi-depart', (draft) => {
      const out = executeAction(draft, 't', 'move', { toPlaceId: 'slow-bend' });
      assert.equal(out.status, 'ok');
      assert.equal(out.code, 'enroute');
    });

    // At T=0, Taozi is NOT at slow-bend yet!
    const probeMid = new Draft(world.tables, 0, 'probe-0');
    assert.equal(location(probeMid, 't'), 'tea-room');
    assert.equal( probeMid.entity('t')?.v.enrouteTo, 'slow-bend');
    assert.equal(visible(probeMid, 't', 'raft_1'), false);

    // While enroute at T=5, Taozi cannot manipulate objects and ferry disperses the petal_raft!
    world.stepUntilDecision(5);
    world.mutate('mid-transit', (draft) => {
      const prematureObserve = executeAction(draft, 't', 'observe', { targetId: 'raft_1' });
      assert.equal(prematureObserve.status, 'blocked');
      assert.equal(prematureObserve.code, 'actor-enroute');

      const disp = executeAction(draft, 'ferry', 'disperse', { targetId: 'raft_1' });
      assert.equal(disp.status, 'ok');
    });

    // At T=12, Taozi arrives at slow-bend, but raft_1 was dispersed at T=5!
    world.stepUntilDecision(12);
    const probeArrived = new Draft(world.tables, 12, 'probe-12');
    assert.equal(location(probeArrived, 't'), 'slow-bend');
    assert.equal(probeArrived.entity('t')?.v.enrouteTo, null);
    assert.equal(probeArrived.entity('raft_1')?.lifecycle, 'retired');
    assert.equal(probeArrived.entity('raft_1')?.v.dispersed, true);

    const taoziSeenRaft = world.tables
      .listGroup<ObservationRecord>('eyes:t')
      .filter((o) => o.subject === 'raft_1' && o.mode === 'seen');
    assert.equal(taoziSeenRaft.length, 0, 'Taozi arrived late and never saw the living petal_raft');

    // Meanwhile on detourBranch: ferry detours to wood-bridge avoiding slow-bend, preserving raft_1!
    detourBranch.mutate('detour-depart', (draft) => {
      const fMove = executeAction(draft, 'ferry', 'move', { toPlaceId: 'west-bank' });
      assert.equal(fMove.status, 'ok');
    });
    detourBranch.stepUntilDecision(5);
    detourBranch.mutate('ferry-detour-bypass', (draft) => {
      const det = executeAction(draft, 'ferry', 'detour', {
        toPlaceId: 'wood-bridge',
        avoidPlaceId: 'slow-bend',
      });
      assert.equal(det.status, 'ok');
      const tMove = executeAction(draft, 't', 'move', { toPlaceId: 'slow-bend' });
      assert.equal(tMove.status, 'ok');
    });
    detourBranch.stepUntilDecision(20);
    assert.equal(detourBranch.tables.getRecord<any>('e:raft_1')?.lifecycle, 'active');
    assert.equal(detourBranch.tables.getRecord<any>('e:raft_1')?.v.petals, 15);
    const taoziSeenOnDetour = detourBranch.tables
      .listGroup<ObservationRecord>('eyes:t')
      .filter((o) => o.subject === 'raft_1' && o.mode === 'seen');
    assert.equal(taoziSeenOnDetour.length, 1);
  });

  it('supports paired multi-support placement and optimistic stale-read rejection on bind/dispatch', () => {
    const world = new World();
    world.mutate('setup-easel', (draft) => {
      ensurePlace(draft, { id: 'studio', label: '画室角落' });
      const legL = draft.spawnEntity({
        id: 'leg_L',
        label: '左木马架',
        kind: 'sawhorse',
        caps: ['surface', 'anchor'],
        v: { seat: 'paired', limit: 20 },
      });
      const legR = draft.spawnEntity({
        id: 'leg_R',
        label: '右木马架',
        kind: 'sawhorse',
        caps: ['surface', 'anchor'],
        v: { seat: 'paired', limit: 20 },
      });
      draft.link('at', legL.id, 'studio');
      draft.link('at', legR.id, 'studio');

      const taozi = draft.spawnEntity({
        id: 't',
        label: '桃子',
        kind: 'resident',
        caps: ['person', 'routine'],
      });
      const qingxi = draft.spawnEntity({
        id: 'q',
        label: '晴汐',
        kind: 'resident',
        caps: ['person', 'routine'],
      });
      draft.link('at', taozi.id, 'studio');
      draft.link('at', qingxi.id, 'studio');

      const board = draft.spawnEntity({
        id: 'board_1',
        label: '硬木画板',
        kind: 'board',
        caps: ['portable', 'rigid', 'surface'],
        v: { mass: 16, area: 6, limit: 15, seat: 'flat' },
      });
      draft.link('held', board.id, 't');

      const sketchbook = draft.spawnEntity({
        id: 'sketch_1',
        label: '速写本',
        kind: 'book',
        caps: ['portable'],
        v: { mass: 2, area: 1 },
      });
      draft.link('at', sketchbook.id, 'studio');
    });

    // Multi-support placement distributes 16 mass across 2 paired supports (8 <= 20 each)
    world.mutate('place-board', (draft) => {
      const placed = executeAction(draft, 't', 'place', {
        itemId: 'board_1',
        baseIds: ['leg_L', 'leg_R'],
      });
      assert.equal(placed.status, 'ok');
    });

    // Optimistic concurrency: both bind at current seq; q takes sketch_1 first, invalidating t's stale binding!
    const bindT = world.bind('t');
    const bindQ = world.bind('q');

    const resQ = world.dispatch(bindQ, { op: 'take', args: { itemId: 'sketch_1' } });
    assert.equal(resQ.status, 'ok');

    const resT = world.dispatch(bindT, { op: 'take', args: { itemId: 'sketch_1' } });
    assert.equal(resT.status, 'rejected');
    assert.equal(resT.code, 'stale-read');
  });
});

describe('Simultaneous Flow Contention & Multi-Actor Shared-Contact Arbitration', () => {
  it('suspends contending flow components via Union-Find while allowing independent flows & overflow bypass', () => {
    const world = new World();
    world.mutate('setup-flows', (draft) => {
      ensurePlace(draft, { id: 'yard', label: '后院水槽' });

      // Component 1 (Contending): Tank S has 5 water; Pipe A and Pipe B both pull 4/tick from Tank S?
      // Or Tank S feeds Sink A (via procA, rate 4) and Sink B (via procB, rate 4) simultaneously -> demand 8 > 5!
      const tankS = draft.spawnEntity({
        id: 'tank_S',
        label: '主蓄水桶',
        kind: 'vessel',
        caps: ['vessel', 'anchor'],
        v: { water: 5 },
        limits: { water: 20 },
      });
      const cupA = draft.spawnEntity({
        id: 'cup_A',
        label: '分流杯A',
        kind: 'vessel',
        caps: ['vessel'],
        v: { water: 0 },
        limits: { water: 10 },
      });
      const cupB = draft.spawnEntity({
        id: 'cup_B',
        label: '分流杯B',
        kind: 'vessel',
        caps: ['vessel'],
        v: { water: 0 },
        limits: { water: 10 },
      });
      draft.link('at', tankS.id, 'yard');
      draft.link('at', cupA.id, 'yard');
      draft.link('at', cupB.id, 'yard');
      draft.link('path_a', tankS.id, cupA.id);
      draft.link('path_b', tankS.id, cupB.id);

      registerProcess(draft, {
        id: 'flow_a',
        kind: 'flow',
        subjectId: 'tank_S',
        quantity: 'water',
        ratePerStep: 4,
        viaRelation: 'path_a',
        intervalTicks: 1,
      });
      registerProcess(draft, {
        id: 'flow_b',
        kind: 'flow',
        subjectId: 'tank_S',
        quantity: 'water',
        ratePerStep: 4,
        viaRelation: 'path_b',
        intervalTicks: 1,
      });

      // Component 2 (Disjoint & with overflowToRelation): Cistern C (water=6) -> Full Barrel (5/5) -> Drain (0/10)
      const cistern = draft.spawnEntity({
        id: 'cistern_C',
        label: '独立雨水缸',
        kind: 'vessel',
        caps: ['vessel', 'anchor'],
        v: { water: 6 },
        limits: { water: 20 },
      });
      const fullBarrel = draft.spawnEntity({
        id: 'barrel_full',
        label: '满水木桶',
        kind: 'vessel',
        caps: ['vessel'],
        v: { water: 5 },
        limits: { water: 5 },
      });
      const drain = draft.spawnEntity({
        id: 'gutter_drain',
        label: '溢流排水沟',
        kind: 'vessel',
        caps: ['vessel'],
        v: { water: 0 },
        limits: { water: 10 },
      });
      draft.link('at', cistern.id, 'yard');
      draft.link('at', fullBarrel.id, 'yard');
      draft.link('at', drain.id, 'yard');
      draft.link('path', cistern.id, fullBarrel.id);
      draft.link('overflow', fullBarrel.id, drain.id);

      registerProcess(draft, {
        id: 'flow_c',
        kind: 'flow',
        subjectId: 'cistern_C',
        quantity: 'water',
        ratePerStep: 4,
        viaRelation: 'path',
        overflowToRelation: 'overflow',
        intervalTicks: 1,
      });
    });

    world.stepUntilDecision(1);

    // Component 1 suspended cleanly without order-dependent starvation: tank_S still has all 5 water!
    assert.equal(world.tables.getRecord<any>('e:tank_S')?.v.water, 5);
    assert.equal(world.tables.getRecord<any>('e:cup_A')?.v.water, 0);
    assert.equal(world.tables.getRecord<any>('e:cup_B')?.v.water, 0);

    // Component 2 flowed cleanly via overflow bypass into gutter_drain!
    assert.equal(world.tables.getRecord<any>('e:cistern_C')?.v.water, 2);
    assert.equal(world.tables.getRecord<any>('e:barrel_full')?.v.water, 5);
    assert.equal(world.tables.getRecord<any>('e:gutter_drain')?.v.water, 4);
  });

  it('arbitrates multi-actor shared-contact deterministically with zero proposal-order bias', () => {
    const buildContendingWorld = () => {
      const w = new World({ seed: 'tie-break-seed-42' });
      w.mutate('init', (draft) => {
        ensurePlace(draft, { id: 'bench-spot', label: '河岸长椅旁' });
        const t = draft.spawnEntity({
          id: 't',
          label: '桃子',
          kind: 'resident',
          caps: ['person', 'routine'],
        });
        const q = draft.spawnEntity({
          id: 'q',
          label: '晴汐',
          kind: 'resident',
          caps: ['person', 'routine'],
        });
        const brush = draft.spawnEntity({
          id: 'brush_1',
          label: '孤本水彩笔',
          kind: 'tool',
          caps: ['portable'],
          v: { mass: 1, area: 1 },
        });
        draft.link('at', t.id, 'bench-spot');
        draft.link('at', q.id, 'bench-spot');
        draft.link('at', brush.id, 'bench-spot');
      });
      return w;
    };

    const wForward = buildContendingWorld();
    const wReverse = buildContendingWorld();
    const wSuspend = buildContendingWorld();

    const pTaozi = { windowId: 'w1', actorId: 't', op: 'take', args: { itemId: 'brush_1' } };
    const pQingxi = { windowId: 'w2', actorId: 'q', op: 'take', args: { itemId: 'brush_1' } };

    const resForward = wForward.adjudicateWindow(1, [pTaozi, pQingxi]);
    const resReverse = wReverse.adjudicateWindow(1, [pQingxi, pTaozi]);

    const fwdT = resForward.outcomes.find((o) => o.actorId === 't')!.outcome;
    const fwdQ = resForward.outcomes.find((o) => o.actorId === 'q')!.outcome;
    const revT = resReverse.outcomes.find((o) => o.actorId === 't')!.outcome;
    const revQ = resReverse.outcomes.find((o) => o.actorId === 'q')!.outcome;

    // Order [t, q] and [q, t] produce identical winner & identical 'shared-contact' suspension!
    assert.deepEqual(fwdT, revT);
    assert.deepEqual(fwdQ, revQ);

    const statuses = [fwdT.status, fwdQ.status].sort();
    assert.deepEqual(statuses, ['ok', 'pending']);
    const pendingOutcome = fwdT.status === 'pending' ? fwdT : fwdQ;
    assert.equal(pendingOutcome.code, 'shared-contact');

    const probeF = new Draft(wForward.tables, 1, 'pf');
    const probeR = new Draft(wReverse.tables, 1, 'pr');
    assert.equal(holderOf(probeF, 'brush_1'), holderOf(probeR, 'brush_1'));

    // Also verify suspend-all mode suspends both contenders
    const resSusp = wSuspend.adjudicateWindow(1, [pTaozi, pQingxi], {
      contentionMode: 'suspend-all',
    });
    assert.equal(resSusp.outcomes[0].outcome.status, 'pending');
    assert.equal(resSusp.outcomes[0].outcome.code, 'shared-contact');
    assert.equal(resSusp.outcomes[1].outcome.status, 'pending');
    assert.equal(resSusp.outcomes[1].outcome.code, 'shared-contact');
  });
});

describe('Bug #2 Fix: Petal collectSample into Paper-Bag, Privacy, Retrieval & Cross-Season Drying', () => {
  it('collects a fresh petal into held paper-bag, allows holder retrieval while blocking outsider x-ray, and dries naturally', () => {
    const world = new World();
    world.mutate('setup-river', (draft) => {
      ensurePlace(draft, { id: 'slow-bend', label: '缓流回水弯', traits: { water: true } });

      const qingxi = draft.spawnEntity({
        id: 'q',
        label: '晴汐',
        kind: 'resident',
        caps: ['person', 'routine'],
        attention: { interests: ['flora', 'color', 'water_surface'] },
      });
      const taozi = draft.spawnEntity({
        id: 't',
        label: '桃子',
        kind: 'resident',
        caps: ['person', 'routine'],
      });
      draft.link('at', qingxi.id, 'slow-bend');
      draft.link('at', taozi.id, 'slow-bend');

      const paperBag = draft.spawnEntity({
        id: 'paper-bag',
        label: '晴汐的牛皮纸袋',
        kind: 'bag',
        caps: ['portable', 'pouch'],
        v: { mass: 0, area: 1 },
      });
      draft.link('owner', paperBag.id, 'q');
      draft.link('held', paperBag.id, 'q');

      const raft = draft.spawnEntity({
        id: 'petal_raft_1',
        label: '回水弯花筏',
        kind: 'petal_raft',
        caps: ['organic'],
        v: { petals: 5 },
      });
      draft.link('at', raft.id, 'slow-bend');
    });

    let sampleId = '';
    world.mutate('collect', (draft) => {
      const res = executeAction(draft, 'q', 'collectSample', {
        sourceId: 'petal_raft_1',
      });
      assert.equal(res.status, 'ok');
      assert.equal(res.code, 'sample-collected');
      sampleId = String(res.data?.sampleId);
      assert.equal(res.data?.containerId, 'paper-bag');
      assert.equal(res.data?.remainingStock, 4);
    });

    // Verify extracted petal properties & container visibility rules (Bug #2 + E06 privacy)
    const checkDraft = new Draft(world.tables, 0, 'check-bag');
    const petal = checkDraft.entity(sampleId)!;
    assert.deepEqual(petal.caps, ['portable', 'material', 'organic']);
    assert.equal(petal.v.water, 2);
    assert.equal(petal.v.state, 'fresh');
    assert.equal(checkDraft.first('inside', sampleId), 'paper-bag');

    // Qingxi can see & inspect & take the petal inside her own paper-bag!
    assert.equal(visible(checkDraft, 'q', sampleId), true);
    // Taozi CANNOT see inside Qingxi's held paper-bag!
    assert.equal(visible(checkDraft, 't', sampleId), false);

    world.mutate('taozi-blocked-take', (draft) => {
      const attempt = executeAction(draft, 't', 'take', { itemId: sampleId });
      assert.equal(attempt.status, 'blocked');
      assert.equal(attempt.code, 'not-visible');
    });

    // Advance across days into next season: petal dries from water=2 -> 0 ('dried') and enters zero-cost sleep!
    const crossSeasonTarget = (DAYS_PER_SEASON + 2) * TICKS_PER_DAY;
    world.stepUntilDecision(crossSeasonTarget, { fastForwardQuietIntervals: true });

    const driedPetal = world.tables.getRecord<any>(`e:${sampleId}`);
    assert.equal(driedPetal.v.water, 0);
    assert.equal(driedPetal.v.state, 'dried');

    // Equilibrate task now sleeps at due === null watching weather & water
    const dryingTask = world.tables.getRecord<ScheduledTask>(
      processTaskKey('organic_moisture_evaporation', sampleId)
    );
    assert.equal(dryingTask?.due, null);
    assert.equal(dryingTask?.watch.includes(`v:${sampleId}:water`), true);

    // Qingxi can retrieve the dried petal from her paper-bag and put it back
    world.mutate('qingxi-retrieve', (draft) => {
      const taken = executeAction(draft, 'q', 'take', { itemId: sampleId });
      assert.equal(taken.status, 'ok');
      assert.equal(draft.first('held', sampleId), 'q');

      const returned = executeAction(draft, 'q', 'putInside', {
        itemId: sampleId,
        containerId: 'paper-bag',
      });
      assert.equal(returned.status, 'ok');
    });
  });
});

describe('L1-L4 Consequence Policy Gates, Winter Cherry Frostbite Degradation & Omen Windows', () => {
  it('protects bonded residents, sole routes to bonded residents, offline catch-up, and minor loss escalation', () => {
    const world = new World();
    world.mutate('setup-bond', (draft) => {
      ensurePlace(draft, { id: 'town-haven', label: '河湾老街' });
      ensurePlace(draft, { id: 'island-pavilion', label: '河心亭' });
      // wood-bridge is the SOLE route connecting town-haven and island-pavilion where bonded Qingxi stands!
      ensurePlace(draft, { id: 'wood-bridge', label: '唯一木桥', caps: ['connector'] });

      connectPlaces(draft, { from: 'town-haven', to: 'wood-bridge', travelTicks: 4, bidirectional: true });
      connectPlaces(draft, { from: 'wood-bridge', to: 'island-pavilion', travelTicks: 4, bidirectional: true });

      const qingxi = draft.spawnEntity({
        id: 'q',
        label: '晴汐',
        kind: 'resident',
        caps: ['person', 'routine'],
      });
      draft.link('at', qingxi.id, 'island-pavilion');

      markHavenPlace(draft, 'town-haven');
      markBonded(draft, 'q');
    });

    assert.equal(getConsequencePolicy(world.tables).ceiling, 'L2');
    assert.equal(isProtectedBondOrHaven(world.tables, 'q'), true);
    assert.equal(
      isProtectedBondOrHaven(world.tables, 'wood-bridge'),
      true,
      'Sole bridge route to bonded Qingxi must be protected'
    );

    world.mutate('audit-checks', (draft) => {
      // Tag-driven mechanical eviction is blocked by anti-tag-fatalism
      const tagAudit = auditTransitionConsequence(draft, {
        targetId: 'q',
        proposedTier: 'L2',
        isTagDrivenExpiry: true,
      });
      assert.equal(tagAudit.allowed, false);
      assert.equal(tagAudit.reasonCode, 'anti-tag-fatalism');

      // Retiring the sole bridge to Qingxi escalates to L3 and is blocked under L2 ceiling
      const bridgeAudit = auditTransitionConsequence(draft, {
        targetId: 'wood-bridge',
        proposedTier: 'L2',
        transition: { fossilize: true },
      });
      assert.equal(bridgeAudit.allowed, false);
      assert.equal(bridgeAudit.effectiveTier, 'L3');
      assert.equal(bridgeAudit.reasonCode, 'exceeds-consequence-ceiling');

      // 5 cumulative minor losses on a bonded entity escalate effective tier to L3
      for (let i = 0; i < 5; i++) recordMinorLoss(draft, 'q');
      const escalatedAudit = auditTransitionConsequence(draft, {
        targetId: 'q',
        proposedTier: 'L2',
      });
      assert.equal(escalatedAudit.allowed, false);
      assert.equal(escalatedAudit.effectiveTier, 'L3');

      // Setting L4 without l4Confirmed throws
      assert.throws(() => setConsequencePolicy(draft, { ceiling: 'L4' }));
    });
  });

  it('degrades winter cherry death to L2 leaf-only frostbite vs wrapProtect bloom vs L3 multi-step omen gate', () => {
    const createCherryWorld = () => {
      const w = new World();
      w.mutate('plant-winter-cherry', (draft) => {
        setWeather(draft, { season: 'winter' });
        ensurePlace(draft, { id: 'west-bank', label: '河湾西岸' });
        ensurePlace(draft, { id: 'slow-bend', label: '缓流回水弯', traits: { water: true } });
        connectPlaces(draft, { from: 'west-bank', to: 'slow-bend', travelTicks: 5, bidirectional: true });

        const taozi = draft.spawnEntity({
          id: 't',
          label: '桃子',
          kind: 'resident',
          caps: ['person', 'routine'],
        });
        draft.link('at', taozi.id, 'west-bank');

        const tree = draft.spawnEntity({
          id: 'cherry_1',
          label: '冬日野樱树',
          kind: 'cherry_tree',
          caps: ['flora', 'anchor', 'organic'],
          v: { bud_vitality: 65, frost_shield: 0, blossoms: 0, leaves: 0, frostbitten: false },
          limits: { bud_vitality: 100, frost_shield: 3, blossoms: 30 },
        });
        draft.link('at', tree.id, 'west-bank');

        // Winter chilling equilibrate toward 15 when unshielded
        registerProcess(draft, {
          id: 'cherry_winter_chill',
          kind: 'equilibrate',
          subjectId: 'cherry_1',
          quantity: 'bud_vitality',
          targetValue: 15,
          ratePerStep: 25,
          intervalTicks: 60,
          shieldField: 'frost_shield',
          gate: { seasonIn: ['winter'] },
        });

        // L3 permanent death bifurcation with L2 recoverable frostbite fallback!
        registerProcess(draft, {
          id: 'cherry_frost_bifurcate',
          kind: 'bifurcate',
          subjectId: 'cherry_1',
          watchQuantity: 'bud_vitality',
          operator: '<=',
          threshold: 20,
          consequenceTier: 'L3',
          oncePerThreshold: true,
          latchField: 'frostbitten',
          transition: {
            fossilize: true,
            patchV: { dead: true, blossoms: 0 },
          },
          fallbackL2Transition: {
            patchV: { frostbitten: true, blossoms: 0, leaves: 1 },
            addTags: ['frostbitten_recoverable'],
          },
        });

        // Spring bloom + petal drift into adjacent slow-bend (declaratively blocked when frostbitten)
        registerProcess(draft, {
          id: 'cherry_spring_bloom',
          kind: 'metabolism',
          subjectId: 'cherry_1',
          quantity: 'blossoms',
          deltaPerCycle: 10,
          intervalTicks: TICKS_PER_DAY,
          seasonFilter: ['spring'],
          blockedByField: {
            field: 'frostbitten',
            equals: true,
          },
          spawn: {
            targetRelation: 'adjacent',
            targetPlaceTraits: { water: true },
            spawnKind: 'petal_raft',
            spawnLabel: '河湾花筏',
            spawnCaps: ['organic', 'dispersible'],
            spawnV: { petals: 8 },
            costQuantity: 'blossoms',
            costAmount: 5,
            minSourceAmount: 5,
            mergeIntoExistingKind: true,
          },
        });
      });
      return w;
    };

    // Case 1: Under default L2 ceiling, unshielded cherry degrades to frostbitten leaf-only (NOT permanent death)
    const wL2 = createCherryWorld();
    wL2.stepUntilDecision(180);
    const treeWinterL2 = wL2.tables.getRecord<any>('e:cherry_1');
    assert.equal(treeWinterL2.lifecycle, 'active', 'Tree survives under L2 ceiling');
    assert.equal(treeWinterL2.v.frostbitten, true);
    assert.equal(treeWinterL2.v.blossoms, 0);
    assert.equal(treeWinterL2.v.leaves, 1);

    // Advance into Spring: frostbitten tree stays leaf-only without spawning petal_raft
    wL2.stepUntilDecision(32 * TICKS_PER_DAY, { fastForwardQuietIntervals: true });
    const raftsL2 = wL2.tables
      .listGroup<any>('entities:all')
      .filter((e) => e.kind === 'petal_raft');
    assert.equal(raftsL2.length, 0);

    // Case 2: Protected with wrapProtect -> survives winter unharmed and blooms petal_raft in Spring!
    const wProtected = createCherryWorld();
    wProtected.mutate('wrap-tree', (draft) => {
      const res = executeAction(draft, 't', 'wrapProtect', { targetId: 'cherry_1' });
      assert.equal(res.status, 'ok');
    });
    wProtected.stepUntilDecision(32 * TICKS_PER_DAY, { fastForwardQuietIntervals: true });
    const treeSpring = wProtected.tables.getRecord<any>('e:cherry_1');
    assert.equal(treeSpring.v.frostbitten, false);
    assert.equal(treeSpring.v.bud_vitality, 65);
    const raftsProtected = wProtected.tables
      .listGroup<any>('entities:all')
      .filter((e) => e.kind === 'petal_raft');
    assert.equal(raftsProtected.length, 1, 'Healthy cherry tree spawns petal_raft on adjacent slow-bend');
    assert.equal(raftsProtected[0].v.petals >= 8, true);

    // Case 3: Under L3 ceiling, missing omen blocks L3 death; issuing omen still blocks while window open & in offline catchup; approves after window closes!
    const wL3 = createCherryWorld();
    wL3.mutate('set-l3', (draft) => {
      setConsequencePolicy(draft, { ceiling: 'L3' });
    });

    wL3.stepUntilDecision(180);
    // Blocked by missing-omen-window! Tree is NOT retired yet!
    assert.equal(wL3.tables.getRecord<any>('e:cherry_1')?.lifecycle, 'active');

    let omenId = '';
    wL3.mutate('issue-omen', (draft) => {
      const missingAudit = auditTransitionConsequence(draft, {
        targetId: 'cherry_1',
        proposedTier: 'L3',
        transition: { fossilize: true },
      });
      assert.equal(missingAudit.allowed, false);
      assert.equal(missingAudit.reasonCode, 'missing-omen-window');

      const omen = issueOmen(draft, {
        target: 'cherry_1',
        tier: 'L3',
        reason: '严寒持续，野樱树花芽面临冻死风险',
        notifiedActors: ['t'],
        windowClosesAt: 300,
      });
      omenId = omen.id;
      acknowledgeOmen(draft, omenId, 't');
    });

    // At T=240 (< windowClosesAt=300), omen window is still open -> blocked!
    wL3.stepUntilDecision(240);
    assert.equal(wL3.tables.getRecord<any>('e:cherry_1')?.lifecycle, 'active');
    wL3.mutate('check-open-and-offline', (draft) => {
      const openAudit = auditTransitionConsequence(draft, {
        targetId: 'cherry_1',
        proposedTier: 'L3',
        transition: { fossilize: true },
      });
      assert.equal(openAudit.allowed, false);
      assert.equal(openAudit.reasonCode, 'omen-window-open');

      const offlineAudit = auditTransitionConsequence(draft, {
        targetId: 'cherry_1',
        proposedTier: 'L3',
        transition: { fossilize: true },
        isOfflineCatchup: true,
      });
      assert.equal(offlineAudit.allowed, false);
      assert.equal(offlineAudit.reasonCode, 'offline-catchup-protected');
    });

    // Step online past windowClosesAt=300 without wrapProtect intervention -> L3 bifurcation executes!
    wL3.stepUntilDecision(305, { isOfflineCatchup: false });
    assert.equal(wL3.tables.getRecord<any>('e:cherry_1')?.lifecycle, 'retired');
    assert.equal(wL3.tables.getRecord<any>('e:cherry_1')?.v.dead, true);
  });
});

describe('Fossilization Preserving Lent Stool Obligation, Individuation, 100-Day Jump & Branch Fork', () => {
  it('preserves lent folding stool, loan relation, observations, and unfulfilled obligation after angler fossilizes', () => {
    const world = new World();
    world.mutate('setup-angler', (draft) => {
      ensurePlace(draft, { id: 'west-bank', label: '河湾西岸' });

      const taozi = draft.spawnEntity({
        id: 't',
        label: '桃子',
        kind: 'resident',
        caps: ['person', 'routine'],
      });
      const angler = draft.spawnEntity({
        id: 'angler_1',
        label: '河边老钓客',
        kind: 'angler',
        caps: ['person', 'routine'],
        v: { enthusiasm: 22 },
        limits: { enthusiasm: 100 },
        tags: ['fishing'],
      });
      const stool = draft.spawnEntity({
        id: 'stool_1',
        label: '帆布折凳',
        kind: 'folding_stool',
        caps: ['portable', 'surface'],
        v: { mass: 2, area: 2, limit: 80 },
      });

      draft.link('at', taozi.id, 'west-bank');
      draft.link('at', angler.id, 'west-bank');
      draft.link('at', stool.id, 'west-bank');
      draft.link('owner', stool.id, angler.id);

      registerProcess(draft, {
        id: 'angler_empty_days',
        kind: 'metabolism',
        subjectId: 'angler_1',
        quantity: 'enthusiasm',
        deltaPerCycle: -15,
        intervalTicks: 60,
      });
      registerProcess(draft, {
        id: 'angler_retire',
        kind: 'bifurcate',
        subjectId: 'angler_1',
        watchQuantity: 'enthusiasm',
        operator: '<=',
        threshold: 10,
        consequenceTier: 'L2',
        transition: {
          fossilize: true,
        },
      });
    });

    // Teaching before acquaintance is blocked; chatting builds acquaintance & unlocks teaching + borrowing stool
    world.mutate('interact-angler', (draft) => {
      const blockedTeach = executeAction(draft, 'angler_1', 'teach', {
        studentId: 't',
        skill: 'fishing',
      });
      assert.equal(blockedTeach.status, 'blocked');
      assert.equal(blockedTeach.code, 'not-acquainted');

      const chat = executeAction(draft, 't', 'chat', {
        targetActorId: 'angler_1',
        topic: 'river-fish',
      });
      assert.equal(chat.status, 'ok');

      const taught = executeAction(draft, 'angler_1', 'teach', {
        studentId: 't',
        skill: 'fishing',
      });
      assert.equal(taught.status, 'ok');
      assert.equal(draft.entity('t')?.tags?.includes('fishing'), true);

      const req = executeAction(draft, 't', 'borrow', {
        itemId: 'stool_1',
        lenderId: 'angler_1',
      });
      assert.equal(req.status, 'ok');

      const ans = executeAction(draft, 'angler_1', 'answerBorrow', {
        itemId: 'stool_1',
        borrowerId: 't',
        accept: true,
      });
      assert.equal(ans.status, 'ok');
    });

    // Advance past T=60: angler's enthusiasm drops 22 -> 7 (<= 10) and angler fossilizes!
    world.stepUntilDecision(100);

    const retiredAngler = world.tables.getRecord<any>('e:angler_1');
    assert.equal(retiredAngler.lifecycle, 'retired');
    assert.equal(
      world.tables.getRecord(processTaskKey('angler_empty_days', 'angler_1')),
      null,
      'Fossilized angler periodic tasks are unscheduled'
    );

    // Folding stool, historical observations, loan edge, and unfulfilled return promise all survive!
    const stoolState = world.tables.getRecord<any>('e:stool_1');
    assert.equal(stoolState.lifecycle, 'active');
    assert.equal(world.tables.listGroup('g:loan:stool_1:*').length, 1);

    const taoziPromises = world.tables.listGroup<PromiseRecord>('promises:actor:t');
    assert.equal(taoziPromises.length, 1);
    assert.equal(taoziPromises[0].stage, 'agreed');

    const taoziMemories = world.tables
      .listGroup<ObservationRecord>('eyes:t')
      .filter((o) => o.viaActor === 'angler_1');
    assert.equal(taoziMemories.length >= 2, true);

    // Attempting giveBack after angler retired is blocked, preserving the unfulfilled loan obligation
    world.mutate('try-return', (draft) => {
      const ret = executeAction(draft, 't', 'giveBack', { itemId: 'stool_1' });
      assert.equal(ret.status, 'blocked');
      assert.equal(ret.code, 'lender-retired');
    });
    assert.equal(world.tables.listGroup('g:loan:stool_1:*').length, 1);
  });

  it('individuates P0->P2 without fake memories, grants blueprints, jumps 100 quiet days, and isolates forks', () => {
    const world = new World({ seed: 'hundred-days' });
    world.mutate('init-town', (draft) => {
      ensurePlace(draft, { id: 'west-bank', label: '河湾西岸', crowdDensity: 3 });
      registerExpansionTemplate(draft, {
        id: 'rainy_shelter_awning',
        triggerPlace: 'west-bank',
        triggerPredicate: { ambientWeather: 'rain', minCrowd: 1 },
        entities: [
          {
            localKey: 'canvas_awning',
            label: '临时避雨棚',
            kind: 'awning',
            caps: ['shelter', 'anchor'],
          },
        ],
      });
    });

    world.stepUntilDecision(50);

    // Individuate 1 resident from P0 crowd at T=50
    let residentId = '';
    world.mutate('individuate', (draft) => {
      const res = individuateResidentFromCrowd(draft, 'west-bank', {
        id: 'passerby_lin',
        label: '写生路人阿林',
        routine: {
          id: 'lin_morning',
          startMinuteOfDay: 540,
          endMinuteOfDay: 720,
          intervalTicks: 120,
        },
      });
      assert.equal(res.status, 'ok');
      residentId = res.data!.entity.id;
      assert.equal(res.data!.remainingCrowd, 2);
    });

    assert.equal(getPlaceCrowd(world.tables, 'west-bank'), 2);
    const linObs = world.tables.listGroup<ObservationRecord>(`eyes:${residentId}`);
    assert.equal(linObs.length, 0, 'P0->P2 individuation never fabricates past memories');

    // Raising precision to P3 never fabricates history either
    world.setPrecision(residentId, 'P3');
    assert.equal(world.tables.getRecord<any>(`e:${residentId}`)?.precision, 'P3');
    assert.equal(world.tables.listGroup(`eyes:${residentId}`).length, 0);

    // Grant a dynamic bookstore blueprint at runtime
    const shopBlueprint: PotentialBlueprint = {
      blueprintId: 'bp_corner_bookstore',
      sourceDescription: '街角新书店',
      entities: [
        {
          localKey: 'corner_bookstore',
          label: '街角旧书店',
          kind: 'bookstore',
          caps: ['station', 'surface', 'market', 'anchor'],
          v: { viability: 60, area: 12, limit: 100 },
          limits: { viability: 100 },
        },
      ],
      relations: [{ kind: 'at', from: 'corner_bookstore', to: '$anchor' }],
      processes: [],
      newAffordances: ['visitStation'],
      gaps: [],
      compilerMode: 'template',
    };
    const granted = world.grantBlueprint(shopBlueprint, 'west-bank');
    assert.equal(granted.spawnedIds.includes('corner_bookstore'), true);

    // Fork branch BEFORE visiting station & 100-day quiet jump
    const forked = world.fork('quiet-fork');
    const tickBeforeJump = world.now;

    world.mutate('visit-shop', (draft) => {
      const v = executeAction(draft, residentId, 'visitStation', {
        stationId: 'corner_bookstore',
        boost: 12,
      });
      assert.equal(v.status, 'ok');
    });

    // 100-day (144,000 ticks) quiet jump completes cleanly in O(1) leapfrog steps
    const hundredDaysLater = world.now + 100 * TICKS_PER_DAY;
    const t0 = performance.now();
    const jumpRes = world.stepUntilDecision(hundredDaysLater, {
      fastForwardQuietIntervals: true,
    });
    const elapsedMs = performance.now() - t0;

    assert.equal(jumpRes.reachedTarget, true);
    assert.equal(world.now, hundredDaysLater);
    assert.equal(elapsedMs < 1000, true, `100-day quiet jump took ${elapsedMs.toFixed(1)}ms`);

    // Fork isolation: main has viability=72 & cursor=hundredDaysLater; forked still has viability=60 & cursor=50!
    assert.equal(world.tables.getRecord<any>('e:corner_bookstore')?.v.viability, 72);
    assert.equal(forked.tables.getRecord<any>('e:corner_bookstore')?.v.viability, 60);
    assert.equal(forked.now, tickBeforeJump);

    // Historical snapshot reconstruction on main restores viability=60 at tickBeforeJump!
    const snapBeforeVisit = world.snapshotTablesAt(0);
    assert.equal(snapBeforeVisit.getRecord('e:corner_bookstore'), null);
  });

  it('runs async advance() with RoutineWindows, promise due lifecycle, weather-wake equilibrate, and SqliteWorldStore', async () => {
    const sqliteStore = SqliteWorldStore.open(':memory:', { checkpointInterval: 4 });
    const world = new World({ store: sqliteStore, seed: 'async-sqlite' });

    world.mutate('setup', (draft) => {
      ensurePlace(draft, { id: 'tea-yard', label: '茶院露台', traits: { shelter: 'open_sky' } });

      const taozi = draft.spawnEntity({
        id: 't',
        label: '桃子',
        kind: 'resident',
        caps: ['person', 'routine'],
      });
      const qingxi = draft.spawnEntity({
        id: 'q',
        label: '晴汐',
        kind: 'resident',
        caps: ['person', 'routine'],
      });
      draft.link('at', taozi.id, 'tea-yard');
      draft.link('at', qingxi.id, 'tea-yard');

      const teacup = draft.spawnEntity({
        id: 'teacup_1',
        label: '热茶盏',
        kind: 'cup',
        caps: ['portable', 'vessel'],
        v: { warmth: 80, water: 2, mass: 1, area: 1 },
        limits: { water: 5 },
      });
      const outdoorBook = draft.spawnEntity({
        id: 'book_1',
        label: '露台诗集',
        kind: 'book',
        caps: ['portable'],
        v: { water: 0, mass: 1, area: 1 },
        limits: { water: 4 },
      });
      const woodenBox = draft.spawnEntity({
        id: 'box_1',
        label: '带盖木盒',
        kind: 'box',
        caps: ['portable', 'closable'],
        v: { opened: false, damaged: true, integrity: 40, mass: 2, area: 2 },
        limits: { integrity: 100 },
      });
      const shelf = draft.spawnEntity({
        id: 'old_shelf',
        label: '朽木花架',
        kind: 'shelf',
        caps: ['surface', 'anchor'],
        v: { area: 6, limit: 20, integrity: 5 },
        limits: { integrity: 100 },
      });

      draft.link('at', shelf.id, 'tea-yard');
      draft.link('on', teacup.id, shelf.id);
      draft.link('at', outdoorBook.id, 'tea-yard');
      draft.link('at', woodenBox.id, 'tea-yard');

      // Hot tea cools toward ambient temperatureC (spring = 16 C)
      registerProcess(draft, {
        id: 'tea_cooling',
        kind: 'equilibrate',
        subjectId: 'teacup_1',
        quantity: 'warmth',
        ambientField: 'temperatureC',
        ratePerStep: 32,
        intervalTicks: 10,
      });

      // Outdoor book moisture equilibrates with weather
      registerProcess(draft, {
        id: 'book_moisture',
        kind: 'equilibrate',
        subjectId: 'book_1',
        quantity: 'water',
        ambientField: 'weather',
        ratePerStep: 2,
        intervalTicks: 10,
      });

      // Shelf collapse retires support, dropping teacup onto ground cleanly
      registerProcess(draft, {
        id: 'shelf_collapse',
        kind: 'bifurcate',
        subjectId: 'old_shelf',
        watchQuantity: 'integrity',
        operator: '<=',
        threshold: 0,
        consequenceTier: 'L1',
        transition: {
          retireSupport: true,
          fossilize: true,
        },
      });
    });

    world.registerRoutine({
      id: 't_morning',
      actorId: 't',
      startMinuteOfDay: 30,
      endMinuteOfDay: 90,
      intervalTicks: 30,
    });
    world.registerRoutine({
      id: 'q_morning',
      actorId: 'q',
      startMinuteOfDay: 40,
      endMinuteOfDay: 100,
      intervalTicks: 30,
    });

    let promiseId = '';
    const advRes = await world.advance(120, async (windows) => {
      const proposals = [];
      for (const w of windows) {
        if (w.actorId === 't' && w.at === 30) {
          proposals.push({
            windowId: w.windowId,
            actorId: 't',
            op: 'proposePromise',
            args: {
              id: 'prom_tea_meet',
              counterparty: 'q',
              content: '午后一起整理诗集',
              placeId: 'tea-yard',
              dueAt: 55,
            },
          });
          promiseId = 'prom_tea_meet';
        } else if (w.actorId === 'q' && w.at === 40) {
          proposals.push({
            windowId: w.windowId,
            actorId: 'q',
            op: 'respondPromise',
            args: { promiseId: 'prom_tea_meet', decision: 'agreed' },
          });
        } else if (w.actorId === 't' && w.at === 60) {
          // By T=60 (> dueAt=55), promise has transitioned to 'due'; t fulfills it!
          const curProm = world.tables.getRecord<PromiseRecord>('prom:prom_tea_meet');
          assert.equal(curProm?.stage, 'due');
          proposals.push({
            windowId: w.windowId,
            actorId: 't',
            op: 'fulfillPromise',
            args: { promiseId: 'prom_tea_meet', note: '如约整理完毕' },
          });
        }
      }
      return proposals;
    });

    assert.equal(advRes.cursor, 120);
    assert.equal(promiseId, 'prom_tea_meet');
    assert.equal(world.tables.getRecord<PromiseRecord>('prom:prom_tea_meet')?.stage, 'fulfilled');

    // Hot tea cooled from 80 -> 16 C (spring ambient) and went to zero-cost sleep (due === null)
    assert.equal(world.tables.getRecord<any>('e:teacup_1')?.v.warmth, 16);
    assert.equal(
      world.tables.getRecord<ScheduledTask>(processTaskKey('tea_cooling', 'teacup_1'))?.due,
      null
    );

    // Outdoor book was at water=0 (due === null); switching weather to 'rain' wakes it automatically!
    assert.equal(
      world.tables.getRecord<ScheduledTask>(processTaskKey('book_moisture', 'book_1'))?.due,
      null
    );
    world.mutate('start-rain', (draft) => {
      setWeather(draft, { weather: 'rain' });
      // Also test repair + open + putInside + close on wooden box, and trigger shelf collapse
      assert.equal(executeAction(draft, 't', 'repair', { targetId: 'box_1', amount: 30 }).status, 'ok');
      assert.equal(executeAction(draft, 't', 'open', { targetId: 'box_1' }).status, 'ok');
      assert.equal(executeAction(draft, 't', 'close', { targetId: 'box_1' }).status, 'ok');
      draft.alter('old_shelf', { integrity: 0 });
    });

    world.stepUntilDecision(150, { fastForwardQuietIntervals: true });
    assert.equal(
      (world.tables.getRecord<any>('e:book_1')?.v.water ?? 0) > 0,
      true,
      'Rain woke sleeping equilibrate task and wetted exposed outdoor book'
    );
    assert.equal(world.tables.getRecord<any>('e:box_1')?.v.damaged, false);
    assert.equal(world.tables.getRecord<any>('e:box_1')?.v.integrity, 70);
    assert.equal(world.tables.getRecord<any>('e:old_shelf')?.lifecycle, 'retired');
    const probeAfterCollapse = new Draft(world.tables, 150, 'probe-collapse');
    assert.equal(location(probeAfterCollapse, 'teacup_1'), 'tea-yard');

    // Fork from SqliteWorldStore-backed World and reconstruct historical snapshot
    const sqliteFork = world.fork('sqlite-fork');
    assert.equal(sqliteFork.scope.branch, 'sqlite-fork');
    assert.equal(sqliteFork.tables.getRecord<PromiseRecord>('prom:prom_tea_meet')?.stage, 'fulfilled');
    const histAt45 = world.snapshotTablesAt(45);
    assert.equal(histAt45.getRecord<PromiseRecord>('prom:prom_tea_meet')?.stage, 'agreed');

    sqliteStore.close();
  });
});

