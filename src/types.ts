// Shared erasable TypeScript contracts across L0-L7 of LCA-Entelecheia v1.
// Compatible with Node.js v24+ native type stripping (no enums or parameter properties).

export type EntityId = string;
export type BookId = string;
export type BranchId = string;
export type Tick = number;

export type LifecycleState = 'active' | 'dormant' | 'retired';
export type PrecisionLevel = 'P0' | 'P1' | 'P2' | 'P3' | 'P4';
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export type WeatherCondition = 'clear' | 'breeze' | 'rain' | 'frost' | 'overcast';
export type WorldBiomeSeedId = 'coast_town' | 'canal_rain_town' | 'pine_snow_campus';
export type TimeGranularity = 'minute' | 'hour' | 'day' | 'season';

export type CapabilityName =
  | 'place'
  | 'person'
  | 'portable'
  | 'surface'
  | 'anchor'
  | 'rigid'
  | 'closable'
  | 'pouch'
  | 'catcher'
  | 'liquid'
  | 'flora'
  | 'station'
  | 'market'
  | 'routine'
  | 'vessel'
  | 'shelter'
  | 'connector'
  | 'material'
  | 'organic'
  | 'landmark'
  | 'creature'
  | 'trail'
  | 'dispersible'
  | 'protectable'
  | (string & {});

export type RelationKind =
  | 'at'
  | 'on'
  | 'inside'
  | 'held'
  | 'fixed'
  | 'landing'
  | 'adjacent'
  | 'path'
  | 'owner'
  | 'permit'
  | 'loan'
  | 'bonded'
  | 'bond'
  | 'acoustic'
  | 'acquainted'
  | 'omen'
  | (string & {});

export type BondTier = 'R0' | 'R1' | 'R2' | 'R3';
export type BondTargetKind = 'person' | 'place' | 'item';
export type EdgeMedia = 'walk' | 'sight' | 'sound';

export interface BondEdgeMeta {
  tier: BondTier;
  targetKind: BondTargetKind;
  weight: number;
  cherishedLock?: boolean;
  note?: string;
  sharedCompletions?: number;
}

export interface ScarcityVector {
  timeSlack: number;
  money: number;
  stamina: number;
  mentalEnergy: number;
}

export interface WorldScope {
  world: BookId;
  branch: BranchId;
  epoch: number;
  rulesVersion: string;
  policyVersion: number;
}

export type QuantityKind = 'stock' | 'intensity' | 'counter' | 'categorical';

export interface QuantitySpec {
  name: string;
  unit: string;
  kind: QuantityKind;
  conserved: boolean;
  min: number;
  max?: number;
  carrier?: string;
  defaultLimit?: number;
  description?: string;
}

export interface PhysicalFeature {
  name: string;
  side?: string;
  detail: string;
  since: Tick;
  basis: string;
}

export interface PhysicalProfile {
  standingHeightCm?: number | null;
  heightBasis?: string;
  dominantHand?: 'left' | 'right' | 'ambidextrous' | null;
  reachCm?: number | null;
  referencePlane?: string;
  heightAbovePlaneCm?: number | null;
  orientation?: 'north' | 'south' | 'east' | 'west' | null;
  features?: PhysicalFeature[];
}

export interface AttentionProfile {
  interests: string[];
  blindspots?: string[];
  distracted?: boolean;
  bandwidth?: number;
}

export type ScalarValue = number | string | boolean | null;

export interface ActorOccupation {
  kind: 'pomodoro_focus' | 'user_work' | 'co_attending' | (string & {});
  since: Tick;
  lockAutonomousMove: boolean;
  note?: string;
  companionIds?: EntityId[];
}

export type AttendanceStage = 'proposed_solo' | 'invited_co_attend' | 'co_attending' | 'ended';

export interface AttendanceRecord {
  id: string;
  proposer: EntityId;
  invitee: EntityId;
  placeId: EntityId;
  stage: AttendanceStage;
  createdAt: Tick;
  updatedAt: Tick;
  note?: string;
  history: Array<{
    at: Tick;
    stage: AttendanceStage;
    by: EntityId;
    note?: string;
  }>;
}

export interface CrossWallState {
  knowsWriterExists?: {
    sinceAt: Tick;
    basis: string;
  } | null;
  willingToTalkToWriter?: boolean;
}

export type AgeCohort = 'college_18_23' | 'young_adult_24_35' | 'midlife_36_55';
export type GenderPresentation = 'female' | 'male' | 'neutral';
export type SocialTemperature =
  | 'blunt_warm'
  | 'pragmatic_terse'
  | 'absorbed_delayed'
  | 'formal_bounded';
export type ActionTempo =
  | 'brisk_staccato'
  | 'methodical_strict'
  | 'absentminded_loose'
  | 'steady_unhurried';
export type HairStyleCategory =
  | 'clipped_short_crop'
  | 'pencil_loose_bun'
  | 'coarse_curly_high_pony'
  | 'crew_or_buzzed'
  | 'braided_practical'
  | 'windswept_bob'
  | 'soft_loose_long';
export type JawContour =
  | 'square_round_jaw'
  | 'short_round_face'
  | 'gaunt_cheekbones'
  | 'narrow_long_face'
  | 'broad_angular_jaw';
