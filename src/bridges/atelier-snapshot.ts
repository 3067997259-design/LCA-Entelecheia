import type {
  ActionOutcome,
  BookId,
  BranchId,
  EntityId,
  EntityState,
  FactStatus,
  ObservationRecord,
  Rc1CompileResult,
  Rc1ScenePayload,
  ScalarValue,
  Tick,
  VisualDetailProposal,
  VisualEntityEntry,
  VisualFact,
  VisualProposalReceipt,
  VisualSnapshotV1,
  WorldPersistenceAdapter,
  WorldScope,
} from '../types.ts';
import {
  blocked,
  capable,
  copy,
  demand,
  Draft,
  holderOf,
  location,
  ok,
  Tables,
  visible,
} from '../kernel/index.ts';

const PUBLIC_CAMERA_OBSERVER = '__public_camera__';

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
  if (!capable(actor, 'person') || !capable(item)) {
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
      support: `hand-${actor.id}`,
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
      support: `hand-${actor.id}`,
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
      support: `hand-${actor.id}`,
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

/**
 * E05: Six-state explicit fact query (`confirmed`, `explicitly_absent`, `unknown`,
 * `reported_only`, `conflict`, `unavailable`). Never fabricates substitutes.
 */
export function queryFactAt(tables: Tables, params: QueryFactParams): VisualFact {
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

  const draft = new Draft(tables, params.at, 'query-fact-readonly');
  const entity = draft.entity(params.subject);
  const viewer = params.observer ?? PUBLIC_CAMERA_OBSERVER;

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
    entity.v.privateTo &&
    typeof entity.v.privateTo === 'string' &&
    entity.v.privateTo !== viewer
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
        (typeof entity.v.lastBasis === 'string' ? entity.v.lastBasis : `rev:${tables.rev('e:' + entity.id)}`),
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
  previousSnapshotId?: string;
  previousEntityIds?: EntityId[];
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
]);

/**
 * Universal multi-POV scene snapshot exporter (`visual-snapshot/1`).
 * Replaces hardcoded library `projection.cjs` and enforces R1-R7 / E01-E08 / E12.
 */
