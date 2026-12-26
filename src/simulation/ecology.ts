import type {
  CompileInput,
  EntityId,
  EntityState,
  PotentialBlueprint,
  ScalarValue,
  Season,
  Tick,
  WorldBiomeSeedId,
  WorldPersistenceAdapter,
  WorldScope,
} from '../types.ts';
import {
  capable,
  copy,
  Draft,
  hash,
  location,
} from '../kernel/index.ts';
import {
  attachProcessesForEntity,
  connectPlaces,
  DEFAULT_CAUSAL_WHITELIST,
  ensurePlace,
  getAmbientField,
  getCalendarAt,
  getConsequencePolicy,
  getPhysicsOperatorPolicy,
  getPlaceCrowd,
  registerProcess,
  setConsequencePolicy,
  setPlaceCrowd,
  setWeather,
} from '../registry/index.ts';
import {
  collectExistingCharacterAnchors,
  DEFAULT_SLICE_OF_LIFE_ONTOLOGY,
  PotentialCompiler,
  sampleOrthogonalLifeAnchor,
  TAOZI_BASELINE_ANCHOR,
  type CompileResult,
} from '../compiler/index.ts';
import {
  expandSubgraph,
  individuateResidentFromCrowd,
  registerRoutineInDraft,
} from './expansion.ts';
import {
  advanceBlindClimateSoil,
  BUILTIN_NEAR_PLACE_SPECS,
  buildStaggeredResidentRoutine,
  connectSpatialMediaEdge,
  DEFAULT_WORLD_BIOME_SEED_ID,
  findOpenVenueVacancies,
  getActiveCalendarWave,
  getWorldBiomeSeed,
  initActorScarcities,
  joinConcurrentProcessSlot,
  listConcurrentProcesses,
  normalizeBuiltinPlaceId,
  openBottleneckAssistSlot,
  openConcurrentProcess,
  setBondEdge,
  SOIL_ACTIVE_WAVE_KEY,
  SOIL_BIOME_SEED_KEY,
  syncLivingAppellation,
} from '../living/index.ts';
import { World } from './world.ts';

export const ECOLOGY_HEARTBEAT_KEY = 'p:ecology:heartbeat';
export const ECOLOGY_HEARTBEAT_INTERVAL = 360;

export type EcologyMode = 'living_v2' | 'legacy_v1';

export interface MinimalGenesisOptions {
  scope?: Partial<WorldScope>;
  seed?: string | number;
  initialAt?: Tick;
  startSeason?: Season;
  biomeSeedId?: WorldBiomeSeedId;
  /**
   * Optional built-in near-field `P1` places (`rooftop`, `library`, `bookstore`, `coast`, `swing`)
   * mapped deterministically from `packs/builtin` without pre-spawning residents or full town maps.
   */
  includeBuiltinNearPlaces?: boolean | readonly string[];
  store?: WorldPersistenceAdapter;
  includeTaoziRoutine?: boolean;
  dshManagedTaozi?: boolean;
  ecologyMode?: EcologyMode;
}

export interface MinimalFrontierSeed {
  id: EntityId;
  anchorPlaceId: EntityId;
  label: string;
  terrainHint: string;
  candidateDesc: string;
  travelTicks: number;
  placeKind: string;
  placeLabel: string;
  placeTraits: Record<string, ScalarValue>;
  discoveryThreshold: number;
}

export const MINIMAL_FRONTIER_SEEDS: readonly MinimalFrontierSeed[] = [
  {
    id: 'frontier_north_seawall',
    anchorPlaceId: 'coast',
    label: '北延海堤石阶',
    terrainHint: 'coastal_seawall_north',
    candidateDesc: '海堤北段旧石砌灯塔',
    travelTicks: 7,
    placeKind: 'coastal_promontory',
    placeLabel: '北海堤灯塔岬角',
    placeTraits: { outdoor: true, water: true, coastal: true },
    discoveryThreshold: 3,
  },
  {
    id: 'frontier_old_lane',
    anchorPlaceId: 'coast',
    label: '海堤旁旧街巷口',
    terrainHint: 'coastal_old_lane',
    candidateDesc: '街角旧书店',
    travelTicks: 6,
    placeKind: 'old_street',
    placeLabel: '大学城旧街巷',
    placeTraits: { outdoor: true, street: true, market_corridor: true },
    discoveryThreshold: 3,
  },
  {
    id: 'frontier_upstream_path',
    anchorPlaceId: 'swing',
    label: '河湾上游林荫小径',
    terrainHint: 'river_upstream_trail',
    candidateDesc: '河湾上游海岸小径',
    travelTicks: 5,
    placeKind: 'river_trail',
    placeLabel: '河湾上游林荫道',
    placeTraits: { outdoor: true, water: true, trail: true },
    discoveryThreshold: 3,
  },
];

const SEASONAL_FLORA_OR_STALL_DESCS: Record<Season, readonly string[]> = {
  spring: ['河岸春日野樱树', '临水石阶木长椅'],
  summer: ['防波堤遮阳木长椅', '巷口旧书店'],
  autumn: ['河湾秋日木长椅', '旧街角画材铺'],
  winter: ['海堤冬日野樱树', '防霜护树草帘'],
};

/**
 * Attaches built-in near-field `P1` places (`rooftop`, `library`, `bookstore`, `coast`, `swing`)
 * into an existing `Draft` deterministically, connecting them to `room` and the biome's primary anchor.
 */