export type BrowEyeSlope =
  | 'droopy_tired_under_eye'
  | 'flat_thick_monolid'
  | 'upturned_narrow_eyes'
  | 'thick_glasses_round_eyes'
  | 'creased_squint_outdoor';
export type HeightBucket = 'petite_150_158' | 'medium_159_169' | 'tall_170_188';
export type BuildArchetype =
  | 'compact_sturdy'
  | 'broad_shouldered_working'
  | 'lanky_tall'
  | 'soft_round_shouldered'
  | 'wiry_lean';
export type PoseArchetypeCode =
  | 'A1'
  | 'A2'
  | 'A3'
  | 'A4'
  | 'B1'
  | 'B2'
  | 'B3'
  | 'C1'
  | 'C2'
  | 'C3'
  | 'D1';
export type SilhouetteGeometry =
  | 'top_wide_bottom_narrow'
  | 'fitted_top_wide_overalls'
  | 'waist_tied_flannel_layered'
  | 'long_apron_over_workshirt'
  | 'cropped_vest_wide_trousers'
  | 'structured_coat_straight_trousers'
  | 'grounded_cosplay_craft';
export type LuminancePattern =
  | 'dark_body_bright_collar'
  | 'high_value_linen_dark_belt'
  | 'split_light_top_charcoal_bottom'
  | 'charcoal_workwear_ochre_trim'
  | 'mid_denim_chalk_apron';

export interface SliceOfLifeOntology {
  setting: 'modern_coastal_university_town';
  allowSupernatural: false;
  allowGroundedCostume: true;
  groundedCostumeOccasions: string[];
}

export interface PersonaFingerprint {
  socialTemperature: SocialTemperature;
  actionTempo: ActionTempo;
  speechCadence: string;
  bannedPhrases: string[];
}

export interface FacialBoneAndFeatures {
  jawContour: JawContour;
  jawDescription: string;
  browEyeSlope: BrowEyeSlope;
  browEyeDescription: string;
  skinAndLocalMark: string;
  hairStyleCategory: HairStyleCategory;
  hairFunctionalReason: string;
}

export interface SomaticAndPoseAnchor {
  standingHeightCm: number;
  heightBucket: HeightBucket;
  buildArchetype: BuildArchetype;
  buildDescription: string;
  staticWeightBias: string;
  handHabit: string;
  recommendedPoseArchetype: PoseArchetypeCode;
}

export interface LayeredAttireAndValueBlock {
  silhouetteGeometry: SilhouetteGeometry;
  outerLayer: string;
  midOrBaseLayer: string;
  footwearAndLower: string;
  weatheredMarks: string[];
  luminancePattern: LuminancePattern;
  luminanceDescription: string;
  groundedCostumeNote?: string | null;
}

export interface CharacterFeatureCode12 {
  ageCohort: AgeCohort;
  genderPresentation: GenderPresentation;
  livelihood: string;
  socialTemperature: SocialTemperature;
  actionTempo: ActionTempo;
  jawContour: JawContour;
  browEyeSlope: BrowEyeSlope;
  hairStyleCategory: HairStyleCategory;
  heightBucket: HeightBucket;
  buildArchetype: BuildArchetype;
  silhouetteGeometry: SilhouetteGeometry;
  luminancePattern: LuminancePattern;
}

export interface VisualIdentityAnchor {
  facialBoneAndFeatures: FacialBoneAndFeatures;
  somaticAndPose: SomaticAndPoseAnchor;
  layeredAttireAndValueBlock: LayeredAttireAndValueBlock;
  antiClicheForbid: string[];
  modernSliceOfLifeTag: 'modern_coastal_university_town';
}

export interface VoiceTextureProfile {
  sentenceLengthBias:
    | 'short_clipped'
    | 'medium_conversational'
    | 'hesitant_fragmented'
    | 'measured_precise';
  lexicalRegister: string;
  openingHabit: string;
  deflectionHabit: string;
  familiarityShift: {
    strangerR0R1: string;
    familiarR2R3: string;
  };
  offDutyQuirks: string[];
  specialistWakeTriggers: string[];
}

export interface CherishedPropSpec {
  kind: string;
  label: string;
  caps: CapabilityName[];
  v: Record<string, ScalarValue>;
  limits?: Record<string, number>;
  wearDetail: string;
  originAnchor?: string;
}

export interface SealedIcebergKernel {
  kernelId: string;
  sealedHash: string;
  quadrant: 'hidden_known' | 'sealed_unconscious';
  pastDailyKnot: string;
  somaticProjection: string;
  triggerKeywords: string[];
  derivedAnomalyMark: string;
  cherishedPropSpec: CherishedPropSpec;
  secondaryTownSlot: string | null;
}

export interface PersonalNameProfile {
  surname: string;
  givenName: string;
  fullName: string;
  familiarNick: string;
}

export interface ContextualAddressPlan {
  directVocativeToAudience: string;
  audienceFamiliarityTier: BondTier;
  thirdPartyReferences: Record<
    EntityId,
    {
      spokenRef: string;
      tierWithSpeaker: BondTier;
      knownToAudience: boolean;
    }
  >;
}

export interface CharacterIdentityAnchor {
  livelihoodId: string;
  livelihoodLabel: string;
  appearanceReason: string;
  ageCohort: AgeCohort;
  ageYears: number;
  genderPresentation: GenderPresentation;
  personaFingerprint: PersonaFingerprint;
  visual: VisualIdentityAnchor;
  featureCode12: CharacterFeatureCode12;
  personalName?: PersonalNameProfile;
  sealedIceberg?: SealedIcebergKernel;
  voiceTexture?: VoiceTextureProfile;
}

