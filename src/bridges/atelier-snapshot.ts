import type {
  ActionOutcome,
  AtelierW1DraftSnapshot,
  BookId,
  BranchId,
  EntityId,
  EntityState,
  ObservationRecord,
  Rc1CompileResult,
  Rc1ScenePayload,
  Rc1TargetSpec,
  ScalarValue,
  Tick,
  VisualDetailProposal,
  VisualEntityEntry,
  VisualFact,
  VisualProposalReceipt,
  VisualSnapshotV1,
  VisualSnapshotV2,
  VisualSnapshotV2Entity,
  VisualSnapshotV2Role,
  WorldPersistenceAdapter,
  WorldScope,
} from '../types.ts';
import {
  ancestry,
  blocked,
  capable,
  copy,
  demand,
  Draft,
  hash,
  holderOf,
  isPrivateVKey,
  location,
  ok,
  Tables,
  visible,
} from '../kernel/index.ts';
import { labelForObserver, resolveTablesAtTick, type TablesAtTick } from '../epistemic/index.ts';
import { allowsDisclosure } from '../kernel/privacy.ts';
import {
  buildVisualConstraintsFromAnchor,
  mergeAndFoldShotForbids,
  VISUAL_MUST_CONSTRAINT_MAX_ITEMS,
  type ActorSoftAntiClicheEntry,
} from '../compiler/character-bandpass.ts';

const PUBLIC_CAMERA_OBSERVER = '__public_camera__';
const EXT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/;
const WORKSPACE_ID_RE = /^[0-9a-f]{32}$/;
const RELEASE_ID_RE = /^V[1-9][0-9]{0,9}$/;
const LOCAL_TIME_RE = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
const UNSAFE_MULTILINE_RE = /[\x00-\x09\x0b-\x1f\x7f-\x9f\ud800-\udfff\u202a-\u202e\u2066-\u2069]/;
const UNSAFE_SINGLELINE_RE = /[\x00-\x1f\x7f-\x9f\ud800-\udfff\u202a-\u202e\u2066-\u2069]/;
const RESERVED_JS_KEYS = new Set([
  'constructor',
  'prototype',
  '__proto__',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'then',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
]);

function isValidExtId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    EXT_ID_RE.test(value) &&
    !RESERVED_JS_KEYS.has(value)
  );
}

