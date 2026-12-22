import type {
  CapabilityName,
  CharacterIdentityAnchor,
  EntityId,
  EntityState,
  ExpansionTemplate,
  PhysicalProfile,
  AttentionProfile,
  PotentialBlueprint,
  PrecisionLevel,
  RelationKind,
  RoutineWindow,
  ScalarValue,
  ScheduledTask,
  Tick,
  ActionOutcome,
  AmbientField,
} from '../types.ts';
import {
  blocked,
  capable,
  copy,
  demand,
  Draft,
  isValidEntityId,
  location,
  ok,
  validateSupports,
} from '../kernel/index.ts';
import {
  attachProcessesForEntity,
  connectPlaces,
  getCalendarAt,
  getPlaceCrowd,
  nextMatchingSeasonTick,
  registerProcess,
  registerQuantityInDraft,
  setPlaceCrowd,
  SUBSTRATE_WEATHER_KEY,
  TICKS_PER_DAY,
  validateEntityCapabilities,
} from '../registry/index.ts';

export const EXPANSION_TEMPLATES_KEY = 'exp:templates';

export function computeNextRoutineDue(
  draft: Draft,
  routine: RoutineWindow,
  afterTick: Tick
): Tick | null {
  const actor = draft.entity(routine.actorId);
  if (!actor || actor.lifecycle !== 'active') return null;
  if (actor.precision === 'P0' || actor.precision === 'P1') return null;
  if (actor.occupation?.lockAutonomousMove === true) return null;

  const startMin = Math.max(0, Math.min(TICKS_PER_DAY - 1, Math.floor(routine.startMinuteOfDay)));
  const endMin = Math.max(startMin, Math.min(TICKS_PER_DAY, Math.floor(routine.endMinuteOfDay)));
  const interval = Math.max(1, Math.floor(routine.intervalTicks ?? 60));

  let probe = Math.max(draft.at + 1, Math.floor(afterTick) + 1);

  for (let guard = 0; guard < 8; guard++) {
    const cal = getCalendarAt(draft, probe);
    if (
      routine.seasonFilter &&
      routine.seasonFilter.length > 0 &&
      !routine.seasonFilter.includes(cal.season)
    ) {
      const nextSeason = nextMatchingSeasonTick(draft, probe - 1, routine.seasonFilter);
      if (nextSeason === null) return null;
      probe = Math.max(probe, nextSeason);
      continue;
    }

    const dayStart = Math.floor(probe / TICKS_PER_DAY) * TICKS_PER_DAY;
    const minOfDay = probe - dayStart;

    if (minOfDay <= startMin) {
      return dayStart + startMin;
    }

    if (minOfDay <= endMin) {
      const stepsFromStart = Math.ceil((minOfDay - startMin) / interval);
      const alignedMin = startMin + stepsFromStart * interval;
      if (alignedMin <= endMin) {
        return dayStart + alignedMin;
      }
    }

    // Advance to tomorrow's startMinuteOfDay and re-check seasonFilter
    probe = dayStart + TICKS_PER_DAY + startMin;
  }

  return null;
}

export function registerRoutineInDraft(
  draft: Draft,
  routine: RoutineWindow,
  afterTick: Tick = draft.at
): ScheduledTask | null {
  demand(isValidEntityId(routine.id), `invalid-routine-id:${String(routine.id)}`);
  demand(isValidEntityId(routine.actorId), `invalid-routine-actor:${String(routine.actorId)}`);

  draft.write(`routine:${routine.id}`, copy(routine));
  const list = draft.read<string[]>('registry:routineIds') ?? [];
  if (!list.includes(routine.id)) {
    draft.write('registry:routineIds', [...list, routine.id].sort());
  }

  const due = computeNextRoutineDue(draft, routine, afterTick);
  return draft.schedule(
    `p:routine:${routine.id}`,
    due,
    [`e:${routine.actorId}`, SUBSTRATE_WEATHER_KEY],
    {
      kind: 'routine_window',
      subject: routine.actorId,
      params: { routineId: routine.id },
    }
  );
}

