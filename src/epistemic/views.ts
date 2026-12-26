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
import {
  buildContextualAddressPlan,
  deriveFirstSightSceneAppellation,
} from '../living/appellation-growth.ts';
import { readActorScarcities } from '../living/scarcity-processes.ts';
import {
  capable,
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
    label: ent.label,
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
    if (placeId && entLoc !== placeId) continue;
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
  const readMessages = allReadMessages.slice(-(options?.maxReadMessages ?? 16));
  const rawObservations = queryObservationsAt(histTables, actorId, at, {
    applyMemoryDecay: true,
  });
  const observations = projectObservationWindow(rawObservations, options?.maxObservations ?? 12);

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
  const ent = roDraft.entity(subjectId) ?? tables.getRecord<EntityState>(`e:${subjectId}`);
  if (!ent) return false;
  if (
    ent.v.private === true ||
    ent.v.secret === true ||
    ent.tags?.some((t) => t === 'secret' || t === 'private' || t.startsWith('secret:'))
  ) {
    return !audienceIds.every((aud) => permitted(roDraft, aud, subjectId));
  }

  // Item inside a private pouch / catcher / closed container (e.g. Qingxi's paper-bag petal H08):
  // Unless every audience member is permitted or can see inside that container, keep private!
  const parentId = roDraft.first('inside', subjectId);
  if (parentId) {
    const parent = roDraft.entity(parentId);
    if (
      parent &&
      (capable(parent, 'pouch') || capable(parent, 'catcher') || capable(parent, 'closable'))
    ) {
      const holder = holderOf(roDraft, parentId);
      const owner = roDraft.first('owner', parentId);
      const controller = holder ?? owner;
      if (controller) {
        const allPermitted = audienceIds.every(
          (aud) =>
            aud === controller ||
            roDraft.links('permit', parentId, aud).length > 0
        );
        if (!allPermitted) return true;
      }
      if (capable(parent, 'closable') && parent.v.opened !== true && controller !== speakerId) {
        return true;
      }
    }
  }
  return false;
}

