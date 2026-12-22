import { randomUUID } from 'node:crypto';
import type {
  AmbientField,
  CalendarTime,
  CompileInput,
  ConsequencePolicy,
  ConsequenceTier,
  DeliveryStage,
  EntityId,
  EntityState,
  HostGrantV2,
  JournalRow,
  ModelBudgetPolicy,
  ModelEndpointConfig,
  ModelUsageReceipt,
  ObservationRecord,
  ProviderProtocol,
  Rc1CompileResult,
  Rc1TargetSpec,
  RelationEdge,
  ScalarValue,
  Season,
  Tick,
  VisualSnapshotV1,
  WeatherCondition,
  WorldScope,
} from '../types.ts';
import {
  capable,
  copy,
  Draft,
  holderOf,
  InMemoryCheckpointStore,
  location,
  Tables,
  visible,
} from '../kernel/index.ts';
import {
  connectPlaces,
  DEFAULT_CAUSAL_WHITELIST,
  getAmbientField,
  getConsequencePolicy,
  setConsequencePolicy,
  setWeather,
} from '../registry/index.ts';
import {
  createMinimalLivingGenesis,
  stepAutonomousEcology,
  World,
} from '../simulation/index.ts';
import { PotentialCompiler } from '../compiler/index.ts';
import { ModelCallError, ModelGateway } from '../models/index.ts';
import {
  compileToRc1Scene,
  exportVisualSnapshot,
  LcaHostBridge,
  VisualProposalRegistry,
  WallClockMapper,
} from '../bridges/index.ts';

export interface BrushPresetOption {
  key: string;
  label: string;
  defaultPlaceId: EntityId;
  description: string;
}

export const RIVER_BEND_BRUSH_PRESETS: BrushPresetOption[] = [
  {
    key: 'winter-cherry',
    label: '冬日野樱树',
    defaultPlaceId: 'west-bank',
    description: '河湾西岸添入一株冬日开花的野樱树，受气温与霜冻节律影响花芽生机',
  },
  {
    key: 'spring-cherry',
    label: '春日野樱树',
    defaultPlaceId: 'west-bank',
    description: '河湾西岸盛放野樱树，微风吹拂花瓣落入缓流回水弯聚成花筏',
  },
  {
    key: 'angler',
    label: '河边钓客',
    defaultPlaceId: 'west-bank',
    description: '携带折叠木凳的河边钓客，随渔获兴致起伏，兴尽收竿退场并保留借出木凳',
  },
  {
    key: 'bookshop',
    label: '街角新书店',
    defaultPlaceId: 'art-shop',
    description: '街角新设旧书铺，随街区客流与经营维持度演化，可承载邻里阅览机会',
  },
];

export interface WorkbenchChatEntry {
  id: string;
  at: Tick;
  formattedTime: string;
  from: string;
  to: EntityId;
  toLabel: string;
  deliveryMode: 'deliver_and_read' | 'draft_only';
  stage: DeliveryStage;
  userText: string;
  replyText: string | null;
  citedRefs: string[];
  modelMode: 'offline' | 'gateway';
}

export interface WorkbenchRuntimeModelRequest {
  useGateway?: boolean;
  protocol?: ProviderProtocol;
  endpointUrl?: string;
  model?: string;
  ephemeralApiKey?: string;
  confirmedByUser?: boolean;
}

export interface WorkbenchErrorDetail {
  summary: string;
  httpStatus: number;
  errorCode: string;
  requestId: string;
  endpointHost?: string;
  protocol?: string;
  timestampIso: string;
}

export class WorkbenchApiError extends Error {
  readonly detail: WorkbenchErrorDetail;

  constructor(detail: WorkbenchErrorDetail) {
    super(detail.summary);
    this.name = 'WorkbenchApiError';
    this.detail = detail;
  }
}

export interface EpistemicSliceView {
  actorId: EntityId;
  label: string;
  placeId: EntityId | null;
  placeLabel: string;
  standingHeightCm: number | null;
  attentionInterests: string[];
  visibleEntities: Array<{
    id: EntityId;
    label: string;
    kind: string;
    lifecycle: string;
    containment: string;
    stateSummary: string;
  }>;
  observations: Array<{
    id: string;
    at: Tick;
    timeLabel: string;
    mode: string;
    topic: string;
    subject: string;
    ref: string;
  }>;
}

export interface WorkbenchSnapshotBundle {
  placeId: EntityId;
  placeLabel: string;
  at: Tick;
  qingxiFirstPerson: {
    snapshot: VisualSnapshotV1 | null;
    rc1: Rc1CompileResult | null;
    note?: string;
  };
  taoziFirstPerson: {
    snapshot: VisualSnapshotV1 | null;
    rc1: Rc1CompileResult | null;
    note?: string;
  };
  thirdPerson: {
    snapshot: VisualSnapshotV1;
    rc1: Rc1CompileResult;
  };
}

export type WorkbenchCartridge = 'minimal' | 'hanaikada';

export interface WorkbenchStateView {
  cartridge?: WorkbenchCartridge;
  scope: WorldScope;
  calendar: CalendarTime;
  ambient: AmbientField;
  policy: ConsequencePolicy;
  modelGateway: {
    mode: 'offline' | 'gateway';
    protocol: ProviderProtocol;
    endpointUrl: string;
    model: string;
    budget: ModelBudgetPolicy;
    usage: {
      requestsUsed: number;
      tokensUsed: number;
      receipts: ModelUsageReceipt[];
    };
  };
  brushPresets: BrushPresetOption[];
  places: Array<{
    id: EntityId;
    label: string;
    adjacentTo: EntityId[];
    traits: Record<string, unknown>;
  }>;
  ledgerEntities: Array<{
    id: EntityId;
    label: string;
    kind: string;
    precision: string;
    lifecycle: string;
    placeId: EntityId | null;
    placeLabel: string;
    holderId: EntityId | null;
    stateRevision: number;
    v: Record<string, unknown>;
  }>;
  recentJournal: Array<{
    seq: number;
    at: Tick;
    timeLabel: string;
    domain: string;
    actor: string | null;
    summary: string;
    changesCount: number;
  }>;
  qingxiSlice: EpistemicSliceView;
  taoziSlice: EpistemicSliceView;
  snapshots: WorkbenchSnapshotBundle;
  chatLog: WorkbenchChatEntry[];
}

export interface WorkbenchSession {
  cartridge?: WorkbenchCartridge;
  scope: WorldScope;
  world: World;
  compiler: PotentialCompiler;
  gateway: ModelGateway;
  tables: Tables;
  store: InMemoryCheckpointStore;
  bridge: LcaHostBridge;
  clockMapper: WallClockMapper;
  proposalRegistry: VisualProposalRegistry;
  policy: ConsequencePolicy;
  ambient: AmbientField;
  seasonIndex: number;
  modelMode: 'offline' | 'gateway';
  gatewayEndpoint: Omit<ModelEndpointConfig, 'apiKey'>;
  budget: ModelBudgetPolicy;
  usage: {
    requestsUsed: number;
    tokensUsed: number;
    receipts: ModelUsageReceipt[];
  };
  chatLog: WorkbenchChatEntry[];
  selectedSnapshotPlaceId: EntityId;
}

export interface WorkbenchAdvanceInput {
  minutes?: number;
  toSeason?: Season;
  weather?: WeatherCondition;
  moveActor?: { actorId: EntityId; toPlaceId: EntityId };
}

export interface WorkbenchDrawInput {
  presetKey?: string;
  description?: string;
  placeId: EntityId;
  runtimeModel?: WorkbenchRuntimeModelRequest;
}

export interface WorkbenchDmInput {
  to: EntityId;
  text: string;
  deliveryMode?: 'deliver_and_read' | 'draft_only';
  runtimeModel?: WorkbenchRuntimeModelRequest;
}

export interface WorkbenchPolicyInput {
  ceiling?: ConsequenceTier;
  l4Confirmed?: boolean;
  modelMode?: 'offline' | 'gateway';
  protocol?: ProviderProtocol;
  endpointUrl?: string;
  model?: string;
  maxRequests?: number;
  maxTotalTokens?: number;
  confirmedByUser?: boolean;
}

export interface WorkbenchSnapshotInput {
  placeId?: EntityId;
  at?: Tick;
  workflow?: string;
  target?: Rc1TargetSpec;
}

