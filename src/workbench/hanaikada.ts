import type {
  AmbientField,
  EntityId,
  EntityState,
  Tick,
  WorldPersistenceAdapter,
  WorldScope,
} from '../types.ts';
import {
  Draft,
  InMemoryCheckpointStore,
  location,
  Tables,
} from '../kernel/index.ts';
import {
  connectPlaces,
  getAmbientField,
  getConsequencePolicy,
  QuantityRegistry,
  registerProcess,
  setConsequencePolicy,
  setWeather,
  TICKS_PER_DAY,
} from '../registry/index.ts';
import { World } from '../simulation/index.ts';
import { LcaHostBridge, WallClockMapper } from '../bridges/index.ts';
import { executeAction } from '../simulation/actions.ts';

export interface HanaikadaWorldOptions {
  /** Override flow rate at `slow-bend`: `<= 3` forms a raft (H01/H03/H04/H05); `> 3` stays rapid (H02). */
  rapidCurrent?: boolean;
  /** Override ferry route: `true` keeps the boat out of `slow-bend` so Taozi can see the intact raft (H03). */
  ferryRerouted?: boolean;
  /** Initial petal stock on `west-sakura`. Set `0` to exercise empty-scoop refusal (H06). */
  initialTreePetals?: number;
  /** World book identifier (defaults to `river-bend-hanaikada`). */
  worldId?: string;
  /** Branch identifier (defaults to `main`). */
  branchId?: string;
  /** Optional persistence adapter (e.g. LCA's `BetterSqliteWorldAdapter`). */
  store?: WorldPersistenceAdapter;
  /** Optional seed string. */
  seed?: string | number;
  /** Initial tick (defaults to Day 13, 13:00 = 12 * 1440 + 780). */
  initialAt?: Tick;
}

export interface HanaikadaWorldHandle {
  scope: WorldScope;
  tables: Tables;
  store: WorldPersistenceAdapter;
  world: World;
  bridge: LcaHostBridge;
  clockMapper: WallClockMapper;
  ambient: AmbientField;
  /** Run one declarative ferry wake passage across `slow-bend` at current world tick (honors `rerouted` blocker). */
  runFerryPassage: () => {
    passed: boolean;
    reason: string;
    movedPetals: number;
    raftFormedAfter: boolean;
    downstreamScattered: number;
  };
  /** Scoop one petal into Qingxi's opaque `paper-bag` via generic `collectSample`. */
  scoopPetalIntoBag: (actorId: EntityId) => {
    ok: boolean;
    code: string;
    petalId?: EntityId;
  };
}

export const HANAIKADA_DAY13_1300 = 12 * TICKS_PER_DAY + 13 * 60; // 18060

/**
 * Builds the canonical River-Bend Spring world using L1 declarative `ProcessSpec`
 * (`flow`, `bifurcate`, `metabolism`) and generic verbs (`collectSample`, `putInside`, `disperse`).
 * Zero scripted timestamp branches: H01/H02/H03/H04/H05/H06/H08/H10/H13 emerge directly
 * from substrate physics, entity capabilities, and observer-scoped epistemic rules.
 */