export function ensureBuiltinNearPlaces(
  draft: Draft,
  options: {
    placeIds?: readonly string[];
    primaryAnchorPlaceId?: EntityId;
    actorIdForBond?: EntityId | null;
  } = {}
): EntityId[] {
  const requested =
    options.placeIds && options.placeIds.length > 0
      ? options.placeIds.map((raw) => normalizeBuiltinPlaceId(raw))
      : Object.keys(BUILTIN_NEAR_PLACE_SPECS);
  const primaryAnchor = options.primaryAnchorPlaceId ?? 'coast';
  const ensured: EntityId[] = [];

  for (const id of [...new Set(requested)]) {
    const spec = BUILTIN_NEAR_PLACE_SPECS[id];
    if (!spec) continue;
    const existed = draft.entity(spec.id) !== null;
    ensurePlace(draft, {
      id: spec.id,
      label: spec.label,
      kind: spec.kind,
      caps: spec.caps,
      precision: spec.precision,
      traits: spec.traits,
      crowdDensity: existed ? undefined : spec.crowdDensity,
    });
    if (draft.entity('room') && spec.id !== 'room') {
      const existingRoute = draft.read(`route:room->${spec.id}`);
      if (!existingRoute) {
        connectPlaces(draft, {
          from: 'room',
          to: spec.id,
          travelTicks: spec.travelFromRoomTicks,
          bidirectional: true,
          mode: 'walk',
        });
      }
    }
    if (
      draft.entity(primaryAnchor) &&
      primaryAnchor !== spec.id &&
      primaryAnchor !== 'room'
    ) {
      const existingAnchorRoute =
        draft.read(`route:${primaryAnchor}->${spec.id}`) ??
        draft.read(`route:${spec.id}->${primaryAnchor}`);
      if (!existingAnchorRoute) {
        connectPlaces(draft, {
          from: primaryAnchor,
          to: spec.id,
          travelTicks: spec.travelFromPrimaryAnchorTicks,
          bidirectional: true,
          mode: 'walk',
        });
      }
    }
    if (options.actorIdForBond && draft.entity(options.actorIdForBond)) {
      setBondEdge(draft, options.actorIdForBond, spec.id, {
        tier: 'R1',
        targetKind: 'place',
        weight: 22,
        note: `近景常去处：${spec.label}`,
      });
    }
    ensured.push(spec.id);
  }
  return ensured;
}

/**
 * Seeds a pure minimal living-world genesis (`Phase 0.1` + Biome Soil Seeds `coast_town` / `canal_rain_town` / `pine_snow_campus`):
 * - `room` + 1~2 biome near-field anchor places (`coast` + `swing` for `coast_town`), bidirectional routes,
 *   3 unexpanded `P1` frontier anchors, regional `P0` crowd, `taozi` (`P3`, bonded), and `L2` consequence ceiling.
 * - ZERO preset side characters (`linwan`, `qingxi`, `shopkeeper` absent) and ZERO preset hidden shops (`P0/R0` emerge on demand).
 */