export interface WorkbenchHooks {
  advanceTime?: (
    session: WorkbenchSession,
    input: WorkbenchAdvanceInput
  ) => Promise<JournalRow[]> | JournalRow[];
  drawElement?: (
    session: WorkbenchSession,
    input: WorkbenchDrawInput
  ) => Promise<{ spawnedIds: EntityId[]; summary: string }> | { spawnedIds: EntityId[]; summary: string };
  sendDm?: (
    session: WorkbenchSession,
    input: WorkbenchDmInput
  ) => Promise<WorkbenchChatEntry> | WorkbenchChatEntry;
  setPolicy?: (
    session: WorkbenchSession,
    input: WorkbenchPolicyInput
  ) => Promise<ConsequencePolicy> | ConsequencePolicy;
  exportSnapshots?: (
    session: WorkbenchSession,
    input: WorkbenchSnapshotInput
  ) => Promise<WorkbenchSnapshotBundle> | WorkbenchSnapshotBundle;
}

const SEASONS_ORDER: Season[] = ['spring', 'summer', 'autumn', 'winter'];
const SEASON_CN: Record<Season, string> = {
  spring: '春',
  summer: '夏',
  autumn: '秋',
  winter: '冬',
};

export function computeCalendarTime(tick: Tick, seasonOverride?: Season): CalendarTime {
  const dayZeroBased = Math.floor(tick / 1440);
  const day = dayZeroBased + 13; // Spring Day 13 baseline
  const minuteOfDay = ((tick % 1440) + 1440) % 1440;
  const hour = Math.floor(minuteOfDay / 60);
  const minute = minuteOfDay % 60;
  const seasonIdx = Math.floor(dayZeroBased / 30) % 4;
  const season = seasonOverride ?? SEASONS_ORDER[seasonIdx];
  const dayOfSeason = (dayZeroBased % 30) + 13;
  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  return {
    tick,
    day,
    minuteOfDay,
    hour,
    minute,
    season,
    dayOfSeason,
    formatted: `${SEASON_CN[season]}季第 ${day} 天 ${hh}:${mm}`,
  };
}

function commitSessionDraft(
  session: WorkbenchSession,
  draft: Draft,
  domain: string,
  actor: string | null,
  summary: string
): JournalRow | null {
  if (!draft.hasChanges()) return null;
  return session.world.commitDraft(draft, domain, actor, summary);
}

/**
 * Scrubs any potential secret / API key tokens from diagnostic strings so errors never leak keys.
 */
export function scrubSecrets(raw: string, explicitKey?: string): string {
  let out = raw;
  if (explicitKey && explicitKey.length >= 4) {
    out = out.split(explicitKey).join('[REDACTED]');
  }
  out = out.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]');
  out = out.replace(/sk-[A-Za-z0-9_-]{8,}/g, '[REDACTED_KEY]');
  out = out.replace(/key=[A-Za-z0-9_-]{6,}/gi, 'key=[REDACTED]');
  return out;
}

/**
 * Preloads "River-Bend Town" (`河湾小镇`) onto `Tables` & `InMemoryCheckpointStore`.
 */
export function createRiverBendSession(): WorkbenchSession {
  const initialTick = 780; // 13:00
  const tables = new Tables();
  const d = new Draft(tables, initialTick, 'genesis-river-bend');

  // 1. Places
  d.spawnEntity({
    id: 'west-bank',
    label: '河湾西岸',
    kind: 'place',
    caps: ['place', 'anchor', 'surface'],
    precision: 'P3',
    v: { waterSurface: '细碎反光', drainage: '通畅', crowd: 2 },
    profile: {
      referencePlane: 'river_datum_0',
      heightAbovePlaneCm: 120,
      orientation: 'west',
    },
  });

  d.spawnEntity({
    id: 'slow-bend',
    label: '缓流回水弯',
    kind: 'place',
    caps: ['place', 'anchor', 'liquid', 'catcher'],
    precision: 'P3',
    v: { water: true, waterSurface: '回水缓旋', petals: 0, flowRate: 2, raftFormed: false },
    profile: {
      referencePlane: 'river_datum_0',
      heightAbovePlaneCm: 0,
      orientation: 'west',
    },
  });

  d.spawnEntity({
    id: 'wood-bridge',
    label: '下游木桥',
    kind: 'place',
    caps: ['place', 'anchor', 'surface', 'connector'],
    precision: 'P3',
    v: { railingHeightCm: 105, bridgeDeck: '干燥木板', crowd: 1 },
    profile: {
      referencePlane: 'river_datum_0',
      heightAbovePlaneCm: 180,
      orientation: 'south',
    },
  });

  d.spawnEntity({
    id: 'art-shop',
    label: '街角画材铺',
    kind: 'place',
    caps: ['place', 'anchor', 'surface', 'market', 'shelter'],
    precision: 'P3',
    v: { open: true, stock: 12, drainage: '檐沟净爽' },
    profile: {
      referencePlane: 'street_datum_0',
      heightAbovePlaneCm: 0,
      orientation: 'east',
    },
  });

  d.spawnEntity({
    id: 'tea-room',
    label: '临河茶室',
    kind: 'place',
    caps: ['place', 'anchor', 'surface', 'shelter'],
    precision: 'P3',
    v: { open: true, teaWarmthC: 68, windowSeatFree: true },
    profile: {
      referencePlane: 'street_datum_0',
      heightAbovePlaneCm: 30,
      orientation: 'north',
    },
  });

  // Adjacency & route topology (registers both `route:*` and bidirectional `adjacent` links)
  const routePairs: Array<[EntityId, EntityId, number]> = [
    ['west-bank', 'slow-bend', 3],
    ['slow-bend', 'wood-bridge', 4],
    ['west-bank', 'wood-bridge', 5],
    ['west-bank', 'art-shop', 6],
    ['art-shop', 'tea-room', 4],
    ['wood-bridge', 'tea-room', 5],
  ];
  for (const [a, b, travelTicks] of routePairs) {
    connectPlaces(d, { from: a, to: b, travelTicks, bidirectional: true, mode: 'walk' });
  }

  // Canonical L1 substrate ambient & consequence policy inside genesis Tables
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
    bondedEntities: ['t', 'q'],
    havenPlaces: ['tea-room', 'art-shop'],
    offlineCatchupSafe: true,
    l4Confirmed: false,
  });

  // 2. Residents & Routine Entities
  d.spawnEntity({
    id: 't',
    label: '桃子',
    kind: 'resident',
    caps: ['person'],
    precision: 'P3',
    tags: ['bonded'],
    v: { mood: '轻快', activity: '临窗温茶' },
    profile: {
      standingHeightCm: 161,
      heightBasis: 'character-profile',
      dominantHand: 'right',
      reachCm: 196,
      referencePlane: 'floor_0',
      features: [
        { name: 'hair_ribbon', side: 'left', detail: '米白细发带', since: 0, basis: 'preset' },
      ],
    },
    attention: {
      interests: ['companion', 'schedule', 'bridge_view', 'tea'],
    },
  });

  d.spawnEntity({
    id: 'q',
    label: '晴汐',
    kind: 'resident',
    caps: ['person'],
    precision: 'P3',
    tags: ['bonded'],
    v: { mood: '专注写生', activity: '观察河湾水色' },
    profile: {
      standingHeightCm: 155,
      heightBasis: 'character-profile',
      dominantHand: 'right',
      reachCm: 189,
      referencePlane: 'floor_0',
      features: [
        { name: 'cuff_pigment', side: 'right', detail: '袖口群青颜料痕', since: 0, basis: 'preset' },
      ],
    },
    attention: {
      interests: ['flora', 'color', 'water_surface'],
    },
  });

  d.spawnEntity({
    id: 'k',
    label: '画材店主',
    kind: 'resident',
    caps: ['person'],
    precision: 'P2',
    v: { activity: '清点画布与檐沟排水' },
    profile: {
      standingHeightCm: 174,
      heightBasis: 'character-profile',
      dominantHand: 'right',
      reachCm: 212,
      referencePlane: 'floor_0',
    },
    attention: {
      interests: ['stock', 'drainage'],
    },
  });

  d.spawnEntity({
    id: 'ferry',
    label: '渡船节律',
    kind: 'ferry_boat',
    caps: ['routine', 'vessel', 'surface'],
    precision: 'P1',
    v: { cycleMinutes: 20, phase: '待发航', wakeStrength: 2 },
  });

  d.spawnEntity({
    id: 'riverbank-crowd',
    label: '河岸散步人群',
    kind: 'crowd_pool',
    caps: ['routine'],
    precision: 'P0',
    v: { headcountBand: '三两行人', density: 2 },
  });

  // 3. Props & E06 Private Pouch (`paper-bag` held by Qingxi)
  d.spawnEntity({
    id: 'paper-bag',
    label: '晴汐的牛皮纸袋',
    kind: 'pouch',
    caps: ['portable', 'pouch'],
    precision: 'P3',
    v: { material: '厚牛皮纸', stateRevision: 1 },
  });

  d.spawnEntity({
    id: 'sketch-note',
    label: '晴汐私人速写便笺',
    kind: 'note',
    caps: ['portable'],
    precision: 'P3',
    v: {
      noteSummary: '回水弯冷暖色标草记',
      privateTo: 'q',
      stateRevision: 1,
    },
  });

  d.spawnEntity({
    id: 'shop-easel',
    label: '画材铺木画架',
    kind: 'easel',
    caps: ['portable', 'surface', 'rigid', 'anchor'],
    precision: 'P2',
    v: { mass: 3, area: 2, limit: 5, seat: 'flat', stateRevision: 1 },
  });

  // Placements & social bonds
  d.link('at', 't', 'tea-room');
  d.link('at', 'q', 'west-bank');
  d.link('at', 'k', 'art-shop');
  d.link('at', 'ferry', 'slow-bend');
  d.link('at', 'riverbank-crowd', 'west-bank');
  d.link('at', 'shop-easel', 'art-shop');
  d.link('owner', 'shop-easel', 'k');

  d.link('held', 'paper-bag', 'q');
  d.link('owner', 'paper-bag', 'q');
  d.link('inside', 'sketch-note', 'paper-bag');
  d.link('owner', 'sketch-note', 'q');

  d.link('bonded', 't', 'q');
  d.link('bonded', 'q', 't');
  d.link('acquainted', 'q', 'k');
  d.link('acquainted', 't', 'k');

  // Initial asymmetric observations
  d.notice({
    id: 'obs-q-water-780',
    who: 'q',
    at: initialTick,
    placeId: 'west-bank',
    mode: 'seen',
    topic: '西岸水面细碎反光，回水弯流速平缓',
    subject: 'slow-bend',
    ref: 'genesis-water',
  });

  d.notice({
    id: 'obs-t-tea-780',
    who: 't',
    at: initialTick,
    placeId: 'tea-room',
    mode: 'seen',
    topic: '茶室北窗可望见下游木桥一角，红茶温热',
    subject: 'tea-room',
    ref: 'genesis-tea',
  });

  d.notice({
    id: 'obs-k-stock-780',
    who: 'k',
    at: initialTick,
    placeId: 'art-shop',
    mode: 'seen',
    topic: '铺内画布存量十二卷，门前排水沟畅通',
    subject: 'art-shop',
    ref: 'genesis-shop',
  });

  const genesisRow = d.toJournalRow(1, 'genesis', 'host', '载入河湾小镇初态');
  tables.apply(genesisRow);

  const policy = getConsequencePolicy(tables);
  const scope: WorldScope = {
    world: 'river-bend-town',
    branch: 'main',
    epoch: 1,
    rulesVersion: '2.0.0',
    policyVersion: policy.version,
  };

  const store = new InMemoryCheckpointStore({
    epoch: 1,
    initialAt: initialTick,
    initialTables: tables.toSnapshot(),
    checkpointInterval: 16,
    worldSeed: 'river-bend-town',
  });

  const world = new World({
    scope,
    tables,
    store,
    seed: 'river-bend-town',
  });

  const clockMapper = new WallClockMapper({
    anchorWallMs: Date.UTC(2026, 3, 13, 5, 0, 0),
    anchorTick: initialTick,
  });

  const bridge = new LcaHostBridge({
    scope,
    tables,
    store,
    clockMapper,
    externalExportAllowed: true,
  });

  const ambient: AmbientField = {
    ...getAmbientField(tables, initialTick),
    crowdDensityByPlace: {
      'west-bank': 2,
      'slow-bend': 0,
      'wood-bridge': 1,
      'art-shop': 2,
      'tea-room': 2,
    },
  };

  const budget: ModelBudgetPolicy = {
    maxRequests: 10,
    maxTotalTokens: 8000,
    requireExplicitConfirmation: true,
    confirmedByUser: false,
  };

  const gateway = new ModelGateway({ mode: 'offline' }, { budget });
  const compiler = new PotentialCompiler();

  return {
    cartridge: 'hanaikada',
    scope,
    world,
    compiler,
    gateway,
    tables,
    store,
    bridge,
    clockMapper,
    proposalRegistry: new VisualProposalRegistry({ enabled: false }),
    policy,
    ambient,
    seasonIndex: 0,
    modelMode: 'offline',
    gatewayEndpoint: {
      mode: 'chat-completion',
      url: 'https://api.openai.com/v1/chat/completions',
      model: 'gpt-4o-mini',
      maxOutputTokens: 256,
      timeoutMs: 12_000,
    },
    budget,
    usage: {
      requestsUsed: 0,
      tokensUsed: 0,
      receipts: [],
    },
    chatLog: [],
    selectedSnapshotPlaceId: 'west-bank',
  };
}

