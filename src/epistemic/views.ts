import type {
  AmbientField,
  AttentionProfile,
  BondTier,
  CapabilityName,
  ContextualAddressPlan,
  EntityId,
  EntityState,
  MessageChannel,
  MessageRecord,
  ObservationRecord,
  PersonaFingerprint,
  PromiseRecord,
  RelationEdge,
  ResolvedAppellation,
  ScalarValue,
  ScarcityVector,
  SealedIcebergKernel,
  Season,
  Tick,
  VisualEntityEntry,
  VisualFact,
  VoiceTextureProfile,
  WeatherCondition,
  WorldPersistenceAdapter,
} from '../types.ts';
import { getBondTier } from '../living/iceberg-bond.ts';
import { allowsDisclosure } from '../kernel/privacy.ts';
import {
  buildContextualAddressPlan,
  deriveFirstSightSceneAppellation,
} from '../living/appellation-growth.ts';
import { readActorScarcities } from '../living/scarcity-processes.ts';
import {
  capable,
  ancestry,
  copy,
  demand,
  deriveLocalCode,
  Draft,
  holderOf,
  isNonNegativeInt,
  isPrivateVKey,
  location,
  permitted,
  Tables,
  visible,
  weight,
} from '../kernel/index.ts';
import { queryObservationsAt, TICKS_PER_DAY } from './ledger.ts';
import { extractCitedRefKey, listPromisesForActor, listReadableInbox } from './inbox.ts';
import { resolveAppellationAt } from './appellation.ts';

export interface VisibleEntitySummary {
  id: EntityId;
  localCode: string;
  label: string;
  kind: string;
  caps: CapabilityName[];
  v: Record<string, ScalarValue>;
  limits: Record<string, number>;
  tags: string[];
  heldBy: EntityId | null;
  onBases: EntityId[];
  insideParent: EntityId | null;
  owner: EntityId | null;
  permittedToObserver: boolean;
  currentLoad: number | null;
}

export interface ActiveLoanSummary {
  itemId: EntityId;
  localCode: string;
  lenderId: EntityId;
  borrowerId: EntityId;
  since: Tick;
}

export interface ActivePromiseSummary extends PromiseRecord {
  deadlineTicks: number | null;
}

export interface DecisionViewSlice {
  actorId: EntityId;
  actorLabel: string | null;
  at: Tick;
  placeId: EntityId | null;
  placeLabel: string | null;
  distracted: boolean;
  attention?: AttentionProfile;
  actorPersona?: PersonaFingerprint;
  actorVoiceTexture?: VoiceTextureProfile;
  actorScarcities?: ScarcityVector;
  bondedPeers: EntityId[];
  acquaintedPeers: EntityId[];
  visibleEntities: VisibleEntitySummary[];
  heldItems: VisibleEntitySummary[];
  accessiblePouchContents: VisibleEntitySummary[];
  activeLoans: ActiveLoanSummary[];
  activePromises: ActivePromiseSummary[];
  readMessages: MessageRecord[];
  observations: ObservationRecord[];
  deadlineTicks: number | null;
  localCodeMap: Record<string, EntityId>;
  entityToLocalCode: Record<EntityId, string>;
}

export interface SpeechViewSlice {
  speakerId: EntityId;
  speakerLabel: string | null;
  speakerLivelihoodLabel?: string | null;
  speakerPlaceId?: EntityId | null;
  speakerPlaceLabel?: string | null;
  speakerCurrentActivity?: string | null;
  speakerPersona?: PersonaFingerprint;
  speakerVoiceTexture?: VoiceTextureProfile;
  speakerSealedIceberg?: SealedIcebergKernel;
  speakerScarcities?: ScarcityVector;
  audienceBondTier?: BondTier;
  addressPlan?: ContextualAddressPlan;
  audienceIds: EntityId[];
  channel: MessageChannel;
  at: Tick;
  shareableWithAudience: ObservationRecord[];
  withheldPrivate: ObservationRecord[];
  privateSubjectLabels: string[];
  entityLabels: Record<EntityId, string>;
  todayMarginalia?: Record<EntityId, NonNullable<ResolvedAppellation['todayMarginalia']>>;
}

export interface NeutralLayoutViewSlice {
  placeId: EntityId;
  placeKind: string;
  placeCaps: CapabilityName[];
  placeTraits: Record<string, ScalarValue>;
  at: Tick;
  adjacentPlaces: Array<{
    id: EntityId;
    kind: string;
    caps: CapabilityName[];
  }>;
  fixtures: Array<{
    id: EntityId;
    kind: string;
    caps: CapabilityName[];
    v: Record<string, ScalarValue>;
    limits: Record<string, number>;
    onBases: EntityId[];
    insideParent: EntityId | null;
  }>;
}

export interface PublicWindowViewSlice {
  placeId: EntityId;
  placeLabel: string;
  at: Tick;
  season: Season;
  weather: WeatherCondition;
  crowdDensity: number;
  publicVenues: Array<{
    id: EntityId;
    label: string;
    kind: string;
    caps: CapabilityName[];
    tags: string[];
    viability: number | null;
    services: string[];
  }>;
  publicSurfacesCount: number;
}

export interface ShotViewSlice {
  observerId: EntityId | null;
  viewMode: 'first_person' | 'third_person';
  placeId: EntityId;
  placeLabel: string;
  at: Tick;
  entities: VisualEntityEntry[];
  facts: VisualFact[];
  mustShow: EntityId[];
  mustNotShow: string[];
}

const SEASONS_ORDER: readonly Season[] = ['spring', 'summer', 'autumn', 'winter'];

export interface TablesAtTick {
  readonly __tablesAtTick: true;
  readonly at: Tick;
  readonly tables: Tables;
}