export function registerExpansionTemplate(
  draft: Draft,
  template: ExpansionTemplate
): ExpansionTemplate {
  demand(isValidEntityId(template.id), `invalid-expansion-id:${String(template.id)}`);
  demand(Array.isArray(template.entities) && template.entities.length > 0, 'empty-expansion');

  for (const ent of template.entities) {
    const capCheck = validateEntityCapabilities(ent.caps);
    demand(capCheck.valid, `invalid-expansion-caps:${capCheck.errors.join(',')}`);
  }

  const cloned = copy(template);
  draft.write(`exp:tpl:${template.id}`, cloned);
  const ids = draft.read<string[]>(EXPANSION_TEMPLATES_KEY) ?? [];
  if (!ids.includes(template.id)) {
    draft.write(EXPANSION_TEMPLATES_KEY, [...ids, template.id].sort());
  }
  return cloned;
}

function resolveRefId(
  rawRef: string,
  entityMap: Record<string, EntityId>,
  anchorPlaceId: EntityId
): EntityId {
  if (rawRef === '$anchor' || rawRef === '$place' || rawRef === 'anchor') {
    return anchorPlaceId;
  }
  return entityMap[rawRef] ?? rawRef;
}

export interface ExpandSubgraphResult {
  entityMap: Record<string, EntityId>;
  spawnedIds: EntityId[];
  processIds: string[];
}