function isObservationAuthorizedForAudience(
  roDraft: Draft,
  tables: Tables,
  obs: ObservationRecord,
  speakerId: EntityId,
  audienceIds: EntityId[],
  channel: MessageChannel
): boolean {
  const detail = obs.detail ?? {};

  // Explicit audience allowlist check
  if (Array.isArray(detail.authorizedAudience)) {
    const allowed = new Set<string>([
      speakerId,
      ...(detail.authorizedAudience as string[]),
    ]);
    if (obs.viaActor) allowed.add(obs.viaActor);
    return audienceIds.every((aud) => allowed.has(aud));
  }

  // Explicit secret / confidential flags
  if (
    detail.private === true ||
    detail.secret === true ||
    detail.confidential === true ||
    detail.shareable === false ||
    obs.topic.startsWith('secret') ||
    obs.topic === 'private_keepsake'
  ) {
    const allowed = new Set<string>([speakerId]);
    if (obs.viaActor) allowed.add(obs.viaActor);
    return audienceIds.length > 0 && audienceIds.every((aud) => allowed.has(aud));
  }

  if (channel === 'board' && detail.privateDmOnly === true) {
    return false;
  }

  // Subject entity privacy (e.g. item inside private paper bag or secret box)
  if (isEntityPrivateToAudience(roDraft, tables, obs.subject, speakerId, audienceIds)) {
    return false;
  }

  // Third-party private DM / letter stripping
  if (obs.ref.startsWith('m:')) {
    const msg = tables.getRecord<MessageRecord>(obs.ref);
    if (msg && (msg.channel === 'dm' || msg.channel === 'letter')) {
      const participants = new Set<EntityId>([msg.from, msg.to, ...(msg.recipients ?? [])]);
      const isSamePair =
        audienceIds.length > 0 && audienceIds.every((aud) => participants.has(aud));
      if (isSamePair) return true;

      if (detail.shareable === true) return true;

      // A DM citing a public (non-private) world observation/entity (e.g. Qingxi's H01 petal_raft report)
      // may be relayed as `mode: 'heard'`, whereas uncited/personal third-party DMs stay private!
      if (msg.citedRefs.length > 0) {
        const allPublicCitations = msg.citedRefs.every((rawCited) => {
          const cRef = extractCitedRefKey(rawCited);
          if (tables.isRetiredAt(cRef, obs.at)) return false;
          if (cRef.startsWith('m:')) {
            const citedMsg = tables.getRecord<MessageRecord>(cRef);
            return Boolean(citedMsg && citedMsg.channel !== 'dm' && citedMsg.channel !== 'letter');
          }
          const obsKey = cRef.startsWith('o:') ? cRef : `o:${cRef}`;
          const citedObs = tables.getRecord<ObservationRecord>(obsKey);
          if (citedObs) {
            if (
              citedObs.detail?.private === true ||
              citedObs.detail?.secret === true ||
              citedObs.detail?.confidential === true
            ) {
              return false;
            }
            return !isEntityPrivateToAudience(
              roDraft,
              tables,
              citedObs.subject,
              speakerId,
              audienceIds
            );
          }
          const entId =
            typeof rawCited === 'object' && rawCited.entityId
              ? rawCited.entityId
              : cRef.startsWith('e:')
                ? cRef.slice(2)
                : cRef;
          return !isEntityPrivateToAudience(roDraft, tables, entId, speakerId, audienceIds);
        });
        if (allPublicCitations) return true;
      }

      return false;
    }
  }

  return true;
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
    if (
      isObservationAuthorizedForAudience(
        roDraft,
        histTables,
        obs,
        speakerId,
        audienceIds,
        channel
      )
    ) {
      rawShareable.push(obs);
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
    const personSceneFallback =
      id !== speakerId && histEnt?.identityAnchor
        ? deriveFirstSightSceneAppellation({
            targetAnchor: histEnt.identityAnchor,
            placeLabel: (() => {
              const pId = location(roDraft, id);
              return pId ? roDraft.entity(pId)?.label : null;
            })(),
          })
        : histEnt?.label ?? id;
    const resolved = resolveAppellationAt(liveTables, speakerId, id, at, {
      fallbackLabel: personSceneFallback,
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
  const { roDraft } = buildHistoricalReadDraft(tables, at, `view:layout:${placeId}`);
  const place = roDraft.entity(placeId);
  demand(place !== null && capable(place, 'place'), `missing-place:${placeId}`);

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
    .filter((e): e is EntityState => e !== null && capable(e))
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

function inferSeasonAndWeather(
  tables: Tables,
  at: Tick
): { season: Season; weather: WeatherCondition; ambientCrowd: Record<EntityId, number> } {
  // Reads the L1 substrate data records by key (no code dependency on registry/)
  const storedAmbient =
    tables.getRecord<AmbientField>('substrate:ambient') ??
    tables.getRecord<AmbientField>('ambient:current');
  const substrateWeather = tables.getRecord<{
    startSeason?: Season;
    seasonAnchor?: { season: Season; effectiveAt: Tick };
    seasonAnchors?: Array<{ season: Season; effectiveAt: Tick }>;
    weather?: WeatherCondition;
  }>('substrate:weather');
  const substrateCrowd = tables.getRecord<Record<EntityId, number>>('substrate:crowd');

  let anchorSeason: Season = substrateWeather?.startSeason ?? 'spring';
  let anchorTick = 0;
  const anchors = substrateWeather?.seasonAnchors;
  if (Array.isArray(anchors) && anchors.length > 0) {
    for (const a of anchors) {
      if (a.effectiveAt <= at && a.effectiveAt >= anchorTick) {
        anchorSeason = a.season;
        anchorTick = a.effectiveAt;
      }
    }
  } else if (
    substrateWeather?.seasonAnchor &&
    substrateWeather.seasonAnchor.effectiveAt <= at
  ) {
    anchorSeason = substrateWeather.seasonAnchor.season;
    anchorTick = substrateWeather.seasonAnchor.effectiveAt;
  }

  const startIdx = Math.max(0, SEASONS_ORDER.indexOf(anchorSeason));
  const elapsed = Math.max(0, at - anchorTick);
  const seasonIdx = (startIdx + Math.floor(elapsed / (TICKS_PER_DAY * 30))) % 4;
  const derivedSeason = SEASONS_ORDER[seasonIdx] ?? 'spring';
  return {
    season: storedAmbient?.season ?? derivedSeason,
    weather: storedAmbient?.weather ?? substrateWeather?.weather ?? 'clear',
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
  demand(place !== null && capable(place, 'place'), `missing-place:${placeId}`);

  const { season, weather, ambientCrowd } = inferSeasonAndWeather(histTables, at);
  const placeCrowdVal =
    typeof place.v.crowdDensity === 'number'
      ? place.v.crowdDensity
      : (ambientCrowd[placeId] ?? 0);

  const localEntities = roDraft
    .entries<EntityState>('entities:all')
    .filter((e) => capable(e) && e.id !== placeId && location(roDraft, e.id) === placeId);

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
  const { observerId = null, viewMode, placeId, at } = params;
  demand(isNonNegativeInt(at), `invalid-tick:${String(at)}`);
  if (viewMode === 'first_person') {
    demand(
      typeof observerId === 'string' && observerId.length > 0,
      'first-person-requires-observer'
    );
  }

  const { roDraft, histTables } = buildHistoricalReadDraft(tables, at, `view:shot:${placeId}`);
  const place = roDraft.entity(placeId);
  demand(place !== null && capable(place, 'place'), `missing-place:${placeId}`);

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
      label: ent.label,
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
    for (const h of heardObs) {
      if (!confirmedSubjects.has(h.subject)) {
        facts.push({
          id: `fact:reported:${h.id}`,
          subject: h.subject,
          property: h.topic,
          value: h.detail ?? h.subject,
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