function sanitizeExtId(value: unknown, fallbackPrefix: string): string {
  if (isValidExtId(value)) return value;
  const raw = typeof value === 'string' ? value : String(value ?? '');
  const cleaned = raw.replace(/[^A-Za-z0-9._:-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '');
  if (cleaned.length > 0 && cleaned.length <= 96 && !RESERVED_JS_KEYS.has(cleaned)) {
    return cleaned;
  }
  return `${fallbackPrefix}_${hash(raw).slice(0, 16)}`;
}

function sanitizeSingleLine(value: string, limit: number, fallback = 'scene'): string {
  const cleaned = value
    .replace(/\r?\n/g, ' ')
    .replace(UNSAFE_SINGLELINE_RE, '')
    .trim()
    .slice(0, limit);
  return cleaned.length > 0 ? cleaned : fallback;
}

function normalizeRequestText(value: string): string | null {
  const normalized = value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (normalized.trim().length === 0) return null;
  if (normalized.length > 8192) return null;
  if (UNSAFE_MULTILINE_RE.test(normalized)) return null;
  const newlineCount = (normalized.match(/\n/g) ?? []).length;
  if (newlineCount > 127) return null;
  if (Buffer.byteLength(normalized, 'utf8') > 32768) return null;
  return normalized;
}

function publicEntityStateRev(entity: EntityState): number {
  if (typeof entity.v.stateRevision === 'number' && entity.v.stateRevision >= 1) {
    return Math.floor(entity.v.stateRevision);
  }
  if (typeof entity.stateRevision === 'number' && entity.stateRevision >= 1) {
    return Math.floor(entity.stateRevision);
  }
  return 1;
}

export interface EntityIdentityQuery {
  id?: EntityId | null;
  label?: string;
  edition?: string;
  slot?: EntityId;
}

/**
 * E01: Instance identity comparison.
 * Never guesses identity from book title, edition, or shelf slot when `id` is missing.
 */
export function compareEntityIdentity(
  tables: Tables,
  refA: EntityIdentityQuery,
  refB: EntityIdentityQuery
): 'same' | 'different' | 'unknown' {
  if (!refA.id || !refB.id) {
    return 'unknown';
  }
  const entA = tables.getRecord<EntityState>(`e:${refA.id}`);
  const entB = tables.getRecord<EntityState>(`e:${refB.id}`);
  if (!entA || !entB) {
    return 'unknown';
  }
  return entA.id === entB.id ? 'same' : 'different';
}

export interface HandoffActionInput {
  actorId: EntityId;
  op: 'reach' | 'take' | 'offer' | 'receive';
  itemId: EntityId;
  targetActorId?: EntityId;
  basisId?: string;
}

function witnessHandoff(
  draft: Draft,
  placeId: EntityId | null,
  itemId: EntityId,
  action: string,
  holder: EntityId | null,
  basisId: string
): void {
  if (!placeId) return;
  for (const person of draft.byCap('person')) {
    if (location(draft, person.id) === placeId && visible(draft, person.id, itemId)) {
      draft.notice({
        id: `${person.id}:${basisId}:seen:handoff:${itemId}:${action}`,
        who: person.id,
        at: draft.at,
        placeId,
        mode: 'seen',
        topic: `handoff:${action}`,
        subject: itemId,
        aspect: action,
        ref: basisId,
        rootSourceId: basisId,
        detail: { action, item: itemId, holder },
      });
    }
  }
}

/**
 * E02: Atomic 4-stage physical handoff (`reach` -> `take` -> `offer` -> `receive`).
 * Ownership (`owner`) never mutates during physical handoff, and `offer` does not
 * prematurely transfer `held` before the receiver commits `receive`.
 */
export function applyHandoffAction(
  draft: Draft,
  input: HandoffActionInput
): ActionOutcome<{
  item: EntityId;
  stage: string;
  holder: EntityId | null;
  support: EntityId | null;
  stateRevision: number;
}> {
  const actor = draft.entity(input.actorId);
  const item = draft.entity(input.itemId);
  if (!actor || !item || !capable(actor, 'person') || !capable(item)) {
    return blocked('missing-entity');
  }
  const actorPlace = location(draft, actor.id);
  const itemPlace = location(draft, item.id);
  if (!actorPlace || !itemPlace || actorPlace !== itemPlace) {
    return blocked('different-place');
  }

  const basisId = input.basisId ?? draft.id;
  const currentHolder = holderOf(draft, item.id);
  const currentStateRev =
    typeof item.v.stateRevision === 'number' ? item.v.stateRevision : 1;

  if (input.op === 'reach') {
    if (currentHolder !== null) {
      return blocked('already-held');
    }
    const support =
      draft.first('on', item.id) ??
      draft.first('inside', item.id) ??
      draft.first('at', item.id);
    draft.alter(item.id, {
      handoffStage: 'reach',
      reachingActor: actor.id,
      lastBasis: basisId,
      stateRevision: currentStateRev,
    });
    draft.alter(actor.id, {
      reachingFor: item.id,
    });
    witnessHandoff(draft, actorPlace, item.id, 'reach', null, basisId);
    return ok('reached', {
      item: item.id,
      stage: 'reach',
      holder: null,
      support,
      stateRevision: currentStateRev,
    });
  }

  if (input.op === 'take') {
    if (currentHolder !== null && currentHolder !== actor.id) {
      return blocked('held-by-other');
    }
    draft.unlink('on', item.id, null);
    draft.unlink('inside', item.id, null);
    draft.unlink('at', item.id, null);
    draft.unlink('held', item.id, null);
    draft.link('held', item.id, actor.id);
    const nextRev = currentHolder === actor.id ? currentStateRev : currentStateRev + 1;
    draft.alter(item.id, {
      handoffStage: 'taken',
      reachingActor: null,
      offeringTo: null,
      lastBasis: basisId,
      stateRevision: nextRev,
    });
    draft.alter(actor.id, { reachingFor: null });
    witnessHandoff(draft, actorPlace, item.id, 'take', actor.id, basisId);
    return ok('taken', {
      item: item.id,
      stage: 'taken',
      holder: actor.id,
      support: actor.id,
      stateRevision: nextRev,
    });
  }

  if (input.op === 'offer') {
    if (currentHolder !== actor.id) {
      return blocked('not-holder');
    }
    draft.alter(item.id, {
      handoffStage: 'offering',
      offeringTo: input.targetActorId ?? null,
      lastBasis: basisId,
    });
    witnessHandoff(draft, actorPlace, item.id, 'offer', actor.id, basisId);
    return ok('offering', {
      item: item.id,
      stage: 'offering',
      holder: actor.id,
      support: actor.id,
      stateRevision: currentStateRev,
    });
  }

  if (input.op === 'receive') {
    if (
      item.v.handoffStage !== 'offering' ||
      currentHolder === null ||
      currentHolder === actor.id
    ) {
      return blocked('not-offered');
    }
    if (
      typeof item.v.offeringTo === 'string' &&
      item.v.offeringTo.length > 0 &&
      item.v.offeringTo !== actor.id
    ) {
      return blocked('wrong-receiver');
    }
    draft.unlink('held', item.id, null);
    draft.link('held', item.id, actor.id);
    const nextRev = currentStateRev + 1;
    draft.alter(item.id, {
      handoffStage: 'received',
      offeringTo: null,
      reachingActor: null,
      lastBasis: basisId,
      stateRevision: nextRev,
    });
    witnessHandoff(draft, actorPlace, item.id, 'receive', actor.id, basisId);
    return ok('received', {
      item: item.id,
      stage: 'received',
      holder: actor.id,
      support: actor.id,
      stateRevision: nextRev,
    });
  }

  return blocked('unknown-handoff-op');
}

export interface QueryFactParams {
  subject: EntityId;
  property: string;
  at: Tick;
  observer?: EntityId;
  indexBehind?: boolean;
}

function isOpticallyEnclosedInOpaqueContainer(draft: Draft, targetId: EntityId): boolean {
  return !ancestry(draft, targetId, (relKind, parentId) => {
    if (relKind !== 'inside') return true;
    const parent = draft.entity(parentId);
    if (!parent) return true;
    if ((capable(parent, 'pouch') || capable(parent, 'closable')) && parent.v.opened !== true) {
      return false;
    }
    return true;
  });
}

/**
 * E05: Six-state explicit fact query (`confirmed`, `explicitly_absent`, `unknown`,
 * `reported_only`, `conflict`, `unavailable`). Never fabricates substitutes.
 */
export function queryFactAt(
  tablesOrAt: Tables | TablesAtTick,
  params: QueryFactParams
): VisualFact {
  const factId = `fact:${params.subject}:${params.property}`;
  if (params.indexBehind) {
    return {
      id: factId,
      subject: params.subject,
      property: params.property,
      basis: 'index-behind',
      status: 'unavailable',
    };
  }

  const tables = resolveTablesAtTick(tablesOrAt, params.at);
  const draft = new Draft(tables, params.at, 'query-fact-readonly');
  const entity = draft.entity(params.subject);
  const viewer = params.observer ?? PUBLIC_CAMERA_OBSERVER;

  if (isPrivateVKey(params.property) && viewer !== params.subject) {
    return {
      id: factId,
      subject: params.subject,
      property: params.property,
      status: 'unknown',
    };
  }

  if (!entity) {
    if (tables.isRetiredAt(`e:${params.subject}`, params.at)) {
      return {
        id: factId,
        subject: params.subject,
        property: params.property,
        basis: `retired:${params.subject}`,
        status: 'explicitly_absent',
      };
    }
    return {
      id: factId,
      subject: params.subject,
      property: params.property,
      status: 'unknown',
    };
  }

  if (
    !allowsDisclosure(draft, entity, params.observer ? [viewer] : []) ||
    (!params.observer && !visible(draft, viewer, entity.id))
  ) {
    return {
      id: factId,
      subject: params.subject,
      property: params.property,
      status: 'unknown',
    };
  }

  if (params.observer && !capable(entity, 'place') && !visible(draft, params.observer, entity.id)) {
    // Check if observer has hearsay (`reported_only` / conflicting hearsay) without physical sight
    const heardList = tables
      .listGroup<ObservationRecord>(`eyes:${params.observer}`)
      .filter(
        (o) =>
          o.at <= params.at &&
          o.mode === 'heard' &&
          o.subject === params.subject &&
          (o.aspect === params.property || o.topic.includes(params.property)) &&
          !tables.isRetiredAt(`o:${o.id}`, params.at) &&
          !tables.isRetiredAt(`source:${o.ref}`, params.at) &&
          (o.retiredAt == null || o.retiredAt > params.at)
      );
    if (heardList.length > 1) {
      const distinctVals = new Set(heardList.map((h) => JSON.stringify(h.detail?.value ?? h.topic)));
      if (distinctVals.size > 1) {
        return {
          id: factId,
          subject: params.subject,
          property: params.property,
          basis: 'incompatible-hearsay',
          status: 'conflict',
        };
      }
    }
    if (heardList.length === 1) {
      return {
        id: factId,
        subject: params.subject,
        property: params.property,
        value: heardList[0].detail?.value ?? heardList[0].topic,
        basis: heardList[0].ref,
        status: 'reported_only',
      };
    }
    return {
      id: factId,
      subject: params.subject,
      property: params.property,
      status: 'unknown',
    };
  }

  const meta = (entity.meta ?? {}) as Record<string, unknown>;
  const conflicts = (meta.conflicts ?? {}) as Record<string, string>;
  if (Object.hasOwn(conflicts, params.property)) {
    return {
      id: factId,
      subject: params.subject,
      property: params.property,
      basis: conflicts[params.property],
      status: 'conflict',
    };
  }

  const cleared = (meta.clearedProperties ?? {}) as Record<string, string>;
  if (
    Object.hasOwn(cleared, params.property) ||
    entity.v[params.property] === '__ABSENT__' ||
    tables.isRetiredAt(`slot:${params.subject}:${params.property}`, params.at)
  ) {
    return {
      id: factId,
      subject: params.subject,
      property: params.property,
      basis: cleared[params.property] ?? `cleared:${params.property}`,
      status: 'explicitly_absent',
    };
  }

  if (Object.hasOwn(entity.v, params.property)) {
    const val = entity.v[params.property];
    if (val === null || val === undefined) {
      return {
        id: factId,
        subject: params.subject,
        property: params.property,
        status: 'unknown',
      };
    }
    const basisMap = (meta.propertyBasis ?? {}) as Record<string, string>;
    return {
      id: factId,
      subject: params.subject,
      property: params.property,
      value: val,
      basis:
        basisMap[params.property] ??
        (typeof entity.v.lastBasis === 'string' && isValidExtId(entity.v.lastBasis)
          ? entity.v.lastBasis
          : `rev:${publicEntityStateRev(entity)}`),
      status: 'confirmed',
    };
  }

  // Also check observer hearsay if property is not directly on entity.v
  if (params.observer) {
    const heard = tables
      .listGroup<ObservationRecord>(`eyes:${params.observer}`)
      .filter(
        (o) =>
          o.at <= params.at &&
          o.mode === 'heard' &&
          o.subject === params.subject &&
          (o.aspect === params.property || o.topic.includes(params.property)) &&
          !tables.isRetiredAt(`o:${o.id}`, params.at) &&
          !tables.isRetiredAt(`source:${o.ref}`, params.at)
      );
    if (heard.length > 0) {
      return {
        id: factId,
        subject: params.subject,
        property: params.property,
        value: heard[heard.length - 1].detail?.value ?? heard[heard.length - 1].topic,
        basis: heard[heard.length - 1].ref,
        status: 'reported_only',
      };
    }
  }

  return {
    id: factId,
    subject: params.subject,
    property: params.property,
    status: 'unknown',
  };
}

export interface ExportVisualSnapshotParams {
  scope: {
    world: BookId;
    branch: BranchId;
    epoch: number;
  };
  at: Tick;
  placeId?: EntityId;
  viewMode: 'first_person' | 'third_person';
  observer?: EntityId;
  intent?: 'event' | 'memory' | 'preview';
  event?: string;
  step?: number;
  historyRevision?: number;
  sceneId?: string;
  sceneRevision?: number;
  request?: string;
  focusEntities?: EntityId[];
  mustNotShow?: string[];
  mayOcclude?: string[];
  distributionPolicy?: 'external_allowed' | 'local_only';
  previousSnapshotId?: string;
  previousEntityIds?: EntityId[];
  differentInstanceIds?: EntityId[];
  unknownInstanceIds?: EntityId[];
  indexBehind?: boolean;
  calendarResolver?: (at: Tick) => { day: number; localTime: string };
}

function defaultCalendarResolver(at: Tick): { day: number; localTime: string } {
  const day = Math.floor(at / 1440) + 1;
  const minuteOfDay = ((at % 1440) + 1440) % 1440;
  const hh = String(Math.floor(minuteOfDay / 60)).padStart(2, '0');
  const mm = String(minuteOfDay % 60).padStart(2, '0');
  return { day, localTime: `${hh}:${mm}` };
}

function isEntityPrivateHiddenFrom(draft: Draft, viewer: EntityId, target: EntityState): boolean {
  if (
    typeof target.v.privateTo === 'string' &&
    target.v.privateTo.length > 0 &&
    target.v.privateTo !== viewer
  ) {
    return true;
  }
  if (capable(target, 'place')) {
    return false;
  }
  return !visible(draft, viewer, target.id);
}

function computeSupportElevationCm(draft: Draft, actorId: EntityId): number {
  const supportId = draft.first('on', actorId);
  if (!supportId) return 0;
  const support = draft.entity(supportId);
  if (!support?.profile || typeof support.profile.heightAbovePlaneCm !== 'number') {
    return 0;
  }
  return support.profile.heightAbovePlaneCm;
}

const INTERNAL_V_KEYS = new Set([
  'stateRevision',
  'lastBasis',
  'privateTo',
  'privateCarry',
  'handoffStage',
  'reachingActor',
  'offeringTo',
  'reachingFor',
  'crowd_p0',
  'discoveryFootfall',
  'discoveryThreshold',
  'expanded',
  'candidateDesc',
  'placeKind',
  'placeLabel',
  'terrainHint',
  'travelTicks',
  'flowRate',
  'cycleMinutes',
  'wakeStrength',
  'rerouted',
  'petals',
  'scatteredPetals',
  'raftFormed',
  'dispersed',
  'stock',
]);

/**
 * Universal multi-POV scene snapshot exporter (`visual-snapshot/1`).
 * Replaces hardcoded library `projection.cjs` and enforces R1-R7 / E01-E08 / E12.
 */
export function exportVisualSnapshot(
  tablesOrAt: Tables | TablesAtTick,
  params: ExportVisualSnapshotParams
): VisualSnapshotV1 {
  if (params.viewMode === 'first_person') {
    demand(
      typeof params.observer === 'string' && params.observer.length > 0,
      'first-person-requires-observer'
    );
  }

  const tables = resolveTablesAtTick(tablesOrAt, params.at);
  const draft = new Draft(tables, params.at, 'visual-snapshot-readonly');
  const resolvedPlaceId =
    params.placeId ?? (params.observer ? location(draft, params.observer) : null);
  demand(resolvedPlaceId !== null, 'missing-scene-place');
  const placeEntity = draft.entity(resolvedPlaceId);
  demand(placeEntity !== null && capable(placeEntity, 'place'), `invalid-place:${resolvedPlaceId}`);

  const viewer =
    params.viewMode === 'first_person' ? params.observer! : PUBLIC_CAMERA_OBSERVER;
  demand(allowsDisclosure(draft, placeEntity, params.viewMode === 'first_person' ? [viewer] : []),
    `invalid-place:${resolvedPlaceId}`);
  const displayLabel = (entity: EntityState): string =>
    params.viewMode === 'first_person' ? labelForObserver(draft, viewer, entity, true) : entity.label;

  if (params.viewMode === 'first_person') {
    const obsEntity = draft.entity(params.observer!);
    demand(capable(obsEntity, 'person'), `missing-observer:${params.observer!}`);
  }

  const allActive = tables
    .listGroup<EntityState>('entities:all')
    .filter((e) => e.lifecycle !== 'retired' && e.createdAt <= params.at);

  const visibleSceneEntities: EntityState[] = [];
  for (const ent of allActive) {
    if (ent.kind === 'frontier_anchor') {
      continue;
    }
    if (ent.id === resolvedPlaceId) {
      visibleSceneEntities.push(ent);
      continue;
    }
    const entPlace = location(draft, ent.id);
    if (entPlace !== resolvedPlaceId) continue;

    if (params.viewMode === 'first_person' && ent.id === params.observer) {
      visibleSceneEntities.push(ent);
      continue;
    }

    if (isEntityPrivateHiddenFrom(draft, viewer, ent)) {
      // Zero leak (E06): hidden/pouch/private items are completely invisible to this POV.
      continue;
    }
    visibleSceneEntities.push(ent);
  }

  visibleSceneEntities.sort((a, b) => a.id.localeCompare(b.id));

  const entityEntries: VisualEntityEntry[] = visibleSceneEntities.map((ent) => {
    const isSelfFirstPerson =
      params.viewMode === 'first_person' && ent.id === params.observer;
    const isPlace = capable(ent, 'place');
    const isPerson = capable(ent, 'person');
    const stateRev = publicEntityStateRev(ent);
    return {
      id: ent.id,
      label: displayLabel(ent),
      kind: ent.kind,
      isPerson,
      stateRevision: stateRev,
      visible: !isSelfFirstPerson,
      inFrame: !isPlace && !isSelfFirstPerson,
    };
  });

  const orientationMap: Record<string, string> = {};
  if (placeEntity.profile?.orientation) {
    orientationMap[placeEntity.id] = `${placeEntity.profile.orientation}_wall`;
  }

  const facts: VisualFact[] = [];
  const mustShowSet = new Set<EntityId>();
  const mustNotShow: string[] = [...(params.mustNotShow ?? []).map((s) => s.trim()).filter(Boolean)];
  const performance: string[] = [];
  const artisticFreedom: string[] = [];
  const hardConstraints: string[] = [];

  if (params.indexBehind) {
    facts.push({
      id: `fact:${resolvedPlaceId}:index`,
      subject: resolvedPlaceId,
      property: 'scene_index',
      basis: 'index-behind',
      status: 'unavailable',
    });
  }

  const focusFilter = params.focusEntities ? new Set(params.focusEntities) : null;

  for (const ent of visibleSceneEntities) {
    const isSelfFirstPerson =
      params.viewMode === 'first_person' && ent.id === params.observer;
    const isPlace = capable(ent, 'place');
    const isPerson = capable(ent, 'person');

    if (!isPlace && !isSelfFirstPerson) {
      if (focusFilter) {
        if (focusFilter.has(ent.id)) {
          mustShowSet.add(ent.id);
        }
      } else if (ent.precision !== 'P0') {
        // Default must_show converges to people + actively interacted (held / handoff) items;
        // passive background furniture/fixtures remain in `entities[]` & `facts[]`.
        const isInsideContainer = draft.first('inside', ent.id) !== null;
        const directHolder = isInsideContainer ? null : holderOf(draft, ent.id);
        const activelyInteracted =
          !isPerson &&
          (directHolder !== null || typeof ent.v.handoffStage === 'string');
        if (isPerson || activelyInteracted) {
          mustShowSet.add(ent.id);
        }
      }
    }

    const basisDefault =
      typeof ent.v.lastBasis === 'string' && isValidExtId(ent.v.lastBasis)
        ? ent.v.lastBasis
        : `rev:${publicEntityStateRev(ent)}`;

    // Physical profile & scale facts (E07)
    if (ent.profile) {
      if (ent.profile.standingHeightCm !== undefined) {
        if (ent.profile.standingHeightCm === null) {
          facts.push({
            id: `fact:${ent.id}:standing_height_cm`,
            subject: ent.id,
            property: 'standing_height_cm',
            unit: 'cm',
            status: 'unknown',
          });
        } else {
          facts.push({
            id: `fact:${ent.id}:standing_height_cm`,
            subject: ent.id,
            property: 'standing_height_cm',
            value: ent.profile.standingHeightCm,
            unit: 'cm',
            referencePlane: ent.profile.referencePlane ?? 'floor_0',
            basis: ent.profile.heightBasis ?? basisDefault,
            status: 'confirmed',
          });
        }
      }

      if (typeof ent.profile.heightAbovePlaneCm === 'number') {
        const refPlane = ent.profile.referencePlane ?? 'floor_0';
        facts.push({
          id: `fact:${ent.id}:height_above_plane_cm`,
          subject: ent.id,
          property: 'height_above_plane_cm',
          value: ent.profile.heightAbovePlaneCm,
          unit: 'cm',
          referencePlane: refPlane,
          basis: basisDefault,
          status: 'confirmed',
        });
        if (!isPlace) {
          hardConstraints.push(
            `elevation_cm:${ent.id}=${ent.profile.heightAbovePlaneCm}@${refPlane}`
          );
        }
      }

      if (ent.profile.orientation) {
        const wallTag = `${ent.profile.orientation}_wall`;
        orientationMap[ent.id] = wallTag;
        facts.push({
          id: `fact:${ent.id}:world_orientation`,
          subject: ent.id,
          property: 'world_orientation',
          value: wallTag,
          basis: basisDefault,
          status: 'confirmed',
        });
      }

      if (ent.profile.dominantHand) {
        facts.push({
          id: `fact:${ent.id}:dominant_hand`,
          subject: ent.id,
          property: 'dominant_hand',
          value: ent.profile.dominantHand,
          basis: basisDefault,
          status: 'confirmed',
        });
      }

      for (const feat of ent.profile.features ?? []) {
        if (feat.since <= params.at) {
          const intrinsicSide = feat.side ? `character_${feat.side}` : 'unspecified';
          facts.push({
            id: `fact:${ent.id}:feature:${feat.name}`,
            subject: ent.id,
            property: `feature:${feat.name}`,
            value: { side: intrinsicSide, detail: feat.detail },
            basis: feat.basis,
            status: 'confirmed',
          });
        }
      }
    }

    // Explicit railing / physical geometry constraint on places/structures (E08)
    const railHeight =
      typeof ent.v.rail_top_cm === 'number'
        ? ent.v.rail_top_cm
        : typeof ent.v.railingHeightCm === 'number'
          ? ent.v.railingHeightCm
          : null;
    if (railHeight !== null) {
      const refPlane = ent.profile?.referencePlane ?? 'deck_0';
      facts.push({
        id: `fact:${ent.id}:railing_height_cm`,
        subject: ent.id,
        property: 'railing_height_cm',
        value: railHeight,
        unit: 'cm',
        referencePlane: refPlane,
        basis: basisDefault,
        status: 'confirmed',
      });
      if (ent.kind === 'rail' || typeof ent.v.rail_top_cm === 'number') {
        facts.push({
          id: `fact:${ent.id}:rail_top_cm`,
          subject: ent.id,
          property: 'rail_top_cm',
          value: railHeight,
          unit: 'cm',
          referencePlane: refPlane,
          basis: basisDefault,
          status: 'confirmed',
        });
      }
      hardConstraints.push(`railing_height_cm:${ent.id}=${railHeight}@${refPlane}`);
    }

    // Reach vs elevated target check (E08)
    if (capable(ent, 'person') && typeof ent.v.reachingFor === 'string') {
      const target = draft.entity(ent.v.reachingFor);
      if (target && !isEntityPrivateHiddenFrom(draft, viewer, target)) {
        const standingCm = ent.profile?.standingHeightCm ?? null;
        const baseReachCm =
          ent.profile?.reachCm ??
          (typeof standingCm === 'number' ? Math.round(standingCm * 1.22) : null);
        const supportCm = computeSupportElevationCm(draft, ent.id);
        const targetCm = target.profile?.heightAbovePlaneCm ?? null;
        if (typeof baseReachCm === 'number') {
          const effectiveReachCm = baseReachCm + supportCm;
          facts.push({
            id: `fact:${ent.id}:effective_reach_cm`,
            subject: ent.id,
            property: 'effective_reach_cm',
            value: effectiveReachCm,
            unit: 'cm',
            referencePlane: ent.profile?.referencePlane ?? 'floor_0',
            basis: basisDefault,
            status: 'confirmed',
          });
          if (typeof targetCm === 'number') {
            const margin = effectiveReachCm - targetCm;
            if (margin < 0) {
              hardConstraints.push(
                `reach_deficit:${ent.id}->${target.id}:deficit_cm=${Math.abs(margin)}`
              );
              performance.push(`${displayLabel(ent)}伸手够向高处但差 ${Math.abs(margin)}cm，未触及${displayLabel(target)}`);
            } else if (margin <= 12) {
              hardConstraints.push(
                `tiptoe_margin:${ent.id}->${target.id}:margin_cm=${margin}`
              );
              performance.push(`${displayLabel(ent)}需踮脚或借踏台伸手触及${displayLabel(target)}`);
            }
          }
        }
      }
    }

    // Portable / item location, ownership, holding & atomic handoff facts (E01, E02, E03)
    if (!isPlace && !capable(ent, 'person')) {
      const isInsideContainer = draft.first('inside', ent.id) !== null;
      const holder = isInsideContainer ? null : holderOf(draft, ent.id);
      const owner = draft.first('owner', ent.id);
      const support =
        holder !== null
          ? holder
          : (draft.first('on', ent.id) ??
            draft.first('inside', ent.id) ??
            draft.first('at', ent.id) ??
            resolvedPlaceId);

      facts.push({
        id: `fact:${ent.id}:location`,
        subject: ent.id,
        property: 'location',
        value: support,
        basis: basisDefault,
        status: 'confirmed',
      });

      if (holder !== null) {
        facts.push({
          id: `fact:${ent.id}:held_by`,
          subject: ent.id,
          property: 'held_by',
          value: holder,
          basis: basisDefault,
          status: 'confirmed',
        });
      } else {
        facts.push({
          id: `fact:${ent.id}:held_by`,
          subject: ent.id,
          property: 'held_by',
          basis: basisDefault,
          status: 'explicitly_absent',
        });
      }

      if (owner) {
        facts.push({
          id: `fact:${ent.id}:owner`,
          subject: ent.id,
          property: 'owner',
          value: owner,
          basis: 'ownership-ledger',
          status: 'confirmed',
        });
      }

      const handoffStage = ent.v.handoffStage;
      if (typeof handoffStage === 'string') {
        facts.push({
          id: `fact:${ent.id}:handoff_stage`,
          subject: ent.id,
          property: 'handoff_stage',
          value: handoffStage,
          basis: basisDefault,
          status: 'confirmed',
        });

        if (handoffStage === 'reach') {
          mustNotShow.push(`手中提前出现同一实例(${ent.id})`);
          if (typeof ent.v.reachingActor === 'string') {
            const reacher = draft.entity(ent.v.reachingActor);
            performance.push(
              `${reacher ? displayLabel(reacher) : ent.v.reachingActor}伸手朝向${displayLabel(ent)}，物品位于${support}`
            );
          }
        } else if (handoffStage === 'taken') {
          mustNotShow.push(`原架位重复出现同一实例(${ent.id})`);
        } else if (handoffStage === 'offering') {
          mustNotShow.push(`原架位重复出现同一实例(${ent.id})`);
          if (typeof ent.v.offeringTo === 'string') {
            const rec = draft.entity(ent.v.offeringTo);
            const recipientLabel = rec ? displayLabel(rec) : ent.v.offeringTo;
            mustNotShow.push(`${recipientLabel}已接稳(${ent.id})`);
            const holderEnt = holder ? draft.entity(holder) : null;
            const holderLabel = holderEnt ? displayLabel(holderEnt) : holder;
            performance.push(
              `${holderLabel}将${displayLabel(ent)}递向${recipientLabel}，由${holderLabel}握持`
            );
          }
        } else if (handoffStage === 'received') {
          mustNotShow.push(`原架位重复出现同一实例(${ent.id})`);
          mustNotShow.push(`递出方继续握持同一实例(${ent.id})`);
        }
      }
    }

    // Export entity domain properties & explicit missingness (E03, E05)
    for (const key of Object.keys(ent.v).sort()) {
      if (
        INTERNAL_V_KEYS.has(key) ||
        isPrivateVKey(key) ||
        key === 'railingHeightCm' ||
        key === 'rail_top_cm'
      ) {
        continue;
      }
      const queried = queryFactAt(tables, {
        subject: ent.id,
        property: key,
        at: params.at,
        observer: params.viewMode === 'first_person' ? params.observer : undefined,
        indexBehind: params.indexBehind,
      });
      facts.push(queried);
      if (queried.status === 'unknown') {
        artisticFreedom.push(`临时视觉细节:${ent.id}.${key}`);
      }
    }

    // Also include cleared / conflict meta properties not present in `ent.v`
    const meta = (ent.meta ?? {}) as Record<string, unknown>;
    for (const clearedKey of Object.keys((meta.clearedProperties ?? {}) as Record<string, unknown>).sort()) {
      if (!Object.hasOwn(ent.v, clearedKey)) {
        facts.push(
          queryFactAt(tables, {
            subject: ent.id,
            property: clearedKey,
            at: params.at,
            observer: params.viewMode === 'first_person' ? params.observer : undefined,
            indexBehind: params.indexBehind,
          })
        );
      }
    }
    for (const conflictKey of Object.keys((meta.conflicts ?? {}) as Record<string, unknown>).sort()) {
      if (!Object.hasOwn(ent.v, conflictKey)) {
        facts.push(
          queryFactAt(tables, {
            subject: ent.id,
            property: conflictKey,
            at: params.at,
            observer: params.viewMode === 'first_person' ? params.observer : undefined,
            indexBehind: params.indexBehind,
          })
        );
      }
    }
  }

  // Visible History Revision: computed strictly from per-entity public stateRevision so
  // unrelated global journal events or invisible private writes (E06) never leak or drift!
  const visibleMaxRev = entityEntries.reduce(
    (acc, entry) => Math.max(acc, entry.stateRevision),
    1
  );
  const historyRevision = params.historyRevision ?? visibleMaxRev;
  const sceneId = params.sceneId ?? `${resolvedPlaceId}-scene`;
  const sceneRevision = params.sceneRevision ?? publicEntityStateRev(placeEntity);
  const step = params.step ?? 1;
  const event = params.event ?? `moment-${params.at}`;
  const cal = (params.calendarResolver ?? defaultCalendarResolver)(params.at);
  const viewerTag =
    params.viewMode === 'first_person' ? params.observer! : 'public';

  const entitySig = entityEntries
    .map((e) => `${e.id}@${e.stateRevision}`)
    .join('+');
  const snapshotId = `snap_${hash([
    params.scope.world,
    params.scope.branch,
    event,
    String(step),
    resolvedPlaceId,
    String(historyRevision),
    String(sceneRevision),
    viewerTag,
    entitySig,
  ]).slice(0, 24)}`;

  const mustShow = [...mustShowSet].sort();
  const nonPersonInMustShow = entityEntries.some(
    (e) =>
      mustShow.includes(e.id) &&
      !(e.isPerson ?? (e.kind === 'person' || e.kind === 'resident'))
  );
  const hasBlockingFacts = facts.some(
    (f) => f.status === 'conflict' || f.status === 'unavailable'
  );
  const eligibleForRc1 =
    !nonPersonInMustShow &&
    mustNotShow.length === 0 &&
    hardConstraints.length === 0 &&
    !hasBlockingFacts;

  const sameInstances = (params.previousEntityIds ?? [])
    .filter((prevId) => entityEntries.some((e) => e.id === prevId))
    .sort();
  const differentInstances = (params.differentInstanceIds ?? [])
    .filter((id) => entityEntries.some((e) => e.id === id) && !sameInstances.includes(id))
    .sort();
  const unknownInstances = (params.unknownInstanceIds ?? [])
    .filter(
      (id) =>
        entityEntries.some((e) => e.id === id) &&
        !sameInstances.includes(id) &&
        !differentInstances.includes(id)
    )
    .sort();
  const mayOcclude = params.mayOcclude ? [...new Set(params.mayOcclude)] : undefined;

  const snapshot: VisualSnapshotV1 = {
    format: 'visual-snapshot/1',
    snapshot_id: snapshotId,
    scope: {
      world: params.scope.world,
      branch: params.scope.branch,
      epoch: params.scope.epoch,
    },
    moment: {
      event,
      step,
      at: params.at,
      day: cal.day,
      local_time: cal.localTime,
      history_revision: historyRevision,
    },
    scene: {
      id: sceneId,
      revision: sceneRevision,
      place: resolvedPlaceId,
      ...(Object.keys(orientationMap).length > 0 ? { orientation: orientationMap } : {}),
    },
    view: {
      mode: params.viewMode,
      ...(params.viewMode === 'first_person' && params.observer
        ? { observer: params.observer }
        : {}),
      intent: params.intent ?? 'event',
    },
    request:
      params.request ??
      (performance.length > 0
        ? performance.join('；')
        : `${placeEntity.label}（第 ${cal.day} 天 ${cal.localTime}）`),
    entities: entityEntries,
    facts,
    shot: {
      must_show: mustShow,
      must_not_show: [...new Set(mustNotShow)],
      performance: [...new Set(performance)],
      artistic_freedom: [...new Set(artisticFreedom)],
      ...(mayOcclude && mayOcclude.length > 0 ? { may_occlude: mayOcclude } : {}),
      ...(hardConstraints.length > 0
        ? { hard_constraints: [...new Set(hardConstraints)] }
        : {}),
    },
    ...(params.previousSnapshotId ||
    sameInstances.length > 0 ||
    differentInstances.length > 0 ||
    unknownInstances.length > 0
      ? {
          continuity: {
            ...(params.previousSnapshotId ? { previous: params.previousSnapshotId } : {}),
            same_instances: sameInstances,
            ...(differentInstances.length > 0
              ? { different_instances: differentInstances }
              : {}),
            ...(unknownInstances.length > 0
              ? { unknown_instances: unknownInstances }
              : {}),
          },
        }
      : {}),
    distribution: eligibleForRc1 ? 'atelier_rc1_eligible' : 'local_only',
  };

  return snapshot;
}

function mapEntityToV2Role(
  entry: VisualEntityEntry,
  scenePlaceId: EntityId
): VisualSnapshotV2Role {
  if (entry.id === scenePlaceId || entry.kind === 'place') return 'place';
  if (
    entry.isPerson === true ||
    entry.kind === 'person' ||
    entry.kind === 'resident' ||
    entry.kind === 'angler' ||
    entry.kind === 'passerby' ||
    entry.kind === 'sketch_painter'
  ) {
    return 'person';
  }
  if (
    entry.kind === 'petal_raft' ||
    entry.kind === 'scattered_petals' ||
    entry.kind === 'puddle' ||
    entry.kind === 'footprint' ||
    entry.kind === 'footprints' ||
    entry.kind === 'wake' ||
    entry.kind === 'phenomenon'
  ) {
    return 'phenomenon';
  }
  return 'prop';
}

/**
 * Exports an open-world `visual-snapshot/2` payload built strictly on top of the
 * four-gate zero-leakage `exportVisualSnapshot` pipeline:
 * - Closed structural roles: `place | person | prop | phenomenon`
 * - Open `archetype` string preserved without enum lock-in
 * - Opaque containers (`pouch`, `closable`) never leak enclosed contents to non-holders (H08)
 */
export function exportVisualSnapshotV2(
  tables: Tables,
  params: ExportVisualSnapshotParams & {
    weather?: string;
    daypart?: string;
    phenomena?: Array<{
      id: EntityId;
      archetype: string;
      name: string;
      visible: boolean;
      state?: number;
      visualTraits?: string[];
    }>;
  }
): VisualSnapshotV2 {
  const base = exportVisualSnapshot(tables, params);
  const atTablesSnapshot = resolveTablesAtTick(tables, params.at);
  const draft = new Draft(atTablesSnapshot, params.at, `visual-v2-probe:${params.at}`);
  const observer =
    base.view.mode === 'first_person' ? base.view.observer : undefined;

  const entities: VisualSnapshotV2Entity[] = [];
  const seenIds = new Set<string>();
  const occludedTokens = new Set<string>();
  const factByKey = new Map<string, VisualFact>();
  const perActorMustLists: string[][] = [];
  const softActorForbids: ActorSoftAntiClicheEntry[] = [];
  let touchesPrivateFactOrContainer = params.distributionPolicy === 'local_only';
  for (const f of base.facts) {
    factByKey.set(`${f.subject}:${f.property}`, f);
  }

  for (const e of base.entities) {
    const cleanId = sanitizeExtId(e.id, 'ent');
    if (seenIds.has(cleanId)) continue;
    const entState = draft.entity(e.id);
    if (entState && !capable(entState, 'place') && isOpticallyEnclosedInOpaqueContainer(draft, e.id)) {
      occludedTokens.add(e.id);
      occludedTokens.add(cleanId);
      if (e.label) occludedTokens.add(e.label);
      continue;
    }
    if (entState && !touchesPrivateFactOrContainer) {
      if (!allowsDisclosure(draft, entState, [])) {
        touchesPrivateFactOrContainer = true;
      } else if (!capable(entState, 'place')) {
        const insideRestricted = !ancestry(draft, entState.id, (relKind, parentId) => {
          if (relKind !== 'inside') return true;
          const parent = draft.entity(parentId);
          if (!parent) return true;
          if (!allowsDisclosure(draft, parent, [])) return false;
          if (
            capable(parent, 'pouch') &&
            (holderOf(draft, parent.id) !== null || draft.first('owner', parent.id) !== null)
          ) {
            return false;
          }
          return true;
        });
        if (insideRestricted) {
          touchesPrivateFactOrContainer = true;
        }
      }
    }
    seenIds.add(cleanId);
    const role = mapEntityToV2Role(e, base.scene.place);
    const isObs = observer !== undefined && e.id === observer;
    const traits: string[] = [];
    if (entState && typeof entState.v.appearance === 'string' && entState.v.appearance.trim()) {
      traits.push(sanitizeSingleLine(entState.v.appearance, 110, ''));
    }
    if (entState && typeof entState.v.material === 'string' && entState.v.material.trim()) {
      traits.push(sanitizeSingleLine(entState.v.material, 110, ''));
    }
    if (
      entState &&
      (entState.v.state === 'dried' ||
        entState.v.dried === true ||
        (typeof entState.v.moisture === 'number' && entState.v.moisture <= 0))
    ) {
      traits.push('已干枯');
    } else if (
      entState &&
      (entState.v.state === 'fresh' ||
        (typeof entState.v.moisture === 'number' && entState.v.moisture > 0))
    ) {
      traits.push('尚带潮润');
    }
    if (entState && entState.v.cornerFolded === true) {
      traits.push('折角');
    }
    if (entState && entState.v.creased === true) {
      traits.push('折痕');
    }
    if (role === 'place' && entState && entState.v.raftFormed === true) {
      traits.push('回水聚集樱花花筏');
    }

    const record: VisualSnapshotV2Entity = {
      id: cleanId,
      role,
      archetype: sanitizeSingleLine(e.kind || role, 64, role),
      state: Math.max(1, Math.floor(e.stateRevision || 1)),
      ...(e.label ? { name: sanitizeSingleLine(e.label, 96, cleanId) } : {}),
      visible: role === 'person' && isObs ? false : Boolean(e.visible),
    };

    if (role === 'person' && entState?.profile) {
      if (typeof entState.profile.standingHeightCm === 'number' && entState.profile.standingHeightCm >= 10) {
        record.standingHeightCm = entState.profile.standingHeightCm;
      }
      if (typeof entState.profile.reachCm === 'number' && entState.profile.reachCm >= 0) {
        record.reachCm = entState.profile.reachCm;
      }
    }
    if (role === 'person' && entState?.identityAnchor?.visual) {
      record.visualIdentityAnchor = copy(entState.identityAnchor.visual);
      if (
        record.standingHeightCm === undefined &&
        typeof entState.identityAnchor.visual.somaticAndPose.standingHeightCm === 'number'
      ) {
        record.standingHeightCm = entState.identityAnchor.visual.somaticAndPose.standingHeightCm;
      }
      if (record.visible !== false) {
        const actorName = record.name ?? record.id;
        const compiled = buildVisualConstraintsFromAnchor(
          actorName,
          entState.identityAnchor.visual
        );
        perActorMustLists.push(compiled.must);
        softActorForbids.push({
          entityName: actorName,
          anchor: entState.identityAnchor.visual,
          rawLines: compiled.forbid,
        });
      }
    }

    if (role === 'place' && entState) {
      const surfaces: Record<string, number | string> = {};
      const rail =
        typeof entState.v.railingHeightCm === 'number'
          ? entState.v.railingHeightCm
          : typeof entState.v.rail_top_cm === 'number'
            ? entState.v.rail_top_cm
            : undefined;
      if (typeof rail === 'number' && rail > 0 && rail <= 3000) {
        surfaces.railingHeightCm = rail;
      }
      if (typeof entState.v.waterSurface === 'string' && entState.v.waterSurface.trim()) {
        surfaces.waterSurface = sanitizeSingleLine(entState.v.waterSurface, 96, 'water');
      }
      if (Object.keys(surfaces).length > 0) {
        record.surfaces = surfaces;
      }
    }

    if (role === 'prop' && entState) {
      if (entState.caps.includes('pouch') || entState.caps.includes('closable')) {
        record.opacity = 'opaque';
      } else {
        record.opacity = 'open';
      }
      const holderFact = factByKey.get(`${e.id}:held_by`);
      if (holderFact?.status === 'confirmed' && typeof holderFact.value === 'string') {
        record.holder = sanitizeExtId(holderFact.value, 'actor');
      }
      const ownerFact = factByKey.get(`${e.id}:owner`);
      if (ownerFact?.status === 'confirmed' && typeof ownerFact.value === 'string') {
        record.owner = sanitizeExtId(ownerFact.value, 'actor');
      }
      const locFact = factByKey.get(`${e.id}:location`);
      if (!record.holder && locFact?.status === 'confirmed' && typeof locFact.value === 'string') {
        record.location = sanitizeSingleLine(locFact.value, 96, '');
      }
      if (base.continuity?.same_instances?.includes(e.id)) {
        record.continuity = 'same';
      } else if (base.continuity?.different_instances?.includes(e.id)) {
        record.continuity = 'different';
      } else if (base.continuity?.unknown_instances?.includes(e.id)) {
        record.continuity = 'unknown';
      }
    }

    if (traits.length > 0) {
      record.visualTraits = traits.filter(Boolean).slice(0, 16);
    }
    entities.push(record);
  }

  for (const ph of params.phenomena ?? []) {
    const cleanId = sanitizeExtId(ph.id, 'phenom');
    if (seenIds.has(cleanId)) continue;
    seenIds.add(cleanId);
    entities.push({
      id: cleanId,
      role: 'phenomenon',
      archetype: sanitizeSingleLine(ph.archetype, 64, 'phenomenon'),
      state: Math.max(1, Math.floor(ph.state ?? 1)),
      name: sanitizeSingleLine(ph.name, 96, cleanId),
      visible: Boolean(ph.visible),
      ...(ph.visualTraits && ph.visualTraits.length > 0
        ? { visualTraits: ph.visualTraits.map((t) => sanitizeSingleLine(t, 120, '')).filter(Boolean).slice(0, 16) }
        : {}),
    });
  }

  const placeEnt = draft.entity(base.scene.place);
  const ambientWeather =
    params.weather ??
    (typeof draft.read<Record<string, unknown>>('substrate:weather')?.weather === 'string'
      ? String(draft.read<Record<string, unknown>>('substrate:weather')?.weather)
      : undefined);

  // Also ensure any visible place-bound raft or scattered-petal phenomenon is surfaced declaratively.
  const synthesizedPhenomenaIds: string[] = [];
  if (placeEnt && placeEnt.v.raftFormed === true) {
    const phenomId = `petal_raft_${sanitizeExtId(placeEnt.id, 'place')}`;
    if (!seenIds.has(phenomId)) {
      seenIds.add(phenomId);
      synthesizedPhenomenaIds.push(phenomId);
      entities.push({
        id: phenomId,
        role: 'phenomenon',
        archetype: 'petal_raft',
        state: publicEntityStateRev(placeEnt),
        name: `${placeEnt.label}花筏`,
        visible: true,
        visualTraits: ['浅粉樱花瓣贴水聚拢成筏'],
      });
    }
  } else if (
    placeEnt &&
    typeof placeEnt.v.scatteredPetals === 'number' &&
    placeEnt.v.scatteredPetals > 0
  ) {
    const phenomId = `scattered_petals_${sanitizeExtId(placeEnt.id, 'place')}`;
    if (!seenIds.has(phenomId)) {
      seenIds.add(phenomId);
      synthesizedPhenomenaIds.push(phenomId);
      entities.push({
        id: phenomId,
        role: 'phenomenon',
        archetype: 'scattered_petals',
        state: publicEntityStateRev(placeEnt),
        name: `${placeEnt.label}水面散花`,
        visible: true,
        visualTraits: ['水面漂散着几片零星樱花瓣'],
      });
    }
  }

  const factsV2: VisualSnapshotV2['facts'] = [];
  for (const f of base.facts) {
    const cleanSub = sanitizeExtId(f.subject, 'ent');
    if (!seenIds.has(cleanSub)) continue;
    const mappedStatus = mapStatusToW1(f.status);
    const isNonNullScalar =
      typeof f.value === 'string' ||
      typeof f.value === 'number' ||
      typeof f.value === 'boolean';
    const needsValue = mappedStatus === 'confirmed' || mappedStatus === 'estimated';
    let serializedValue: ScalarValue | undefined;
    let finalStatus = mappedStatus;
    if (needsValue) {
      if (isNonNullScalar) {
        serializedValue = f.value as ScalarValue;
      } else if (f.value && typeof f.value === 'object') {
        serializedValue = sanitizeSingleLine(JSON.stringify(f.value), 240, 'detail');
      } else {
        finalStatus = 'unknown';
      }
    }
    factsV2.push({
      id: sanitizeExtId(f.id, 'fact'),
      subject: cleanSub,
      property: sanitizeSingleLine(f.property, 80, 'prop'),
      status: finalStatus,
      ...(f.basis ? { basis: sanitizeSingleLine(f.basis, 256, 'ledger') } : {}),
      ...(serializedValue !== undefined ? { value: serializedValue } : {}),
      use: f.use === 'local_only' ? 'local_only' : 'visible',
    });
  }

  const cleanMustShowBase = base.shot.must_show
    .map((id) => sanitizeExtId(id, 'ent'))
    .filter((id) => seenIds.has(id) && id !== (observer ? sanitizeExtId(observer, 'obs') : undefined));
  const cleanMustShow = [...new Set([...synthesizedPhenomenaIds, ...cleanMustShowBase])];

  const notOccluded = (line: string): boolean => {
    for (const tok of occludedTokens) {
      if (tok.length > 0 && line.includes(tok)) return false;
    }
    return true;
  };
  const filteredMustNotShow = base.shot.must_not_show.filter(notOccluded);
  const filteredPerformance = base.shot.performance.filter(notOccluded);
  const filteredArtisticFreedom = base.shot.artistic_freedom.filter(notOccluded);

  const mergedMustNotShow = mergeAndFoldShotForbids(filteredMustNotShow, softActorForbids);
  const mergedMustConstraints = [...new Set(perActorMustLists.flat())];
  if (mergedMustConstraints.length > VISUAL_MUST_CONSTRAINT_MAX_ITEMS) {
    throw new RangeError(
      `visual-snapshot/2: 当前镜头有 ${mergedMustConstraints.length} 条必画约束，超过 ${VISUAL_MUST_CONSTRAINT_MAX_ITEMS} 条；请缩小镜头范围或拆成多个镜头，不可截断。`
    );
  }

  if (placeEnt && !allowsDisclosure(draft, placeEnt, [])) {
    touchesPrivateFactOrContainer = true;
  }
  if (factsV2.some((f) => f.use === 'local_only')) {
    touchesPrivateFactOrContainer = true;
  }

  const rc1Compat: VisualSnapshotV2['rc1Compat'] =
    base.distribution === 'atelier_rc1_eligible' &&
    mergedMustNotShow.length === 0 &&
    mergedMustConstraints.length === 0 &&
    synthesizedPhenomenaIds.length === 0
      ? 'eligible'
      : 'lossy_v2_only';
  const distributionPolicy: VisualSnapshotV2['distributionPolicy'] =
    touchesPrivateFactOrContainer ? 'local_only' : 'external_allowed';
  const legacyDistribution: VisualSnapshotV2['distribution'] =
    rc1Compat === 'eligible' && distributionPolicy === 'external_allowed'
      ? 'atelier_rc1_eligible'
      : 'local_only';

  const v2MaxRev = entities.reduce((acc, ent) => Math.max(acc, ent.state), 1);
  const v2HistoryRevision = Math.max(1, Math.floor(params.historyRevision ?? v2MaxRev));
  const v2EntitySig = entities.map((ent) => `${ent.id}@${ent.state}`).join('+');
  const v2SnapshotId = sanitizeExtId(
    `snap_${hash([
      base.scope.world,
      base.scope.branch,
      base.moment.event,
      String(base.moment.step),
      base.scene.place,
      String(v2HistoryRevision),
      String(base.scene.revision),
      observer ?? 'public',
      v2EntitySig,
    ]).slice(0, 24)}`,
    'snap'
  );

  return {
    format: 'visual-snapshot/2',
    snapshot_id: v2SnapshotId,
    scope: {
      world: sanitizeExtId(base.scope.world, 'world'),
      branch: sanitizeExtId(base.scope.branch, 'branch'),
      ...(base.scope.epoch ? { epoch: base.scope.epoch } : {}),
    },
    moment: {
      event: sanitizeExtId(base.moment.event, 'event'),
      step: Math.max(1, Math.floor(base.moment.step || 1)),
      day: Math.max(1, Math.floor(base.moment.day || 1)),
      local_time: LOCAL_TIME_RE.test(base.moment.local_time) ? base.moment.local_time : '12:00',
      history_revision: v2HistoryRevision,
    },
    scene: {
      id: sanitizeExtId(base.scene.id, 'scene'),
      revision: Math.max(1, Math.floor(base.scene.revision || 1)),
      place: sanitizeExtId(base.scene.place, 'place'),
      ...(ambientWeather ? { weather: sanitizeSingleLine(ambientWeather, 48, 'clear') } : {}),
      ...(params.daypart ? { daypart: sanitizeSingleLine(params.daypart, 32, 'day') } : {}),
    },
    view: {
      mode: base.view.mode,
      ...(observer ? { observer: sanitizeExtId(observer, 'obs') } : {}),
      intent: base.view.intent,
    },
    request: sanitizeSingleLine(base.request, 4096, 'scene'),
    entities,
    facts: factsV2,
    shot: {
      must_show: cleanMustShow,
      must_not_show: mergedMustNotShow,
      ...(mergedMustConstraints.length > 0 ? { must_constraints: mergedMustConstraints } : {}),
      ...(base.shot.may_occlude && base.shot.may_occlude.length > 0
        ? { may_occlude: base.shot.may_occlude.slice(0, 32) }
        : {}),
      performance: filteredPerformance.slice(0, 32),
      artistic_freedom: filteredArtisticFreedom.slice(0, 32),
    },
    rc1Compat,
    distributionPolicy,
    distribution: legacyDistribution,
  };
}

const W1_ALLOWED_FACT_SUBJECTS: Record<
  'standing_height_cm' | 'rail_top_cm' | 'held_by' | 'owner' | 'location' | 'cover_color',
  ReadonlySet<'person' | 'place' | 'book_copy' | 'bookmark' | 'rail'>
> = {
  standing_height_cm: new Set(['person']),
  rail_top_cm: new Set(['rail']),
  held_by: new Set(['book_copy', 'bookmark']),
  owner: new Set(['book_copy', 'bookmark']),
  location: new Set(['book_copy', 'bookmark']),
  cover_color: new Set(['book_copy']),
};

function mapEntityKindToW1(
  entry: VisualEntityEntry,
  scenePlaceId: EntityId
): 'person' | 'place' | 'book_copy' | 'bookmark' | 'rail' | null {
  if (entry.id === scenePlaceId || entry.kind === 'place') return 'place';
  if (
    entry.isPerson === true ||
    entry.kind === 'person' ||
    entry.kind === 'resident' ||
    entry.kind === 'angler' ||
    entry.kind === 'passerby' ||
    entry.kind === 'sketch_painter'
  ) {
    return 'person';
  }
  if (entry.kind === 'book_copy') return 'book_copy';
  if (entry.kind === 'bookmark') return 'bookmark';
  if (entry.kind === 'rail') return 'rail';
  return null;
}

function mapStatusToW1(
  status: VisualFact['status']
): 'confirmed' | 'absent' | 'unknown' | 'estimated' | 'conflict' | 'unavailable' {
  if (status === 'explicitly_absent') return 'absent';
  if (status === 'reported_only') return 'estimated';
  return status;
}

/**
 * Projects an internal `visual-snapshot/1` onto Atelier's strict offline W1 draft
 * (`visual-snapshot-draft/0`, validated by `world-kit/check.py`).
 */
export function toAtelierW1Draft(snapshot: VisualSnapshotV1): AtelierW1DraftSnapshot {
  const snapshotId = sanitizeExtId(snapshot.snapshot_id, 'snap');
  const scenePlaceId = sanitizeExtId(snapshot.scene.place, 'place');
  const observerId =
    snapshot.view.mode === 'first_person' && snapshot.view.observer
      ? sanitizeExtId(snapshot.view.observer, 'obs')
      : undefined;

  const w1Entities: AtelierW1DraftSnapshot['entities'] = [];
  const entityMap = new Map<string, AtelierW1DraftSnapshot['entities'][number]>();
  const rawIdToW1Id = new Map<string, string>();

  for (const e of snapshot.entities) {
    const kind = mapEntityKindToW1(e, snapshot.scene.place);
    if (!kind) continue;
    const id = sanitizeExtId(e.id, kind);
    if (entityMap.has(id)) continue;
    rawIdToW1Id.set(e.id, id);
    const isObs = snapshot.view.mode === 'first_person' && id === observerId;
    const cleanName = sanitizeSingleLine(e.label, 96, '');
    const record: AtelierW1DraftSnapshot['entities'][number] = {
      id,
      kind,
      state: Math.max(1, Math.floor(e.stateRevision || 1)),
      ...(cleanName.length > 0 ? { name: cleanName } : {}),
      ...(kind === 'person'
        ? { visible: isObs ? false : Boolean(e.visible) }
        : typeof e.visible === 'boolean'
          ? { visible: e.visible }
          : {}),
    };
    w1Entities.push(record);
    entityMap.set(id, record);
  }

  if (!entityMap.has(scenePlaceId)) {
    const placeRec: AtelierW1DraftSnapshot['entities'][number] = {
      id: scenePlaceId,
      kind: 'place',
      state: Math.max(1, Math.floor(snapshot.scene.revision || 1)),
    };
    w1Entities.push(placeRec);
    entityMap.set(scenePlaceId, placeRec);
  }

  if (snapshot.view.mode === 'first_person' && observerId) {
    const existingObs = entityMap.get(observerId);
    if (existingObs) {
      existingObs.kind = 'person';
      existingObs.visible = false;
    } else {
      const obsRec: AtelierW1DraftSnapshot['entities'][number] = {
        id: observerId,
        kind: 'person',
        state: 1,
        visible: false,
      };
      w1Entities.push(obsRec);
      entityMap.set(observerId, obsRec);
    }
  }

  // First pass: inspect held_by status per subject so location invariants always align
  const heldByBySubject = new Map<
    string,
    { status: 'confirmed' | 'absent' | 'unknown' | 'estimated' | 'conflict' | 'unavailable'; holder?: string }
  >();
  for (const f of snapshot.facts) {
    if (f.property !== 'held_by') continue;
    const subjId = rawIdToW1Id.get(f.subject) ?? sanitizeExtId(f.subject, 'ent');
    const st = mapStatusToW1(f.status);
    const holderRaw = typeof f.value === 'string' ? rawIdToW1Id.get(f.value) ?? f.value : undefined;
    const holder = holderRaw && entityMap.get(holderRaw)?.kind === 'person' ? holderRaw : undefined;
    heldByBySubject.set(subjId, { status: st, holder });
  }

  const w1Facts: AtelierW1DraftSnapshot['facts'] = [];
  const seenFactIds = new Set<string>();
  const seenSubjectProp = new Set<string>();

  for (const f of snapshot.facts) {
    const subjId = rawIdToW1Id.get(f.subject) ?? (entityMap.has(f.subject) ? f.subject : null);
    if (!subjId) continue;
    const subjEnt = entityMap.get(subjId);
    if (!subjEnt) continue;

    let prop:
      | 'standing_height_cm'
      | 'rail_top_cm'
      | 'held_by'
      | 'owner'
      | 'location'
      | 'cover_color'
      | null = null;
    if (
      f.property === 'standing_height_cm' ||
      f.property === 'rail_top_cm' ||
      f.property === 'held_by' ||
      f.property === 'owner' ||
      f.property === 'location' ||
      f.property === 'cover_color'
    ) {
      prop = f.property;
    } else if (f.property === 'railing_height_cm' && subjEnt.kind === 'rail') {
      prop = 'rail_top_cm';
    }
    if (!prop) continue;
    if (!W1_ALLOWED_FACT_SUBJECTS[prop].has(subjEnt.kind)) continue;

    const spKey = `${subjId}::${prop}`;
    if (seenSubjectProp.has(spKey)) continue;

    const st = mapStatusToW1(f.status);
    const factId = sanitizeExtId(f.id, 'fact');
    if (seenFactIds.has(factId)) continue;

    const needsBasis = st === 'confirmed' || st === 'absent' || st === 'estimated';
    const basis = needsBasis
      ? sanitizeExtId(f.basis ?? `rev:${subjEnt.state}`, 'basis')
      : f.basis && isValidExtId(f.basis)
        ? f.basis
        : undefined;

    if (st !== 'confirmed' && st !== 'estimated') {
      seenFactIds.add(factId);
      seenSubjectProp.add(spKey);
      w1Facts.push({
        id: factId,
        subject: subjId,
        property: prop,
        status: st,
        ...(basis ? { basis } : {}),
        ...(f.use ? { use: f.use } : {}),
      });
      continue;
    }

    // Validate & project confirmed/estimated value strictly per W1 check.py rules
    let value: string | number | undefined;
    if (prop === 'standing_height_cm' || prop === 'rail_top_cm') {
      if (typeof f.value !== 'number' || !Number.isFinite(f.value) || f.value <= 0 || f.value > 1000) {
        continue;
      }
      value = f.value;
    } else if (prop === 'cover_color') {
      if (typeof f.value !== 'string') continue;
      const clean = sanitizeSingleLine(f.value, 64, '');
      if (!clean) continue;
      value = clean;
    } else if (prop === 'held_by') {
      if (typeof f.value !== 'string') continue;
      const mapped = rawIdToW1Id.get(f.value) ?? f.value;
      if (entityMap.get(mapped)?.kind !== 'person') continue;
      value = mapped;
    } else if (prop === 'owner') {
      if (typeof f.value !== 'string') continue;
      const mapped = rawIdToW1Id.get(f.value) ?? f.value;
      const targetKind = entityMap.get(mapped)?.kind;
      if (targetKind !== 'person' && targetKind !== 'place') continue;
      value = mapped;
    } else if (prop === 'location') {
      const heldInfo = heldByBySubject.get(subjId);
      if (heldInfo?.status === 'confirmed' && heldInfo.holder) {
        value = heldInfo.holder;
      } else if (heldInfo?.status === 'absent') {
        const mapped = typeof f.value === 'string' ? rawIdToW1Id.get(f.value) ?? f.value : '';
        value = entityMap.get(mapped)?.kind === 'place' ? mapped : scenePlaceId;
      } else {
        const mapped = typeof f.value === 'string' ? rawIdToW1Id.get(f.value) ?? f.value : '';
        const targetKind = entityMap.get(mapped)?.kind;
        value = targetKind === 'person' || targetKind === 'place' ? mapped : scenePlaceId;
      }
    }

    if (value === undefined) continue;
    seenFactIds.add(factId);
    seenSubjectProp.add(spKey);
    w1Facts.push({
      id: factId,
      subject: subjId,
      property: prop,
      status: st,
      ...(basis ? { basis } : {}),
      value,
      ...(f.use ? { use: f.use } : {}),
    });
  }

  const cleanTextList = (items: string[] | undefined): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of items ?? []) {
      const clean = sanitizeSingleLine(item, 512, '');
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    }
    return out;
  };

  const w1MustNotShow = cleanTextList(snapshot.shot.must_not_show);
  const mustNotShowSet = new Set(w1MustNotShow);
  const w1MustShow: string[] = [];
  const seenMustShow = new Set<string>();
  for (const id of snapshot.shot.must_show) {
    const mapped = rawIdToW1Id.get(id) ?? id;
    const ent = entityMap.get(mapped);
    if (!ent || ent.visible === false || mustNotShowSet.has(mapped) || seenMustShow.has(mapped)) {
      continue;
    }
    seenMustShow.add(mapped);
    w1MustShow.push(mapped);
  }

  const localTime = LOCAL_TIME_RE.test(snapshot.moment.local_time)
    ? snapshot.moment.local_time
    : '00:00';
  const requestText =
    normalizeRequestText(snapshot.request) ??
    sanitizeSingleLine(snapshot.request, 8192, `scene ${scenePlaceId}`);

  let continuity: AtelierW1DraftSnapshot['continuity'] | undefined;
  if (snapshot.continuity?.previous) {
    const prevId = sanitizeExtId(snapshot.continuity.previous, 'prev');
    if (prevId !== snapshotId) {
      const seenCont = new Set<string>();
      const pickCont = (ids: EntityId[] | undefined): string[] => {
        const res: string[] = [];
        for (const id of ids ?? []) {
          const mapped = rawIdToW1Id.get(id) ?? id;
          if (entityMap.has(mapped) && !seenCont.has(mapped)) {
            seenCont.add(mapped);
            res.push(mapped);
          }
        }
        return res;
      };
      const same = pickCont(snapshot.continuity.same_instances);
      const diff = pickCont(snapshot.continuity.different_instances);
      const unk = pickCont(snapshot.continuity.unknown_instances);
      continuity = {
        previous: prevId,
        ...(same.length > 0 ? { same_instances: same } : {}),
        ...(diff.length > 0 ? { different_instances: diff } : {}),
        ...(unk.length > 0 ? { unknown_instances: unk } : {}),
      };
    }
  }

  const w1MayOcclude = cleanTextList(snapshot.shot.may_occlude);

  return {
    format: 'visual-snapshot-draft/0',
    snapshot_id: snapshotId,
    scope: {
      world: sanitizeExtId(snapshot.scope.world, 'world'),
      branch: sanitizeExtId(snapshot.scope.branch, 'main'),
    },
    moment: {
      event: sanitizeExtId(snapshot.moment.event, 'event'),
      step: Math.max(1, Math.floor(snapshot.moment.step || 1)),
      day: Math.max(1, Math.floor(snapshot.moment.day || 1)),
      local_time: localTime,
      history_revision: Math.max(1, Math.floor(snapshot.moment.history_revision || 1)),
    },
    scene: {
      id: sanitizeExtId(snapshot.scene.id, 'scene'),
      revision: Math.max(1, Math.floor(snapshot.scene.revision || 1)),
      place: scenePlaceId,
    },
    view:
      snapshot.view.mode === 'first_person' && observerId
        ? { mode: 'first_person', observer: observerId, intent: 'event' }
        : { mode: 'third_person', intent: 'event' },
    request: requestText,
    entities: w1Entities,
    facts: w1Facts,
    shot: {
      must_show: w1MustShow,
      must_not_show: w1MustNotShow,
      performance: cleanTextList(snapshot.shot.performance),
      artistic_freedom: cleanTextList(snapshot.shot.artistic_freedom),
      ...(w1MayOcclude.length > 0 ? { may_occlude: w1MayOcclude } : {}),
    },
    ...(continuity ? { continuity } : {}),
    distribution: 'local_only',
  };
}