export function expandSubgraph(
  draft: Draft,
  blueprintOrTemplate: ExpansionTemplate | PotentialBlueprint,
  anchorPlaceId: EntityId
): ExpandSubgraphResult {
  const anchor = draft.entity(anchorPlaceId);
  demand(anchor !== null && capable(anchor, 'place'), `invalid-anchor-place:${anchorPlaceId}`);

  // Register any custom quantities declared on the blueprint before instantiating entities/processes
  if ('customQuantities' in blueprintOrTemplate && Array.isArray(blueprintOrTemplate.customQuantities)) {
    for (const qSpec of blueprintOrTemplate.customQuantities) {
      registerQuantityInDraft(draft, qSpec);
    }
  }

  const entityMap: Record<string, EntityId> = {};
  const spawnedIds: EntityId[] = [];
  const processIds: string[] = [];

  for (const eSpec of blueprintOrTemplate.entities) {
    const capCheck = validateEntityCapabilities(eSpec.caps);
    demand(capCheck.valid, `invalid-entity-caps:${capCheck.errors.join(',')}`);

    const canUseLocalKeyDirectly =
      isValidEntityId(eSpec.localKey) && draft.entity(eSpec.localKey) === null;

    const spawned = draft.spawnEntity({
      ...(canUseLocalKeyDirectly ? { id: eSpec.localKey } : { prefix: eSpec.kind }),
      label: eSpec.label,
      kind: eSpec.kind,
      caps: capCheck.normalizedCaps,
      precision: eSpec.precision ?? 'P2',
      v: copy(eSpec.v ?? {}),
      limits: copy(eSpec.limits ?? {}),
      ...(eSpec.tags ? { tags: [...eSpec.tags] } : {}),
      ...(eSpec.profile ? { profile: copy(eSpec.profile) } : {}),
      ...(eSpec.attention ? { attention: copy(eSpec.attention) } : {}),
      ...(eSpec.identityAnchor ? { identityAnchor: copy(eSpec.identityAnchor) } : {}),
      ...(eSpec.meta ? { meta: copy(eSpec.meta) } : {}),
    });

    entityMap[eSpec.localKey] = spawned.id;
    spawnedIds.push(spawned.id);
  }

  for (const rel of blueprintOrTemplate.relations ?? []) {
    const fromId = resolveRefId(rel.from, entityMap, anchorPlaceId);
    const toId = resolveRefId(rel.to, entityMap, anchorPlaceId);
    if (!isValidEntityId(fromId) || !isValidEntityId(toId)) continue;

    if (rel.kind === 'adjacent') {
      const fromEnt = draft.entity(fromId);
      const toEnt = draft.entity(toId);
      if (capable(fromEnt, 'place') && capable(toEnt, 'place') && fromId !== toId) {
        connectPlaces(draft, {
          from: fromId,
          to: toId,
          travelTicks: 2,
          bidirectional: true,
        });
      } else {
        draft.link('adjacent' as RelationKind, fromId, toId);
      }
    } else {
      draft.link(rel.kind, fromId, toId);
    }
  }

  // Ensure every spawned entity is spatially anchored or connected
  for (const spawnedId of spawnedIds) {
    const ent = draft.entity(spawnedId);
    if (!ent) continue;

    if (capable(ent, 'place')) {
      if (
        spawnedId !== anchorPlaceId &&
        draft.links('adjacent', anchorPlaceId, spawnedId).length === 0
      ) {
        connectPlaces(draft, {
          from: anchorPlaceId,
          to: spawnedId,
          travelTicks: 2,
          bidirectional: true,
        });
      }
      continue;
    }

    const hasPlacement = (['at', 'on', 'inside', 'held', 'fixed'] as const).some(
      (mode) => draft.first(mode, spawnedId) !== null
    );
    if (!hasPlacement) {
      draft.link('at', spawnedId, anchorPlaceId);
    }
  }

  // Materialize explicit traversable routes declared on the blueprint
  if ('routes' in blueprintOrTemplate && Array.isArray(blueprintOrTemplate.routes)) {
    for (const rSpec of blueprintOrTemplate.routes) {
      const fromId = resolveRefId(rSpec.from, entityMap, anchorPlaceId);
      const toId = resolveRefId(rSpec.to, entityMap, anchorPlaceId);
      if (fromId !== toId && isValidEntityId(fromId) && isValidEntityId(toId)) {
        connectPlaces(draft, {
          ...(rSpec.id ? { id: rSpec.id } : {}),
          from: fromId,
          to: toId,
          travelTicks: Math.max(1, Math.round(rSpec.travelTicks || 2)),
          ...(rSpec.mode ? { mode: rSpec.mode } : {}),
          ...(rSpec.blocked !== undefined ? { blocked: rSpec.blocked } : {}),
          bidirectional: rSpec.bidirectional !== false,
        });
      }
    }
  }

  // Attach trace emitters to spawned place/trail entity (or anchor place)
  if (
    'traceEmitters' in blueprintOrTemplate &&
    Array.isArray(blueprintOrTemplate.traceEmitters) &&
    blueprintOrTemplate.traceEmitters.length > 0
  ) {
    const placeTargetId =
      spawnedIds.find((id) => {
        const e = draft.entity(id);
        return Boolean(e && (capable(e, 'place') || capable(e, 'trail')));
      }) ?? anchorPlaceId;
    const targetEnt = draft.entity(placeTargetId);
    if (targetEnt) {
      const existingEmitters = Array.isArray(targetEnt.meta?.traceEmitters)
        ? (targetEnt.meta.traceEmitters as unknown[])
        : [];
      draft.alter(
        placeTargetId,
        {},
        {
          meta: {
            ...(targetEnt.meta ?? {}),
            traceEmitters: [...existingEmitters, ...copy(blueprintOrTemplate.traceEmitters)],
          },
        }
      );
    }
  }

  for (const proc of blueprintOrTemplate.processes ?? []) {
    const mappedSubjectId = proc.subjectId
      ? resolveRefId(proc.subjectId, entityMap, anchorPlaceId)
      : undefined;
    const mappedSpawn = proc.spawn
      ? {
          ...copy(proc.spawn),
          ...(proc.spawn.targetEntity
            ? { targetEntity: resolveRefId(proc.spawn.targetEntity, entityMap, anchorPlaceId) }
            : {}),
        }
      : undefined;

    const sanitizedRawId = proc.id.replace(/[^a-zA-Z0-9_-]/g, '_');
    const procId =
      draft.read(`proc:${sanitizedRawId}`) !== null && mappedSubjectId
        ? `${sanitizedRawId}_${mappedSubjectId}`
        : sanitizedRawId;

    const mappedProc = {
      ...copy(proc),
      id: procId,
      ...(mappedSubjectId ? { subjectId: mappedSubjectId } : {}),
      ...(mappedSpawn ? { spawn: mappedSpawn } : {}),
    };

    const explicitTargets = mappedSubjectId
      ? [mappedSubjectId]
      : mappedProc.subjectCap
        ? spawnedIds.filter((id) => draft.entity(id)?.caps.includes(mappedProc.subjectCap!))
        : spawnedIds;

    registerProcess(draft, mappedProc, explicitTargets);
    processIds.push(mappedProc.id);
  }

  for (const spawnedId of spawnedIds) {
    attachProcessesForEntity(draft, spawnedId);
  }

  if ('routines' in blueprintOrTemplate && Array.isArray(blueprintOrTemplate.routines)) {
    for (const r of blueprintOrTemplate.routines) {
      const mappedActorId = resolveRefId(r.actorId, entityMap, anchorPlaceId);
      const mappedTargetPlace = r.targetPlaceId
        ? resolveRefId(r.targetPlaceId, entityMap, anchorPlaceId)
        : undefined;
      registerRoutineInDraft(draft, {
        ...copy(r),
        actorId: mappedActorId,
        ...(mappedTargetPlace ? { targetPlaceId: mappedTargetPlace } : {}),
      });
    }
  }

  validateSupports(draft);

  return {
    entityMap,
    spawnedIds,
    processIds,
  };
}