export function createRiverBendHanaikadaWorld(
  options: HanaikadaWorldOptions = {}
): HanaikadaWorldHandle {
  const initialAt = options.initialAt ?? HANAIKADA_DAY13_1300;
  const worldId = options.worldId ?? 'river-bend-hanaikada';
  const branchId = options.branchId ?? 'main';
  const seed = options.seed ?? 'river-bend-hanaikada';
  const rapid = Boolean(options.rapidCurrent);
  const rerouted = Boolean(options.ferryRerouted);
  const treePetals = options.initialTreePetals ?? 24;

  const quantityRegistry = new QuantityRegistry();
  // `petals` and `water` are pre-registered in STANDARD_QUANTITIES.
  // Harvested organic petals automatically attach kernel `organic_moisture_evaporation`
  // (`equilibrate`, `water: 2 -> 0`, `transitionOnZero: { state: 'dried' }`).

  const tables = new Tables();
  const d = new Draft(tables, initialAt, 'genesis-hanaikada');

  // 1. Places
  d.spawnEntity({
    id: 'west-bank',
    label: '河湾西岸',
    kind: 'place',
    caps: ['place', 'anchor', 'surface'],
    precision: 'P3',
    v: { waterSurface: '细碎反光', stateRevision: 1 },
    profile: { referencePlane: 'river_datum_0', heightAbovePlaneCm: 120, orientation: 'west' },
  });

  d.spawnEntity({
    id: 'slow-bend',
    label: '缓流回水弯',
    kind: 'place',
    caps: ['place', 'anchor', 'liquid', 'catcher', 'dispersible'],
    precision: 'P3',
    v: {
      water: true,
      waterSurface: rapid ? '急流直泄' : '回水缓旋',
      petals: 0,
      flowRate: rapid ? 6 : 2,
      raftFormed: false,
      dispersed: false,
      stateRevision: 1,
    },
    limits: { petals: 200 },
    meta: { sampleQuantity: 'petals', stockField: 'petals', aspect: 'petal_raft' },
    profile: { referencePlane: 'river_datum_0', heightAbovePlaneCm: 0, orientation: 'west' },
  });

  d.spawnEntity({
    id: 'wood-bridge',
    label: '下游木桥',
    kind: 'place',
    caps: ['place', 'anchor', 'surface', 'connector'],
    precision: 'P3',
    v: {
      railingHeightCm: 105,
      bridgeDeck: '干燥木板',
      petals: 0,
      scatteredPetals: 0,
      stateRevision: 1,
    },
    limits: { petals: 200 },
    profile: { referencePlane: 'river_datum_0', heightAbovePlaneCm: 180, orientation: 'south' },
  });

  d.spawnEntity({
    id: 'art-shop',
    label: '街角画材铺',
    kind: 'place',
    caps: ['place', 'anchor', 'surface', 'market', 'shelter'],
    precision: 'P3',
    v: { open: true, stock: 12, stateRevision: 1 },
    profile: { referencePlane: 'street_datum_0', heightAbovePlaneCm: 0, orientation: 'east' },
  });

  d.spawnEntity({
    id: 'tea-room',
    label: '临河茶室',
    kind: 'place',
    caps: ['place', 'anchor', 'surface', 'shelter'],
    precision: 'P3',
    v: { open: true, teaWarmthC: 68, stateRevision: 1 },
    profile: { referencePlane: 'street_datum_0', heightAbovePlaneCm: 30, orientation: 'north' },
  });

  // Walk routes
  const walkPairs: Array<[EntityId, EntityId, number]> = [
    ['west-bank', 'slow-bend', 2],
    ['slow-bend', 'wood-bridge', 4],
    ['west-bank', 'wood-bridge', 5],
    ['west-bank', 'art-shop', 6],
    ['art-shop', 'tea-room', 4],
    ['wood-bridge', 'tea-room', 5],
  ];
  for (const [a, b, travelTicks] of walkPairs) {
    connectPlaces(d, { from: a, to: b, travelTicks, bidirectional: true, mode: 'walk' });
  }

  // Water flow topology: west-sakura -> slow-bend -> wood-bridge (declarative `path`)
  d.spawnEntity({
    id: 'west-sakura',
    label: '西岸春樱',
    kind: 'sakura_tree',
    caps: ['flora', 'organic', 'anchor'],
    precision: 'P3',
    v: { petals: treePetals, stateRevision: 1 },
    limits: { petals: 100 },
  });
  d.link('at', 'west-sakura', 'west-bank');
  d.link('path', 'west-sakura', 'slow-bend');
  d.link('path', 'slow-bend', 'wood-bridge');

  // Substrate weather & L2 consequence policy
  setWeather(d, {
    startSeason: 'spring',
    season: 'spring',
    weather: 'breeze',
    temperatureC: 16,
    humidity: 58,
    windLevel: 2,
  });
  setConsequencePolicy(d, {
    ceiling: 'L2',
    bondedEntities: ['taozi', 'qingxi'],
    havenPlaces: ['tea-room', 'art-shop'],
    offlineCatchupSafe: true,
    l4Confirmed: false,
  });

  // 2. Canonical human-readable character IDs (`taozi`, `qingxi`, `shopkeeper`, `linwan`)
  d.spawnEntity({
    id: 'taozi',
    label: '桃子',
    kind: 'resident',
    caps: ['person'],
    precision: 'P3',
    tags: ['bonded'],
    v: { mood: '轻快', activity: '临窗温茶', stateRevision: 1 },
    profile: {
      standingHeightCm: 161,
      heightBasis: 'character-profile',
      dominantHand: 'right',
      reachCm: 196,
      referencePlane: 'floor_0',
    },
    attention: { interests: ['companion', 'schedule', 'bridge_view', 'tea'] },
  });

  d.spawnEntity({
    id: 'qingxi',
    label: '晴汐',
    kind: 'resident',
    caps: ['person'],
    precision: 'P3',
    tags: ['bonded'],
    v: { mood: '专注写生', activity: '观察河湾水色', stateRevision: 1 },
    profile: {
      standingHeightCm: 155,
      heightBasis: 'character-profile',
      dominantHand: 'right',
      reachCm: 189,
      referencePlane: 'floor_0',
    },
    attention: { interests: ['flora', 'color', 'water_surface'] },
  });

  d.spawnEntity({
    id: 'shopkeeper',
    label: '画材店主',
    kind: 'resident',
    caps: ['person'],
    precision: 'P2',
    v: { activity: '清点画布与排水', stateRevision: 1 },
    profile: {
      standingHeightCm: 174,
      heightBasis: 'character-profile',
      dominantHand: 'right',
      reachCm: 212,
      referencePlane: 'floor_0',
    },
    attention: { interests: ['stock', 'drainage'] },
  });

  d.spawnEntity({
    id: 'linwan',
    label: '林湾',
    kind: 'resident',
    caps: ['person'],
    precision: 'P2',
    v: { activity: '整理河岸木栅栏', stateRevision: 1 },
    profile: {
      standingHeightCm: 168,
      heightBasis: 'character-profile',
      dominantHand: 'right',
      reachCm: 205,
      referencePlane: 'floor_0',
    },
    attention: { interests: ['trail', 'river_bank'] },
  });

  d.spawnEntity({
    id: 'ferry',
    label: '河湾渡船',
    kind: 'ferry_boat',
    caps: ['routine', 'vessel', 'surface'],
    precision: 'P2',
    v: {
      cycleMinutes: 20,
      phase: rerouted ? '改道外支' : '待发航',
      rerouted,
      wakeStrength: 2,
      stateRevision: 1,
    },
  });

  // Opaque container held by Qingxi (E06/H08 privacy boundary)
  d.spawnEntity({
    id: 'paper-bag',
    label: '晴汐的牛皮纸袋',
    kind: 'paper_bag',
    caps: ['portable', 'pouch'],
    precision: 'P3',
    v: { material: '厚牛皮纸', stateRevision: 1 },
  });

  d.link('at', 'taozi', 'tea-room');
  d.link('at', 'qingxi', 'west-bank');
  d.link('at', 'shopkeeper', 'art-shop');
  d.link('at', 'linwan', 'art-shop');
  d.link('at', 'ferry', rerouted ? 'art-shop' : 'slow-bend');
  d.link('held', 'paper-bag', 'qingxi');
  d.link('owner', 'paper-bag', 'qingxi');

  // N1: Spring sakura petals fall from `west-sakura` into `slow-bend` (conserved `petals`)
  registerProcess(d, {
    id: 'hanaikada_petal_fall',
    kind: 'flow',
    subjectId: 'west-sakura',
    intervalTicks: 2,
    quantity: 'petals',
    ratePerStep: 3,
    viaRelation: 'path',
    gate: { seasonIn: ['spring'] },
  });

  // N2: Slow water (`flowRate <= 3`) aggregates fallen petals into a raft (`bifurcate`).
  // Rapid water (`flowRate > 3`, H02) flushes straight to `wood-bridge` without forming a raft.
  if (!rapid) {
    registerProcess(d, {
      id: 'hanaikada_raft_form',
      kind: 'bifurcate',
      subjectId: 'slow-bend',
      watchQuantity: 'petals',
      operator: '>=',
      threshold: 6,
      consequenceTier: 'L1',
      latchField: 'raftFormed',
      oncePerThreshold: false,
      transition: {
        patchV: { raftFormed: true, dispersed: false, waterSurface: '粉瓣聚筏' },
        emitTopic: 'petal_raft_formed',
      },
    });
  } else {
    registerProcess(d, {
      id: 'hanaikada_rapid_flush',
      kind: 'flow',
      subjectId: 'slow-bend',
      intervalTicks: 1,
      quantity: 'petals',
      ratePerStep: 6,
      viaRelation: 'path',
      gate: { field: 'flowRate', min: 4 },
    });
  }

  // N5: Harvested organic petals automatically attach kernel-native `organic_moisture_evaporation`
  // inside `collectSample` (`water: 2 -> 0` over 2 days -> `state: 'dried'`, incrementing `stateRevision`).

  const genesisRow = d.toJournalRow(1, 'genesis-hanaikada', 'host', '载入河湾花筏初态');
  tables.apply(genesisRow);

  const policy = getConsequencePolicy(tables);
  const scope: WorldScope = {
    world: worldId,
    branch: branchId,
    epoch: options.store?.epoch ?? 1,
    rulesVersion: '2.0.0',
    policyVersion: policy.version,
  };

  const store =
    options.store ??
    new InMemoryCheckpointStore({
      epoch: 1,
      initialAt,
      initialTables: tables.toSnapshot(),
      checkpointInterval: 16,
      worldSeed: seed,
    });

  const world = new World({
    scope,
    tables,
    store,
    seed,
    initialAt,
    quantityRegistry,
  });

  const clockMapper = new WallClockMapper({
    anchorWallMs: Date.UTC(2026, 3, 13, 5, 0, 0),
    anchorTick: initialAt,
  });

  const bridge = new LcaHostBridge({
    scope,
    tables,
    store,
    clockMapper,
    externalExportAllowed: true,
  });

  const ambient = getAmbientField(tables, initialAt);

  const runFerryPassage = () => {
    const tick = world.now;
    let passed = false;
    let reason = 'rerouted';
    let movedPetals = 0;
    let raftFormedAfter = false;
    let downstreamScattered = 0;

    world.mutate(
      'ferry-wake-passage',
      (draft) => {
        const ferry = draft.entity('ferry');
        const bend = draft.entity('slow-bend');
        const bridgeEnt = draft.entity('wood-bridge');
        if (!ferry || !bend || !bridgeEnt) {
          reason = 'missing-entity';
          return;
        }
        if (ferry.v.rerouted === true) {
          reason = 'rerouted';
          raftFormedAfter = bend.v.raftFormed === true;
          downstreamScattered =
            typeof bridgeEnt.v.scatteredPetals === 'number' ? bridgeEnt.v.scatteredPetals : 0;
          return;
        }

        const currentPetals = typeof bend.v.petals === 'number' ? bend.v.petals : 0;
        const revBefore = typeof bend.v.stateRevision === 'number' ? bend.v.stateRevision : 1;
        const bridgeRev = typeof bridgeEnt.v.stateRevision === 'number' ? bridgeEnt.v.stateRevision : 1;
        const prevScattered =
          typeof bridgeEnt.v.scatteredPetals === 'number' ? bridgeEnt.v.scatteredPetals : 0;
        const prevBridgePetals = typeof bridgeEnt.v.petals === 'number' ? bridgeEnt.v.petals : 0;

        movedPetals = currentPetals;
        // Execute generic `disperse` verb semantics via boat actor passing through `slow-bend`
        draft.alter('slow-bend', {
          petals: 0,
          raftFormed: false,
          dispersed: true,
          waterSurface: '船尾涟漪散波',
          stateRevision: revBefore + 1,
        });
        draft.alter('wood-bridge', {
          petals: prevBridgePetals + currentPetals,
          scatteredPetals: prevScattered + currentPetals,
          stateRevision: bridgeRev + 1,
        });
        draft.alter('ferry', {
          phase: '已驶过回水弯',
          stateRevision: (typeof ferry.v.stateRevision === 'number' ? ferry.v.stateRevision : 1) + 1,
        });
        if (location(draft, 'taozi') === 'slow-bend') {
          draft.notice({
            id: `ferry-wake:${tick}`,
            who: 'taozi',
            at: tick,
            placeId: 'slow-bend',
            mode: 'seen',
            topic: 'wake_seen_if_present',
            subject: 'slow-bend',
            ref: `ferry-wake-${tick}`,
            salience: 1,
          });
        }
        passed = true;
        reason = 'dispersed-by-wake';
        raftFormedAfter = false;
        downstreamScattered = prevScattered + currentPetals;
      },
      { at: tick }
    );

    return { passed, reason, movedPetals, raftFormedAfter, downstreamScattered };
  };

  const scoopPetalIntoBag = (actorId: EntityId) => {
    let outcome: { ok: boolean; code: string; petalId?: EntityId } = { ok: false, code: 'unrun' };
    world.mutate(
      `scoop-petal:${actorId}:${world.now}`,
      (draft) => {
        const res = executeAction(
          draft,
          actorId,
          'collectSample',
          {
            sourceId: 'slow-bend',
            quantity: 'petals',
            containerId: 'paper-bag',
            sampleKind: 'sakura_petal',
            sampleLabel: '捞起的樱花瓣',
          },
          { worldSeed: seed, scope, quantityRegistry }
        );
        if (res.status === 'ok') {
          const spawned = res.data?.sampleId as EntityId | undefined;
          outcome = { ok: true, code: res.code, ...(spawned ? { petalId: spawned } : {}) };
        } else {
          outcome = { ok: false, code: res.code };
        }
      },
      { at: world.now }
    );
    return outcome;
  };

  return {
    scope,
    tables,
    store,
    world,
    bridge,
    clockMapper,
    ambient,
    runFerryPassage,
    scoopPetalIntoBag,
  };
}