export function resolveTablesAtTick(
  tablesOrWrapper: Tables | TablesAtTick,
  at: Tick,
  storeOverride?: WorldPersistenceAdapter | null
): Tables {
  const baseTables =
    '__tablesAtTick' in tablesOrWrapper ? tablesOrWrapper.tables : tablesOrWrapper;
  if ('__tablesAtTick' in tablesOrWrapper && tablesOrWrapper.at === at) {
    return baseTables;
  }
  const store = storeOverride ?? baseTables.getAttachedStore();
  if (store && at < store.getCursor()) {
    const { snapshot, tailRows } = store.loadSnapshotAt(at);
    const reconstructed = Tables.fromSnapshot(snapshot);
    for (const row of tailRows) {
      reconstructed.apply(row);
    }
    return reconstructed;
  }
  return baseTables;
}

export function atTables(
  tables: Tables,
  at: Tick,
  store?: WorldPersistenceAdapter | null
): TablesAtTick {
  demand(isNonNegativeInt(at), `invalid-tick:${String(at)}`);
  return {
    __tablesAtTick: true,
    at,
    tables: resolveTablesAtTick(tables, at, store),
  };
}

function sanitizePublicV(v: Record<string, ScalarValue>): Record<string, ScalarValue> {
  const out: Record<string, ScalarValue> = {};
  for (const [k, val] of Object.entries(v)) {
    if (isPrivateVKey(k)) continue;
    out[k] = val;
  }
  return out;
}

/**
 * Projects an append-only observation ledger into a bounded context window for M2/M5 models:
 * 1. Collapses recurring observations sharing `(mode, topic, subject, aspect)` to the latest record.
 * 2. Caps projected count to `maxCount` (retaining the latest half by recency plus highest-salience
 *    and `heard` items), while never mutating or deleting raw history in `Tables`/`SQLite`.
 */