export interface TriggeredExpansionReport {
  templateId: string;
  anchorPlaceId: EntityId;
  spawnedIds: EntityId[];
}

export function evaluateNaturalExpansions(
  draft: Draft,
  ambient: AmbientField,
  options: { inspectedTargetId?: EntityId } = {}
): TriggeredExpansionReport[] {
  const templateIds = draft.read<string[]>(EXPANSION_TEMPLATES_KEY) ?? [];
  const reports: TriggeredExpansionReport[] = [];

  for (const id of templateIds) {
    const tpl = draft.read<ExpansionTemplate>(`exp:tpl:${id}`);
    if (!tpl) continue;

    const once = tpl.once ?? true;
    if (once && draft.read<boolean>(`exp:fired:${tpl.id}`)) {
      continue;
    }

    const pred = tpl.triggerPredicate;

    if (options.inspectedTargetId !== undefined) {
      if (pred?.onInspectTarget !== options.inspectedTargetId) continue;
    } else if (pred?.onInspectTarget !== undefined) {
      // Inspect-triggered templates only expand on local inspection, never autonomously
      continue;
    }

    if (pred?.ambientWeather && ambient.weather !== pred.ambientWeather) {
      continue;
    }
    if (pred?.seasonIn && !pred.seasonIn.includes(ambient.season)) {
      continue;
    }
    if (pred?.quantityThreshold) {
      const qCheck = pred.quantityThreshold;
      const targetEnt = draft.entity(qCheck.entityId);
      const val = targetEnt?.v[qCheck.quantity];
      if (typeof val !== 'number') continue;
      if (qCheck.min !== undefined && val < qCheck.min) continue;
      if (qCheck.max !== undefined && val > qCheck.max) continue;
    }

    let anchorPlaceId: EntityId | null = null;
    if (tpl.triggerPlace) {
      const crowd =
        ambient.crowdDensityByPlace[tpl.triggerPlace] ?? getPlaceCrowd(draft, tpl.triggerPlace);
      if (pred?.minCrowd !== undefined && crowd < pred.minCrowd) continue;
      if (draft.entity(tpl.triggerPlace)) {
        anchorPlaceId = tpl.triggerPlace;
      }
    } else if (pred?.onInspectTarget) {
      anchorPlaceId = location(draft, pred.onInspectTarget);
      if (anchorPlaceId && pred.minCrowd !== undefined) {
        const crowd =
          ambient.crowdDensityByPlace[anchorPlaceId] ?? getPlaceCrowd(draft, anchorPlaceId);
        if (crowd < pred.minCrowd) continue;
      }
    } else {
      for (const place of draft.byCap('place')) {
        if (place.lifecycle === 'retired') continue;
        const crowd = ambient.crowdDensityByPlace[place.id] ?? getPlaceCrowd(draft, place.id);
        if (pred?.minCrowd !== undefined && crowd < pred.minCrowd) continue;
        anchorPlaceId = place.id;
        break;
      }
    }

    if (!anchorPlaceId) continue;

    const expanded = expandSubgraph(draft, tpl, anchorPlaceId);
    if (once) {
      draft.write(`exp:fired:${tpl.id}`, true);
    }
    reports.push({
      templateId: tpl.id,
      anchorPlaceId,
      spawnedIds: expanded.spawnedIds,
    });
  }

  return reports;
}