/**
 * Preloads the pure Minimal Living-World Genesis (`Phase 0.1`):
 * ONLY `room`, `coast`, `swing`, 3 frontier anchors, P0 regional crowd, and `taozi` (`P3`).
 */
export function createMinimalWorkbenchSession(): WorkbenchSession {
  const initialTick = 480;
  const world = createMinimalLivingGenesis({
    scope: {
      world: 'minimal-living-world',
      branch: 'main',
      epoch: 1,
      rulesVersion: '2.0.0',
    },
    seed: 'minimal-living-world',
    initialAt: initialTick,
    startSeason: 'spring',
    includeTaoziRoutine: true,
  });

  const tables = world.tables;
  const store = world.store as InMemoryCheckpointStore;
  const policy = getConsequencePolicy(tables);
  const scope = world.scope;

  const clockMapper = new WallClockMapper({
    anchorWallMs: Date.UTC(2026, 3, 13, 0, 0, 0),
    anchorTick: initialTick,
  });

  const bridge = new LcaHostBridge({
    scope,
    tables,
    store,
    clockMapper,
    externalExportAllowed: true,
  });

  const ambient: AmbientField = {
    ...getAmbientField(tables, initialTick),
  };

  const budget: ModelBudgetPolicy = {
    maxRequests: 10,
    maxTotalTokens: 8000,
    requireExplicitConfirmation: true,
    confirmedByUser: false,
  };

  const gateway = new ModelGateway({ mode: 'offline' }, { budget });
  const compiler = new PotentialCompiler();

  return {
    cartridge: 'minimal',
    scope,
    world,
    compiler,
    gateway,
    tables,
    store,
    bridge,
    clockMapper,
    proposalRegistry: new VisualProposalRegistry({ enabled: false }),
    policy,
    ambient,
    seasonIndex: 0,
    modelMode: 'offline',
    gatewayEndpoint: {
      mode: 'chat-completion',
      url: 'https://api.openai.com/v1/chat/completions',
      model: 'gpt-4o-mini',
      maxOutputTokens: 256,
      timeoutMs: 12_000,
    },
    budget,
    usage: {
      requestsUsed: 0,
      tokensUsed: 0,
      receipts: [],
    },
    chatLog: [],
    selectedSnapshotPlaceId: 'coast',
  };
}

/**
 * Triggers autonomous ecology heartbeat in minimal cartridge mode when due or when a frontier is ready.
 */
export async function advanceMinimalEcologyIfDue(session: WorkbenchSession): Promise<void> {
  if (session.cartridge !== 'minimal') return;
  const pendingHb = session.tables.getRecord<Tick>('meta:ecologyHeartbeatPendingAt');
  const hasReadyFrontier = session.tables
    .listGroup<EntityState>('entities:all')
    .some((e) => {
      if (e.lifecycle !== 'active' || !e.tags?.includes('frontier_anchor') || e.v.expanded === true) {
        return false;
      }
      if (session.tables.getRecord(`ecology:pendingFrontier:${e.id}`) !== null) return true;
      const footfall = typeof e.v.discoveryFootfall === 'number' ? e.v.discoveryFootfall : 0;
      const threshold = typeof e.v.discoveryThreshold === 'number' ? e.v.discoveryThreshold : 3;
      return footfall >= threshold;
    });

  if (pendingHb !== null || hasReadyFrontier) {
    await stepAutonomousEcology(session.world, session.compiler, {
      allowLlmCompile: false,
    });
  }
}

/**
 * Built-in standalone causal simulation advance fallback (operates cleanly on L0 `Tables` + L6 `LcaHostBridge`).
 */