export function createMinimalLivingGenesis(options: MinimalGenesisOptions = {}): World {
  const biome = getWorldBiomeSeed(options.biomeSeedId ?? DEFAULT_WORLD_BIOME_SEED_ID);
  const initialAt = options.initialAt ?? 480; // Day 1 08:00
  const startSeason = options.startSeason ?? biome.defaultStartSeason;
  const world = new World({
    scope: {
      world: options.scope?.world ?? 'minimal-living-world',
      branch: options.scope?.branch ?? 'main',
      epoch: options.scope?.epoch ?? 1,
      rulesVersion: options.scope?.rulesVersion ?? '2.0.0',
    },
    seed: options.seed ?? 'minimal-living-seed-1',
    initialAt,
    store: options.store,
  });

  world.mutate(
    'genesis-minimal',
    (d) => {
      d.write(SOIL_BIOME_SEED_KEY, biome.id);
      setWeather(d, {
        startSeason,
        season: startSeason,
      });

      ensurePlace(d, {
        id: 'room',
        label: '房间',
        kind: 'room',
        caps: ['place', 'anchor', 'surface', 'shelter'],
        traits: { outdoor: false, indoor: true, haven: true },
        crowdDensity: 0,
      });

      for (const anchorPlace of biome.anchorPlaces) {
        ensurePlace(d, {
          id: anchorPlace.id,
          label: anchorPlace.label,
          kind: anchorPlace.kind,
          caps: anchorPlace.caps,
          precision: anchorPlace.precision ?? 'P2',
          traits: copy(anchorPlace.traits),
          crowdDensity: anchorPlace.crowdDensity,
        });
      }

      // Desk inside room
      d.spawnEntity({
        id: 'room_desk',
        label: '窗边书桌',
        kind: 'desk',
        caps: ['surface', 'anchor', 'rigid'],
        precision: 'P2',
        v: { seat: 'flat', area: 6, limit: 30 },
        limits: { load: 30 },
      });
      d.link('at', 'room_desk', 'room');

      // Non-zero real travel routes
      for (const anchorPlace of biome.anchorPlaces) {
        connectPlaces(d, {
          from: 'room',
          to: anchorPlace.id,
          travelTicks: anchorPlace.travelFromRoomTicks,
          bidirectional: true,
          mode: 'walk',
        });
      }
      for (const link of biome.anchorLinks) {
        connectPlaces(d, {
          from: link.from,
          to: link.to,
          travelTicks: link.travelTicks,
          bidirectional: true,
          mode: 'walk',
        });
      }

      // 3 unexpanded Frontier Anchors (`P1`)
      for (const f of biome.frontierSeeds) {
        d.spawnEntity({
          id: f.id,
          label: f.label,
          kind: 'frontier_anchor',
          caps: ['anchor', 'landmark'],
          precision: 'P1',
          tags: ['frontier_anchor'],
          v: {
            expanded: false,
            discoveryFootfall: 0,
            discoveryThreshold: f.discoveryThreshold,
            terrainHint: f.terrainHint,
            candidateDesc: f.candidateDesc,
            travelTicks: f.travelTicks,
            placeKind: f.placeKind,
            placeLabel: f.placeLabel,
          },
          meta: {
            placeTraits: copy(f.placeTraits),
          },
        });
        d.link('at', f.id, f.anchorPlaceId);
      }

      // Sole protagonist: Taozi (zero preset side characters!)
      const ecologyMode: EcologyMode = options.ecologyMode ?? 'living_v2';
      const taoziInit =
        ecologyMode === 'living_v2'
          ? initActorScarcities(world.seed, 'taozi', TAOZI_BASELINE_ANCHOR)
          : null;

      d.spawnEntity({
        id: 'taozi',
        label: '桃子',
        kind: 'resident',
        caps: ['person', 'routine'],
        precision: 'P3',
        tags: ['bonded'],
        v: {
          mood: '平静',
          ...(taoziInit
            ? {
                time_slack: taoziInit.scarcities.timeSlack,
                money: taoziInit.scarcities.money,
                stamina: taoziInit.scarcities.stamina,
                mental_energy: taoziInit.scarcities.mentalEnergy,
                currentActivity: taoziInit.currentActivity,
              }
            : {}),
          ...(options.dshManagedTaozi ? { dshManaged: true } : {}),
        },
        limits: taoziInit
          ? { time_slack: 100, money: 500, stamina: 100, mental_energy: 100 }
          : undefined,
        profile: {
          standingHeightCm: 161,
          heightBasis: 'character-profile',
          dominantHand: 'right',
          reachCm: 196,
          referencePlane: 'floor_0',
        },
        attention: {
          interests: ['weather', 'water_surface', 'flora', 'local_craft'],
          bandwidth: 3,
        },
        identityAnchor: copy(TAOZI_BASELINE_ANCHOR),
      });
      d.link('at', 'taozi', 'room');

      const primaryAnchorId = biome.anchorPlaces[0]?.id ?? 'coast';
      if (options.includeBuiltinNearPlaces) {
        ensureBuiltinNearPlaces(d, {
          placeIds: Array.isArray(options.includeBuiltinNearPlaces)
            ? options.includeBuiltinNearPlaces
            : undefined,
          primaryAnchorPlaceId: primaryAnchorId,
          actorIdForBond: ecologyMode === 'living_v2' ? 'taozi' : null,
        });
      }

      if (ecologyMode === 'living_v2') {
        setBondEdge(d, 'taozi', 'room', {
          tier: 'R3',
          targetKind: 'place',
          weight: 95,
          note: '日常起居房间',
        });
        for (const anchorPlace of biome.anchorPlaces) {
          setBondEdge(d, 'taozi', anchorPlace.id, {
            tier: 'R1',
            targetKind: 'place',
            weight: anchorPlace.bondWeight,
            note: anchorPlace.bondNote,
          });
        }
        advanceBlindClimateSoil(d, world.seed, { at: initialAt, biomeSeedId: biome.id });
      }
      d.write('meta:ecologyMode', ecologyMode);

      if (options.includeTaoziRoutine !== false && !options.dshManagedTaozi) {
        registerRoutineInDraft(
          d,
          {
            id: 'taozi_daily_walk',
            actorId: 'taozi',
            startMinuteOfDay: 540,
            endMinuteOfDay: 1080,
            targetPlaceId: primaryAnchorId,
            preferredOps: ['move', 'observe', 'exploreFrontier', 'chat'],
            intervalTicks: 240,
          },
          initialAt
        );
      }

      setConsequencePolicy(d, {
        ceiling: 'L2',
        bondedEntities: ['taozi'],
        havenPlaces: ['room'],
        offlineCatchupSafe: true,
        l4Confirmed: false,
      });

      d.write('meta:ecologyLastSeason', startSeason);
      d.write('meta:ecologyCycleCount', 0);
      d.write('meta:scenarioCartridge', 'minimal');
      d.schedule(ECOLOGY_HEARTBEAT_KEY, initialAt + ECOLOGY_HEARTBEAT_INTERVAL, [], {
        kind: 'ecology_heartbeat',
        subject: 'world',
        params: { intervalTicks: ECOLOGY_HEARTBEAT_INTERVAL },
      });
    },
    {
      at: initialAt,
      actor: 'host',
      summary: `初始化创世风土世界（${biome.label} · 房间与近景锚点 + 未展开边疆 + P0人流 + 桃子）`,
    }
  );

  return world;
}

export interface AutonomousEcologyOptions {
  ecologyMode?: EcologyMode;
  maxActivePlaces?: number;
  maxActiveResidents?: number;
  maxTotalEmergedResidents?: number;
  residentEmergenceMinIntervalTicks?: number;
  allowLlmCompile?: boolean;
  fallbackToTemplateOnInvalid?: boolean;
  compileMaxOutputTokens?: number;
  confirmedByUser?: boolean;
  signal?: AbortSignal;
  forceFrontierCheck?: boolean;
  onCompileResult?: (info: {
    phase: 'frontier' | 'seasonal';
    placeId: EntityId;
    description: string;
    result: CompileResult;
  }) => void;
}

export interface AutonomousEcologyStepReport {
  at: Tick;
  seasonChanged: boolean;
  weatherChanged?: boolean;
  activeWaveTitle?: string;
  discoveredPlaces: EntityId[];
  emergedResidents: EntityId[];
  emergedEntities: EntityId[];
  retiredEntities: EntityId[];
  replenishedCrowdPlaces: EntityId[];
  bottleneckAssistsOpened?: string[];
}

function buildNeutralFrontierCompileInput(
  world: World,
  anchorPlaceId: EntityId,
  elementDescription: string
): CompileInput {
  const now = world.now;
  const probe = new Draft(world.tables, now, `eco-compile-probe:${now}`);
  const place = probe.entity(anchorPlaceId);
  const adjIds = new Set<EntityId>();
  for (const r of probe.links('adjacent', anchorPlaceId, null)) adjIds.add(r.to);
  for (const r of probe.links('adjacent', null, anchorPlaceId)) adjIds.add(r.from);

  return {
    elementDescription,
    placeId: anchorPlaceId,
    placeLabel: place?.label ?? anchorPlaceId,
    placeTraits: copy((place?.v ?? {}) as Record<string, ScalarValue>),
    adjacentPlaces: [...adjIds]
      .filter((id) => id !== anchorPlaceId)
      .map((id) => {
        const adjEnt = probe.entity(id);
        return {
          id,
          label: adjEnt?.label ?? id,
          traits: copy((adjEnt?.v ?? {}) as Record<string, ScalarValue>),
        };
      }),
    calendar: getCalendarAt(world.tables, now),
    ambient: getAmbientField(world.tables, now),
    registeredQuantities: world.quantityRegistry.list(),
    consequenceCeiling: getConsequencePolicy(world.tables).ceiling,
    causalWhitelist: [...DEFAULT_CAUSAL_WHITELIST],
    existingCharacters: collectExistingCharacterAnchors(world.tables),
    ontology: DEFAULT_SLICE_OF_LIFE_ONTOLOGY,
    allowCustomPhysicsAst: getPhysicsOperatorPolicy(world.tables).allowCustomPhysicsAst,
  };
}