export interface EntityState {
  id: EntityId;
  label: string;
  kind: string;
  caps: CapabilityName[];
  lifecycle: LifecycleState;
  precision: PrecisionLevel;
  creationSeq: number;
  createdAt: Tick;
  retiredAt?: Tick | null;
  stateRevision?: number;
  occupation?: ActorOccupation | null;
  crossWall?: CrossWallState;
  v: Record<string, ScalarValue>;
  limits: Record<string, number>;
  tags?: string[];
  profile?: PhysicalProfile;
  attention?: AttentionProfile;
  identityAnchor?: CharacterIdentityAnchor;
  meta?: Record<string, unknown>;
}

export interface RelationEdge {
  kind: RelationKind;
  from: EntityId;
  to: EntityId;
  since: Tick;
  via: string;
  meta?: Record<string, unknown>;
}

export interface ScheduledTask {
  key: string;
  kind: string;
  subject: EntityId;
  due: Tick | null;
  earliest?: Tick;
  watch: string[];
  params?: Record<string, unknown>;
}

export interface RetirementStamp {
  target: string;
  retiredAt: Tick;
  by: string;
  reason?: string;
}

export type JournalChange = [key: string, before: unknown, after: unknown];
export type JournalRead = [key: string, version: number];

export interface JournalRow {
  seq: number;
  id: string;
  at: Tick;
  domain: string;
  actor?: string | null;
  summary?: string;
  reads: JournalRead[];
  changes: JournalChange[];
  meta?: Record<string, unknown>;
}

export interface SerializedTablesSnapshot {
  records: Array<[string, unknown]>;
  versions: Array<[string, number]>;
}

export interface WorldPersistenceAdapter {
  readonly epoch: number;
  readonly checkpointInterval?: number;
  appendRow(row: JournalRow, tablesAfter?: SerializedTablesSnapshot | null): void;
  advanceIdleCursor(at: Tick): void;
  loadSnapshotAt(at: Tick): { checkpointSeq: number; snapshot: SerializedTablesSnapshot; tailRows: JournalRow[] };
  loadSnapshotAtSeq(seq: number): { checkpointSeq: number; snapshot: SerializedTablesSnapshot; tailRows: JournalRow[] };
  getCursor(): Tick;
  getLatestSeq(): number;
  listRows(fromSeq?: number, toSeq?: number): JournalRow[];
  getWorldSeed?(): string | number | null;
  setWorldSeed?(seed: string | number): void;
  forkBranch?(
    newBranchId: BranchId,
    options?: { at?: Tick; seq?: number; scope?: Partial<WorldScope> }
  ): WorldPersistenceAdapter;
  close(): void;
}

export type OutcomeStatus = 'ok' | 'blocked' | 'pending' | 'rejected';

export interface ActionOutcome<T = Record<string, unknown>> {
  status: OutcomeStatus;
  code: string;
  detail?: string;
  data?: T;
}

// --- L1: Consequence Policy (L1-L4), Declarative Processes & Thin Substrate ---

export type ConsequenceTier = 'L1' | 'L2' | 'L3' | 'L4';

export interface ConsequencePolicy {
  ceiling: ConsequenceTier;
  version: number;
  effectiveAt: Tick;
  bondedEntities: EntityId[];
  havenPlaces: EntityId[];
  offlineCatchupSafe: boolean;
  l4Confirmed?: boolean;
}

export interface OmenRecord {
  id: string;
  target: EntityId;
  tier: ConsequenceTier;
  issuedAt: Tick;
  reason: string;
  notifiedActors: EntityId[];
  windowClosesAt: Tick;
  acknowledgedBy: EntityId[];
  resolvedAt?: Tick | null;
  resolution?: 'averted' | 'accepted' | 'expired';
}

export interface ConsequenceAuditResult {
  allowed: boolean;
  effectiveTier: ConsequenceTier;
  reasonCode: string;
  degradedAlternative?: {
    patchV?: Record<string, ScalarValue>;
    addTags?: string[];
    setLifecycle?: LifecycleState;
    emitTopic?: string;
  } | null;
  affectedBonded: EntityId[];
  cumulativeLossCount: number;
}

export type CoreProcessKind = 'flow' | 'equilibrate' | 'metabolism' | 'bifurcate';

export type ExtendedProcessKind =
  | 'coupled_exchange'
  | 'spatial_diffusion'
  | 'wave_cycle'
  | 'custom_ast';

export type DeclarativeProcessKind = CoreProcessKind | ExtendedProcessKind;

export interface PhysicsOperatorPolicy {
  allowCustomPhysicsAst: boolean;
  version: number;
  updatedAt: Tick;
}