export interface CompileRc1Options {
  target?: Rc1TargetSpec;
  encounter?: number;
  characterActions?: Record<EntityId, string>;
  characterOutfits?: Record<EntityId, string>;
}

function isValidRc1Target(target: unknown): target is Rc1TargetSpec {
  if (!target || typeof target !== 'object') return false;
  const t = target as Record<string, unknown>;
  return (
    typeof t.workspace_id === 'string' &&
    WORKSPACE_ID_RE.test(t.workspace_id) &&
    typeof t.release === 'string' &&
    RELEASE_ID_RE.test(t.release) &&
    typeof t.epoch === 'number' &&
    Number.isInteger(t.epoch) &&
    t.epoch >= 1 &&
    t.epoch <= 2_147_483_647 &&
    (t.mode === 'local' || t.mode === 'external')
  );
}

/**
 * E12: Honest compiler to strict Atelier `lca.scene/1` (matching `scene_contract.py` / `scene-v1.schema.json`).
 * Never silently strips item instance identities, physical height/railing hard constraints,
 * or `must_not_show` handoff disambiguations, and supports third-person empty shots (`characters: []`).
 */
export function compileToRc1Scene(
  snapshot: VisualSnapshotV1,
  options: CompileRc1Options = {}
): Rc1CompileResult {
  const missingCapabilities: string[] = [];

  const personEntities = snapshot.entities.filter(
    (e) => e.isPerson ?? (e.kind === 'person' || e.kind === 'resident')
  );
  const personIds = new Set(personEntities.map((p) => p.id));

  const nonPersonMustShow = snapshot.shot.must_show.filter((id) => !personIds.has(id));
  if (nonPersonMustShow.length > 0) {
    missingCapabilities.push(`item_instance_identity:${nonPersonMustShow.join(',')}`);
  }

  if (snapshot.shot.hard_constraints && snapshot.shot.hard_constraints.length > 0) {
    missingCapabilities.push('physical_hard_constraints');
  }

  if (snapshot.shot.must_not_show.length > 0) {
    missingCapabilities.push('must_not_show_disambiguation');
  }

  if (
    snapshot.facts.some((f) => f.status === 'conflict' || f.status === 'unavailable')
  ) {
    missingCapabilities.push('unresolved_fact_status');
  }

  if (personEntities.length > 8) {
    missingCapabilities.push('character_count_exceeds_rc1_limit');
  }

  if (
    snapshot.view.mode === 'first_person' &&
    (!snapshot.view.observer ||
      !isValidExtId(snapshot.view.observer) ||
      !personIds.has(snapshot.view.observer))
  ) {
    missingCapabilities.push('missing_first_person_observer');
  }

  if (!isValidRc1Target(options.target)) {
    missingCapabilities.push('invalid_rc1_target');
  }

  if (
    !isValidExtId(snapshot.scope.world) ||
    !isValidExtId(snapshot.scope.branch) ||
    !isValidExtId(snapshot.moment.event) ||
    !isValidExtId(snapshot.scene.id) ||
    !isValidExtId(snapshot.scene.place)
  ) {
    missingCapabilities.push('invalid_scene_identifier');
  }

  const normalizedRequest = normalizeRequestText(snapshot.request);
  if (normalizedRequest === null) {
    missingCapabilities.push('invalid_request_text');
  }

  if (
    options.encounter !== undefined &&
    (!Number.isInteger(options.encounter) || options.encounter < 1 || options.encounter > 9999)
  ) {
    missingCapabilities.push('invalid_encounter_number');
  }

  for (const p of personEntities) {
    if (!isValidExtId(p.id)) {
      missingCapabilities.push(`invalid_character_id:${p.id}`);
    }
    const outfit = options.characterOutfits?.[p.id];
    if (outfit !== undefined && !isValidExtId(outfit)) {
      missingCapabilities.push(`invalid_character_outfit:${p.id}`);
    }
    const action = options.characterActions?.[p.id];
    if (
      action !== undefined &&
      (action.trim().length === 0 || action.length > 240 || UNSAFE_SINGLELINE_RE.test(action))
    ) {
      missingCapabilities.push(`invalid_character_action:${p.id}`);
    }
  }

  if (missingCapabilities.length > 0) {
    return {
      status: 'refused_local_only',
      missingCapabilities,
      reason: `lca.scene/1 无法无损承载以下约束: ${missingCapabilities.join('; ')}`,
      preservedSnapshotId: snapshot.snapshot_id,
    };
  }

  const characters: Rc1ScenePayload['characters'] = personEntities.map((p) => {
    const isObserverSelf =
      snapshot.view.mode === 'first_person' && snapshot.view.observer === p.id;
    const outfit = options.characterOutfits?.[p.id];
    const action = !isObserverSelf ? options.characterActions?.[p.id] : undefined;
    return {
      id: p.id,
      visible: isObserverSelf ? false : Boolean(p.visible && p.inFrame),
      ...(action !== undefined ? { action } : {}),
      ...(outfit !== undefined ? { outfit } : {}),
    };
  });

  const cleanTime =
    snapshot.moment.local_time &&
    snapshot.moment.local_time.trim().length > 0 &&
    snapshot.moment.local_time.length <= 64 &&
    !UNSAFE_SINGLELINE_RE.test(snapshot.moment.local_time)
      ? snapshot.moment.local_time
      : undefined;

  const scene: Rc1ScenePayload['scene'] = {
    world_id: snapshot.scope.world,
    branch_id: snapshot.scope.branch,
    event_id: snapshot.moment.event,
    id: snapshot.scene.id,
    revision: Math.max(1, Math.min(2_147_483_647, Math.floor(snapshot.scene.revision))),
    place: snapshot.scene.place,
    ...(cleanTime !== undefined ? { time: cleanTime } : {}),
    ...(options.encounter !== undefined ? { encounter: options.encounter } : {}),
  };

  const camera: Rc1ScenePayload['camera'] =
    snapshot.view.mode === 'first_person'
      ? {
          perspective: 'first_person',
          observer: snapshot.view.observer!,
        }
      : {
          perspective: 'third_person',
        };

  const payload: Rc1ScenePayload = {
    schema: 'lca.scene/1',
    workflow: 'lca-scene',
    target: {
      workspace_id: options.target!.workspace_id,
      release: options.target!.release,
      epoch: options.target!.epoch,
      mode: options.target!.mode,
    },
    request: normalizedRequest!,
    scene,
    camera,
    characters,
  };

  return {
    status: 'compiled',
    payload,
    snapshotId: snapshot.snapshot_id,
  };
}