export interface IndividuateResidentSpec {
  id?: EntityId;
  label: string;
  kind?: string;
  caps?: CapabilityName[];
  precision?: PrecisionLevel;
  v?: Record<string, ScalarValue>;
  limits?: Record<string, number>;
  tags?: string[];
  profile?: PhysicalProfile;
  attention?: AttentionProfile;
  identityAnchor?: CharacterIdentityAnchor;
  meta?: Record<string, unknown>;
  routine?: Omit<RoutineWindow, 'actorId'>;
}

/**
 * Emerges an individual `P2` resident from regional `P0` crowd density at `placeId`:
 * - Decrements `P0` crowd count by 1 (blocks if crowd is 0).
 * - Never fabricates backdated observations or synthetic memories prior to `draft.at`.
 */
export function individuateResidentFromCrowd(
  draft: Draft,
  placeId: EntityId,
  spec: IndividuateResidentSpec
): ActionOutcome<{ entity: EntityState; remainingCrowd: number }> {
  const place = draft.entity(placeId);
  if (!place || !capable(place, 'place')) {
    return blocked('missing-place', `Place ${placeId} does not exist`);
  }

  const crowd = getPlaceCrowd(draft, placeId);
  if (crowd < 1) {
    return blocked('insufficient-crowd', `No P0 crowd available at ${placeId}`);
  }

  const caps = [...new Set<CapabilityName>(['person', 'routine', ...(spec.caps ?? [])])];
  const capValidation = validateEntityCapabilities(caps);
  if (!capValidation.valid) {
    return blocked('invalid-capabilities', capValidation.errors.join(', '));
  }

  const precision: PrecisionLevel =
    spec.precision && spec.precision !== 'P0' && spec.precision !== 'P1'
      ? spec.precision
      : 'P2';

  const remainingCrowd = setPlaceCrowd(draft, placeId, crowd - 1);
  const entity = draft.spawnEntity({
    ...(spec.id ? { id: spec.id } : { prefix: 'resident' }),
    label: spec.label,
    kind: spec.kind ?? 'resident',
    caps: capValidation.normalizedCaps,
    precision,
    v: copy(spec.v ?? {}),
    limits: copy(spec.limits ?? {}),
    ...(spec.tags ? { tags: [...spec.tags] } : {}),
    ...(spec.profile ? { profile: copy(spec.profile) } : {}),
    ...(spec.attention ? { attention: copy(spec.attention) } : {}),
    ...(spec.identityAnchor ? { identityAnchor: copy(spec.identityAnchor) } : {}),
    ...(spec.meta ? { meta: copy(spec.meta) } : {}),
  });

  draft.link('at', entity.id, placeId);
  attachProcessesForEntity(draft, entity.id);

  if (spec.routine) {
    registerRoutineInDraft(draft, {
      ...copy(spec.routine),
      actorId: entity.id,
    });
  }

  return ok('individuated', { entity, remainingCrowd });
}