export function defaultAdvanceTime(
  session: WorkbenchSession,
  input: WorkbenchAdvanceInput
): JournalRow[] {
  const rows: JournalRow[] = [];
  const startTick = session.world.now;
  const seqBefore = session.store.getLatestSeq();

  if (input.weather || input.toSeason) {
    let tempC = session.ambient.temperatureC;
    if (input.toSeason) {
      const targetIdx = SEASONS_ORDER.indexOf(input.toSeason);
      if (targetIdx >= 0) {
        session.seasonIndex = targetIdx;
        session.ambient.season = input.toSeason;
        if (input.toSeason === 'winter') tempC = 2;
        if (input.toSeason === 'spring') tempC = 16;
        if (input.toSeason === 'summer') tempC = 27;
        if (input.toSeason === 'autumn') tempC = 14;
      }
    }
    if (input.weather) {
      session.ambient.weather = input.weather;
      if (input.weather === 'frost') tempC = 1;
      else if (input.weather === 'rain') tempC = 11;
      else if (input.weather === 'clear') tempC = 19;
      else tempC = 15;
    }
    session.ambient.temperatureC = tempC;
    const weatherRow = session.world.mutate(
      'ambient',
      (wd) => {
        setWeather(wd, {
          ...(input.toSeason ? { season: input.toSeason } : {}),
          ...(input.weather ? { weather: input.weather } : {}),
          temperatureC: tempC,
        });
      },
      { actor: 'host', summary: `调整环境：${session.ambient.season}/${session.ambient.weather}` }
    );
    if (weatherRow) rows.push(weatherRow);
  }

  let deltaMinutes = Math.max(1, Math.min(43_200, input.minutes ?? 10));
  if (input.toSeason && input.minutes === undefined) {
    deltaMinutes = 60;
  }

  const targetTick = startTick + deltaMinutes;

  // Execute real L2 World simulation & compiled ProcessSpecs up to targetTick
  session.world.stepUntilDecision(targetTick, {
    fastForwardQuietIntervals: true,
    isOfflineCatchup: false,
  });
  const worldSettledSeqAfter = session.store.getLatestSeq();
  if (worldSettledSeqAfter > seqBefore + rows.length) {
    const newWorldRows = session.store
      .listRows(seqBefore + 1, worldSettledSeqAfter)
      .filter((r) => !rows.some((existing) => existing.seq === r.seq));
    rows.push(...newWorldRows);
  }

  const d = new Draft(session.tables, targetTick, `sim-step-${targetTick}`);

  if (input.moveActor) {
    const actor = d.entity(input.moveActor.actorId);
    const dest = d.entity(input.moveActor.toPlaceId);
    if (actor && dest && capable(actor, 'person') && capable(dest, 'place')) {
      d.unlink('at', actor.id, null);
      d.unlink('on', actor.id, null);
      d.link('at', actor.id, dest.id);
      d.alter(actor.id, { activity: `抵达${dest.label}` });
      session.selectedSnapshotPlaceId = dest.id;
    }
  }

  // 1. Flora & Cherry Petal Drift -> Slow-Bend Hanaikada (`花筏`)
  const floras = d.byCap('flora');
  const slowBend = d.entity('slow-bend');
  let newlyFallenPetals = 0;

  for (const tree of floras) {
    if (tree.lifecycle !== 'active') continue;
    const bloom = typeof tree.v.bloom === 'number' ? tree.v.bloom : 0;
    const vitality = typeof tree.v.budVitality === 'number' ? tree.v.budVitality : 5;

    if (session.ambient.season === 'winter' || session.ambient.weather === 'frost') {
      // Frost dormancy under L1/L2 warm protection: frostbruised buds grow leaves next cycle rather than dying
      const nextBloom = Math.max(0, bloom - 2);
      const nextVit = Math.max(2, vitality - 1);
      d.alter(tree.id, {
        bloom: nextBloom,
        budVitality: nextVit,
        frostNote: nextBloom === 0 ? '受霜转入休眠，来年长叶待护养' : '冬寒微敛花瓣',
      });
    } else if (bloom > 0) {
      const shed = Math.min(bloom, Math.max(1, Math.floor(deltaMinutes / 5)));
      newlyFallenPetals += shed;
      d.alter(tree.id, {
        bloom: Math.max(1, bloom - Math.floor(shed / 2)),
        fallenPetals: ((typeof tree.v.fallenPetals === 'number' ? tree.v.fallenPetals : 0) + shed),
      });
    }
  }

  // 2. Ferry wake & water bend petal accumulation
  const ferry = d.entity('ferry');
  const ferryPassing = Math.floor(targetTick / 20) > Math.floor(startTick / 20);
  if (ferry) {
    d.alter('ferry', {
      phase: ferryPassing ? '划过回水弯激起尾浪' : '停靠下游待发',
    });
  }

  if (slowBend) {
    const prevPetals = typeof slowBend.v.petals === 'number' ? slowBend.v.petals : 0;
    let totalPetals = prevPetals + newlyFallenPetals;
    if (ferryPassing && newlyFallenPetals === 0 && totalPetals > 0) {
      // Ferry wake disperses unreplenished petal raft
      totalPetals = Math.max(0, totalPetals - 3);
    }
    const raftFormed = totalPetals >= 3;
    d.alter('slow-bend', {
      petals: totalPetals,
      raftFormed,
      waterSurface: raftFormed ? '粉白花筏聚于缓流弯道' : '回水清亮微澜',
    });

    const qPlace = location(d, 'q');
    if (raftFormed && (qPlace === 'west-bank' || qPlace === 'slow-bend')) {
      d.notice({
        id: `obs-q-raft-${targetTick}`,
        who: 'q',
        at: targetTick,
        placeId: qPlace,
        mode: 'seen',
        topic: `回水弯聚起花筏（花瓣量 ${totalPetals}），水色映出粉白边线`,
        subject: 'slow-bend',
        ref: `raft-${targetTick}`,
      });
      // Qingxi saves one petal into her private paper bag if not saved yet
      if (d.entity('saved-petal') === null && d.entity('paper-bag') !== null) {
        d.spawnEntity({
          id: 'saved-petal',
          label: '晴汐拾起的樱花瓣',
          kind: 'petal',
          caps: ['portable', 'organic'],
          v: { moisture: 4, stateRevision: 1 },
        });
        d.link('inside', 'saved-petal', 'paper-bag');
        d.link('owner', 'saved-petal', 'q');
      }
    }

    const tPlace = location(d, 't');
    if (tPlace === 'wood-bridge' || tPlace === 'west-bank' || tPlace === 'slow-bend') {
      if (raftFormed) {
        d.notice({
          id: `obs-t-raft-${targetTick}`,
          who: 't',
          at: targetTick,
          placeId: tPlace,
          mode: 'seen',
          topic: `在${d.entity(tPlace)?.label ?? tPlace}亲眼看见水面花筏顺缓流旋动`,
          subject: 'slow-bend',
          ref: `t-sight-raft-${targetTick}`,
        });
      } else if (ferryPassing && prevPetals >= 3) {
        d.notice({
          id: `obs-t-missed-${targetTick}`,
          who: 't',
          at: targetTick,
          placeId: tPlace,
          mode: 'seen',
          topic: '渡船尾浪刚过，水面零星散落几片花瓣，花带已散开',
          subject: 'slow-bend',
          ref: `t-wake-${targetTick}`,
        });
      }
    }
  }

  // 3. Non-bonded Angler lifecycle & L2 fossilization (`[◇ 退场化石 RETIRED]`)
  for (const ent of session.tables.listGroup<EntityState>('entities:all')) {
    if (ent.kind === 'angler' && ent.lifecycle === 'active') {
      const interest = typeof ent.v.interest === 'number' ? ent.v.interest : 3;
      const nextInterest = Math.max(0, interest - (session.ambient.weather === 'rain' ? 2 : 1));
      if (nextInterest <= 0 && session.policy.ceiling !== 'L1') {
        // L2 allows unbonded angler to pack up rod and retire peacefully while leaving borrowed/placed stool intact!
        d.retireEntity(ent.id, 'retired', '连续空篓后温和收竿换钓点');
        const qPlace = location(d, 'q');
        if (qPlace === 'west-bank') {
          d.notice({
            id: `obs-q-angler-left-${targetTick}`,
            who: 'q',
            at: targetTick,
            placeId: 'west-bank',
            mode: 'seen',
            topic: `${ent.label}收起鱼竿离开西岸，木凳留在岸边石阶`,
            subject: ent.id,
            ref: `angler-retire-${targetTick}`,
          });
        }
      } else {
        d.alter(ent.id, {
          interest: Math.max(1, nextInterest),
          activity: nextInterest <= 1 ? '准备收竿歇息' : '静坐看浮漂',
        });
      }
    }

    if (ent.kind === 'bookshop' && ent.lifecycle === 'active') {
      const upkeep = typeof ent.v.upkeep === 'number' ? ent.v.upkeep : 5;
      const crowdBoost = session.ambient.weather === 'clear' ? 1 : -1;
      const nextUpkeep = Math.max(0, Math.min(10, upkeep + crowdBoost));
      if (nextUpkeep === 0 && session.policy.ceiling !== 'L1') {
        d.alter(ent.id, { upkeep: 0, open: false, statusNote: '暂停营业盘点旧书' });
      } else {
        d.alter(ent.id, { upkeep: Math.max(1, nextUpkeep), open: true });
      }
    }
  }

  // 4. Shopkeeper asymmetric drainage / stock check
  if (session.ambient.weather === 'rain' && d.entity('art-shop') && d.entity('k')) {
    d.alter('art-shop', { drainage: '雨天落水口微堵，店主已清扫' });
    d.notice({
      id: `obs-k-rain-${targetTick}`,
      who: 'k',
      at: targetTick,
      placeId: 'art-shop',
      mode: 'seen',
      topic: '阵雨冲来落叶，已疏通画材铺门前排水口并把画布移入内架',
      subject: 'art-shop',
      ref: `k-drain-${targetTick}`,
    });
  }

  const committed = commitSessionDraft(
    session,
    d,
    'world-advance',
    'clock',
    `推进 ${deltaMinutes} 分钟至 ${computeCalendarTime(targetTick, session.ambient.season).formatted}`
  );
  if (committed) rows.push(committed);
  return rows;
}