export function projectObservationWindow(
  records: ObservationRecord[],
  maxCount: number
): ObservationRecord[] {
  if (!Number.isFinite(maxCount) || maxCount <= 0) return [];
  const latestByKey = new Map<string, ObservationRecord>();
  for (const obs of records) {
    const key = `${obs.mode}::${obs.topic}::${obs.subject}::${obs.aspect ?? ''}`;
    const prev = latestByKey.get(key);
    if (!prev || obs.at > prev.at || (obs.at === prev.at && obs.id.localeCompare(prev.id) > 0)) {
      latestByKey.set(key, obs);
    }
  }
  const collapsed = [...latestByKey.values()];
  if (collapsed.length <= maxCount) {
    return collapsed.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  }

  const byRecency = [...collapsed].sort((a, b) => b.at - a.at || b.id.localeCompare(a.id));
  const recentQuota = Math.ceil(maxCount / 2);
  const selectedIds = new Set<string>();
  const selected: ObservationRecord[] = [];
  for (const obs of byRecency.slice(0, recentQuota)) {
    selectedIds.add(obs.id);
    selected.push(obs);
  }

  const remaining = byRecency
    .slice(recentQuota)
    .sort((a, b) => {
      if (b.salience !== a.salience) return b.salience - a.salience;
      const aHeard = a.mode === 'heard' ? 1 : 0;
      const bHeard = b.mode === 'heard' ? 1 : 0;
      if (bHeard !== aHeard) return bHeard - aHeard;
      return b.at - a.at || b.id.localeCompare(a.id);
    });

  for (const obs of remaining) {
    if (selected.length >= maxCount) break;
    if (!selectedIds.has(obs.id)) {
      selectedIds.add(obs.id);
      selected.push(obs);
    }
  }
  return selected.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

/**
 * Builds an isolated historical `Tables` view at exact tick `at`.
 * When an attached `WorldPersistenceAdapter` exists and `at < store.getCursor()`,
 * first reconstructs the true point-in-time `Tables` via checkpoint + tail replay so
 * post-`at` field rewrites and retirements never leak into historical queries (`P0-5 #4`).
 */
function buildHistoricalReadDraft(
  tablesOrWrapper: Tables | TablesAtTick,
  at: Tick,
  tag: string
): { roDraft: Draft; histTables: Tables } {
  const histTables = resolveTablesAtTick(tablesOrWrapper, at);
  const filtered = new Tables();
  for (const [k, raw] of histTables.records.entries()) {
    const ver = histTables.rev(k);
    if (k.startsWith('e:')) {
      const ent = raw as EntityState;
      if (ent.createdAt > at) continue;
      if (histTables.isRetiredAt(k, at)) continue;
      if (ent.retiredAt !== null && ent.retiredAt !== undefined && ent.retiredAt <= at) {
        continue;
      }
      filtered.write(k, null, ent, ver);
      continue;
    }
    if (k.startsWith('r:')) {
      const rel = raw as RelationEdge;
      if (rel.since > at) continue;
      filtered.write(k, null, rel, ver);
      continue;
    }
    filtered.write(k, null, raw, ver);
  }
  return { roDraft: new Draft(filtered, at, tag), histTables };
}

function firstSightFallback(draft: Draft, observer: EntityId, ent: EntityState): string {
  if (ent.id === observer || !ent.identityAnchor) return ent.label;
  const placeId = location(draft, ent.id);
  return deriveFirstSightSceneAppellation({
    targetAnchor: ent.identityAnchor,
    placeLabel: placeId ? draft.entity(placeId)?.label : null,
  });
}

/** Character lenses share one name ledger. The public camera has no observer ledger. */
export function labelForObserver(draft: Draft, observer: EntityId, ent: EntityState, visual = false): string {
  return resolveAppellationAt(draft, observer, ent.id, draft.at, {
    // Visual cast entries without a ledger use their declared public design label.
    fallbackLabel: visual ? ent.label : firstSightFallback(draft, observer, ent),
  }).label;
}

function observationRecipient(obs: ObservationRecord): string | undefined {
  const detail = obs.detail;
  if (typeof detail?.privateTo === 'string' && detail.privateTo.length) return detail.privateTo;
  // Old inspect/observe records kept a raw property bag without a disclosure stamp.
  const traits = detail?.v as Record<string, unknown> | undefined;
  if (typeof traits?.privateTo === 'string' && traits.privateTo.length) return traits.privateTo;
  return undefined;
}

/** Keep the original observation in the journal. A model only needs its visible details. */
function projectObservedDetails(draft: Draft, observer: EntityId, obs: ObservationRecord): ObservationRecord {
  if (!obs.detail) return obs;
  const detail = copy(obs.detail);
  for (const key of Object.keys(detail)) {
    if (isPrivateVKey(key)) delete detail[key];
  }
  if (detail.v && typeof detail.v === 'object' && !Array.isArray(detail.v)) {
    detail.v = sanitizePublicV(detail.v as Record<string, ScalarValue>);
  }
  if (typeof detail.label === 'string') {
    const subject = draft.entity(obs.subject.startsWith('e:') ? obs.subject.slice(2) : obs.subject);
    if (subject && capable(subject, 'person')) detail.label = labelForObserver(draft, observer, subject);
  }
  return { ...obs, detail };
}

function summarizeEntityForObserver(
  roDraft: Draft,
  worldSeed: string | number,
  observerId: EntityId,
  ent: EntityState
): VisibleEntitySummary {
  const localCode = deriveLocalCode(worldSeed, observerId, ent.id);
  const onBases = roDraft.links('on', ent.id, null).map((r) => r.to);
  const insideParent = roDraft.first('inside', ent.id);
  const heldBy = roDraft.first('held', ent.id);
  const owner = roDraft.first('owner', ent.id);
  const isPerm = permitted(roDraft, observerId, ent.id);
  const currentLoad = capable(ent, 'surface') ? weight(roDraft, ent.id) : null;

  return {
    id: ent.id,
    localCode,
    label: labelForObserver(roDraft, observerId, ent),
    kind: ent.kind,
    caps: [...ent.caps],
    v: observerId === ent.id ? copy(ent.v) : sanitizePublicV(ent.v),
    limits: copy(ent.limits),
    tags: (ent.tags ?? []).filter((t) => !t.startsWith('secret:')),
    heldBy,
    onBases,
    insideParent,
    owner,
    permittedToObserver: isPerm,
    currentLoad,
  };
}

/**
 * `M2` Decision View Slicer:
 * Exposes visible local entities with deterministic observer-local short codes,
 * held items & accessible pouch contents, active loans, active promises with
 * `deadlineTicks` countdown, and `actorId`'s own active observations — zero private info of others.
 */
export function sliceForDecision(
  tables: Tables | TablesAtTick,
  actorId: EntityId,
  at: Tick,
  options?: {
    worldSeed?: string | number;
    windowDeadlineTicks?: number | null;
    maxObservations?: number;
    maxReadMessages?: number;
  }
): DecisionViewSlice {
  demand(isNonNegativeInt(at), `invalid-tick:${String(at)}`);
  const { roDraft, histTables } = buildHistoricalReadDraft(tables, at, `view:decision:${actorId}`);
  const seed = options?.worldSeed ?? (histTables.getRecord<string>('meta:seed') ?? 'seed-default');
  const actor = roDraft.entity(actorId);
  const placeId = actor ? location(roDraft, actorId) : null;
  const placeEnt = placeId ? roDraft.entity(placeId) : null;

  const localCodeMap: Record<string, EntityId> = {};
  const entityToLocalCode: Record<EntityId, string> = {};
  const registerCode = (id: EntityId): string => {
    const code = deriveLocalCode(seed, actorId, id);
    localCodeMap[code] = id;
    entityToLocalCode[id] = code;
    return code;
  };

  if (placeId) registerCode(placeId);
  registerCode(actorId);

  const visibleEntities: VisibleEntitySummary[] = [];
  const heldItems: VisibleEntitySummary[] = [];
  const accessiblePouchContents: VisibleEntitySummary[] = [];

  const allEntities = roDraft
    .entries<EntityState>('entities:all')
    .sort((a, b) => a.creationSeq - b.creationSeq || a.id.localeCompare(b.id));

  for (const ent of allEntities) {
    if (!capable(ent) || ent.id === actorId) continue;
    const entLoc = location(roDraft, ent.id);
    if (!placeId || entLoc !== placeId) continue;
    if (!visible(roDraft, actorId, ent.id)) continue;

    registerCode(ent.id);
    const summary = summarizeEntityForObserver(roDraft, seed, actorId, ent);
    visibleEntities.push(summary);

    if (summary.heldBy === actorId) {
      heldItems.push(summary);
    }
    if (summary.insideParent) {
      const parent = roDraft.entity(summary.insideParent);
      if (
        parent &&
        (capable(parent, 'pouch') || capable(parent, 'catcher') || capable(parent, 'closable')) &&
        (holderOf(roDraft, parent.id) === actorId || permitted(roDraft, actorId, parent.id))
      ) {
        accessiblePouchContents.push(summary);
      }
    }
  }

  // Active loans involving actorId (surviving even if lender retired/fossilized!)
  const rawLoans = histTables.listGroup<RelationEdge>('g:loan:*:*');
  const activeLoans: ActiveLoanSummary[] = [];
  for (const rel of rawLoans) {
    if (rel.since > at) continue;
    const metaStr = (k: string): EntityId | null =>
      typeof rel.meta?.[k] === 'string' ? (rel.meta[k] as EntityId) : null;
    const itemId = metaStr('item') ?? metaStr('itemId') ?? rel.from;
    const lenderId = metaStr('lender') ?? metaStr('lenderId') ?? rel.to;
    const borrowerId =
      metaStr('borrower') ?? metaStr('borrowerId') ?? holderOf(roDraft, itemId);

    if (borrowerId && (borrowerId === actorId || lenderId === actorId)) {
      const localCode = registerCode(itemId);
      registerCode(lenderId);
      activeLoans.push({
        itemId,
        localCode,
        lenderId,
        borrowerId,
        since: rel.since,
      });
    }
  }

  const bondedPeers = [
    ...new Set([
      ...roDraft.links('bonded', actorId, null).map((r) => r.to),
      ...roDraft.links('bonded', null, actorId).map((r) => r.from),
    ]),
  ]
    .filter((id) => id !== actorId)
    .sort();
  for (const p of bondedPeers) registerCode(p);

  const acquaintedPeers = [
    ...new Set([
      ...roDraft.links('acquainted', actorId, null).map((r) => r.to),
      ...roDraft.links('acquainted', null, actorId).map((r) => r.from),
    ]),
  ]
    .filter((id) => id !== actorId)
    .sort();
  for (const p of acquaintedPeers) registerCode(p);

  const activePromiseStages = new Set([
    'proposed',
    'acknowledged',
    'agreed',
    'due',
    'rescheduled',
  ]);
  const activePromises: ActivePromiseSummary[] = listPromisesForActor(histTables, actorId, at)
    .filter((p) => activePromiseStages.has(p.stage))
    .map((p) => ({
      ...p,
      deadlineTicks: p.dueAt !== null ? Math.max(0, p.dueAt - at) : null,
    }));

  const committedDeadlines = activePromises
    .filter((p) => ['agreed', 'due', 'rescheduled'].includes(p.stage) && p.deadlineTicks !== null)
    .map((p) => p.deadlineTicks as number);
  if (
    options?.windowDeadlineTicks !== null &&
    options?.windowDeadlineTicks !== undefined
  ) {
    committedDeadlines.push(Math.max(0, options.windowDeadlineTicks));
  }
  const deadlineTicks =
    committedDeadlines.length > 0 ? Math.min(...committedDeadlines) : null;

  const allReadMessages = listReadableInbox(histTables, actorId, at, { onlyRead: true });
  const maxReadMessages = options?.maxReadMessages ?? 16;
  const readMessages = maxReadMessages > 0 ? allReadMessages.slice(-maxReadMessages) : [];
  const rawObservations = queryObservationsAt(histTables, actorId, at, {
    applyMemoryDecay: true,
  });
  const observations = projectObservationWindow(
    rawObservations.filter((obs) => {
      const recipient = observationRecipient(obs);
      return (!recipient || recipient === actorId) &&
        !isEntityPrivateToAudience(roDraft, histTables, obs.subject, actorId, [actorId]);
    }).map((obs) => projectObservedDetails(roDraft, actorId, obs)),
    options?.maxObservations ?? 12
  );

  return {
    actorId,
    actorLabel: actor?.label ?? null,
    at,
    placeId,
    placeLabel: placeEnt?.label ?? null,
    distracted: Boolean(actor?.attention?.distracted),
    ...(actor?.attention ? { attention: copy(actor.attention) } : {}),
    ...(actor?.identityAnchor?.personaFingerprint
      ? { actorPersona: copy(actor.identityAnchor.personaFingerprint) }
      : {}),
    ...(actor?.identityAnchor?.voiceTexture
      ? { actorVoiceTexture: copy(actor.identityAnchor.voiceTexture) }
      : {}),
    actorScarcities: readActorScarcities(roDraft, actorId),
    bondedPeers,
    acquaintedPeers,
    visibleEntities,
    heldItems,
    accessiblePouchContents,
    activeLoans,
    activePromises,
    readMessages,
    observations,
    deadlineTicks,
    localCodeMap,
    entityToLocalCode,
  };
}

function isEntityPrivateToAudience(
  roDraft: Draft,
  tables: Tables,
  subjectId: string,
  speakerId: EntityId,
  audienceIds: EntityId[]
): boolean {
  const id = subjectId.startsWith('e:') ? subjectId.slice(2) : subjectId;
  const ent = roDraft.entity(id) ?? tables.getRecord<EntityState>(`e:${id}`);
  if (!ent) return false;
  if (!allowsDisclosure(roDraft, ent, audienceIds)) return true;
  return !ancestry(roDraft, id, (kind, parentId) => {
    const parent = roDraft.entity(parentId);
    if (!parent || !allowsDisclosure(roDraft, parent, audienceIds)) return false;
    if (kind !== 'inside') return true;
    const isClosed = capable(parent, 'closable') && parent.v.opened !== true;
    const controller = holderOf(roDraft, parentId) ?? roDraft.first('owner', parentId);
    if (isClosed && controller !== speakerId) return false;
    if (!controller) return !isClosed;
    return audienceIds.length > 0 && audienceIds.every((aud) =>
      aud === controller || roDraft.links('permit', parentId, aud).length > 0
    );
  });
}

function explicitPrivacy(obs: ObservationRecord): boolean {
  const detail = obs.detail ?? {};
  const traits = detail.v as Record<string, unknown> | undefined;
  if (traits?.private === true || traits?.secret === true) return true;
  return detail.private === true || detail.secret === true || detail.confidential === true ||
    detail.shareable === false || obs.topic.startsWith('secret') || obs.topic === 'private_keepsake';
}

/** Return only the public fact conveyed by a private message. A citation
 * never authorizes the rest of a letter, even when mixed with a public fact. */
function relayPublicFact(
  roDraft: Draft,
  tables: Tables,
  msg: MessageRecord,
  obs: ObservationRecord,
  speakerId: EntityId,
  audienceIds: EntityId[]
): ObservationRecord | null {
  if (msg.citedRefs.length !== 1 || obs.mode !== 'heard') return null;
  const ref = extractCitedRefKey(msg.citedRefs[0]);
  const key = ref.startsWith('o:') ? ref : `o:${ref}`;
  const cited = tables.getRecord<ObservationRecord>(key);
  if (
    !cited || cited.at > obs.at || cited.who !== msg.from ||
    cited.ref.startsWith('m:') || cited.subject !== obs.subject ||
    // A generic 'observe' stamps the entity kind in detail and a 'phenomenon'
    // topic. A delivered message may name that exact kind, e.g. petal_raft.
    (cited.topic !== obs.topic && !(cited.topic === 'phenomenon' && cited.detail?.kind === obs.topic)) ||
    explicitPrivacy(cited) || cited.detail?.privateDmOnly === true ||
    cited.detail?.authorizedAudience !== undefined || observationRecipient(cited) !== undefined ||
    tables.isRetiredAt(key, roDraft.at) || tables.isRetiredAt(cited.ref, roDraft.at) ||
    isEntityPrivateToAudience(roDraft, tables, cited.subject, speakerId, audienceIds)
  ) return null;
  return {
    id: obs.id,
    who: obs.who,
    at: obs.at,
    mode: 'heard',
    topic: obs.topic,
    subject: cited.subject,
    ...(cited.aspect ? { aspect: cited.aspect } : {}),
    viaActor: msg.from,
    ref: obs.ref,
    rootSourceId: obs.rootSourceId,
    precision: obs.precision,
    salience: obs.salience,
  };
}

function observationForAudience(
  roDraft: Draft,
  tables: Tables,
  obs: ObservationRecord,
  speakerId: EntityId,
  audienceIds: EntityId[],
  channel: MessageChannel
): ObservationRecord | null {
  const detail = obs.detail ?? {};
  // An open board has no finite audience. A partial list of names cannot
  // grant public access to material intended for specific recipients.
  const audience = channel === 'board' ? [] : audienceIds;
  if (detail.privateDmOnly === true && channel !== 'dm') return null;
  const recipient = observationRecipient(obs);
  if (recipient && (!audience.length || !audience.every((id) => id === recipient))) return null;
  if ([obs.subject, obs.placeId, obs.viaActor].some((id) =>
    id && isEntityPrivateToAudience(roDraft, tables, id, speakerId, audience)
  )) return null;

  const explicitAudience = Array.isArray(detail.authorizedAudience);
  if (explicitAudience || explicitPrivacy(obs)) {
    const allowed = new Set<string>([speakerId]);
    if (obs.viaActor) allowed.add(obs.viaActor);
    if (Array.isArray(detail.authorizedAudience)) {
      for (const id of detail.authorizedAudience) if (typeof id === 'string') allowed.add(id);
    }
    if (!audience.length || !audience.every((id) => allowed.has(id))) return null;
  }
  if (obs.ref.startsWith('m:')) {
    const msg = tables.getRecord<MessageRecord>(obs.ref);
    if (!msg || msg.readAt == null || msg.readAt > roDraft.at || tables.isRetiredAt(obs.ref, roDraft.at)) return null;
    if (msg.channel === 'dm' || msg.channel === 'letter' || msg.channel === 'group') {
      const participants = new Set<EntityId>([msg.from, msg.to, ...(msg.recipients ?? [])]);
      const isSamePair = audience.length > 0 && audience.every((id) => participants.has(id));
      if (!isSamePair && !explicitAudience && detail.shareable !== true) {
        return relayPublicFact(roDraft, tables, msg, obs, speakerId, audience);
      }
    }
  }
  return obs;
}

/**
 * `M5` Speech View Slicer:
 * Partitions speaker's usable observations at `at` into `shareableWithAudience`
 * vs `withheldPrivate`, stripping third-party private DMs and private secrets
 * not authorized for `audienceIds`.
 */
export function sliceForSpeech(
  tables: Tables | TablesAtTick,
  speakerId: EntityId,
  audienceIds: EntityId[],
  channel: MessageChannel,
  at: Tick,
  options?: { maxShareableObservations?: number }
): SpeechViewSlice {
  demand(isNonNegativeInt(at), `invalid-tick:${String(at)}`);
  const liveTables = '__tablesAtTick' in tables ? tables.tables : tables;
  const { roDraft, histTables } = buildHistoricalReadDraft(tables, at, `view:speech:${speakerId}`);
  const speaker = roDraft.entity(speakerId);
  const usable = queryObservationsAt(histTables, speakerId, at, {
    applyMemoryDecay: true,
  });

  const rawShareable: ObservationRecord[] = [];
  const withheldPrivate: ObservationRecord[] = [];

  for (const obs of usable) {
    const projected = observationForAudience(roDraft, histTables, obs, speakerId, audienceIds, channel);
    if (projected) {
      rawShareable.push(projectObservedDetails(roDraft, speakerId, projected));
    } else {
      withheldPrivate.push(obs);
    }
  }
  const shareableWithAudience = projectObservationWindow(
    rawShareable,
    options?.maxShareableObservations ?? 12
  );

  // P0-3 #1 & P1-4: strictly scope `entityLabels` to speaker, audience, and entities referenced
  // by `shareableWithAudience` (projected at `at` through per-observer appellation ledger).
  // Never dump the entire live `tables.records` (which leaks unseen private-pouch items or future names).
  const allowedLabelIds = new Set<EntityId>([speakerId, ...audienceIds]);
  for (const obs of shareableWithAudience) {
    if (obs.subject) allowedLabelIds.add(obs.subject);
    if (obs.placeId) allowedLabelIds.add(obs.placeId);
    if (obs.viaActor) allowedLabelIds.add(obs.viaActor);
  }

  const entityLabels: Record<EntityId, string> = {};
  const todayMarginalia: Record<EntityId, NonNullable<ResolvedAppellation['todayMarginalia']>> = {};
  const referencedPersonIds: EntityId[] = [];
  for (const id of [...allowedLabelIds].sort()) {
    const histEnt = roDraft.entity(id);
    const hasAppellation =
      liveTables.getRecord(`appellation:${speakerId}:${id}`) !== null ||
      histTables.getRecord(`appellation:${speakerId}:${id}`) !== null;
    if (!histEnt && !hasAppellation) continue;
    if (histEnt && capable(histEnt, 'person')) {
      referencedPersonIds.push(id);
    }
    const resolved = resolveAppellationAt(liveTables, speakerId, id, at, {
      fallbackLabel: histEnt ? firstSightFallback(roDraft, speakerId, histEnt) : id,
    });
    entityLabels[id] = resolved.label;
    if (resolved.todayMarginalia) {
      todayMarginalia[id] = resolved.todayMarginalia;
    }
  }

  const shareableSubjects = new Set<string>(shareableWithAudience.map((o) => o.subject));
  const privateSubjectSet = new Set<string>();
  for (const priv of withheldPrivate) {
    if (!shareableSubjects.has(priv.subject)) {
      privateSubjectSet.add(priv.subject);
      const privEnt =
        roDraft.entity(priv.subject) ??
        histTables.getRecord<EntityState>(`e:${priv.subject}`);
      if (privEnt?.label) {
        privateSubjectSet.add(privEnt.label);
      }
    }
  }

  const speakerPlaceId = speaker ? location(roDraft, speakerId) : null;
  const speakerPlaceEnt = speakerPlaceId ? roDraft.entity(speakerPlaceId) : null;
  const rankMap: Record<BondTier, number> = { R0: 0, R1: 1, R2: 2, R3: 3 };
  const audienceBondTier = audienceIds.reduce<BondTier>((best, audId) => {
    const t = getBondTier(roDraft, speakerId, audId);
    return rankMap[t] > rankMap[best] ? t : best;
  }, 'R0');

  const isUrgentScene = shareableWithAudience.some((o) =>
    /assist_requested|collab_salvage|weather_shift/.test(o.topic)
  );
  const addressPlan = buildContextualAddressPlan({
    tablesOrDraft: roDraft,
    speakerId,
    audienceIds,
    referencedPersonIds,
    at,
    isUrgentScene,
  });

  return {
    speakerId,
    speakerLabel: entityLabels[speakerId] ?? speaker?.label ?? null,
    speakerLivelihoodLabel: speaker?.identityAnchor?.livelihoodLabel ?? null,
    speakerPlaceId,
    speakerPlaceLabel: speakerPlaceEnt?.label ?? null,
    speakerCurrentActivity:
      typeof speaker?.v.currentActivity === 'string' ? speaker.v.currentActivity : null,
    ...(speaker?.identityAnchor?.personaFingerprint
      ? { speakerPersona: copy(speaker.identityAnchor.personaFingerprint) }
      : {}),
    ...(speaker?.identityAnchor?.voiceTexture
      ? { speakerVoiceTexture: copy(speaker.identityAnchor.voiceTexture) }
      : {}),
    ...(speaker?.identityAnchor?.sealedIceberg
      ? { speakerSealedIceberg: copy(speaker.identityAnchor.sealedIceberg) }
      : {}),
    speakerScarcities: readActorScarcities(roDraft, speakerId),
    audienceBondTier,
    addressPlan,
    audienceIds: [...audienceIds],
    channel,
    at,
    shareableWithAudience,
    withheldPrivate,
    privateSubjectLabels: [...privateSubjectSet].sort(),
    entityLabels,
    ...(Object.keys(todayMarginalia).length > 0 ? { todayMarginalia } : {}),
  };
}

/**
 * `M3` Neutral Layout View Slicer (`F34`):
 * Produces an objective physical/spatial place summary with strictly ZERO protagonist identity,
 * ZERO search target, ZERO social/ownership graph, and ZERO user wish.
 */
export function sliceForNeutralLayout(
  tables: Tables | TablesAtTick,
  placeId: EntityId,
  at: Tick
): NeutralLayoutViewSlice {
  demand(isNonNegativeInt(at), `invalid-tick:${String(at)}`);
  const { roDraft, histTables } = buildHistoricalReadDraft(tables, at, `view:layout:${placeId}`);
  const place = roDraft.entity(placeId);
  demand(place !== null && capable(place, 'place') && allowsDisclosure(roDraft, place, []), `missing-place:${placeId}`);

  const adjacentIds = [
    ...new Set([
      ...roDraft.links('adjacent', placeId, null).map((r) => r.to),
      ...roDraft.links('adjacent', null, placeId).map((r) => r.from),
    ]),
  ]
    .filter((id) => id !== placeId)
    .sort();

  const adjacentPlaces = adjacentIds
    .map((id) => roDraft.entity(id))
    .filter((e): e is EntityState => e !== null && capable(e) && allowsDisclosure(roDraft, e, []))
    .map((e) => ({
      id: e.id,
      kind: e.kind,
      caps: [...e.caps],
    }));

  const fixtures = roDraft
    .entries<EntityState>('entities:all')
    .filter((e) => {
      if (!capable(e) || e.id === placeId) return false;
      // Strip all people/residents from neutral spatial layout
      if (capable(e, 'person')) return false;
      if (location(roDraft, e.id) !== placeId) return false;
      if (isEntityPrivateToAudience(roDraft, histTables, e.id, '', [])) return false;
      // Strip items hidden inside closed or private pouches
      const insideId = roDraft.first('inside', e.id);
      if (insideId) {
        const container = roDraft.entity(insideId);
        if (
          container &&
          ((capable(container, 'closable') && container.v.opened !== true) ||
            capable(container, 'pouch') ||
            capable(container, 'catcher'))
        ) {
          return false;
        }
      }
      if (holderOf(roDraft, e.id) !== null) return false;
      return true;
    })
    .sort((a, b) => a.creationSeq - b.creationSeq || a.id.localeCompare(b.id))
    .map((e) => ({
      id: e.id,
      kind: e.kind,
      caps: [...e.caps],
      v: sanitizePublicV(e.v),
      limits: copy(e.limits),
      onBases: roDraft.links('on', e.id, null).map((r) => r.to),
      insideParent: roDraft.first('inside', e.id),
    }));

  return {
    placeId,
    placeKind: place.kind,
    placeCaps: [...place.caps],
    placeTraits: sanitizePublicV(place.v),
    at,
    adjacentPlaces,
    fixtures,
  };
}

const SEASONAL_DEFAULT_WEATHER: Record<Season, WeatherCondition> = {
  spring: 'breeze',
  summer: 'clear',
  autumn: 'clear',
  winter: 'frost',
};

function inferSeasonAndWeather(
  tables: Tables,
  at: Tick
): { season: Season; weather: WeatherCondition; ambientCrowd: Record<EntityId, number> } {
  // Reads the L1 substrate data records by key (no code dependency on registry/)
  const storedAmbient =
    tables.getRecord<AmbientField>('substrate:ambient') ??
    tables.getRecord<AmbientField>('ambient:current');
  type SeasonAnchorLike = {
    season: Season;
    sinceAt?: Tick;
    effectiveAt?: Tick;
    dayIndex?: number;
  };
  const substrateWeather = tables.getRecord<{
    startSeason?: Season;
    seasonAnchor?: SeasonAnchorLike;
    seasonAnchors?: SeasonAnchorLike[];
    overrideForSeason?: Season;
    pinnedAcrossSeasons?: boolean;
    weather?: WeatherCondition;
  }>('substrate:weather');
  const substrateCrowd = tables.getRecord<Record<EntityId, number>>('substrate:crowd');

  const resolveAnchorSince = (a: SeasonAnchorLike): Tick =>
    typeof a.sinceAt === 'number'
      ? a.sinceAt
      : typeof a.effectiveAt === 'number'
        ? a.effectiveAt
        : typeof a.dayIndex === 'number'
          ? a.dayIndex * TICKS_PER_DAY
          : 0;

  let activeAnchor: SeasonAnchorLike | null = null;
  let bestSince = -1;
  const anchors = substrateWeather?.seasonAnchors;
  if (Array.isArray(anchors) && anchors.length > 0) {
    for (const a of anchors) {
      const since = resolveAnchorSince(a);
      if (since <= at && since >= bestSince) {
        activeAnchor = a;
        bestSince = since;
      }
    }
  } else if (substrateWeather?.seasonAnchor) {
    const since = resolveAnchorSince(substrateWeather.seasonAnchor);
    if (since <= at) {
      activeAnchor = substrateWeather.seasonAnchor;
      bestSince = since;
    }
  }

  let derivedSeason: Season;
  if (activeAnchor) {
    const anchorIdx = Math.max(0, SEASONS_ORDER.indexOf(activeAnchor.season));
    if (typeof activeAnchor.dayIndex === 'number') {
      const totalDays = Math.floor(Math.max(0, at) / TICKS_PER_DAY);
      const deltaDays = totalDays - activeAnchor.dayIndex;
      const seasonShift = Math.floor(deltaDays / 30);
      const seasonIdx = ((anchorIdx + seasonShift) % 4 + 4) % 4;
      derivedSeason = SEASONS_ORDER[seasonIdx] ?? 'spring';
    } else {
      const elapsed = Math.max(0, at - Math.max(0, bestSince));
      const seasonIdx = (anchorIdx + Math.floor(elapsed / (TICKS_PER_DAY * 30))) % 4;
      derivedSeason = SEASONS_ORDER[seasonIdx] ?? 'spring';
    }
  } else {
    const startSeason = substrateWeather?.startSeason ?? 'spring';
    const startIdx = Math.max(0, SEASONS_ORDER.indexOf(startSeason));
    const totalDays = Math.floor(Math.max(0, at) / TICKS_PER_DAY);
    const seasonIdx = (startIdx + Math.floor(totalDays / 30)) % 4;
    derivedSeason = SEASONS_ORDER[seasonIdx] ?? 'spring';
  }

  const applyWeatherOverride =
    substrateWeather &&
    (substrateWeather.pinnedAcrossSeasons === true ||
      substrateWeather.overrideForSeason === undefined ||
      substrateWeather.overrideForSeason === derivedSeason);
  const derivedWeather: WeatherCondition = substrateWeather
    ? ((applyWeatherOverride ? substrateWeather.weather : undefined) ??
      SEASONAL_DEFAULT_WEATHER[derivedSeason] ??
      'clear')
    : 'clear';

  return {
    season: storedAmbient?.season ?? derivedSeason,
    weather: storedAmbient?.weather ?? derivedWeather,
    ambientCrowd: storedAmbient?.crowdDensityByPlace ?? substrateCrowd ?? {},
  };
}

/**
 * `M4` Public Window View Slicer:
 * Untargeted local venue, season, weather, and regional crowd slice — strictly zero
 * knowledge of individual protagonist free times or personal wishes.
 */
export function sliceForPublicWindow(
  tables: Tables | TablesAtTick,
  placeId: EntityId,
  at: Tick
): PublicWindowViewSlice {
  demand(isNonNegativeInt(at), `invalid-tick:${String(at)}`);
  const { roDraft, histTables } = buildHistoricalReadDraft(tables, at, `view:public:${placeId}`);
  const place = roDraft.entity(placeId);
  demand(place !== null && capable(place, 'place') && allowsDisclosure(roDraft, place, []), `missing-place:${placeId}`);

  const { season, weather, ambientCrowd } = inferSeasonAndWeather(histTables, at);
  const placeCrowdVal =
    typeof place.v.crowdDensity === 'number'
      ? place.v.crowdDensity
      : (ambientCrowd[placeId] ?? 0);

  const localEntities = roDraft
    .entries<EntityState>('entities:all')
    .filter((e) => capable(e) && e.id !== placeId && location(roDraft, e.id) === placeId &&
      !isEntityPrivateToAudience(roDraft, histTables, e.id, '', []));

  const publicVenues = localEntities
    .filter(
      (e) =>
        !capable(e, 'person') &&
        (capable(e, 'station') ||
          capable(e, 'market') ||
          Boolean(e.tags?.includes('community_venue')))
    )
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((e) => ({
      id: e.id,
      label: e.label,
      kind: e.kind,
      caps: [...e.caps],
      tags: [...(e.tags ?? [])],
      viability: typeof e.v.viability === 'number' ? e.v.viability : null,
      services: Array.isArray(e.meta?.services)
        ? (e.meta.services as string[]).map(String)
        : capable(e, 'market')
          ? ['browse', 'exchange']
          : ['gather'],
    }));

  const publicSurfacesCount = localEntities.filter(
    (e) => capable(e, 'surface') && roDraft.first('owner', e.id) === null
  ).length;

  return {
    placeId,
    placeLabel: place.label,
    at,
    season,
    weather,
    crowdDensity: placeCrowdVal,
    publicVenues,
    publicSurfacesCount,
  };
}

/**
 * `M6` / Atelier Shot POV View Slicer:
 * Computes visible entities and confirmed visual facts from `observerId`'s POV at `at`.
 * - In `first_person`, `observerId` is required and excluded from `mustShow` (`inFrame: false`).
 * - Another character's private pouch/closed container contents (e.g. Qingxi's paper-bag petal E06/H08)
 *   are strictly excluded by `visible(roDraft, effectiveObserver, entityId)`.
 */
export function sliceForShot(
  tables: Tables | TablesAtTick,
  params: {
    observerId?: EntityId | null;
    viewMode: 'first_person' | 'third_person';
    placeId: EntityId;
    at: Tick;
  }
): ShotViewSlice {
  const { viewMode, placeId, at } = params;
  // Third person always uses the public camera, even if a caller supplied a name.
  const observerId = viewMode === 'first_person' ? params.observerId ?? null : null;
  demand(isNonNegativeInt(at), `invalid-tick:${String(at)}`);
  if (viewMode === 'first_person') {
    demand(
      typeof observerId === 'string' && observerId.length > 0,
      'first-person-requires-observer'
    );
  }

  const { roDraft, histTables } = buildHistoricalReadDraft(tables, at, `view:shot:${placeId}`);
  const place = roDraft.entity(placeId);
  demand(place !== null && capable(place, 'place') &&
    allowsDisclosure(roDraft, place, observerId ? [observerId] : []), `missing-place:${placeId}`);
  if (observerId) {
    demand(capable(roDraft.entity(observerId), 'person') && location(roDraft, observerId) === placeId,
      `missing-observer:${observerId}`);
  }

  const effectiveObserver = observerId ?? '__public_third_person_camera__';
  const entities: VisualEntityEntry[] = [];
  const facts: VisualFact[] = [];
  const mustShow: EntityId[] = [];
  const mustNotShow: string[] = [];

  if (viewMode === 'first_person' && observerId) {
    mustNotShow.push(`observer_self_in_frame:${observerId}`);
  }

  const allAtPlace = roDraft
    .entries<EntityState>('entities:all')
    .filter((e) => capable(e) && e.id !== placeId && location(roDraft, e.id) === placeId)
    .sort((a, b) => a.creationSeq - b.creationSeq || a.id.localeCompare(b.id));

  for (const ent of allAtPlace) {
    if (!visible(roDraft, effectiveObserver, ent.id)) {
      continue;
    }

    const isSelfFirstPerson = viewMode === 'first_person' && ent.id === observerId;
    const inFrame = !isSelfFirstPerson;

    entities.push({
      id: ent.id,
      label: viewMode === 'first_person' ? labelForObserver(roDraft, effectiveObserver, ent, true) : ent.label,
      kind: ent.kind,
      stateRevision: Math.max(1, ent.stateRevision ?? 1),
      visible: true,
      inFrame,
      isPerson: capable(ent, 'person'),
    });

    if (inFrame) {
      mustShow.push(ent.id);
    }

    if (ent.profile?.standingHeightCm != null) {
      facts.push({
        id: `fact:${ent.id}:standingHeightCm`,
        subject: ent.id,
        property: 'standingHeightCm',
        value: ent.profile.standingHeightCm,
        unit: 'cm',
        ...(ent.profile.heightBasis ? { basis: ent.profile.heightBasis } : {}),
        status: 'confirmed',
      });
    }
    if (ent.profile?.orientation != null) {
      facts.push({
        id: `fact:${ent.id}:orientation`,
        subject: ent.id,
        property: 'orientation',
        value: ent.profile.orientation,
        status: 'confirmed',
      });
    }
    if (ent.profile?.heightAbovePlaneCm != null) {
      facts.push({
        id: `fact:${ent.id}:heightAbovePlaneCm`,
        subject: ent.id,
        property: 'heightAbovePlaneCm',
        value: ent.profile.heightAbovePlaneCm,
        unit: 'cm',
        ...(ent.profile.referencePlane ? { referencePlane: ent.profile.referencePlane } : {}),
        status: 'confirmed',
      });
    }
    for (const feat of ent.profile?.features ?? []) {
      if (feat.since <= at) {
        facts.push({
          id: `fact:${ent.id}:feature:${feat.name}`,
          subject: ent.id,
          property: `feature.${feat.name}`,
          value: feat.detail,
          basis: feat.basis,
          status: 'confirmed',
        });
      }
    }

    const publicV = sanitizePublicV(ent.v);
    for (const [prop, val] of Object.entries(publicV)) {
      if (val === null) {
        facts.push({
          id: `fact:${ent.id}:v:${prop}`,
          subject: ent.id,
          property: prop,
          status: 'unknown',
        });
      } else {
        facts.push({
          id: `fact:${ent.id}:v:${prop}`,
          subject: ent.id,
          property: prop,
          value: val,
          status: 'confirmed',
        });
      }
    }
  }

  // Include hearsay-only observations of observer as `reported_only` (never `confirmed`!)
  if (observerId) {
    const confirmedSubjects = new Set(entities.map((e) => e.id));
    const heardObs = queryObservationsAt(histTables, observerId, at, { mode: 'heard' });
    for (const heard of heardObs) {
      const h = observationForAudience(roDraft, histTables, heard, observerId, [], 'board');
      if (h && !confirmedSubjects.has(h.subject)) {
        facts.push({
          id: `fact:reported:${h.id}`,
          subject: h.subject,
          property: h.topic,
          value: h.subject,
          basis: h.ref,
          status: 'reported_only',
        });
      }
    }
  }

  return {
    observerId,
    viewMode,
    placeId,
    placeLabel: place.label,
    at,
    entities,
    facts,
    mustShow,
    mustNotShow,
  };
}