export type CustomOperatorAstExpr =
  | { op: 'const'; value: number }
  | { op: 'get_v'; field: string; target?: 'subject' | 'neighbor' }
  | { op: 'get_limit'; field: string; target?: 'subject' | 'neighbor' }
  | { op: 'get_ambient'; field: 'temperatureC' | 'humidity' | 'windLevel' | 'tick' }
  | { op: 'var'; name: string }
  | {
      op: 'binary';
      fn: '+' | '-' | '*' | '/' | 'min' | 'max';
      left: CustomOperatorAstExpr;
      right: CustomOperatorAstExpr;
    }
  | {
      op: 'unary';
      fn: 'abs' | 'neg' | 'sin' | 'cos';
      arg: CustomOperatorAstExpr;
    }
  | {
      op: 'clamp';
      value: CustomOperatorAstExpr;
      min: CustomOperatorAstExpr;
      max: CustomOperatorAstExpr;
    }
  | {
      op: 'compare';
      cmp: '<' | '<=' | '==' | '>=' | '>';
      left: CustomOperatorAstExpr;
      right: CustomOperatorAstExpr;
    }
  | {
      op: 'if';
      cond: CustomOperatorAstExpr;
      then: CustomOperatorAstExpr;
      else: CustomOperatorAstExpr;
    };

export type CustomOperatorAstEffect =
  | {
      kind: 'set_delta';
      quantity: string;
      delta: CustomOperatorAstExpr;
    }
  | {
      kind: 'transfer_conserved';
      quantity: string;
      viaRelation?: RelationKind;
      amount: CustomOperatorAstExpr;
    };

export interface CustomOperatorAstSpec {
  astVersion: 1;
  bindings?: Array<{ name: string; expr: CustomOperatorAstExpr }>;
  effects: CustomOperatorAstEffect[];
  maxSteps?: number;
}

export interface ProcessSpawnSpec {
  targetRelation?: RelationKind;
  targetEntity?: EntityId;
  spawnKind: string;
  spawnLabel: string;
  spawnCaps: CapabilityName[];
  spawnV: Record<string, ScalarValue>;
  spawnLimits?: Record<string, number>;
  costQuantity: string;
  costAmount: number;
  minSourceAmount: number;
  mergeIntoExistingKind?: boolean;
  targetPlaceTraits?: Record<string, ScalarValue>;
}

export interface ProcessTransitionSpec {
  setLifecycle?: LifecycleState;
  addCaps?: CapabilityName[];
  removeCaps?: CapabilityName[];
  patchV?: Record<string, ScalarValue>;
  addTags?: string[];
  retireSupport?: boolean;
  fossilize?: boolean;
  emitTopic?: string;
}

export interface ProcessSpec {
  id: string;
  kind: DeclarativeProcessKind;
  subjectCap?: CapabilityName;
  subjectId?: EntityId;
  intervalTicks?: number;
  // flow
  quantity?: string;
  ratePerStep?: number;
  viaRelation?: RelationKind;
  overflowToRelation?: RelationKind;
  gate?: {
    field?: string;
    equals?: ScalarValue;
    min?: number;
    max?: number;
    weatherIn?: WeatherCondition[];
    seasonIn?: Season[];
  };
  // equilibrate
  ambientField?: string;
  targetValue?: number;
  shieldField?: string;
  ambientCondition?: {
    minTempC?: number;
    maxTempC?: number;
    weatherIn?: WeatherCondition[];
    weatherNotIn?: WeatherCondition[];
    unshelteredOnly?: boolean;
  };
  transitionOnZero?: Record<string, ScalarValue>;
  conservationSource?: 'ambient_rain' | 'ambient_evaporation' | 'internal';
  // metabolism
  deltaPerCycle?: number;
  seasonFilter?: Season[];
  weatherFilter?: WeatherCondition[];
  clampToLimits?: boolean;
  blockedByField?: {
    field: string;
    equals: ScalarValue;
    fallbackPatchV?: Record<string, ScalarValue>;
  };
  spawn?: ProcessSpawnSpec;
  // bifurcate
  watchQuantity?: string;
  operator?: '<=' | '>=' | '==' | '<' | '>';
  threshold?: number;
  consequenceTier?: ConsequenceTier;
  transition?: ProcessTransitionSpec;
  fallbackL2Transition?: ProcessTransitionSpec;
  oncePerThreshold?: boolean;
  latchField?: string;
  // versioned evolution (Phase 0.4)
  version?: number;
  effectiveAt?: Tick;
  // coupled_exchange (Tier 1)
  secondaryQuantity?: string;
  exchangeRatio?: number;
  couplingMode?: 'conserved_transfer' | 'opposing_delta' | 'proportional_sync';
  // spatial_diffusion (Tier 1)
  diffusionRate?: number;
  // wave_cycle (Tier 1)
  periodTicks?: number;
  amplitude?: number;
  baseline?: number;
  phaseTicks?: number;
  // custom_ast (Tier 2 opt-in sandbox)
  customAst?: CustomOperatorAstSpec;
}

export interface CalendarTime {
  tick: Tick;
  day: number;
  minuteOfDay: number;
  hour: number;
  minute: number;
  season: Season;
  dayOfSeason: number;
  formatted: string;
}

export interface AmbientField {
  season: Season;
  weather: WeatherCondition;
  temperatureC: number;
  humidity: number;
  windLevel: number;
  crowdDensityByPlace: Record<EntityId, number>;
}

export interface RouteSpec {
  id: string;
  from: EntityId;
  to: EntityId;
  travelTicks: number;
  mode?: string;
  blocked?: boolean;
  media?: EdgeMedia[];
}

export interface ConcurrentProcessSlot {
  slotId: string;
  role: 'keeper' | 'primary' | 'assist' | 'regular';
  requiredSkill?: string;
  occupantActorId: EntityId | null;
  joinedAt?: Tick | null;
}