export function exportVisualSnapshot(
  tables: Tables,
  params: ExportVisualSnapshotParams
): VisualSnapshotV1 {
  if (params.viewMode === 'first_person') {
    demand(
      typeof params.observer === 'string' && params.observer.length > 0,
      'first-person-requires-observer'
    );
  }

  const draft = new Draft(tables, params.at, 'visual-snapshot-readonly');
  const resolvedPlaceId =
    params.placeId ?? (params.observer ? location(draft, params.observer) : null);
  demand(resolvedPlaceId !== null, 'missing-scene-place');
  const placeEntity = draft.entity(resolvedPlaceId);
  demand(placeEntity !== null && capable(placeEntity, 'place'), `invalid-place:${resolvedPlaceId}`);

  const viewer =
    params.viewMode === 'first_person' ? params.observer! : PUBLIC_CAMERA_OBSERVER;

  if (params.viewMode === 'first_person') {
    const obsEntity = draft.entity(params.observer!);
    demand(obsEntity !== null, `missing-observer:${params.observer!}`);
  }

  const allActive = tables
    .listGroup<EntityState>('entities:all')
    .filter((e) => e.lifecycle !== 'retired' && e.createdAt <= params.at);

  const visibleSceneEntities: EntityState[] = [];
  for (const ent of allActive) {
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
    const stateRev =
      typeof ent.v.stateRevision === 'number'
        ? ent.v.stateRevision
        : Math.max(1, tables.rev(`e:${ent.id}`));
    return {
      id: ent.id,
      label: ent.label,
      kind: ent.kind,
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
  const mustNotShow: string[] = [];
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

    if (!isPlace && !isSelfFirstPerson) {
      if (!focusFilter || focusFilter.has(ent.id)) {
        // P0 crowd pools stay ambient unless explicitly focused
        if (ent.precision !== 'P0' || focusFilter?.has(ent.id)) {
          mustShowSet.add(ent.id);
        }
      }
    }

    const basisDefault =
      typeof ent.v.lastBasis === 'string'
        ? ent.v.lastBasis
        : `rev:${Math.max(1, tables.rev('e:' + ent.id))}`;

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
    if (typeof ent.v.railingHeightCm === 'number') {
      const refPlane = ent.profile?.referencePlane ?? 'deck_0';
      facts.push({
        id: `fact:${ent.id}:railing_height_cm`,
        subject: ent.id,
        property: 'railing_height_cm',
        value: ent.v.railingHeightCm,
        unit: 'cm',
        referencePlane: refPlane,
        basis: basisDefault,
        status: 'confirmed',
      });
      hardConstraints.push(`railing_height_cm:${ent.id}=${ent.v.railingHeightCm}@${refPlane}`);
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
              performance.push(`${ent.label}伸手够向高处但差 ${Math.abs(margin)}cm，未触及${target.label}`);
            } else if (margin <= 12) {
              hardConstraints.push(
                `tiptoe_margin:${ent.id}->${target.id}:margin_cm=${margin}`
              );
              performance.push(`${ent.label}需踮脚或借踏台伸手触及${target.label}`);
            }
          }
        }
      }
    }

    // Portable / item location, ownership, holding & atomic handoff facts (E01, E02, E03)
    if (!isPlace && !capable(ent, 'person')) {
      const holder = holderOf(draft, ent.id);
      const owner = draft.first('owner', ent.id);
      const support =
        holder !== null
          ? `hand-${holder}`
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

      facts.push({
        id: `fact:${ent.id}:held_by`,
        subject: ent.id,
        property: 'held_by',
        value: holder,
        basis: basisDefault,
        status: 'confirmed',
      });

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
              `${reacher?.label ?? ent.v.reachingActor}伸手朝向${ent.label}，物品位于${support}`
            );
          }
        } else if (handoffStage === 'taken') {
          mustNotShow.push(`原架位重复出现同一实例(${ent.id})`);
        } else if (handoffStage === 'offering') {
          mustNotShow.push(`原架位重复出现同一实例(${ent.id})`);
          if (typeof ent.v.offeringTo === 'string') {
            const rec = draft.entity(ent.v.offeringTo);
            mustNotShow.push(`${rec?.label ?? ent.v.offeringTo}已接稳(${ent.id})`);
            const holderEnt = holder ? draft.entity(holder) : null;
            performance.push(
              `${holderEnt?.label ?? holder}将${ent.label}递向${rec?.label ?? ent.v.offeringTo}，由${holderEnt?.label ?? holder}握持`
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
      if (INTERNAL_V_KEYS.has(key) || key === 'railingHeightCm') continue;
      const queried = queryFactAt(tables, {
        subject: ent.id,
        property: key,
        at: params.at,
        observer: params.observer,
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
            observer: params.observer,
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
            observer: params.observer,
            indexBehind: params.indexBehind,
          })
        );
      }
    }
  }

  // Visible History Revision: computed strictly from visible entities so invisible private
  // changes (E06) never leak through revision numbers or snapshot_id!
  const visibleMaxRev = entityEntries.reduce(
    (acc, entry) => Math.max(acc, tables.rev(`e:${entry.id}`), entry.stateRevision),
    1
  );
  const historyRevision = params.historyRevision ?? visibleMaxRev;
  const sceneId = params.sceneId ?? `${resolvedPlaceId}-scene`;
  const sceneRevision =
    params.sceneRevision ?? Math.max(1, tables.rev(`e:${resolvedPlaceId}`));
  const step = params.step ?? 1;
  const event = params.event ?? `moment-${params.at}`;
  const cal = (params.calendarResolver ?? defaultCalendarResolver)(params.at);
  const viewerTag =
    params.viewMode === 'first_person' ? params.observer! : 'public';

  const entitySig = entityEntries
    .map((e) => `${e.id}@${e.stateRevision}`)
    .join('+');
  const snapshotId = [
    params.scope.world,
    params.scope.branch,
    event,
    String(step),
    resolvedPlaceId,
    String(historyRevision),
    String(sceneRevision),
    viewerTag,
    entitySig,
  ].join('/');

  const mustShow = [...mustShowSet].sort();
  const nonPersonInMustShow = entityEntries.some(
    (e) => mustShow.includes(e.id) && e.kind !== 'person' && e.kind !== 'resident'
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
      ...(hardConstraints.length > 0
        ? { hard_constraints: [...new Set(hardConstraints)] }
        : {}),
    },
    ...(params.previousSnapshotId || sameInstances.length > 0
      ? {
          continuity: {
            ...(params.previousSnapshotId ? { previous: params.previousSnapshotId } : {}),
            same_instances: sameInstances,
          },
        }
      : {}),
    distribution: eligibleForRc1 ? 'atelier_rc1_eligible' : 'local_only',
  };

  return snapshot;
}

export interface CompileRc1Options {
  workflow?: string;
  pageId?: string;
  intentId?: string;
  characterActions?: Record<EntityId, string>;
  characterOutfits?: Record<EntityId, string>;
}

/**
 * E12: Honest compiler to strict 7-field `lca.scene/1`.
 * Never silently strips item instance identities, physical height/railing hard constraints,
 * or `must_not_show` handoff disambiguations.
 */