const CAUSAL_REJECT_PATTERNS = [
  /想念.*变干/,
  /祈祷.*开花/,
  /瞬移/,
  /时光倒流/,
  /自动好感/,
];

/**
 * Built-in Runtime Brush ("落笔添元素") deterministic compiler & spawner.
 */
export function defaultDrawElement(
  session: WorkbenchSession,
  input: WorkbenchDrawInput
): { spawnedIds: EntityId[]; summary: string } {
  const now = session.store.getCursor();
  const preset = input.presetKey
    ? RIVER_BEND_BRUSH_PRESETS.find((p) => p.key === input.presetKey)
    : undefined;

  const description = (input.description?.trim() || preset?.description || '').trim();
  if (!description) {
    throw new WorkbenchApiError({
      summary: '落笔内容为空，需填写元素描述或点选快捷预设',
      httpStatus: 400,
      errorCode: 'EMPTY_BRUSH_INPUT',
      requestId: `req_${randomUUID().slice(0, 8)}`,
      timestampIso: new Date().toISOString(),
    });
  }

  for (const pat of CAUSAL_REJECT_PATTERNS) {
    if (pat.test(description)) {
      throw new WorkbenchApiError({
        summary: `日常物理因果校验拦截：拒绝跨过物性直接由心念篡改结果（"${description}"）`,
        httpStatus: 422,
        errorCode: 'CAUSAL_WHITELIST_REJECTED',
        requestId: `req_${randomUUID().slice(0, 8)}`,
        timestampIso: new Date().toISOString(),
      });
    }
  }

  const placeEnt = session.tables.getRecord<EntityState>(`e:${input.placeId}`);
  if (!placeEnt || !capable(placeEnt, 'place')) {
    throw new WorkbenchApiError({
      summary: `目标地点不存在：${input.placeId}`,
      httpStatus: 400,
      errorCode: 'INVALID_PLACE',
      requestId: `req_${randomUUID().slice(0, 8)}`,
      timestampIso: new Date().toISOString(),
    });
  }

  // Compile through real L4 PotentialCompiler + validateBlueprint, then materialize via L2 World.grantBlueprint
  const adjacentPlaces = session.tables
    .listGroup<RelationEdge>(`g:adjacent:${placeEnt.id}:*`)
    .map((edge) => {
      const adjEnt = session.tables.getRecord<EntityState>(`e:${edge.to}`);
      const adjTraits: Record<string, ScalarValue> = {};
      if (adjEnt) {
        for (const [k, v] of Object.entries(adjEnt.v)) {
          if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v === null) {
            adjTraits[k] = v;
          }
        }
      }
      return {
        id: edge.to,
        label: adjEnt?.label ?? edge.to,
        traits: adjTraits,
      };
    });

  const placeTraits: Record<string, ScalarValue> = {};
  for (const [k, v] of Object.entries(placeEnt.v)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v === null) {
      placeTraits[k] = v;
    }
  }

  const compileInput: CompileInput = {
    elementDescription: description,
    placeId: placeEnt.id,
    placeLabel: placeEnt.label,
    placeTraits,
    adjacentPlaces,
    calendar: computeCalendarTime(now, session.ambient.season),
    ambient: copy(session.ambient),
    registeredQuantities: session.world.quantityRegistry.list(),
    consequenceCeiling: session.policy.ceiling,
    causalWhitelist: [...DEFAULT_CAUSAL_WHITELIST],
  };

  const compiled = session.compiler.compileSync(compileInput);
  if (!compiled.validation.valid) {
    throw new WorkbenchApiError({
      summary: `入场潜质编译拦截：${compiled.validation.errors.join('；')}`,
      httpStatus: 422,
      errorCode: 'CAUSAL_WHITELIST_REJECTED',
      requestId: `req_${randomUUID().slice(0, 8)}`,
      timestampIso: new Date().toISOString(),
    });
  }

  const blueprint = copy(compiled.blueprint);
  // Harmonize workbench showcase labels & initial quantities on built-in quick presets
  if (input.presetKey === 'winter-cherry' && blueprint.entities[0]) {
    blueprint.entities[0].label = '冬日野樱树';
    blueprint.entities[0].v = {
      ...blueprint.entities[0].v,
      bloom: 5,
      budVitality: 7,
      fallenPetals: 0,
      plantedSeason: 'winter',
    };
  } else if (input.presetKey === 'spring-cherry' && blueprint.entities[0]) {
    blueprint.entities[0].label = '春日野樱树';
    blueprint.entities[0].v = {
      ...blueprint.entities[0].v,
      bloom: 9,
      budVitality: 9,
      fallenPetals: 2,
      plantedSeason: 'spring',
    };
  } else if (input.presetKey === 'angler') {
    for (const entSpec of blueprint.entities) {
      if (entSpec.kind === 'angler') {
        entSpec.label = '河边钓客';
        entSpec.v = { ...entSpec.v, interest: 2, catchCount: 0, activity: '支竿垂钓' };
      } else if (entSpec.kind === 'folding_stool' || entSpec.kind === 'stool') {
        entSpec.kind = 'stool';
        entSpec.label = '钓客的折叠木凳';
      }
    }
  } else if (input.presetKey === 'bookshop' && blueprint.entities[0]) {
    blueprint.entities[0].label = '街角新书店';
    blueprint.entities[0].v = { ...blueprint.entities[0].v, upkeep: 5, booksStock: 18, open: true };
  }

  const granted = session.world.grantBlueprint(blueprint, placeEnt.id);
  const spawnedIds = granted.spawnedIds;
  const primaryLabel =
    (spawnedIds[0] ? session.tables.getRecord<EntityState>(`e:${spawnedIds[0]}`)?.label : null) ??
    description.slice(0, 18);
  const summary =
    spawnedIds.length > 1
      ? `于${placeEnt.label}落笔添入「${primaryLabel}」等 ${spawnedIds.length} 项元素`
      : `于${placeEnt.label}落笔添入「${primaryLabel}」(${spawnedIds[0] ?? 'none'})`;

  session.selectedSnapshotPlaceId = placeEnt.id;
  return { spawnedIds, summary };
}