export interface ConcurrentActivityProcess {
  id: string;
  title: string;
  placeId: EntityId;
  kind: 'venue_operation' | 'personal_craft' | 'salvage_rescue' | 'wave_prep' | 'daily_errand';
  status: 'running' | 'bottlenecked' | 'completed' | 'paused';
  startedAt: Tick;
  deadlineAt?: Tick | null;
  progress: number;
  targetProgress: number;
  bottleneckReason?: string | null;
  slots: ConcurrentProcessSlot[];
}

export interface CalendarWaveRecord {
  id: string;
  season: Season;
  title: string;
  phase: 'prep' | 'peak' | 'aftermath' | 'quiet';
  prepStartDayOfSeason: number;
  peakDayOfSeason: number;
  aftermathDayOfSeason: number;
  venueTags: string[];
  ambientNote: string;
}

export interface RoutineWindow {
  id: string;
  actorId: EntityId;
  startMinuteOfDay: number;
  endMinuteOfDay: number;
  targetPlaceId?: EntityId;
  preferredOps?: string[];
  seasonFilter?: Season[];
  intervalTicks?: number;
}

// --- L2: Simulation, Two-Phase Non-Blocking Scheduler & Expansion ---

export type WindowKind =
  | 'actor_decision'
  | 'public_opportunity'
  | 'station_arbitration'
  | 'reactive_interrupt';

export interface ReactiveInterruptTrigger {
  source: 'observation' | 'message' | 'weather' | 'promise';
  ref: string;
  topic: string;
  salience: number;
  fromActorId?: EntityId;
}

export interface AffordanceVerb {
  op: string;
  requiredFields: string[];
  optionalFields?: string[];
  description?: string;
  targets?: string[];
}

export interface PendingWindow {
  windowId: string;
  at: Tick;
  kind: WindowKind;
  actorId?: EntityId;
  placeId: EntityId;
  snapshotSeq: number;
  deadlineTicks?: number | null;
  interruptTrigger?: ReactiveInterruptTrigger;
  availableVerbs: AffordanceVerb[];
  viewSlice: Record<string, unknown>;
}

export interface ConditionalPlan {
  ifGranted?: {
    op: string;
    args?: Record<string, unknown>;
  };
  stopOn?: string[];
}

export interface ActionProposal {
  windowId: string;
  actorId: EntityId;
  op: string;
  args?: Record<string, unknown>;
  reason?: string;
  preReads?: JournalRead[];
  conditionalPlan?: ConditionalPlan;
}

export type DecisionDriver = (
  windows: PendingWindow[]
) => Promise<ActionProposal[]> | ActionProposal[];

export interface ExpansionTemplate {
  id: string;
  triggerPlace?: EntityId;
  triggerPredicate?: {
    ambientWeather?: WeatherCondition;
    seasonIn?: Season[];
    minCrowd?: number;
    onInspectTarget?: EntityId;
    quantityThreshold?: { entityId: EntityId; quantity: string; min?: number; max?: number };
  };
  entities: Array<{
    localKey: string;
    label: string;
    kind: string;
    caps: CapabilityName[];
    precision?: PrecisionLevel;
    v?: Record<string, ScalarValue>;
    limits?: Record<string, number>;
    tags?: string[];
    profile?: PhysicalProfile;
    attention?: AttentionProfile;
    identityAnchor?: CharacterIdentityAnchor;
    meta?: Record<string, unknown>;
  }>;
  relations?: Array<{
    kind: RelationKind;
    from: string;
    to: string;
  }>;
  processes?: ProcessSpec[];
  once?: boolean;
}

export interface InterludeDelta {
  at: Tick;
  seq?: number;
  kind: string;
  involvedEntities: EntityId[];
  placeId?: EntityId | null;
  summary: string;
  causalChain: string[];
  visibleToActors?: EntityId[];
}

export interface WorldDraftRecord {
  id: string;
  placeId: EntityId;
  blueprint: PotentialBlueprint;
  createdAt: Tick;
  updatedAt: Tick;
  note?: string;
}

export interface AppellationEntry {
  sinceAt: Tick;
  appellation: string;
  basis: string;
  recognized: boolean;
}

export interface AppellationRecord {
  observerId: EntityId;
  entityId: EntityId;
  history: AppellationEntry[];
}

export interface ResolvedAppellation {
  label: string;
  recognized: boolean;
  basis?: string;
  todayMarginalia?: {
    label: string;
    recognizedAt: Tick;
    basis: string;
  };
}

export type ScheduleInstanceStatus =
  | 'planned'
  | 'happened'
  | 'cut_short'
  | 'missed'
  | 'skipped';

export interface ScheduleInstanceRecord {
  id: string;
  actorId: EntityId;
  title: string;
  placeId?: EntityId;
  plannedAt: Tick;
  dueAt?: Tick | null;
  status: ScheduleInstanceStatus;
  updatedAt: Tick;
  eventSeq?: number;
  observationId?: string;
  artifactRef?: string;
  note?: string;
}

// --- L3: Epistemic Ledger (B), Multi-Contact Inbox & Promises (D), View Slicers (V) ---

export type ObservationMode = 'seen' | 'heard' | 'inferred' | 'self';