export interface RenderDeliveryMeta {
  world: BookId;
  branch: BranchId;
  epoch: number;
  sceneId: string;
  sceneRevision: number;
  intentId: string;
  snapshotId: string;
  imageRef: string;
  deliveredAtTick: Tick;
}

export interface ActiveSceneSlotState {
  sceneId: string;
  currentSceneRevision: number;
  activeIntentId: string;
}

export interface LateRenderVerificationResult {
  disposition:
    | 'accepted_current'
    | 'archived_superseded_intent'
    | 'archived_previous_epoch'
    | 'isolated_other_branch'
    | 'rejected_wrong_world';
  applyToCurrentView: boolean;
  archiveToHistoricalPage: boolean;
  worldHistoryMutated: false;
  reason: string;
}

/**
 * E04 & E09: Validates late render deliveries against `(world, branch, epoch, sceneRevision, intentId)`.
 * Never mutates `Tables` or world history; isolates forked branches and archives late receipts.
 */
export function verifyLateRenderDelivery(
  currentScope: WorldScope,
  _currentTables: Tables,
  deliveryMeta: RenderDeliveryMeta,
  activeSlot?: ActiveSceneSlotState
): LateRenderVerificationResult {
  if (deliveryMeta.world !== currentScope.world) {
    return {
      disposition: 'rejected_wrong_world',
      applyToCurrentView: false,
      archiveToHistoricalPage: false,
      worldHistoryMutated: false,
      reason: `跨书回执已拒绝: 期望 ${currentScope.world}，收到 ${deliveryMeta.world}`,
    };
  }

  if (deliveryMeta.branch !== currentScope.branch) {
    return {
      disposition: 'isolated_other_branch',
      applyToCurrentView: false,
      archiveToHistoricalPage: false,
      worldHistoryMutated: false,
      reason: `分支隔离: 回执属于分支 ${deliveryMeta.branch}，禁止写入活跃分支 ${currentScope.branch}`,
    };
  }

  if (deliveryMeta.epoch < currentScope.epoch) {
    return {
      disposition: 'archived_previous_epoch',
      applyToCurrentView: false,
      archiveToHistoricalPage: true,
      worldHistoryMutated: false,
      reason: `重启前旧世代 (${deliveryMeta.epoch} < ${currentScope.epoch}) 迟到回执仅归档原历史页`,
    };
  }

  if (deliveryMeta.epoch > currentScope.epoch) {
    return {
      disposition: 'rejected_wrong_world',
      applyToCurrentView: false,
      archiveToHistoricalPage: false,
      worldHistoryMutated: false,
      reason: `回执世代超前 (${deliveryMeta.epoch} > ${currentScope.epoch})，已拒绝`,
    };
  }

  if (
    !activeSlot ||
    activeSlot.sceneId !== deliveryMeta.sceneId ||
    deliveryMeta.sceneRevision !== activeSlot.currentSceneRevision ||
    deliveryMeta.intentId !== activeSlot.activeIntentId
  ) {
    const detail = !activeSlot
      ? '缺少活跃画页槽位，回执仅归档历史页'
      : activeSlot.sceneId !== deliveryMeta.sceneId
        ? `画页已切至场景 ${activeSlot.sceneId}，旧场景 ${deliveryMeta.sceneId} 回执仅归档原页`
        : `场景修订或意图不一致（目标 r${activeSlot.currentSceneRevision}/${activeSlot.activeIntentId}，回执 r${deliveryMeta.sceneRevision}/${deliveryMeta.intentId}），回执仅归档原页`;
    return {
      disposition: 'archived_superseded_intent',
      applyToCurrentView: false,
      archiveToHistoricalPage: true,
      worldHistoryMutated: false,
      reason: detail,
    };
  }

  return {
    disposition: 'accepted_current',
    applyToCurrentView: true,
    archiveToHistoricalPage: true,
    worldHistoryMutated: false,
    reason: '原单与活跃画页槽位完全一致，归入目标画页槽位',
  };
}