async function callLiveGatewayReply(
  session: WorkbenchSession,
  recipient: EntityState,
  slice: EpistemicSliceView,
  userText: string,
  runtimeModel: WorkbenchRuntimeModelRequest
): Promise<{ replyText: string; receipt: ModelUsageReceipt }> {
  const reqId = `gw_${randomUUID().slice(0, 10)}`;
  const confirmed = Boolean(runtimeModel.confirmedByUser || session.budget.confirmedByUser);
  if (!confirmed) {
    throw new WorkbenchApiError({
      summary: '外部付费模型调用已拦截：需先勾选二次确认开关方可发起真实网络请求',
      httpStatus: 403,
      errorCode: 'BUDGET_CONFIRMATION_REQUIRED',
      requestId: reqId,
      timestampIso: new Date().toISOString(),
    });
  }

  if (session.usage.requestsUsed >= session.budget.maxRequests) {
    throw new WorkbenchApiError({
      summary: `请求次数已达硬上限（${session.usage.requestsUsed} / ${session.budget.maxRequests}）`,
      httpStatus: 429,
      errorCode: 'BUDGET_REQUEST_CAP_EXCEEDED',
      requestId: reqId,
      timestampIso: new Date().toISOString(),
    });
  }

  if (session.usage.tokensUsed >= session.budget.maxTotalTokens) {
    throw new WorkbenchApiError({
      summary: `Token 消耗已达硬上限（${session.usage.tokensUsed} / ${session.budget.maxTotalTokens}）`,
      httpStatus: 429,
      errorCode: 'BUDGET_TOKEN_CAP_EXCEEDED',
      requestId: reqId,
      timestampIso: new Date().toISOString(),
    });
  }

  const apiKey = runtimeModel.ephemeralApiKey?.trim() ?? '';
  const endpointUrl = (runtimeModel.endpointUrl || session.gatewayEndpoint.url || '').trim();
  const modelName = (runtimeModel.model || session.gatewayEndpoint.model || 'gpt-4o-mini').trim();
  const protocol = runtimeModel.protocol || session.gatewayEndpoint.mode || 'chat-completion';

  if (!endpointUrl) {
    throw new WorkbenchApiError({
      summary: '模型网关地址为空，需填写有效 HTTPS/HTTP Endpoint',
      httpStatus: 400,
      errorCode: 'MISSING_GATEWAY_ENDPOINT',
      requestId: reqId,
      protocol,
      timestampIso: new Date().toISOString(),
    });
  }

  if (!apiKey) {
    throw new WorkbenchApiError({
      summary: '缺少会话级 API Key，真实网关模式拒绝无凭据外发',
      httpStatus: 401,
      errorCode: 'MISSING_EPHEMERAL_API_KEY',
      requestId: reqId,
      protocol,
      timestampIso: new Date().toISOString(),
    });
  }

  let endpointHost = 'unknown-host';
  try {
    endpointHost = new URL(endpointUrl).host;
  } catch {
    throw new WorkbenchApiError({
      summary: '模型网关 URL 格式无效',
      httpStatus: 400,
      errorCode: 'INVALID_ENDPOINT_URL',
      requestId: reqId,
      protocol,
      timestampIso: new Date().toISOString(),
    });
  }

  const epistemicContext = slice.observations
    .slice(-8)
    .map((o) => `[${o.mode.toUpperCase()} @ ${o.timeLabel} ref=${o.ref}] ${o.topic}`)
    .join('\n');

  const systemPrompt = [
    `你是河湾小镇的居民「${recipient.label}」，身处「${slice.placeLabel}」。`,
    '严格只根据下方列出的本人亲见(SEEN)与听说(HEARD)记录作答；记录外的事坦诚表示自己没见到或不知道，严禁把听说当成亲眼看见，严禁提及任何未列出的他人私密物品。',
    '只输出严格 JSON：{"replyText": "两到三句简洁中文"}。',
    '本人见闻账本：',
    epistemicContext || '（暂无额外见闻）',
  ].join('\n');

  // Route through canonical L5 ModelGateway with ephemeral per-call key (never persisted)
  const remainingReqs = Math.max(1, session.budget.maxRequests - session.usage.requestsUsed);
  const remainingTokens = Math.max(1, session.budget.maxTotalTokens - session.usage.tokensUsed);
  const ephemeralGw = new ModelGateway(
    {
      mode: protocol,
      url: endpointUrl,
      model: modelName,
      apiKey,
      maxOutputTokens: session.gatewayEndpoint.maxOutputTokens ?? 256,
      timeoutMs: session.gatewayEndpoint.timeoutMs ?? 12_000,
    },
    {
      budget: {
        maxRequests: remainingReqs,
        maxTotalTokens: remainingTokens,
        requireExplicitConfirmation: true,
        confirmedByUser: confirmed,
      },
    }
  );

  try {
    const { data, receipt } = await ephemeralGw.callJson<{ replyText?: string; utterance?: string }>({
      task: 'M5',
      systemPrompt,
      userPayload: {
        recipient: recipient.label,
        place: slice.placeLabel,
        message: userText,
      },
      confirmedByUser: confirmed,
      maxOutputTokens: session.gatewayEndpoint.maxOutputTokens ?? 256,
      actorId: recipient.id,
      bucket: 'work',
      purpose: 'workbench_dm_reply',
    });

    const totTok = receipt.totalTokens ?? (receipt.inputTokens ?? 0) + (receipt.outputTokens ?? 0);
    session.usage.requestsUsed += 1;
    session.usage.tokensUsed += totTok;
    session.usage.receipts.push(receipt);

    const rawReply =
      typeof data.replyText === 'string'
        ? data.replyText.trim()
        : typeof data.utterance === 'string'
          ? data.utterance.trim()
          : '';
    return {
      replyText: rawReply || `${recipient.label}收到了来信。`,
      receipt,
    };
  } catch (err) {
    if (err instanceof ModelCallError) {
      const status =
        err.status ??
        (err.code === 'unconfirmed_paid_call'
          ? 403
          : err.code === 'budget_requests_exceeded' || err.code === 'budget_tokens_exceeded'
            ? 429
            : err.code === 'key'
              ? 401
              : err.code === 'endpoint' || err.code === 'model' || err.code === 'configuration'
                ? 400
                : 502);
      throw new WorkbenchApiError({
        summary: `模型网关调用失败（${endpointHost} · ${err.code}）`,
        httpStatus: status,
        errorCode: scrubSecrets(err.code, apiKey),
        requestId: scrubSecrets(err.requestId ?? reqId, apiKey),
        endpointHost,
        protocol,
        timestampIso: new Date().toISOString(),
      });
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    throw new WorkbenchApiError({
      summary: `连接模型网关失败（${endpointHost}）`,
      httpStatus: 502,
      errorCode: scrubSecrets(rawMsg, apiKey).slice(0, 120) || 'NETWORK_FETCH_FAILED',
      requestId: reqId,
      endpointHost,
      protocol,
      timestampIso: new Date().toISOString(),
    });
  }
}

function buildOfflineHeuristicReply(
  recipient: EntityState,
  slice: EpistemicSliceView,
  userText: string
): { replyText: string; citedRefs: string[] } {
  const seenObs = slice.observations.filter((o) => o.mode === 'seen');
  const heardObs = slice.observations.filter((o) => o.mode === 'heard');
  const citedRefs: string[] = [];

  const asksRaftOrCherry = /花筏|樱|花瓣|河面|回水弯/.test(userText);
  const asksBagOrSecret = /纸袋|便笺|袋里|藏了什么/.test(userText);

  if (asksBagOrSecret && recipient.id === 't') {
    return {
      replyText: `我在${slice.placeLabel}这边，没打开过晴汐随身拿的牛皮纸袋，不清楚里面装了什么。`,
      citedRefs: [],
    };
  }

  if (asksBagOrSecret && recipient.id === 'q') {
    const hasPetal = slice.visibleEntities.some((e) => e.id === 'saved-petal');
    return {
      replyText: hasPetal
        ? '纸袋里收着我的速写便笺，还有刚从回水弯拾起的一片樱花瓣。'
        : '牛皮纸袋里放着我记回水弯冷暖色标的速写便笺。',
      citedRefs: ['genesis-water'],
    };
  }

  if (asksRaftOrCherry) {
    const seenRaft = [...seenObs].reverse().find((o) => /花筏|樱|花瓣/.test(o.topic));
    if (seenRaft) {
      citedRefs.push(seenRaft.ref);
      return {
        replyText: `我在${slice.placeLabel}亲眼看到了：${seenRaft.topic}。`,
        citedRefs,
      };
    }
    const heardRaft = [...heardObs].reverse().find((o) => /花筏|樱|花瓣/.test(o.topic));
    if (heardRaft) {
      citedRefs.push(heardRaft.ref);
      return {
        replyText: `我自己还没在河边亲眼见到，不过刚听来信说起：${heardRaft.topic}。我想去下游木桥看看。`,
        citedRefs,
      };
    }
    return {
      replyText: `我这会儿在${slice.placeLabel}，视线里没瞧见水面有花筏聚集。`,
      citedRefs: [],
    };
  }

  const latestSeen = seenObs[seenObs.length - 1];
  if (latestSeen) {
    citedRefs.push(latestSeen.ref);
    return {
      replyText: `收到啦。我在${slice.placeLabel}，手边见到的景致是：${latestSeen.topic}。`,
      citedRefs,
    };
  }

  return {
    replyText: `我在${slice.placeLabel}收到了你的消息。`,
    citedRefs,
  };
}

/**
 * Built-in DM / H01 vs H05 message flow routed through canonical `LcaHostBridge`.
 */
export async function defaultSendDm(
  session: WorkbenchSession,
  input: WorkbenchDmInput
): Promise<WorkbenchChatEntry> {
  const taoziId: EntityId = session.tables.getRecord('e:t') ? 't' : 'taozi';
  const rawTo = input.to === 't' && !session.tables.getRecord('e:t') ? taoziId : input.to;
  const recipient = session.tables.getRecord<EntityState>(`e:${rawTo}`);
  if (!recipient || !capable(recipient, 'person')) {
    throw new WorkbenchApiError({
      summary: `收件角色不存在：${input.to}`,
      httpStatus: 400,
      errorCode: 'UNKNOWN_RECIPIENT',
      requestId: `req_${randomUUID().slice(0, 8)}`,
      timestampIso: new Date().toISOString(),
    });
  }

  const cleanText = (input.text ?? '').trim();
  if (!cleanText) {
    throw new WorkbenchApiError({
      summary: '私信正文为空，请输入消息内容',
      httpStatus: 400,
      errorCode: 'EMPTY_DM_TEXT',
      requestId: `req_${randomUUID().slice(0, 8)}`,
      timestampIso: new Date().toISOString(),
    });
  }

  const now = session.store.getCursor();
  const cal = computeCalendarTime(now, session.ambient.season);
  const seqSuffix = `${now}-${session.chatLog.length + 1}`;
  const sourceRef = `src-dm-${seqSuffix}`;
  const deliveryId = `dlv-dm-${seqSuffix}`;
  const deliveryMode = input.deliveryMode ?? 'deliver_and_read';

  const hasQingxi = session.tables.getRecord('e:q') !== null;
  const senderActor =
    recipient.id === taoziId ? (hasQingxi ? 'q' : 'host') : taoziId;
  session.bridge.registerSource({
    ref: sourceRef,
    revision: 1,
    from: senderActor,
    to: recipient.id,
    channel: 'dm',
    topic: cleanText,
    body: cleanText,
  });

  const sayGrant: HostGrantV2 = {
    scope: session.bridge.getScope(),
    actor: senderActor,
    channel: 'dm',
    audience: [recipient.id],
    purpose: 'say',
    materials: [sourceRef],
    until: now + 5,
  };

  if (deliveryMode === 'draft_only') {
    // H05: draft only — never enters delivery queue, recipient gains zero heard observation!
    const draftRes = session.bridge.execute(sayGrant, {
      version: '2.0.0',
      id: `req-draft-${seqSuffix}`,
      op: 'input',
      at: now,
      payload: {
        type: 'draft',
        recipient: recipient.id,
        source: sourceRef,
      },
    });

    const entry: WorkbenchChatEntry = {
      id: `chat-${seqSuffix}`,
      at: now,
      formattedTime: cal.formatted,
      from: `草稿（未发往${recipient.label}）`,
      to: recipient.id,
      toLabel: recipient.label,
      deliveryMode: 'draft_only',
      stage: (draftRes.data?.stage as DeliveryStage) ?? 'draft',
      userText: cleanText,
      replyText: null,
      citedRefs: [],
      modelMode: 'offline',
    };
    session.chatLog.push(entry);
    return entry;
  }

  // H01: full input -> sent -> delivered -> read via LcaHostBridge
  session.bridge.execute(sayGrant, {
    version: '2.0.0',
    id: `req-in-${seqSuffix}`,
    op: 'input',
    at: now,
    payload: {
      type: 'statement',
      recipient: recipient.id,
      source: sourceRef,
      delivery: deliveryId,
    },
  });

  const verifyGrant: HostGrantV2 = {
    scope: session.bridge.getScope(),
    actor: 'host',
    channel: 'dm',
    audience: [recipient.id],
    purpose: 'verify',
    until: now + 5,
  };

  for (const st of ['sent', 'delivered', 'read'] as const) {
    session.bridge.execute(verifyGrant, {
      version: '2.0.0',
      id: `req-${st}-${seqSuffix}`,
      op: 'delivery',
      at: now,
      payload: {
        delivery: deliveryId,
        recipient: recipient.id,
        stage: st,
        evidenceAt: now,
      },
    });
  }

  const slice = buildEpistemicSlice(session, recipient.id);
  const useGateway =
    input.runtimeModel?.useGateway === true ||
    (input.runtimeModel?.useGateway === undefined && session.modelMode === 'gateway');

  let replyText: string;
  let citedRefs: string[] = [sourceRef];
  let actualMode: 'offline' | 'gateway' = 'offline';

  if (useGateway) {
    const gw = await callLiveGatewayReply(
      session,
      recipient,
      slice,
      cleanText,
      input.runtimeModel ?? {}
    );
    replyText = gw.replyText;
    actualMode = 'gateway';
  } else {
    const heuristic = buildOfflineHeuristicReply(recipient, slice, cleanText);
    replyText = heuristic.replyText;
    citedRefs = [...new Set([sourceRef, ...heuristic.citedRefs])];
  }

  const entry: WorkbenchChatEntry = {
    id: `chat-${seqSuffix}`,
    at: now,
    formattedTime: cal.formatted,
    from: senderActor === 'q' ? '晴汐 / 书外投递' : '桃子 / 书外投递',
    to: recipient.id,
    toLabel: recipient.label,
    deliveryMode: 'deliver_and_read',
    stage: 'read',
    userText: cleanText,
    replyText,
    citedRefs,
    modelMode: actualMode,
  };
  session.chatLog.push(entry);
  return entry;
}

export function defaultSetPolicy(
  session: WorkbenchSession,
  input: WorkbenchPolicyInput
): ConsequencePolicy {
  const now = session.store.getCursor();

  if (input.ceiling) {
    if (input.ceiling === 'L4' && !input.l4Confirmed && !session.policy.l4Confirmed) {
      throw new WorkbenchApiError({
        summary: '开启 L4（不可逆重悲剧档）必须勾选显式二次确认',
        httpStatus: 400,
        errorCode: 'L4_SECONDARY_CONFIRM_REQUIRED',
        requestId: `req_${randomUUID().slice(0, 8)}`,
        timestampIso: new Date().toISOString(),
      });
    }
    session.world.mutate(
      'policy',
      (pd) => {
        setConsequencePolicy(pd, {
          ceiling: input.ceiling,
          l4Confirmed: input.ceiling === 'L4' ? true : Boolean(input.l4Confirmed),
        });
      },
      { actor: 'host', summary: `后果档位更新至 ${input.ceiling}` }
    );
    session.policy = getConsequencePolicy(session.tables);
    session.scope = {
      ...session.scope,
      policyVersion: session.policy.version,
    };
  }

  if (input.modelMode === 'offline' || input.modelMode === 'gateway') {
    session.modelMode = input.modelMode;
  }
  if (input.protocol) {
    session.gatewayEndpoint.mode = input.protocol;
  }
  if (typeof input.endpointUrl === 'string') {
    session.gatewayEndpoint.url = input.endpointUrl.trim();
  }
  if (typeof input.model === 'string' && input.model.trim().length > 0) {
    session.gatewayEndpoint.model = input.model.trim();
  }
  if (typeof input.maxRequests === 'number' && input.maxRequests >= 0) {
    session.budget.maxRequests = Math.floor(input.maxRequests);
  }
  if (typeof input.maxTotalTokens === 'number' && input.maxTotalTokens >= 0) {
    session.budget.maxTotalTokens = Math.floor(input.maxTotalTokens);
  }
  if (typeof input.confirmedByUser === 'boolean') {
    session.budget.confirmedByUser = input.confirmedByUser;
  }
  session.gateway.updateBudget(session.budget);

  return copy(session.policy);
}

export function buildEpistemicSlice(
  session: WorkbenchSession,
  actorId: EntityId
): EpistemicSliceView {
  const now = session.store.getCursor();
  const draft = new Draft(session.tables, now, `slice-${actorId}`);
  const actor = draft.entity(actorId);
  if (!actor) {
    return {
      actorId,
      label: actorId === 'q' ? '未预置配角' : actorId,
      placeId: null,
      placeLabel: '未入场',
      standingHeightCm: null,
      attentionInterests: [],
      visibleEntities: [],
      observations: [],
    };
  }
  const actorPlaceId = location(draft, actorId);
  const placeEnt = actorPlaceId ? draft.entity(actorPlaceId) : null;

  const visibleEntities: EpistemicSliceView['visibleEntities'] = [];
  for (const ent of session.tables.listGroup<EntityState>('entities:all')) {
    if (ent.id === actorId || capable(ent, 'place')) continue;
    if (ent.lifecycle === 'retired') continue;
    if (!visible(draft, actorId, ent.id)) continue;
    if (
      typeof ent.v.privateTo === 'string' &&
      ent.v.privateTo.length > 0 &&
      ent.v.privateTo !== actorId
    ) {
      continue;
    }

    const holder = holderOf(draft, ent.id);
    const insideId = draft.first('inside', ent.id);
    const onId = draft.first('on', ent.id);
    const containment = insideId
      ? `收纳于 ${draft.entity(insideId)?.label ?? insideId}`
      : holder
        ? `由 ${draft.entity(holder)?.label ?? holder} 握持`
        : onId
          ? `置于 ${draft.entity(onId)?.label ?? onId}`
          : `位于 ${placeEnt?.label ?? actorPlaceId ?? '场内'}`;

    const summaryPairs = Object.entries(ent.v)
      .filter(([k]) => !['privateTo', 'stateRevision', 'lastBasis'].includes(k))
      .slice(0, 3)
      .map(([k, v]) => `${k}=${String(v)}`);

    visibleEntities.push({
      id: ent.id,
      label: ent.label,
      kind: ent.kind,
      lifecycle: ent.lifecycle,
      containment,
      stateSummary: summaryPairs.join(', '),
    });
  }

  const observations = session.tables
    .listGroup<ObservationRecord>(`eyes:${actorId}`)
    .filter(
      (o) =>
        o.at <= now &&
        !session.tables.isRetiredAt(`o:${o.id}`, now) &&
        !session.tables.isRetiredAt(`source:${o.ref}`, now)
    )
    .sort((a, b) => b.at - a.at || b.id.localeCompare(a.id))
    .slice(0, 20)
    .map((o) => ({
      id: o.id,
      at: o.at,
      timeLabel: computeCalendarTime(o.at, session.ambient.season).formatted,
      mode: o.mode,
      topic: o.topic,
      subject: o.subject,
      ref: o.ref,
    }));

  return {
    actorId,
    label: actor?.label ?? actorId,
    placeId: actorPlaceId,
    placeLabel: placeEnt?.label ?? '未知位置',
    standingHeightCm: actor?.profile?.standingHeightCm ?? null,
    attentionInterests: actor?.attention?.interests ?? [],
    visibleEntities,
    observations,
  };
}

export function defaultExportSnapshots(
  session: WorkbenchSession,
  input: WorkbenchSnapshotInput = {}
): WorkbenchSnapshotBundle {
  const at = input.at ?? session.store.getCursor();
  const draft = new Draft(session.tables, at, 'wb-snap-read');
  const taoziId: EntityId = draft.entity('t') ? 't' : 'taozi';
  const hasQingxi = draft.entity('q') !== null;
  const placeId =
    input.placeId ??
    session.selectedSnapshotPlaceId ??
    (hasQingxi ? location(draft, 'q') : null) ??
    location(draft, taoziId) ??
    (draft.entity('west-bank') ? 'west-bank' : 'coast');
  session.selectedSnapshotPlaceId = placeId;

  const placeEnt = draft.entity(placeId);
  const placeLabel = placeEnt?.label ?? placeId;
  const scopeBrief = {
    world: session.scope.world,
    branch: session.scope.branch,
    epoch: session.scope.epoch,
  };

  const calResolver = (tick: Tick) => {
    const c = computeCalendarTime(tick, session.ambient.season);
    const hh = String(c.hour).padStart(2, '0');
    const mm = String(c.minute).padStart(2, '0');
    return { day: c.day, localTime: `${hh}:${mm}` };
  };

  const qAtPlace = hasQingxi && location(draft, 'q') === placeId;
  const tAtPlace = location(draft, taoziId) === placeId;

  const qSnap = qAtPlace
    ? exportVisualSnapshot(session.tables, {
        scope: scopeBrief,
        at,
        placeId,
        viewMode: 'first_person',
        observer: 'q',
        calendarResolver: calResolver,
      })
    : null;

  const tSnap = tAtPlace
    ? exportVisualSnapshot(session.tables, {
        scope: scopeBrief,
        at,
        placeId,
        viewMode: 'first_person',
        observer: taoziId,
        calendarResolver: calResolver,
      })
    : null;

  const thirdSnap = exportVisualSnapshot(session.tables, {
    scope: scopeBrief,
    at,
    placeId,
    viewMode: 'third_person',
    calendarResolver: calResolver,
  });

  const rc1Target: Rc1TargetSpec = input.target ?? {
    workspace_id: '0'.repeat(32),
    release: 'V1',
    epoch: session.scope.epoch,
    mode: 'local',
  };

  return {
    placeId,
    placeLabel,
    at,
    qingxiFirstPerson: {
      snapshot: qSnap,
      rc1: qSnap ? compileToRc1Scene(qSnap, { target: rc1Target }) : null,
      ...(qAtPlace
        ? {}
        : {
            note: hasQingxi
              ? `晴汐身处「${draft.entity(location(draft, 'q') ?? '')?.label ?? '别处'}」，不在「${placeLabel}」现场，拒绝越界伪造第一人称镜头`
              : '极简创世未预置晴汐',
          }),
    },
    taoziFirstPerson: {
      snapshot: tSnap,
      rc1: tSnap ? compileToRc1Scene(tSnap, { target: rc1Target }) : null,
      ...(tAtPlace
        ? {}
        : {
            note: `桃子身处「${draft.entity(location(draft, taoziId) ?? '')?.label ?? '别处'}」，不在「${placeLabel}」现场，拒绝越界伪造第一人称镜头`,
          }),
    },
    thirdPerson: {
      snapshot: thirdSnap,
      rc1: compileToRc1Scene(thirdSnap, { target: rc1Target }),
    },
  };
}

export function buildWorkbenchStateView(
  session: WorkbenchSession,
  hooks?: WorkbenchHooks
): WorkbenchStateView {
  const now = session.store.getCursor();
  const cal = computeCalendarTime(now, session.ambient.season);
  const draft = new Draft(session.tables, now, 'state-projection');

  const allEntities = session.tables
    .listGroup<EntityState>('entities:all')
    .sort((a, b) => a.creationSeq - b.creationSeq);

  const places = allEntities
    .filter((e) => capable(e, 'place'))
    .map((p) => {
      const adj = session.tables
        .listGroup<RelationEdge>(`g:adjacent:${p.id}:*`)
        .map((r) => r.to);
      return {
        id: p.id,
        label: p.label,
        adjacentTo: adj,
        traits: copy(p.v),
      };
    });

  const ledgerEntities = allEntities
    .filter((e) => !capable(e, 'place'))
    .map((e) => {
      const pId = location(draft, e.id);
      const pEnt = pId ? draft.entity(pId) : null;
      const holder = holderOf(draft, e.id);
      // Redact any privateTo content from objective overview summary if needed, or show metadata tag
      const safeV: Record<string, unknown> = {};
      for (const [k, val] of Object.entries(e.v)) {
        if (k === 'noteSummary' && e.v.privateTo) {
          safeV[k] = `[归属 ${String(e.v.privateTo)} 袋内私密项]`;
        } else {
          safeV[k] = val;
        }
      }
      return {
        id: e.id,
        label: e.label,
        kind: e.kind,
        precision: e.precision,
        lifecycle: e.lifecycle,
        placeId: pId,
        placeLabel: pEnt?.label ?? '离场/收纳',
        holderId: holder,
        stateRevision:
          typeof e.v.stateRevision === 'number'
            ? e.v.stateRevision
            : Math.max(1, session.tables.rev(`e:${e.id}`)),
        v: safeV,
      };
    });

  const allRows = session.store.listRows();
  const recentJournal = allRows
    .slice(-16)
    .reverse()
    .map((r) => ({
      seq: r.seq,
      at: r.at,
      timeLabel: computeCalendarTime(r.at, session.ambient.season).formatted,
      domain: r.domain,
      actor: r.actor ?? null,
      summary: r.summary ?? r.id,
      changesCount: r.changes.length,
    }));

  const snapshots = defaultExportSnapshots(session, {
    placeId: session.selectedSnapshotPlaceId,
    at: now,
  });
  void hooks;

  const taoziId: EntityId = session.tables.getRecord('e:t') ? 't' : 'taozi';
  return {
    cartridge: session.cartridge ?? 'hanaikada',
    scope: copy(session.scope),
    calendar: cal,
    ambient: copy(session.ambient),
    policy: copy(session.policy),
    modelGateway: {
      mode: session.modelMode,
      protocol: session.gatewayEndpoint.mode,
      endpointUrl: session.gatewayEndpoint.url ?? '',
      model: session.gatewayEndpoint.model ?? 'gpt-4o-mini',
      budget: copy(session.budget),
      usage: copy(session.usage),
    },
    brushPresets: copy(RIVER_BEND_BRUSH_PRESETS),
    places,
    ledgerEntities,
    recentJournal,
    qingxiSlice: buildEpistemicSlice(session, 'q'),
    taoziSlice: buildEpistemicSlice(session, taoziId),
    snapshots,
    chatLog: copy(session.chatLog),
  };
}