export interface ObservationRecord {
  id: string;
  who: EntityId;
  at: Tick;
  placeId?: EntityId;
  mode: ObservationMode;
  topic: string;
  subject: string;
  detail?: Record<string, unknown>;
  aspect?: string;
  ref: string;
  rootSourceId: string;
  viaActor?: EntityId | null;
  precision: TimeGranularity;
  salience: number;
  retiredAt?: Tick | null;
  supersededBy?: string | null;
}

export type DeliveryStage =
  | 'draft'
  | 'accepted'
  | 'sent'
  | 'unknown'
  | 'delivered'
  | 'read'
  | 'withdrawn';

export type MessageChannel = 'dm' | 'say' | 'letter' | 'board' | 'group';

export interface StructuredCitedRef {
  ref: string;
  entityId?: EntityId;
  atTick?: Tick;
  stateRevision?: number;
  pageId?: string;
  artifactVariant?: string;
}

export type CitedRef = string | StructuredCitedRef;

export interface MessageRecord {
  id: string;
  book: BookId;
  branch: BranchId;
  channel: MessageChannel;
  from: EntityId;
  to: EntityId;
  recipients?: EntityId[];
  body: string;
  citedRefs: CitedRef[];
  createdAt: Tick;
  updatedAt: Tick;
  stage: DeliveryStage;
  submittedAt?: Tick | null;
  deliveredAt?: Tick | null;
  readAt?: Tick | null;
  withdrawnAt?: Tick | null;
  revision: number;
  addressVersion: number;
  sourceId?: string;
  seatActorId?: EntityId;
  borrowSessionId?: string;
}

export type PromiseStage =
  | 'proposed'
  | 'acknowledged'
  | 'agreed'
  | 'due'
  | 'fulfilled'
  | 'missed'
  | 'rescheduled'
  | 'cancelled';

export interface PromiseRecord {
  id: string;
  proposer: EntityId;
  counterparty: EntityId;
  content: string;
  placeId?: EntityId;
  createdAt: Tick;
  dueAt: Tick | null;
  stage: PromiseStage;
  updatedAt: Tick;
  sourceRef: string;
  history: Array<{
    at: Tick;
    stage: PromiseStage;
    by: EntityId;
    note?: string;
    oldDueAt?: Tick | null;
    newDueAt?: Tick | null;
    oldPlaceId?: EntityId | null;
    newPlaceId?: EntityId | null;
    evidenceSeq?: number;
    observationId?: string;
    artifactRef?: string;
  }>;
}

// --- L4: Runtime Potential Compiler ---

export interface CompileInput {
  elementDescription: string;
  placeId: EntityId;
  placeLabel?: string;
  placeTraits?: Record<string, ScalarValue>;
  adjacentPlaces: Array<{
    id: EntityId;
    label: string;
    traits: Record<string, ScalarValue>;
  }>;
  calendar: CalendarTime;
  ambient: AmbientField;
  registeredQuantities: QuantitySpec[];
  consequenceCeiling: ConsequenceTier;
  causalWhitelist: string[];
  existingCharacters?: CharacterIdentityAnchor[];
  sampledLifeAnchor?: CharacterIdentityAnchor;
  ontology?: SliceOfLifeOntology;
  allowCustomPhysicsAst?: boolean;
}

export interface TraceEmitterSpec {
  id?: string;
  traceKind: string;
  label: string;
  topic?: string;
  aspect?: string;
  requiresWetWeather?: boolean;
  minWater?: number;
  ttlTicks?: number;
}

export interface PotentialBlueprint {
  blueprintId: string;
  sourceDescription: string;
  entities: Array<{
    localKey: string;
    label: string;
    kind: string;
    caps: CapabilityName[];
    precision?: PrecisionLevel;
    v: Record<string, ScalarValue>;
    limits: Record<string, number>;
    tags?: string[];
    profile?: PhysicalProfile;
    attention?: AttentionProfile;
    identityAnchor?: CharacterIdentityAnchor;
    meta?: Record<string, unknown>;
  }>;
  relations: Array<{
    kind: RelationKind;
    from: string;
    to: string;
  }>;
  processes: ProcessSpec[];
  customQuantities?: QuantitySpec[];
  routes?: Array<Omit<RouteSpec, 'id'> & { id?: string; bidirectional?: boolean }>;
  traceEmitters?: TraceEmitterSpec[];
  routines?: RoutineWindow[];
  newAffordances: string[];
  gaps: Array<{
    field: string;
    reason: string;
  }>;
  compilerMode: 'llm' | 'template';
}

export interface BlueprintValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  sanitizedBlueprint?: PotentialBlueprint;
}

// --- L5: Model Gateway, M1-M6 Tasks & Anti-Cliche Guards ---

export type ProviderProtocol =
  | 'chat'
  | 'chat-completion'
  | 'responses'
  | 'gemini'
  | 'messages'
  | 'delegate'
  | 'offline';

export interface ModelEndpointConfig {
  mode: ProviderProtocol;
  url?: string;
  model?: string;
  apiKey?: string;
  maxOutputTokens?: number;
  effort?: 'low' | 'medium' | 'high' | 'default';
  timeoutMs?: number;
  disableBuiltinBudget?: boolean;
  disallowNativeNetwork?: boolean;
}

export interface ModelBudgetPolicy {
  maxRequests: number;
  maxTotalTokens: number;
  requireExplicitConfirmation?: boolean;
  confirmedByUser?: boolean;
}