export interface AlbumAdoptionEntry {
  imageRef: string;
  snapshotId: string;
  adoptedBy: string;
  at: Tick;
  reusableAsReference?: boolean;
}

export interface DecideProposalOptions {
  allowExplicitEntityCreation?: boolean;
}

/**
 * E10 & E11: Visual detail proposal registry.
 * - Disabled by default (`enabled = false`, read-only world).
 * - Separates album image adoption (0 world fact changes!) from explicit world detail proposals.
 * - Rejects stale `basisRevision`, revoked image reuse licenses, and unauthorized background->entity promotions.
 * - Never backfills retroactive character sensory observations.
 */
export class VisualProposalRegistry {
  enabled: boolean;
  private album = new Map<string, AlbumAdoptionEntry>();
  private licensedImages = new Set<string>();
  private revokedImages = new Set<string>();
  private proposals = new Map<string, VisualDetailProposal>();
  private receipts = new Map<string, VisualProposalReceipt>();

  constructor(options: { enabled?: boolean } = {}) {
    this.enabled = options.enabled ?? false;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  adoptImageToAlbum(entry: AlbumAdoptionEntry): AlbumAdoptionEntry {
    const cloned = copy(entry);
    this.album.set(entry.imageRef, cloned);
    if (entry.reusableAsReference !== false && !this.revokedImages.has(entry.imageRef)) {
      this.licensedImages.add(entry.imageRef);
    }
    return cloned;
  }

  listAlbum(): AlbumAdoptionEntry[] {
    return [...this.album.values()].map((e) => copy(e));
  }

  revokeImageLicense(imageRef: string): void {
    this.licensedImages.delete(imageRef);
    this.revokedImages.add(imageRef);
  }

  isImageLicensed(imageRef: string): boolean {
    return this.licensedImages.has(imageRef) && !this.revokedImages.has(imageRef);
  }

  submitVisualProposal(proposal: VisualDetailProposal): VisualDetailProposal {
    const cloned = copy(proposal);
    this.proposals.set(proposal.proposalId, cloned);
    return cloned;
  }

  getReceipt(proposalId: string): VisualProposalReceipt | null {
    return this.receipts.get(proposalId) ?? null;
  }

  decideVisualProposal(
    proposalId: string,
    decision: 'approve' | 'reject',
    tables: Tables,
    store: WorldPersistenceAdapter,
    currentScope: WorldScope,
    options: DecideProposalOptions = {}
  ): VisualProposalReceipt {
    if (!this.enabled) {
      return {
        proposalId,
        status: 'disabled',
        reason: '视觉细节回流开关处于关闭状态，世界保持只读',
      };
    }

    const existingReceipt = this.receipts.get(proposalId);
    if (existingReceipt && existingReceipt.status === 'approved') {
      return {
        proposalId,
        status: 'duplicate',
        reason: '同一提案已提交生效，幂等拦截重复写入',
        appliedSeq: existingReceipt.appliedSeq,
      };
    }

    const proposal = this.proposals.get(proposalId);
    if (!proposal) {
      return {
        proposalId,
        status: 'rejected',
        reason: '未知提案编号',
      };
    }

    if (decision === 'reject') {
      const receipt: VisualProposalReceipt = {
        proposalId,
        status: 'rejected',
        reason: '作者已否决该视觉细节提案',
      };
      this.receipts.set(proposalId, receipt);
      return receipt;
    }

    if (
      proposal.scope.world !== currentScope.world ||
      proposal.scope.branch !== currentScope.branch
    ) {
      const receipt: VisualProposalReceipt = {
        proposalId,
        status: 'rejected',
        reason: '提案所属书或分支与目标作用域不一致',
      };
      this.receipts.set(proposalId, receipt);
      return receipt;
    }

    if (!this.isImageLicensed(proposal.imageRef)) {
      const receipt: VisualProposalReceipt = {
        proposalId,
        status: 'stale',
        reason: '来源画作未获参考授权或复用许可已被撤销',
      };
      this.receipts.set(proposalId, receipt);
      return receipt;
    }

    const cursor = store.getCursor();
    if (proposal.effectiveAt < cursor && proposal.mode !== 'correction') {
      const receipt: VisualProposalReceipt = {
        proposalId,
        status: 'rejected',
        reason: '禁止将视觉提案倒签至过去时点或补造角色历史感官记忆',
      };
      this.receipts.set(proposalId, receipt);
      return receipt;
    }

    // Background element -> entity creation guard (E10: cat in background)
    if (proposal.createEntitySpec) {
      if (!options.allowExplicitEntityCreation) {
        const receipt: VisualProposalReceipt = {
          proposalId,
          status: 'rejected',
          reason: '禁止把插画背景元素自动升格为世界实体；新建实体须独立走显式实体创建审批',
        };
        this.receipts.set(proposalId, receipt);
        return receipt;
      }

      const explicitPlaceId = proposal.createEntitySpec.placeId;
      const fallbackTargetPlace =
        !explicitPlaceId &&
        proposal.targetEntityId &&
        capable(tables.getRecord<EntityState>(`e:${proposal.targetEntityId}`), 'place')
          ? proposal.targetEntityId
          : undefined;
      const spawnPlaceId = explicitPlaceId ?? fallbackTargetPlace;
      const placeEnt = spawnPlaceId
        ? tables.getRecord<EntityState>(`e:${spawnPlaceId}`)
        : null;
      if (!spawnPlaceId || !placeEnt || !capable(placeEnt, 'place')) {
        const receipt: VisualProposalReceipt = {
          proposalId,
          status: 'rejected',
          reason: '新建实体提案缺少有效的落地地点 placeId',
        };
        this.receipts.set(proposalId, receipt);
        return receipt;
      }

      const explicitEntityId =
        proposal.targetEntityId &&
        proposal.targetEntityId !== spawnPlaceId &&
        tables.getRecord(`e:${proposal.targetEntityId}`) === null
          ? proposal.targetEntityId
          : undefined;

      const applyAt = Math.max(cursor, proposal.effectiveAt);
      const draft = new Draft(tables, applyAt, `visual-proposal:${proposalId}`);
      const spawned = draft.spawnEntity({
        id: explicitEntityId,
        label: proposal.createEntitySpec.label,
        kind: proposal.createEntitySpec.kind,
        caps: proposal.createEntitySpec.caps,
        v:
          proposal.property && proposal.value !== undefined
            ? { [proposal.property]: proposal.value, lastBasis: `visual:${proposalId}` }
            : { lastBasis: `visual:${proposalId}` },
      });
      draft.link('at', spawned.id, spawnPlaceId);
      const nextSeq = store.getLatestSeq() + 1;
      const row = draft.toJournalRow(
        nextSeq,
        'visual-proposal',
        'author',
        `approve-entity:${spawned.id}`,
        { proposalId, imageRef: proposal.imageRef, placeId: spawnPlaceId }
      );
      const cpInterval = store.checkpointInterval ?? 200;
      let checkpointSnap;
      if (nextSeq % cpInterval === 0) {
        const snapTables = tables.clone();
        snapTables.apply(row);
        checkpointSnap = snapTables.toSnapshot();
      }
      store.appendRow(row, checkpointSnap);
      tables.apply(row);

      const receipt: VisualProposalReceipt = {
        proposalId,
        status: 'approved',
        reason: `已显式创建新实体 ${spawned.id}（落地于 ${spawnPlaceId}，自时点 ${applyAt} 起生效，零回填旧见闻）`,
        appliedSeq: nextSeq,
      };
      this.receipts.set(proposalId, receipt);
      return receipt;
    }

    if (!proposal.targetEntityId || !proposal.property || proposal.value === undefined) {
      const receipt: VisualProposalReceipt = {
        proposalId,
        status: 'rejected',
        reason: '属性提案缺少目标实体、属性名或属性值',
      };
      this.receipts.set(proposalId, receipt);
      return receipt;
    }

    const targetKey = `e:${proposal.targetEntityId}`;
    const targetEnt = tables.getRecord<EntityState>(targetKey);
    if (!targetEnt || targetEnt.lifecycle === 'retired') {
      const receipt: VisualProposalReceipt = {
        proposalId,
        status: 'stale',
        reason: '目标实体不存在或已退场',
      };
      this.receipts.set(proposalId, receipt);
      return receipt;
    }

    const currentEntityRev = publicEntityStateRev(targetEnt);
    const basisSeq = proposal.basisSeq ?? proposal.basisRevision ?? 0;
    const currentSeqRev = tables.rev(targetKey);
    const stateRevAdvanced =
      proposal.basisEntityStateRevision !== undefined &&
      currentEntityRev > proposal.basisEntityStateRevision;
    const seqRevAdvanced = currentSeqRev > basisSeq;

    if (stateRevAdvanced || seqRevAdvanced) {
      const rowsSince = store.listRows(basisSeq + 1, store.getLatestSeq());
      const propertyChangedSinceBasis = rowsSince.some((r) =>
        r.changes.some(([k, before, after]) => {
          if (k !== targetKey) return false;
          const bVal = (before as EntityState | null)?.v?.[proposal.property!];
          const aVal = (after as EntityState | null)?.v?.[proposal.property!];
          return bVal !== aVal;
        })
      );
      if (propertyChangedSinceBasis || (stateRevAdvanced && rowsSince.length === 0) || (seqRevAdvanced && rowsSince.length === 0)) {
        const receipt: VisualProposalReceipt = {
          proposalId,
          status: 'stale',
          reason: '目标实体该属性在基准版本后已被世界事件改写，旧图提案自动失效',
        };
        this.receipts.set(proposalId, receipt);
        return receipt;
      }
    }

    if (
      proposal.mode === 'fill_unknown' &&
      targetEnt.v[proposal.property] !== undefined &&
      targetEnt.v[proposal.property] !== null
    ) {
      const receipt: VisualProposalReceipt = {
        proposalId,
        status: 'stale',
        reason: '目标属性已有确定事实，禁止以空白补填覆盖',
      };
      this.receipts.set(proposalId, receipt);
      return receipt;
    }

    const applyAt = Math.max(cursor, proposal.effectiveAt);
    const draft = new Draft(tables, applyAt, `visual-proposal:${proposalId}`);
    const prevMeta = (targetEnt.meta ?? {}) as Record<string, unknown>;
    const prevBasisMap = ((prevMeta.propertyBasis ?? {}) as Record<string, string>);
    draft.alter(
      proposal.targetEntityId,
      {
        [proposal.property]: proposal.value as ScalarValue,
        lastBasis: `visual:${proposalId}`,
      },
      {
        meta: {
          ...prevMeta,
          propertyBasis: {
            ...prevBasisMap,
            [proposal.property]: `visual:${proposalId}`,
          },
        },
      }
    );

    const nextSeq = store.getLatestSeq() + 1;
    const row = draft.toJournalRow(
      nextSeq,
      'visual-proposal',
      'author',
      `approve-prop:${proposal.targetEntityId}.${proposal.property}`,
      {
        proposalId,
        imageRef: proposal.imageRef,
        mode: proposal.mode,
        effectiveAt: proposal.effectiveAt,
      }
    );
    const cpInterval = store.checkpointInterval ?? 200;
    let checkpointSnap;
    if (nextSeq % cpInterval === 0) {
      const snapTables = tables.clone();
      snapTables.apply(row);
      checkpointSnap = snapTables.toSnapshot();
    }
    store.appendRow(row, checkpointSnap);
    tables.apply(row);

    const receipt: VisualProposalReceipt = {
      proposalId,
      status: 'approved',
      reason: `属性 ${proposal.targetEntityId}.${proposal.property} 已于时点 ${applyAt} 记入账本，零回填历史见闻`,
      appliedSeq: nextSeq,
    };
    this.receipts.set(proposalId, receipt);
    return receipt;
  }
}