/**
 * Active Autonomous Ecosystem Step (`Phase 0.1`):
 * 1. Seasonal P0 crowd replenishment & natural frontier footfall drift.
 * 2. Frontier Discovery via neutral `PotentialCompiler` -> new connected `place` (`travelTicks >= 4`) + local entity.
 * 3. Autonomous `P0 -> P2` orthogonal resident individuation + seasonal flora/stall emergence,
 *    ALWAYS attaching maintenance processes (`metabolism` + `L2` `bifurcate` into `dormant`/`retired` fossilization).
 */
export async function stepAutonomousEcology(
  world: World,
  compiler: PotentialCompiler = new PotentialCompiler(),
  options: AutonomousEcologyOptions = {}
): Promise<AutonomousEcologyStepReport> {
  options.signal?.throwIfAborted();
  const storedMode = world.tables.getRecord<EcologyMode>('meta:ecologyMode');
  const ecologyMode: EcologyMode = options.ecologyMode ?? storedMode ?? 'living_v2';
  const maxActivePlaces = options.maxActivePlaces ?? 9;
  const maxActiveResidents = options.maxActiveResidents ?? 6;
  const now = world.now;
  const cal = getCalendarAt(world.tables, now);
  let ambient = getAmbientField(world.tables, now);

  const report: AutonomousEcologyStepReport = {
    at: now,
    seasonChanged: false,
    weatherChanged: false,
    discoveredPlaces: [],
    emergedResidents: [],
    emergedEntities: [],
    retiredEntities: [],
    replenishedCrowdPlaces: [],
    bottleneckAssistsOpened: [],
  };

  // Phase 1: Blind Markov climate & seasonal calendar wave + P0 replenishment + natural frontier drift
  world.mutate(
    'ecology-season-tick',
    (d) => {
      const cycleCount = (d.read<number>('meta:ecologyCycleCount') ?? 0) + 1;
      d.write('meta:ecologyCycleCount', cycleCount);

      const prevSeason = d.read<Season>('meta:ecologyLastSeason');
      if (prevSeason && prevSeason !== cal.season) {
        report.seasonChanged = true;
      }
      d.write('meta:ecologyLastSeason', cal.season);

      if (ecologyMode === 'living_v2') {
        const climateStep = advanceBlindClimateSoil(d, world.seed, { at: now });
        report.weatherChanged = climateStep.changed;
        ambient = climateStep.ambient;

        const wave = getActiveCalendarWave(d, world.seed, now);
        d.write(SOIL_ACTIVE_WAVE_KEY, wave);
        report.activeWaveTitle = `${wave.title}(${wave.phase})`;
      }

      const activePlaces = d
        .byCap('place')
        .filter((p) => p.lifecycle === 'active' && p.id !== 'room');

      for (const place of activePlaces) {
        if (ecologyMode === 'legacy_v1' && place.v.outdoor === false) continue;
        const curCrowd = getPlaceCrowd(d, place.id);
        const wave =
          ecologyMode === 'living_v2' ? getActiveCalendarWave(d, world.seed, now) : null;
        const matchesWave =
          wave &&
          (wave.phase === 'prep' || wave.phase === 'peak') &&
          wave.venueTags.some((tag) => place.v[tag] === true || place.kind.includes(tag));

        if ((report.seasonChanged || matchesWave || cycleCount % 4 === 0) && curCrowd < 5) {
          const add = report.seasonChanged || wave?.phase === 'peak' ? 2 : 1;
          setPlaceCrowd(d, place.id, Math.min(6, curCrowd + add));
          report.replenishedCrowdPlaces.push(place.id);
        }
      }

      // Natural ambient footfall nudges unexpanded frontiers gradually so long runs self-expand even with 0 player input
      const frontiers = d
        .entries<EntityState>('entities:all')
        .filter(
          (e) =>
            e.lifecycle === 'active' &&
            e.tags?.includes('frontier_anchor') &&
            e.v.expanded !== true
        );
      for (const f of frontiers) {
        const anchorPlaceId = location(d, f.id);
        if (!anchorPlaceId) continue;
        const crowd = getPlaceCrowd(d, anchorPlaceId);
        // In living_v2, irregular wave/crowd drift advances frontier footfall organically instead of uniform every-6th-tick!
        const jitterHit =
          ecologyMode === 'living_v2'
            ? parseInt(hash([String(world.seed), 'frontier-drift', f.id, cycleCount]).slice(0, 6), 16) % 4 === 0
            : cycleCount % 6 === 0;
        if (crowd >= 2 && (report.seasonChanged || jitterHit || options.forceFrontierCheck)) {
          const curFootfall = typeof f.v.discoveryFootfall === 'number' ? f.v.discoveryFootfall : 0;
          const inc = options.forceFrontierCheck ? 3 : 1;
          d.alter(f.id, { discoveryFootfall: curFootfall + inc });
        }
      }

      // Reschedule next ecology heartbeat cleanly & consume pending trigger
      d.write('meta:ecologyHeartbeatPendingAt', null);
      d.schedule(ECOLOGY_HEARTBEAT_KEY, now + ECOLOGY_HEARTBEAT_INTERVAL, [], {
        kind: 'ecology_heartbeat',
        subject: 'world',
        params: { intervalTicks: ECOLOGY_HEARTBEAT_INTERVAL },
      });
    },
    { at: now, actor: 'ecology', summary: `生态心跳 @ ${cal.formatted}` }
  );

  // Phase 2: Frontier Discovery (at most 1 frontier expanded per heartbeat to prevent terrain explosion)
  const activePlacesNow = world.tables
    .listGroup<EntityState>('cap:place')
    .filter((p) => p.lifecycle === 'active');

  if (activePlacesNow.length < maxActivePlaces) {
    const readyFrontiers = world.tables
      .listGroup<EntityState>('entities:all')
      .filter((e) => {
        if (e.lifecycle !== 'active' || !e.tags?.includes('frontier_anchor') || e.v.expanded === true) {
          return false;
        }
        const pendingKey = `ecology:pendingFrontier:${e.id}`;
        if (world.tables.getRecord(pendingKey) !== null) return true;
        const footfall = typeof e.v.discoveryFootfall === 'number' ? e.v.discoveryFootfall : 0;
        const threshold = typeof e.v.discoveryThreshold === 'number' ? e.v.discoveryThreshold : 3;
        return footfall >= threshold;
      })
      .sort((a, b) => a.creationSeq - b.creationSeq);

    if (readyFrontiers.length > 0) {
      const frontier = readyFrontiers[0];
      const probe = new Draft(world.tables, now, `eco-frontier-loc:${frontier.id}`);
      const anchorPlaceId = location(probe, frontier.id) ?? 'coast';
      const candidateDesc =
        typeof frontier.v.candidateDesc === 'string' && frontier.v.candidateDesc.trim()
          ? frontier.v.candidateDesc.trim()
          : `${frontier.label}尽头的临海小径`;

      const compileInput = buildNeutralFrontierCompileInput(world, anchorPlaceId, candidateDesc);
      const compileSeq = world.seq;
      const compiled = await compiler.compile(compileInput, {
        preferLlm: options.allowLlmCompile ?? false,
        fallbackToTemplateOnInvalid: options.fallbackToTemplateOnInvalid,
        maxOutputTokens: options.compileMaxOutputTokens,
        confirmedByUser: options.confirmedByUser,
        signal: options.signal,
      });
      options.onCompileResult?.({
        phase: 'frontier',
        placeId: anchorPlaceId,
        description: candidateDesc,
        result: compiled,
      });
      options.signal?.throwIfAborted();
      if (world.now !== now || world.seq !== compileSeq) return report;

      if (!compiled.validation.valid && options.fallbackToTemplateOnInvalid === false) {
        // Strict no-fallback mode: reject invalid LLM blueprint without mutating world state
        // and reset discoveryFootfall so retries wait 3 heartbeats instead of spamming every 6h.
        world.mutate(
          'ecology-frontier-compile-rejected',
          (d) => {
            d.write(`ecology:pendingFrontier:${frontier.id}`, null);
            d.alter(frontier.id, { discoveryFootfall: 0 });
          },
          { at: now, actor: 'ecology', summary: `边疆编译未过校验：${frontier.label}` }
        );
      } else {
        const bp: PotentialBlueprint = compiled.blueprint;
        const travelTicks = Math.max(
          4,
          typeof frontier.v.travelTicks === 'number' ? Math.round(frontier.v.travelTicks) : 6
        );
        const placeIdCandidate = `discovered_${frontier.id.replace(/^frontier_/, '')}`;
        const newPlaceLabel =
          typeof frontier.v.placeLabel === 'string' && frontier.v.placeLabel.trim()
            ? frontier.v.placeLabel.trim()
            : `${frontier.label}外侧`;
        const newPlaceKind =
          typeof frontier.v.placeKind === 'string' ? frontier.v.placeKind : 'discovered_place';
        const newPlaceTraits =
          frontier.meta?.placeTraits && typeof frontier.meta.placeTraits === 'object'
            ? (frontier.meta.placeTraits as Record<string, ScalarValue>)
            : { outdoor: true };

        world.mutate(
          'ecology-frontier-discovery',
          (d) => {
            const liveFrontier = d.entity(frontier.id);
            if (!liveFrontier || liveFrontier.v.expanded === true) return;

            // Ensure a distinct traversable place exists for the discovered frontier
            const bpHasPlace = bp.entities.some((e) => e.caps.includes('place'));
            let targetPlaceId: EntityId = anchorPlaceId;

            if (!bpHasPlace) {
              const placeEnt = ensurePlace(d, {
                id: d.entity(placeIdCandidate) ? `${placeIdCandidate}_${d.at}` : placeIdCandidate,
                label: newPlaceLabel,
                kind: newPlaceKind,
                caps: ['place', 'anchor', 'surface'],
                traits: { ...newPlaceTraits, discoveredFrom: frontier.id },
                crowdDensity: 3,
              });
              targetPlaceId = placeEnt.id;
              connectPlaces(d, {
                from: anchorPlaceId,
                to: targetPlaceId,
                travelTicks,
                bidirectional: true,
                mode: 'walk',
              });
              report.discoveredPlaces.push(targetPlaceId);
            }

            const expanded = expandSubgraph(d, bp, targetPlaceId);
            for (const sid of expanded.spawnedIds) {
              const sEnt = d.entity(sid);
              if (!sEnt) continue;
              if (capable(sEnt, 'place') && !report.discoveredPlaces.includes(sid)) {
                report.discoveredPlaces.push(sid);
                if (getPlaceCrowd(d, sid) < 2) {
                  setPlaceCrowd(d, sid, 3);
                }
                connectPlaces(d, {
                  from: anchorPlaceId,
                  to: sid,
                  travelTicks,
                  bidirectional: true,
                  mode: 'walk',
                });
              } else {
                report.emergedEntities.push(sid);
              }
            }

            d.alter(frontier.id, {
              expanded: true,
              expandedPlaceId: report.discoveredPlaces[0] ?? targetPlaceId,
            });
            d.write(`ecology:pendingFrontier:${frontier.id}`, null);

            if (
              ecologyMode === 'living_v2' &&
              report.discoveredPlaces[0] &&
              report.discoveredPlaces[0] !== anchorPlaceId &&
              /street|lane|shop|book|旧街|书店|铺/.test(`${newPlaceKind} ${newPlaceLabel} ${candidateDesc}`)
            ) {
              // Add window/lane acoustic leak edge so passersby can overhear snippets outside without entering
              connectSpatialMediaEdge(d, {
                id: `acoustic_${report.discoveredPlaces[0]}_${anchorPlaceId}`,
                from: report.discoveredPlaces[0],
                to: anchorPlaceId,
                media: ['sound'],
              });
            }

            // Notify any co-present person at anchorPlaceId (non-omniscient local awareness only!)
            for (const person of d.byCap('person')) {
              if (person.lifecycle !== 'active' || location(d, person.id) !== anchorPlaceId) continue;
              d.notice({
                who: person.id,
                placeId: anchorPlaceId,
                mode: 'seen',
                topic: 'frontier_discovered',
                subject: report.discoveredPlaces[0] ?? targetPlaceId,
                detail: { frontierId: frontier.id, placeLabel: newPlaceLabel },
                salience: 2,
              });
            }
          },
          { at: now, actor: 'ecology', summary: `边疆展开：${frontier.label} -> ${newPlaceLabel}` }
        );
      }
    }
  }

  // Phase 3: Autonomous P0 -> P2 Orthogonal Resident Emergence with Mandatory Maintenance & Retirement Processes
  const allNonTaoziResidents = world.tables
    .listGroup<EntityState>('cap:person')
    .filter((e) => e.id !== 'taozi' && e.id !== 't');
  const activeNonTaoziResidents = allNonTaoziResidents.filter((e) => e.lifecycle === 'active');
  const totalEmergedCount = allNonTaoziResidents.filter((e) =>
    e.tags?.includes('emerged_resident')
  ).length;
  const lastEmergedAt = world.tables.getRecord<Tick>('meta:ecologyLastResidentEmergedAt');
  const withinTotalCap =
    options.maxTotalEmergedResidents === undefined ||
    totalEmergedCount < options.maxTotalEmergedResidents;
  const intervalSatisfied =
    options.residentEmergenceMinIntervalTicks === undefined ||
    lastEmergedAt === null ||
    now - lastEmergedAt >= options.residentEmergenceMinIntervalTicks;

  if (activeNonTaoziResidents.length < maxActiveResidents && withinTotalCap && intervalSatisfied) {
    const openVacancies =
      ecologyMode === 'living_v2' ? findOpenVenueVacancies(world.tables) : [];
    const matchedVacancy = openVacancies[0] ?? null;

    const candidatePlaces = world.tables
      .listGroup<EntityState>('cap:place')
      .filter(
        (p) =>
          p.lifecycle === 'active' &&
          p.id !== 'room' &&
          (ecologyMode === 'living_v2' || p.v.outdoor !== false) &&
          (matchedVacancy?.placeId === p.id || getPlaceCrowd(world.tables, p.id) >= 2)
      )
      .sort((a, b) => a.creationSeq - b.creationSeq);

    if (candidatePlaces.length > 0) {
      const cycleCount = world.tables.getRecord<number>('meta:ecologyCycleCount') ?? 0;
      const chosenPlace =
        (matchedVacancy && candidatePlaces.find((p) => p.id === matchedVacancy.placeId)) ??
        candidatePlaces[
          parseInt(
            hash([String(world.seed), now, cycleCount, activeNonTaoziResidents.length]).slice(0, 8),
            16
          ) % candidatePlaces.length
        ];

      const existingCast = collectExistingCharacterAnchors(world.tables);
      const anchor = sampleOrthogonalLifeAnchor(existingCast, {
        seed: `${String(world.seed)}:eco:${now}:${existingCast.length}`,
        placeId: chosenPlace.id,
        placeTraits: chosenPlace.v,
        season: cal.season,
        ...(matchedVacancy ? { description: matchedVacancy.preferredRoleHint } : {}),
      });

      world.mutate(
        'ecology-emerge-resident',
        (d) => {
          if (getPlaceCrowd(d, chosenPlace.id) < 1) {
            setPlaceCrowd(d, chosenPlace.id, 2);
          }

          const initLiving =
            ecologyMode === 'living_v2'
              ? initActorScarcities(world.seed, `res_${now}_${existingCast.length}`, anchor)
              : null;
          const initialEnthusiasm =
            ecologyMode === 'living_v2'
              ? matchedVacancy
                ? 72
                : 46 +
                  (parseInt(hash([String(world.seed), 'enth', now, anchor.livelihoodId]).slice(0, 4), 16) % 13)
              : 55;

          const previewRoutine =
            ecologyMode === 'living_v2'
              ? buildStaggeredResidentRoutine({
                  worldSeed: world.seed,
                  actorId: anchor.livelihoodId,
                  anchor,
                  targetPlaceId: chosenPlace.id,
                  at: d.at,
                  isIndoorKeeper: Boolean(matchedVacancy),
                })
              : {
                  id: `routine_${anchor.livelihoodId}_${d.at}`,
                  actorId: anchor.livelihoodId,
                  startMinuteOfDay: 420,
                  endMinuteOfDay: 1080,
                  targetPlaceId: chosenPlace.id,
                  preferredOps: ['observe', 'chat', 'wait'],
                  intervalTicks: 180,
                };

          const ind = individuateResidentFromCrowd(d, chosenPlace.id, {
            label: anchor.livelihoodLabel,
            kind: anchor.livelihoodId,
            precision: 'P2',
            v: {
              enthusiasm: initialEnthusiasm,
              livelihood: anchor.livelihoodId,
              ...(initLiving
                ? {
                    time_slack: initLiving.scarcities.timeSlack,
                    money: initLiving.scarcities.money,
                    stamina: initLiving.scarcities.stamina,
                    mental_energy: initLiving.scarcities.mentalEnergy,
                    currentActivity: matchedVacancy
                      ? `keeping_venue:${matchedVacancy.venueLabel}`
                      : initLiving.currentActivity,
                  }
                : {}),
            },
            limits: {
              enthusiasm: 100,
              ...(initLiving
                ? { time_slack: 100, money: 500, stamina: 100, mental_energy: 100 }
                : {}),
            },
            tags: [
              'emerged_resident',
              `livelihood:${anchor.livelihoodId}`,
              `cohort:${anchor.ageCohort}`,
              ...(matchedVacancy ? ['venue_keeper'] : []),
            ],
            profile: {
              standingHeightCm: anchor.visual.somaticAndPose.standingHeightCm,
              heightBasis: `anchor:${anchor.livelihoodId}`,
            },
            attention: {
              interests: ['weather', 'water_surface', 'local_craft'],
              bandwidth: 2,
            },
            identityAnchor: anchor,
            routine: {
              id: previewRoutine.id,
              startMinuteOfDay: previewRoutine.startMinuteOfDay,
              endMinuteOfDay: previewRoutine.endMinuteOfDay,
              targetPlaceId: chosenPlace.id,
              preferredOps: previewRoutine.preferredOps,
              intervalTicks: previewRoutine.intervalTicks,
            },
          });

          if (ind.status === 'ok' && ind.data?.entity) {
            const resEnt = ind.data.entity;
            report.emergedResidents.push(resEnt.id);
            d.write('meta:ecologyLastResidentEmergedAt', now);

            if (ecologyMode === 'living_v2') {
              for (const peer of d.byCap('person')) {
                if (peer.lifecycle !== 'active' || peer.id === resEnt.id) continue;
                if (location(d, peer.id) !== chosenPlace.id) continue;
                syncLivingAppellation(d, peer.id, resEnt.id, {
                  tier: 'R0',
                  eventBasis: 'co_present_at_emergence',
                  placeId: chosenPlace.id,
                  weather: ambient.weather,
                });
                syncLivingAppellation(d, resEnt.id, peer.id, {
                  tier: 'R0',
                  eventBasis: 'co_present_at_emergence',
                  placeId: chosenPlace.id,
                  weather: ambient.weather,
                });
              }
            }

            if (ecologyMode === 'legacy_v1') {
              // Legacy Core v1 Arm A baseline: hardcoded folding_stool + uniform 2-day -6 enthusiasm drain
              const prop = d.spawnEntity({
                prefix: 'prop',
                label: `${anchor.livelihoodLabel}的随身小折凳`,
                kind: 'folding_stool',
                caps: ['portable', 'surface', 'rigid'],
                precision: 'P2',
                v: { mass: 1, area: 2, limit: 15, seat: 'flat' },
                limits: { load: 15 },
                tags: ['resident_gear'],
              });
              d.link('at', prop.id, chosenPlace.id);
              d.link('owner', prop.id, resEnt.id);
            } else {
              // Living v2: anti-Goodhart iceberg-derived personal worn prop (ZERO hardcoded folding_stool!)
              const propSpec = anchor.sealedIceberg?.cherishedPropSpec ?? {
                kind: 'worn_canvas_satchel',
                label: `${anchor.livelihoodLabel}的旧帆布工具袋`,
                caps: ['portable', 'pouch'] as const,
                v: { mass: 1, area: 1 },
                wearDetail: '袋角补过一道耐磨粗线',
              };
              const prop = d.spawnEntity({
                prefix: 'gear',
                label: propSpec.label,
                kind: propSpec.kind,
                caps: [...propSpec.caps],
                precision: 'P2',
                v: { ...copy(propSpec.v), wearDetail: propSpec.wearDetail },
                ...(propSpec.limits ? { limits: copy(propSpec.limits) } : {}),
                tags: ['resident_gear', 'cherished_item'],
              });
              d.link('at', prop.id, chosenPlace.id);
              d.link('owner', prop.id, resEnt.id);
              setBondEdge(d, resEnt.id, prop.id, {
                tier: 'R2',
                targetKind: 'item',
                weight: 62,
                cherishedLock: true,
                note: propSpec.wearDetail,
              });

              if (matchedVacancy) {
                d.alter(matchedVacancy.venueEntityId, { keeperActorId: resEnt.id });
                setBondEdge(d, resEnt.id, chosenPlace.id, {
                  tier: 'R2',
                  targetKind: 'place',
                  weight: 70,
                  note: `看顾${matchedVacancy.venueLabel}`,
                });
                openConcurrentProcess(d, {
                  id: `cproc_keep_${matchedVacancy.venueEntityId}`,
                  title: `打理${matchedVacancy.venueLabel}日常铺面`,
                  placeId: chosenPlace.id,
                  kind: 'venue_operation',
                  primaryActorId: resEnt.id,
                  primaryRole: 'keeper',
                  targetProgress: 4,
                });
              } else {
                setBondEdge(d, resEnt.id, chosenPlace.id, {
                  tier: 'R1',
                  targetKind: 'place',
                  weight: 28,
                  note: `在${chosenPlace.label}忙手头活计`,
                });
                openConcurrentProcess(d, {
                  id: `cproc_craft_${resEnt.id}`,
                  title: `${anchor.livelihoodLabel}的现场活计`,
                  placeId: chosenPlace.id,
                  kind: 'personal_craft',
                  primaryActorId: resEnt.id,
                  primaryRole: 'primary',
                  targetProgress: 3,
                });
              }
            }

            // Asynchronous maintenance metabolism (venue keepers stay rooted; unrooted visitors vary irregularly across 11..21 days)
            const drainId = `eco_enthusiasm_${resEnt.id}`;
            const drainInterval =
              ecologyMode === 'legacy_v1'
                ? 2880
                : matchedVacancy
                  ? 5760
                  : 2040 +
                    (parseInt(hash([String(world.seed), 'drain-int', resEnt.id]).slice(0, 6), 16) % 860);
            const drainDelta =
              ecologyMode === 'legacy_v1'
                ? -6
                : matchedVacancy
                  ? -2
                  : -(
                      6 +
                      (parseInt(hash([String(world.seed), 'drain-d', resEnt.id]).slice(0, 4), 16) % 3)
                    );

            registerProcess(
              d,
              {
                id: drainId,
                kind: 'metabolism',
                subjectId: resEnt.id,
                quantity: 'enthusiasm',
                deltaPerCycle: drainDelta,
                intervalTicks: drainInterval,
                clampToLimits: true,
              },
              [resEnt.id]
            );
            const retireId = `eco_depart_${resEnt.id}`;
            registerProcess(
              d,
              {
                id: retireId,
                kind: 'bifurcate',
                subjectId: resEnt.id,
                watchQuantity: 'enthusiasm',
                operator: '<=',
                threshold: 10,
                consequenceTier: 'L2',
                oncePerThreshold: true,
                transition: {
                  setLifecycle: 'retired',
                  fossilize: true,
                  addTags: ['left_spot', 'fossilized_resident'],
                  emitTopic: 'resident_departed',
                },
                fallbackL2Transition: {
                  setLifecycle: 'dormant',
                  addTags: ['paused_visits'],
                  emitTopic: 'resident_paused',
                },
              },
              [resEnt.id]
            );
            attachProcessesForEntity(d, resEnt.id);
          }
        },
        {
          at: now,
          actor: 'ecology',
          summary: `P0->P2 自然涌现：${anchor.livelihoodLabel} @ ${chosenPlace.label}`,
        }
      );
    }
  }

  // Phase 3.5 (Living v2): Self-propelling multi-slot bottlenecks & neighbor collaboration with ZERO user input!
  if (ecologyMode === 'living_v2') {
    const activeProcs = listConcurrentProcesses(world.tables, { onlyActive: true });
    const wave = getActiveCalendarWave(world.tables, world.seed, now);
    const shouldSparkFriction =
      ambient.weather === 'rain' ||
      ambient.weather === 'frost' ||
      wave.phase === 'prep' ||
      wave.phase === 'peak';

    if (shouldSparkFriction && activeProcs.length > 0) {
      world.mutate(
        'ecology-living-friction',
        (d) => {
          for (const proc of activeProcs.slice(0, 2)) {
            if (proc.status === 'bottlenecked') {
              // Co-present active person (who isn't already occupying a slot) naturally pitches in!
              const alreadyIn = new Set(proc.slots.map((s) => s.occupantActorId).filter(Boolean));
              const helper = d
                .byCap('person')
                .find(
                  (p) =>
                    p.lifecycle === 'active' &&
                    !p.v.dshManaged &&
                    !alreadyIn.has(p.id) &&
                    location(d, p.id) === proc.placeId
                );
              if (helper) {
                joinConcurrentProcessSlot(d, proc.id, helper.id);
              }
              continue;
            }

            const placeEnt = d.entity(proc.placeId);
            const reason =
              ambient.weather === 'rain'
                ? `${placeEnt?.label ?? '现场'}突遇阵雨返潮，手头怕湿的纸箱与布料一个人腾挪不过来`
                : ambient.weather === 'frost'
                  ? `${placeEnt?.label ?? '岸边'}骤然起霜风，防风布与器材单人按不住边角`
                  : `赶上「${wave.title}」${wave.phase === 'prep' ? '筹备紧俏点' : '热闹当口'}，一个人看顾不过来需要搭把手`;

            const opened = openBottleneckAssistSlot(d, proc.id, {
              reason,
              extraSlots: 1,
              notifyPlacePeers: true,
            });
            if (opened) {
              report.bottleneckAssistsOpened?.push(opened.id);
            }
          }
        },
        { at: now, actor: 'ecology', summary: `自发生活卡点与搭手请求 @ ${cal.formatted}` }
      );
    }
  }

  // Phase 4: Occasional seasonal flora / local stall emergence on discovered outdoor places
  const nonPlaceNonPersonActive = world.tables
    .listGroup<EntityState>('entities:all')
    .filter(
      (e) =>
        e.lifecycle === 'active' &&
        !e.caps.includes('place') &&
        !e.caps.includes('person') &&
        !e.tags?.includes('frontier_anchor')
    );

  if (report.seasonChanged && nonPlaceNonPersonActive.length < activePlacesNow.length * 2) {
    const outdoor = activePlacesNow.filter((p) => p.id !== 'room' && p.v.outdoor !== false);
    if (outdoor.length > 0) {
      const targetPlace = outdoor[now % outdoor.length];
      const seasonPool = SEASONAL_FLORA_OR_STALL_DESCS[ambient.season];
      const desc = seasonPool[now % seasonPool.length];
      const compileSeq = world.seq;
      const compiled = await compiler.compile(
        buildNeutralFrontierCompileInput(world, targetPlace.id, desc),
        {
          preferLlm: options.allowLlmCompile ?? false,
          fallbackToTemplateOnInvalid: options.fallbackToTemplateOnInvalid,
          maxOutputTokens: options.compileMaxOutputTokens,
          confirmedByUser: options.confirmedByUser,
          signal: options.signal,
        }
      );
      options.onCompileResult?.({
        phase: 'seasonal',
        placeId: targetPlace.id,
        description: desc,
        result: compiled,
      });
      options.signal?.throwIfAborted();
      if (world.now !== now || world.seq !== compileSeq) return report;
      if (compiled.validation.valid || options.fallbackToTemplateOnInvalid !== false) {
        try {
          const granted = world.grantBlueprint(compiled.blueprint, targetPlace.id);
          report.emergedEntities.push(...granted.spawnedIds);
        } catch (err) {
          if (options.fallbackToTemplateOnInvalid !== false) {
            throw err;
          }
        }
      }
    }
  }

  // Collect any entities currently retired/dormant for telemetry
  for (const e of world.tables.listGroup<EntityState>('entities:all')) {
    if (e.lifecycle === 'retired' || e.lifecycle === 'dormant') {
      report.retiredEntities.push(e.id);
    }
  }

  return report;
}