export interface ModelUsageReceipt {
  task: 'M1' | 'M2' | 'M3' | 'M4' | 'M5' | 'M6' | 'COMPILE';
  mode: ProviderProtocol;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  reasoningTokens: number | null;
  latencyMs: number;
  fallbackUsed: boolean;
  requestId?: string;
}

export interface M1SpeechActOutput {
  intent: 'inform' | 'ask' | 'propose_promise' | 'request_borrow' | 'greet' | 'chat';
  topics: string[];
  claims: Array<{ subject: string; predicate: string; value?: ScalarValue }>;
  questionTarget?: string | null;
  proposedDueOffsetTicks?: number | null;
}

export interface M2DecisionOutput {
  op: string;
  args: Record<string, unknown>;
  reason?: string;
  conditionalPlan?: ConditionalPlan;
}

export interface M3NeutralLayoutOutput {
  items: Array<{
    localKey: string;
    label: string;
    kind: string;
    caps: CapabilityName[];
    onOrInside?: string;
    v?: Record<string, ScalarValue>;
    limits?: Record<string, number>;
  }>;
}

export interface M4PublicOpportunityOutput {
  kind: string;
  title: string;
  placeId: EntityId;
  durationTicks: number;
  services: string[];
  requiresHostEntityId?: EntityId;
}

export interface SpeechCitation {
  ref: string;
  mode: 'seen' | 'heard' | 'self';
  claim: string;
}

export interface M5SpeechOutput {
  text: string;
  citations: SpeechCitation[];
  suppressedTopics?: string[];
  internalThought?: string;
  microAction?: string;
  subtextMode?: 'direct' | 'object_displacement' | 'shell_break_partial';
  shellBreakUnlocked?: boolean;
}

export interface M6ShotCandidate {
  momentAt: Tick;
  placeId: EntityId;
  observerId?: EntityId | null;
  viewMode: 'first_person' | 'third_person';
  motifKey: string;
  requestSummary: string;
  mustShow: EntityId[];
  mustNotShow: string[];
  performanceNotes: string[];
}

export interface M6SelectionAuditEntry {
  momentAt: Tick;
  placeId: EntityId;
  score: number;
  selected: boolean;
  reason: string;
}

export interface M6NarrationOutput {
  chapterTitle: string;
  summaryLines: string[];
  shotCandidates: M6ShotCandidate[];
  selectionAudit?: M6SelectionAuditEntry[];
}

// --- L6: Host Bridge (contracts/v2) & Atelier Multi-POV Snapshot ---

export type HostOperationName =
  | 'advance'
  | 'input'
  | 'context'
  | 'attempt'
  | 'delivery'
  | 'page';

export interface HostGrantV2 {
  scope: WorldScope;
  actor: EntityId | 'host' | 'clock';
  channel: 'clock' | 'dm' | 'say' | 'self' | 'local' | 'page';
  audience: EntityId[];
  purpose: 'settle' | 'say' | 'decide' | 'act' | 'verify' | 'display';
  materials?: string[];
  display?: boolean;
  trustedClock?: boolean;
  paused?: boolean;
  until?: Tick;
}

export interface HostRequestV2 {
  version: '2.0.0';
  id: string;
  op: HostOperationName;
  at: Tick;
  payload: Record<string, unknown>;
}

export interface HostResultV2 {
  version: '2.0.0';
  id: string;
  op: HostOperationName | null;
  status: 'ok' | 'blocked' | 'pending' | 'unavailable' | 'rejected';
  code: string;
  cursor: Tick;
  data: Record<string, unknown> | null;
}

export type FactStatus =
  | 'confirmed'
  | 'explicitly_absent'
  | 'unknown'
  | 'reported_only'
  | 'conflict'
  | 'unavailable';

export interface VisualFact {
  id: string;
  subject: EntityId;
  property: string;
  value?: unknown;
  unit?: string;
  referencePlane?: string;
  basis?: string;
  status: FactStatus;
  use?: 'local_only' | 'visible';
}

export interface VisualEntityEntry {
  id: EntityId;
  label: string;
  kind: string;
  stateRevision: number;
  visible: boolean;
  inFrame: boolean;
  isPerson?: boolean;
}

export interface VisualSnapshotV1 {
  format: 'visual-snapshot/1';
  snapshot_id: string;
  scope: {
    world: BookId;
    branch: BranchId;
    epoch: number;
  };
  moment: {
    event: string;
    step: number;
    at: Tick;
    day: number;
    local_time: string;
    history_revision: number;
  };
  scene: {
    id: string;
    revision: number;
    place: EntityId;
    orientation?: Record<string, string>;
  };
  view: {
    mode: 'first_person' | 'third_person';
    observer?: EntityId;
    intent: 'event' | 'memory' | 'preview';
  };
  request: string;
  entities: VisualEntityEntry[];
  facts: VisualFact[];
  shot: {
    must_show: EntityId[];
    must_not_show: string[];
    performance: string[];
    artistic_freedom: string[];
    hard_constraints?: string[];
    may_occlude?: string[];
  };
  continuity?: {
    previous?: string;
    same_instances: EntityId[];
    different_instances?: EntityId[];
    unknown_instances?: EntityId[];
  };
  distribution: 'local_only' | 'atelier_rc1_eligible';
}