export function compileToRc1Scene(
  snapshot: VisualSnapshotV1,
  options: CompileRc1Options = {}
): Rc1CompileResult {
  const missingCapabilities: string[] = [];

  const personEntities = snapshot.entities.filter(
    (e) => e.kind === 'person' || e.kind === 'resident'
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

  if (personEntities.length === 0) {
    missingCapabilities.push('empty_character_cast');
  }

  if (missingCapabilities.length > 0) {
    return {
      status: 'refused_local_only',
      missingCapabilities,
      reason: `lca.scene/1 无法无损承载以下约束: ${missingCapabilities.join('; ')}`,
      preservedSnapshotId: snapshot.snapshot_id,
    };
  }

  const characters = personEntities.map((p) => {
    const isObserverSelf =
      snapshot.view.mode === 'first_person' && snapshot.view.observer === p.id;
    const outfit = options.characterOutfits?.[p.id];
    return {
      id: p.id,
      inFrame: isObserverSelf ? false : p.inFrame,
      action:
        options.characterActions?.[p.id] ??
        (isObserverSelf ? 'observing_first_person' : 'present_in_scene'),
      ...(outfit ? { outfit } : {}),
    };
  });

  const payload: Rc1ScenePayload = {
    schema: 'lca.scene/1',
    workflow: options.workflow ?? 'atelier.character.rc1',
    target: {
      world: snapshot.scope.world,
      branch: snapshot.scope.branch,
      pageId: options.pageId ?? snapshot.scene.id,
      intentId: options.intentId ?? snapshot.snapshot_id,
    },
    request: snapshot.request,
    scene: {
      placeId: snapshot.scene.place,
      timeOfDay: snapshot.moment.local_time,
    },
    camera: {
      mode: snapshot.view.mode,
      ...(snapshot.view.observer ? { observerId: snapshot.view.observer } : {}),
    },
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

  if (activeSlot && activeSlot.sceneId === deliveryMeta.sceneId) {
    if (
      deliveryMeta.sceneRevision < activeSlot.currentSceneRevision ||
      deliveryMeta.intentId !== activeSlot.activeIntentId
    ) {
      return {
        disposition: 'archived_superseded_intent',
        applyToCurrentView: false,
        archiveToHistoricalPage: true,
        worldHistoryMutated: false,
        reason: `场景修订或意图已推进，旧图仅归档原页而不覆盖新意图 ${activeSlot.activeIntentId}`,
      };
    }
  }

  return {
    disposition: 'accepted_current',
    applyToCurrentView: true,
    archiveToHistoricalPage: true,
    worldHistoryMutated: false,
    reason: '原单核对一致，归入目标画页槽位',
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

      const applyAt = Math.max(cursor, proposal.effectiveAt);
      const draft = new Draft(tables, applyAt, `visual-proposal:${proposalId}`);
      const spawned = draft.spawnEntity({
        id: proposal.targetEntityId,
        label: proposal.createEntitySpec.label,
        kind: proposal.createEntitySpec.kind,
        caps: proposal.createEntitySpec.caps,
        v:
          proposal.property && proposal.value !== undefined
            ? { [proposal.property]: proposal.value, lastBasis: `visual:${proposalId}` }
            : { lastBasis: `visual:${proposalId}` },
      });
      if (proposal.targetEntityId === undefined) {
        // Ensure deterministic link if target place exists
        void spawned;
      }
      const nextSeq = store.getLatestSeq() + 1;
      const row = draft.toJournalRow(
        nextSeq,
        'visual-proposal',
        'author',
        `approve-entity:${spawned.id}`,
        { proposalId, imageRef: proposal.imageRef }
      );
      tables.apply(row);
      store.appendRow(row, tables.toSnapshot());

      const receipt: VisualProposalReceipt = {
        proposalId,
        status: 'approved',
        reason: `已显式创建新实体 ${spawned.id}（自时点 ${applyAt} 起生效，零回填旧见闻）`,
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

    const currentRev = tables.rev(targetKey);
    if (currentRev > proposal.basisRevision) {
      // Check whether the entity's target property or state mutated since basisRevision
      const rowsSince = store.listRows(proposal.basisRevision + 1, store.getLatestSeq());
      const propertyChangedSinceBasis = rowsSince.some((r) =>
        r.changes.some(([k, before, after]) => {
          if (k !== targetKey) return false;
          const bVal = (before as EntityState | null)?.v?.[proposal.property!];
          const aVal = (after as EntityState | null)?.v?.[proposal.property!];
          return bVal !== aVal;
        })
      );
      if (propertyChangedSinceBasis || rowsSince.length === 0) {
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
    tables.apply(row);
    store.appendRow(row, tables.toSnapshot());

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