export type VisualSnapshotV2Role = 'place' | 'person' | 'prop' | 'phenomenon';

export interface VisualSnapshotV2Entity {
  id: EntityId;
  role: VisualSnapshotV2Role;
  archetype: string;
  state: number;
  name?: string;
  visible?: boolean;
  standingHeightCm?: number;
  reachCm?: number;
  surfaces?: Record<string, number | string>;
  holder?: EntityId;
  location?: string;
  owner?: EntityId;
  onSupport?: string;
  opacity?: 'opaque' | 'open';
  continuity?: 'same' | 'different' | 'unknown';
  visualTraits?: string[];
  visualIdentityAnchor?: VisualIdentityAnchor;
}

export interface VisualSnapshotV2 {
  format: 'visual-snapshot/2';
  snapshot_id: string;
  scope: {
    world: BookId;
    branch: BranchId;
    epoch?: number;
  };
  moment: {
    event: string;
    step: number;
    day: number;
    local_time: string;
    history_revision: number;
  };
  scene: {
    id: string;
    revision: number;
    place: EntityId;
    weather?: string;
    daypart?: string;
  };
  view: {
    mode: 'first_person' | 'third_person';
    observer?: EntityId;
    intent: 'event' | 'memory' | 'preview';
  };
  request: string;
  entities: VisualSnapshotV2Entity[];
  facts: Array<{
    id: string;
    subject: EntityId;
    property: string;
    status: 'confirmed' | 'absent' | 'unknown' | 'estimated' | 'conflict' | 'unavailable';
    basis?: string;
    value?: ScalarValue;
    use?: 'local_only' | 'visible';
  }>;
  shot: {
    must_show: EntityId[];
    must_not_show: string[];
    must_constraints?: string[];
    may_occlude?: string[];
    performance: string[];
    artistic_freedom: string[];
  };
  rc1Compat: 'eligible' | 'lossy_v2_only';
  distributionPolicy: 'external_allowed' | 'local_only';
  distribution: 'local_only' | 'atelier_rc1_eligible';
}

export interface AtelierW1DraftSnapshot {
  format: 'visual-snapshot-draft/0';
  snapshot_id: string;
  scope: {
    world: BookId;
    branch: BranchId;
  };
  moment: {
    event: string;
    step: number;
    day: number;
    local_time: string;
    history_revision: number;
  };
  scene: {
    id: string;
    revision: number;
    place: EntityId;
  };
  view: {
    mode: 'first_person' | 'third_person';
    observer?: EntityId;
    intent: 'event';
  };
  request: string;
  entities: Array<{
    id: EntityId;
    kind: 'person' | 'place' | 'book_copy' | 'bookmark' | 'rail';
    state: number;
    name?: string;
    visible?: boolean;
  }>;
  facts: Array<{
    id: string;
    subject: EntityId;
    property:
      | 'standing_height_cm'
      | 'rail_top_cm'
      | 'held_by'
      | 'owner'
      | 'location'
      | 'cover_color';
    status: 'confirmed' | 'absent' | 'unknown' | 'estimated' | 'conflict' | 'unavailable';
    basis?: string;
    value?: string | number;
    use?: 'local_only' | 'visible';
  }>;
  shot: {
    must_show: EntityId[];
    must_not_show: string[];
    performance: string[];
    artistic_freedom: string[];
    may_occlude?: string[];
  };
  continuity?: {
    previous: string;
    same_instances?: EntityId[];
    different_instances?: EntityId[];
    unknown_instances?: EntityId[];
  };
  distribution: 'local_only';
}

export interface Rc1TargetSpec {
  workspace_id: string;
  release: string;
  epoch: number;
  mode: 'local' | 'external';
}

export interface Rc1ScenePayload {
  schema: 'lca.scene/1';
  workflow: 'lca-scene';
  target: Rc1TargetSpec;
  request: string;
  scene: {
    world_id: string;
    branch_id: string;
    event_id: string;
    id: string;
    revision: number;
    place?: string;
    time?: string;
    encounter?: number;
  };
  camera:
    | {
        perspective: 'first_person';
        observer: string;
      }
    | {
        perspective: 'third_person';
      };
  characters: Array<{
    id: string;
    visible: boolean;
    action?: string;
    outfit?: string;
  }>;
}

export type Rc1CompileResult =
  | {
      status: 'compiled';
      payload: Rc1ScenePayload;
      snapshotId: string;
    }
  | {
      status: 'refused_local_only';
      missingCapabilities: string[];
      reason: string;
      preservedSnapshotId: string;
    };

export interface VisualDetailProposal {
  proposalId: string;
  scope: { world: BookId; branch: BranchId };
  targetEntityId?: EntityId;
  createEntitySpec?: {
    label: string;
    kind: string;
    caps: CapabilityName[];
    placeId?: EntityId;
  };
  property?: string;
  value?: ScalarValue;
  unit?: string;
  basisSnapshotId: string;
  basisRevision?: number;
  basisSeq?: number;
  basisEntityStateRevision?: number;
  imageRef: string;
  effectiveAt: Tick;
  mode: 'fill_unknown' | 'new_change' | 'correction';
}

export interface VisualProposalReceipt {
  proposalId: string;
  status: 'approved' | 'rejected' | 'stale' | 'duplicate' | 'disabled';
  reason: string;
  appliedSeq?: number;
}
