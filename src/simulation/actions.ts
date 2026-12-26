import type {
  ActionOutcome,
  AffordanceVerb,
  AttendanceRecord,
  CapabilityName,
  CitedRef,
  EntityId,
  EntityState,
  MessageChannel,
  ProcessSpec,
  PromiseRecord,
  PromiseStage,
  RouteSpec,
  ScalarValue,
  ScheduledTask,
  Tick,
  TraceEmitterSpec,
  WorldScope,
} from '../types.ts';
import {
  ancestry,
  blocked,
  capable,
  checkPlace,
  copy,
  Draft,
  holderOf,
  isValidEntityId,
  location,
  mass,
  ok,
  permitted,
  rejected,
  validateSupports,
  visible,
  weight,
} from '../kernel/index.ts';
import {
  attachProcessesForEntity,
  canAcceptExternalAction,
  getAmbientField,
  listActiveOmens,
  QuantityRegistry,
  registerProcess,
  resolveOmen,
  scheduleProcessForEntity,
  TICKS_PER_DAY,
} from '../registry/index.ts';
import { evaluateNaturalExpansions } from './expansion.ts';
import { publicTraits } from '../kernel/privacy.ts';
import { syncLivingAppellation, upgradeBondBySharedExperience } from '../living/index.ts';

export interface ActionExecutionContext {
  worldSeed?: string | number;
  scope?: WorldScope;
  quantityRegistry?: QuantityRegistry;
}

interface LoanRequestRecord {
  id: string;
  itemId: EntityId;
  borrowerId: EntityId;
  lenderId: EntityId;
  requestedAt: Tick;
  status: 'pending' | 'approved' | 'declined';
  promiseId?: string;
}

const CONTAINER_CAPS: readonly CapabilityName[] = [
  'closable',
  'pouch',
  'catcher',
  'vessel',
  'shelter',
];

const GENERIC_ORGANIC_DRYING_SPEC_ID = 'organic_moisture_evaporation';

function isContainerEntity(ent: EntityState | null | undefined): ent is EntityState {
  if (!capable(ent)) return false;
  return CONTAINER_CAPS.some((c) => ent.caps.includes(c));
}

function getActiveCoAttendingCompanions(draft: Draft, actorId: EntityId): EntityId[] {
  const companions = new Set<EntityId>();
  const records = draft.entries<AttendanceRecord>(`attendance:actor:${actorId}`);
  for (const rec of records) {
    if (rec.stage !== 'co_attending') continue;
    if (rec.proposer === actorId) companions.add(rec.invitee);
    if (rec.invitee === actorId) companions.add(rec.proposer);
  }
  return [...companions];
}

function emitSurfaceTracesOnVisit(
  draft: Draft,
  placeId: EntityId,
  visitor: EntityState
): void {
  const place = draft.entity(placeId);
  if (!place) return;
  const emitters: TraceEmitterSpec[] = [];
  if (Array.isArray(place.meta?.traceEmitters)) {
    emitters.push(...(place.meta.traceEmitters as TraceEmitterSpec[]));
  }
  for (const rel of draft.links('at', null, placeId)) {
    const ent = draft.entity(rel.from);
    if (ent && ent.lifecycle === 'active' && Array.isArray(ent.meta?.traceEmitters)) {
      emitters.push(...(ent.meta.traceEmitters as TraceEmitterSpec[]));
    }
  }
  if (emitters.length === 0) return;

  const ambient = getAmbientField(draft, draft.at);
  const placeWater = typeof place.v.water === 'number' ? place.v.water : 0;

  for (const emitter of emitters) {
    const minWater = emitter.minWater ?? (emitter.requiresWetWeather ? 1 : 0);
    const wetEnough =
      !emitter.requiresWetWeather ||
      ambient.weather === 'rain' ||
      placeWater >= Math.max(1, minWater);
    if (!wetEnough) continue;

    const traceId = `trace_${placeId}_${emitter.traceKind}_${visitor.id}`;
    const existing = draft.entity(traceId);
    if (existing && existing.lifecycle === 'active') {
      draft.alter(traceId, {
        fresh: true,
        actorId: visitor.id,
        lastVisitedAt: draft.at,
      });
    } else if (!existing) {
      const created = draft.spawnEntity({
        id: traceId,
        label: emitter.label,
        kind: emitter.traceKind,
        caps: ['material'],
        v: {
          fresh: true,
          actorId: visitor.id,
          createdAt: draft.at,
          lastVisitedAt: draft.at,
        },
        tags: ['surface_trace', emitter.traceKind],
        meta: {
          aspect: emitter.aspect ?? 'trail_trace',
          topic: emitter.topic ?? 'surface_trace',
        },
      });
      draft.link('at', created.id, placeId);
    }

    // Only physically present observers at `placeId` may notice the trace; distant actors never see it!
    broadcastCoPresentObservation(
      draft,
      placeId,
      visitor.id,
      traceId,
      emitter.topic ?? 'surface_trace',
      {
        traceKind: emitter.traceKind,
        label: emitter.label,
        actorId: visitor.id,
        placeId,
      },
      { aspect: emitter.aspect ?? 'trail_trace', salience: 2 }
    );
  }
}

function detachPhysicalPlacement(draft: Draft, itemId: EntityId): void {
  draft.unlink('held', itemId, null);
  draft.unlink('on', itemId, null);
  draft.unlink('inside', itemId, null);
  draft.unlink('at', itemId, null);
  draft.unlink('fixed', itemId, null);
}

function passesAttentionFilter(
  observer: EntityState,
  aspect: string | undefined,
  salience: number
): boolean {
  const att = observer.attention;
  if (!att) return true;
  if (att.distracted && salience < 2) return false;
  if (aspect && att.blindspots?.includes(aspect) && salience < 3) return false;
  return true;
}

function broadcastCoPresentObservation(
  draft: Draft,
  placeId: EntityId | null,
  actorId: EntityId,
  subjectId: EntityId,
  topic: string,
  detail: Record<string, unknown>,
  options: { aspect?: string; salience?: number } = {}
): void {
  if (!placeId) return;
  const baseSalience = options.salience ?? 1;
  for (const person of draft.byCap('person')) {
    if (person.lifecycle !== 'active' || person.id === actorId) continue;
    if (typeof person.v.enrouteTo === 'string' && person.v.enrouteTo.length > 0) continue;
    if (location(draft, person.id) !== placeId) continue;
    if (subjectId !== placeId && !visible(draft, person.id, subjectId)) continue;

    const matchesInterest =
      options.aspect !== undefined &&
      Boolean(person.attention?.interests.includes(options.aspect));
    const effectiveSalience = matchesInterest ? baseSalience + 1 : baseSalience;

    if (!passesAttentionFilter(person, options.aspect, effectiveSalience)) continue;

    draft.notice({
      who: person.id,
      placeId,
      mode: 'seen',
      topic,
      subject: subjectId,
      ...(options.aspect ? { aspect: options.aspect } : {}),
      detail,
      salience: effectiveSalience,
    });
  }
}

export function settleEnrouteArrival(
  draft: Draft,
  task: ScheduledTask
): { actorId: EntityId; fromPlaceId: EntityId | null; toPlaceId: EntityId } | null {
  const actorId = task.subject;
  draft.unschedule(task.key);

  const actor = draft.entity(actorId);
  if (!actor || actor.lifecycle === 'retired') return null;

  const toPlaceId =
    (typeof task.params?.toPlaceId === 'string' ? task.params.toPlaceId : null) ??
    (typeof actor.v.enrouteTo === 'string' ? actor.v.enrouteTo : null);
  if (!toPlaceId) return null;

  const dest = draft.entity(toPlaceId);
  if (!dest || !capable(dest, 'place')) {
    draft.alter(actorId, { enrouteTo: null, enrouteFrom: null, enrouteArrivalAt: null });
    return null;
  }

  const fromPlaceId = location(draft, actorId);
  draft.unlink('at', actorId, null);
  draft.link('at', actorId, toPlaceId);
  draft.alter(actorId, {
    enrouteTo: null,
    enrouteFrom: null,
    enrouteArrivalAt: null,
  });

  if (capable(actor, 'person')) {
    const visibleAtDest = draft
      .links('at', null, toPlaceId)
      .map((r) => draft.entity(r.from))
      .filter(
        (e): e is EntityState =>
          Boolean(e && e.id !== actorId && e.lifecycle === 'active' && visible(draft, actorId, e.id))
      );

    draft.notice({
      who: actorId,
      placeId: toPlaceId,
      mode: 'self',
      topic: 'arrive',
      subject: toPlaceId,
      detail: {
        fromPlaceId,
        toPlaceId,
        presentEntityIds: visibleAtDest.map((e) => e.id),
      },
      salience: 2,
    });

    const arrAmbient = getAmbientField(draft, draft.at);
    for (const ent of visibleAtDest) {
      if (capable(ent, 'person')) {
        syncLivingAppellation(draft, actorId, ent.id, {
          tier: 'R0',
          eventBasis: 'arrival_sight',
          placeId: toPlaceId,
          weather: arrAmbient.weather,
        });
        syncLivingAppellation(draft, ent.id, actorId, {
          tier: 'R0',
          eventBasis: 'arrival_sight',
          placeId: toPlaceId,
          weather: arrAmbient.weather,
        });
      }
      const metaAspect =
        typeof ent.meta?.aspect === 'string' ? ent.meta.aspect : undefined;
      const aspect =
        metaAspect ??
        (ent.caps.includes('flora')
          ? 'flora'
          : ent.caps.includes('dispersible')
            ? 'water_surface'
            : undefined);
      const baseSalience =
        ent.caps.includes('dispersible') ||
        ent.caps.includes('flora') ||
        ent.tags?.includes('surface_trace')
          ? 2
          : 1;
      if (passesAttentionFilter(actor, aspect, baseSalience)) {
        draft.notice({
          who: actorId,
          placeId: toPlaceId,
          mode: 'seen',
          topic: 'scene_presence',
          subject: ent.id,
          ...(aspect ? { aspect } : {}),
          detail: { label: ent.label, kind: ent.kind, v: copy(ent.v) },
          salience: baseSalience,
        });
      }
    }
  }

  emitSurfaceTracesOnVisit(draft, toPlaceId, actor);

  broadcastCoPresentObservation(
    draft,
    toPlaceId,
    actorId,
    actorId,
    'arrival',
    { actorId, fromPlaceId, toPlaceId },
    { salience: 2 }
  );

  return { actorId, fromPlaceId, toPlaceId };
}

export function settleDuePromise(
  draft: Draft,
  task: ScheduledTask
): PromiseRecord | null {
  const promiseId = task.subject;
  draft.unschedule(task.key);

  const prom = draft.read<PromiseRecord>(`prom:${promiseId}`);
  if (!prom) return null;
  if (
    prom.stage === 'fulfilled' ||
    prom.stage === 'cancelled' ||
    prom.stage === 'missed' ||
    prom.stage === 'due'
  ) {
    return null;
  }

  const updated: PromiseRecord = {
    ...prom,
    stage: 'due',
    updatedAt: draft.at,
    history: [
      ...prom.history,
      {
        at: draft.at,
        stage: 'due',
        by: 'clock',
      },
    ],
  };
  draft.write(`prom:${promiseId}`, updated);

  for (const who of [prom.proposer, prom.counterparty]) {
    const ent = draft.entity(who);
    if (ent && ent.lifecycle === 'active') {
      draft.notice({
        who,
        ...(prom.placeId ? { placeId: prom.placeId } : {}),
        mode: 'self',
        topic: 'promise_due',
        subject: prom.id,
        detail: { content: prom.content, dueAt: prom.dueAt },
        salience: 3,
      });
    }
  }

  return updated;
}

function asEntityId(val: unknown): EntityId | null {
  return isValidEntityId(val) ? val : null;
}

export function executeAction(
  draft: Draft,
  actorId: EntityId,
  op: string,
  args: Record<string, unknown> = {},
  _context: ActionExecutionContext = {}
): ActionOutcome {
  if (!isValidEntityId(actorId)) {
    return rejected('invalid-actor', `Invalid actorId: ${String(actorId)}`);
  }
  const actor = draft.entity(actorId);
  if (!actor) {
    return blocked('missing-actor', `Actor ${actorId} does not exist`);
  }
  if (!canAcceptExternalAction(actor)) {
    return blocked('actor-inactive', `Actor ${actorId} is ${actor.lifecycle}`);
  }

  const isEnroute = typeof actor.v.enrouteTo === 'string' && actor.v.enrouteTo.length > 0;
  if (isEnroute && op !== 'wait') {
    return blocked('actor-enroute', `${actorId} is currently travelling to ${actor.v.enrouteTo}`);
  }

  const actorPlace = location(draft, actorId);

  switch (op) {
    case 'wait': {
      return ok('waited', { actorId, at: draft.at });
    }

    case 'move':
    case 'detour': {
      const toPlaceId = asEntityId(args.toPlaceId ?? args.to ?? args.placeId);
      if (!toPlaceId) return rejected('shape', 'move requires toPlaceId');
      if (!actorPlace) return blocked('no-origin-place');
      if (actorPlace === toPlaceId) return blocked('already-at-place');

      const dest = draft.entity(toPlaceId);
      if (!dest || !capable(dest, 'place')) {
        return blocked('invalid-destination', `${toPlaceId} is not an active place`);
      }

      const avoidPlaceId = op === 'detour' ? asEntityId(args.avoidPlaceId) : null;
      const requestedRouteId = typeof args.routeId === 'string' ? args.routeId : null;

      let candidates = draft
        .entries<RouteSpec>(`routes:${actorPlace}`)
        .filter((r) => r.to === toPlaceId && !r.blocked);

      if (requestedRouteId) {
        candidates = candidates.filter((r) => r.id === requestedRouteId);
      }

      let travelTicks: number;
      let chosenRouteId: string;

      if (candidates.length > 0) {
        candidates.sort((a, b) => a.travelTicks - b.travelTicks || a.id.localeCompare(b.id));
        chosenRouteId = candidates[0].id;
        const extraDetour =
          op === 'detour'
            ? Math.max(1, typeof args.extraTicks === 'number' ? Math.round(args.extraTicks) : 2)
            : 0;
        travelTicks = Math.max(1, Math.round(candidates[0].travelTicks) + extraDetour);
      } else if (op === 'detour') {
        // Two-hop detour path bypassing `avoidPlaceId`
        const firstHops = draft
          .entries<RouteSpec>(`routes:${actorPlace}`)
          .filter((r) => !r.blocked && r.to !== avoidPlaceId);
        let bestTwoHop: { via: EntityId; ticks: number; id: string } | null = null;
        for (const r1 of firstHops) {
          const secondHops = draft
            .entries<RouteSpec>(`routes:${r1.to}`)
            .filter((r2) => !r2.blocked && r2.to === toPlaceId);
          for (const r2 of secondHops) {
            const total = Math.max(1, Math.round(r1.travelTicks + r2.travelTicks));
            if (!bestTwoHop || total < bestTwoHop.ticks) {
              bestTwoHop = { via: r1.to, ticks: total, id: `${r1.id}+${r2.id}` };
            }
          }
        }
        if (!bestTwoHop) {
          return blocked('no-detour-route', `No detour route from ${actorPlace} to ${toPlaceId}`);
        }
        travelTicks = bestTwoHop.ticks;
        chosenRouteId = bestTwoHop.id;
      } else {
        return blocked('no-route', `No active route from ${actorPlace} to ${toPlaceId}`);
      }

      const arrivalAt = draft.at + travelTicks;
      const companions = getActiveCoAttendingCompanions(draft, actorId).filter((compId) => {
        const comp = draft.entity(compId);
        return Boolean(
          comp &&
            canAcceptExternalAction(comp) &&
            location(draft, compId) === actorPlace &&
            !(typeof comp.v.enrouteTo === 'string' && comp.v.enrouteTo.length > 0)
        );
      });

      const startTravelFor = (travelerId: EntityId) => {
        draft.alter(travelerId, {
          enrouteFrom: actorPlace,
          enrouteTo: toPlaceId,
          enrouteArrivalAt: arrivalAt,
          ...(avoidPlaceId ? { lastDetourAvoided: avoidPlaceId } : {}),
        });

        draft.schedule(`p:enroute:${travelerId}`, arrivalAt, [`e:${travelerId}`], {
          kind: 'enroute_arrival',
          subject: travelerId,
          params: {
            fromPlaceId: actorPlace,
            toPlaceId,
            routeId: chosenRouteId,
            detour: op === 'detour',
            ...(avoidPlaceId ? { avoidPlaceId } : {}),
          },
        });
      };

      startTravelFor(actorId);
      for (const compId of companions) {
        startTravelFor(compId);
      }

      broadcastCoPresentObservation(
        draft,
        actorPlace,
        actorId,
        actorId,
        'depart',
        { actorId, fromPlaceId: actorPlace, toPlaceId, arrivalAt, companions },
        { salience: 1 }
      );

      return ok(op === 'detour' ? 'detour-started' : 'enroute', {
        actorId,
        fromPlaceId: actorPlace,
        toPlaceId,
        routeId: chosenRouteId,
        travelTicks,
        arrivalAt,
        ...(companions.length > 0 ? { companions } : {}),
      });
    }

    case 'inspect': {
      const targetId = asEntityId(args.targetId ?? args.itemId);
      if (!targetId) return rejected('shape', 'inspect requires targetId');
      const target = draft.entity(targetId);
      if (!target || !capable(target)) return blocked('missing-target');
      if (!visible(draft, actorId, targetId)) return blocked('not-visible');

      const obs = draft.notice({
        who: actorId,
        ...(actorPlace ? { placeId: actorPlace } : {}),
        mode: 'seen',
        topic: 'inspect',
        subject: targetId,
        detail: { label: target.label, kind: target.kind, v: copy(target.v) },
        salience: 2,
      });

      const expansions = evaluateNaturalExpansions(
        draft,
        getAmbientField(draft, draft.at),
        { inspectedTargetId: targetId }
      );

      return ok('inspected', {
        targetId,
        observationId: obs.id,
        v: publicTraits(target.v),
        expandedIds: expansions.flatMap((e) => e.spawnedIds),
      });
    }

    case 'observe': {
      const targetId = asEntityId(args.targetId ?? args.subjectId);
      if (!targetId) return rejected('shape', 'observe requires targetId');
      const target = draft.entity(targetId);
      if (!target || !capable(target)) return blocked('missing-target');
      if (!visible(draft, actorId, targetId)) return blocked('not-visible');

      const aspect = typeof args.aspect === 'string' ? args.aspect : undefined;
      const topic = typeof args.topic === 'string' ? args.topic : 'phenomenon';

      const obs = draft.notice({
        who: actorId,
        ...(actorPlace ? { placeId: actorPlace } : {}),
        mode: 'seen',
        topic,
        subject: targetId,
        ...(aspect ? { aspect } : {}),
        detail: { label: target.label, kind: target.kind, v: copy(target.v) },
        salience: 3,
      });

      return ok('observed', {
        targetId,
        observationId: obs.id,
        ref: obs.ref,
      });
    }

    case 'take': {
      const itemId = asEntityId(args.itemId ?? args.targetId);
      if (!itemId) return rejected('shape', 'take requires itemId');
      const item = draft.entity(itemId);
      if (!capable(item, 'portable')) return blocked('not-portable');
      if (!visible(draft, actorId, itemId)) return blocked('not-visible');

      const currentHolder = holderOf(draft, itemId);
      if (currentHolder && currentHolder !== actorId) {
        return blocked('held-by-other');
      }
      if (!permitted(draft, actorId, itemId)) {
        return blocked('not-permitted');
      }
      if (draft.links('on', null, itemId).length > 0) {
        return blocked('supporting-children', `${itemId} currently supports other objects`);
      }

      detachPhysicalPlacement(draft, itemId);
      draft.link('held', itemId, actorId);
      validateSupports(draft);

      draft.notice({
        who: actorId,
        ...(actorPlace ? { placeId: actorPlace } : {}),
        mode: 'self',
        topic: 'take',
        subject: itemId,
        salience: 1,
      });
      broadcastCoPresentObservation(draft, actorPlace, actorId, itemId, 'take', {
        actorId,
        itemId,
      });

      return ok('taken', { itemId, holder: actorId });
    }

    case 'place': {
      const itemId = asEntityId(args.itemId ?? args.targetId);
      if (!itemId) return rejected('shape', 'place requires itemId');
      const item = draft.entity(itemId);
      if (!capable(item, 'portable')) return blocked('not-portable');

      const currentHolder = holderOf(draft, itemId);
      if (currentHolder !== actorId) {
        if (currentHolder !== null) return blocked('held-by-other');
        if (!visible(draft, actorId, itemId) || !permitted(draft, actorId, itemId)) {
          return blocked('not-permitted');
        }
      }

      const rawBases = Array.isArray(args.baseIds)
        ? args.baseIds
        : args.baseId !== undefined
          ? [args.baseId]
          : [];
      const baseIds: EntityId[] = [];
      for (const raw of rawBases) {
        const bId = asEntityId(raw);
        if (!bId) return rejected('shape', `Invalid baseId: ${String(raw)}`);
        if (!baseIds.includes(bId)) baseIds.push(bId);
      }

      if (baseIds.length === 0) {
        if (args.atPlace === true && actorPlace) {
          detachPhysicalPlacement(draft, itemId);
          draft.link('at', itemId, actorPlace);
          validateSupports(draft);
          return ok('placed-at-ground', { itemId, placeId: actorPlace });
        }
        return rejected('shape', 'place requires baseId or baseIds');
      }

      for (const bId of baseIds) {
        const bEnt = draft.entity(bId);
        if (!bEnt || !capable(bEnt, 'surface')) return blocked('no-seat', `${bId} is not a surface`);
        if (!visible(draft, actorId, bId)) return blocked('not-visible', `${bId} is not visible`);
      }

      // Check stability without leaving dirty partial links on failure
      const existingOnBases = draft.links('on', itemId, null);
      if (existingOnBases.length > 0) {
        draft.unlink('on', itemId, null);
      }
      const status = checkPlace(draft, itemId, baseIds);
      if (status !== 'stable') {
        for (const rel of existingOnBases) {
          draft.link('on', rel.from, rel.to, rel.meta);
        }
        return blocked(status, `Cannot place ${itemId}: ${status}`);
      }

      detachPhysicalPlacement(draft, itemId);
      for (const bId of baseIds) {
        draft.link('on', itemId, bId);
      }
      validateSupports(draft);

      draft.notice({
        who: actorId,
        ...(actorPlace ? { placeId: actorPlace } : {}),
        mode: 'self',
        topic: 'place',
        subject: itemId,
        detail: { baseIds },
        salience: 1,
      });
      broadcastCoPresentObservation(draft, actorPlace, actorId, itemId, 'place', {
        actorId,
        itemId,
        baseIds,
      });

      return ok('placed', { itemId, baseIds });
    }

    case 'open':
    case 'close': {
      const targetId = asEntityId(args.targetId ?? args.containerId);
      if (!targetId) return rejected('shape', `${op} requires targetId`);
      const target = draft.entity(targetId);
      if (!capable(target, 'closable')) return blocked('not-closable');

      const holder = holderOf(draft, targetId);
      if (holder && holder !== actorId && !permitted(draft, actorId, targetId)) {
        return blocked('not-permitted');
      }
      if (holder !== actorId && !visible(draft, actorId, targetId)) {
        return blocked('not-visible');
      }
      if (!permitted(draft, actorId, targetId)) {
        return blocked('not-permitted');
      }

      const wantOpen = op === 'open';
      draft.alter(targetId, { opened: wantOpen });

      draft.notice({
        who: actorId,
        ...(actorPlace ? { placeId: actorPlace } : {}),
        mode: 'self',
        topic: op,
        subject: targetId,
        salience: 1,
      });
      broadcastCoPresentObservation(draft, actorPlace, actorId, targetId, op, {
        actorId,
        targetId,
      });

      return ok(wantOpen ? 'opened' : 'closed', { targetId, opened: wantOpen });
    }

    case 'putInside': {
      const itemId = asEntityId(args.itemId);
      const containerId = asEntityId(args.containerId ?? args.targetId);
      if (!itemId || !containerId) return rejected('shape', 'putInside requires itemId and containerId');
      if (itemId === containerId) return blocked('cycle');

      const item = draft.entity(itemId);
      const container = draft.entity(containerId);
      if (!capable(item, 'portable')) return blocked('not-portable');
      if (!isContainerEntity(container)) return blocked('not-container');

      if (capable(container, 'closable') && container.v.opened !== true) {
        return blocked('container-closed');
      }

      const itemHolder = holderOf(draft, itemId);
      if (itemHolder && itemHolder !== actorId) return blocked('held-by-other');
      if (itemHolder !== actorId && (!visible(draft, actorId, itemId) || !permitted(draft, actorId, itemId))) {
        return blocked('not-permitted');
      }

      const containerHolder = holderOf(draft, containerId);
      if (containerHolder && containerHolder !== actorId && !permitted(draft, actorId, containerId)) {
        return blocked('not-permitted');
      }
      if (containerHolder !== actorId && !visible(draft, actorId, containerId)) {
        return blocked('not-visible');
      }
      if (!permitted(draft, actorId, containerId)) {
        return blocked('not-permitted');
      }
      if (!ancestry(draft, containerId, (_k, anc) => anc !== itemId)) {
        return blocked('cycle');
      }

      if (typeof container.limits.capacity === 'number') {
        const insideCount = draft.links('inside', null, containerId).length;
        if (insideCount + 1 > container.limits.capacity) {
          return blocked('no-space');
        }
      }
      if (typeof container.limits.load === 'number') {
        const curWeight = weight(draft, containerId) ?? 0;
        const itemMass = mass(draft, itemId) ?? 0;
        if (curWeight + itemMass > container.limits.load) {
          return blocked('overload');
        }
      }

      detachPhysicalPlacement(draft, itemId);
      draft.link('inside', itemId, containerId);
      validateSupports(draft);

      draft.notice({
        who: actorId,
        ...(actorPlace ? { placeId: actorPlace } : {}),
        mode: 'self',
        topic: 'putInside',
        subject: itemId,
        detail: { containerId },
        salience: 1,
      });

      return ok('put-inside', { itemId, containerId });
    }

    case 'collectSample': {
      const sourceId = asEntityId(args.sourceId ?? args.targetId);
      if (!sourceId) return rejected('shape', 'collectSample requires sourceId');
      const source = draft.entity(sourceId);
      if (!source || !capable(source)) return blocked('missing-source');
      if (source.v.dispersed === true) return blocked('source-dispersed');
      if (!visible(draft, actorId, sourceId)) return blocked('not-visible');

      const metaStockField =
        typeof source.meta?.sampleQuantity === 'string' ? source.meta.sampleQuantity : undefined;
      const inferredStockField =
        metaStockField ??
        (['petals', 'units', 'fruits', 'leaves', 'samples'].find(
          (k) => typeof source.v[k] === 'number' && (source.v[k] as number) >= 1
        ) ??
          'units');
      const stockField = typeof args.quantity === 'string' ? args.quantity : inferredStockField;
      const stockVal = source.v[stockField];
      if (typeof stockVal !== 'number' || stockVal < 1) {
        return blocked('insufficient-stock', `${sourceId} has no remaining ${stockField}`);
      }

      let destContainer: EntityState | null = null;
      if (args.containerId !== undefined) {
        const cId = asEntityId(args.containerId);
        if (!cId) return rejected('shape', 'Invalid containerId');
        const cEnt = draft.entity(cId);
        if (!isContainerEntity(cEnt)) return blocked('not-container');
        if (capable(cEnt, 'closable') && cEnt.v.opened !== true) {
          return blocked('container-closed');
        }
        const cHolder = holderOf(draft, cId);
        if (cHolder !== actorId && (!visible(draft, actorId, cId) || !permitted(draft, actorId, cId))) {
          return blocked('invalid-container');
        }
        destContainer = cEnt;
      } else {
        // Automatically prefer a pouch/catcher/open container held by actor
        for (const rel of draft.links('held', null, actorId)) {
          const heldEnt = draft.entity(rel.from);
          if (!heldEnt || heldEnt.lifecycle !== 'active') continue;
          if (
            capable(heldEnt, 'pouch') ||
            capable(heldEnt, 'catcher') ||
            (capable(heldEnt, 'closable') && heldEnt.v.opened === true)
          ) {
            destContainer = heldEnt;
            break;
          }
        }
      }

      const remainingStock = stockVal - 1;
      draft.alter(sourceId, { [stockField]: remainingStock });

      const sampleKind =
        typeof args.sampleKind === 'string'
          ? args.sampleKind
          : typeof source.meta?.sampleKind === 'string'
            ? source.meta.sampleKind
            : stockField === 'petals'
              ? 'petal'
              : 'sample';
      const sampleLabel =
        typeof args.sampleLabel === 'string'
          ? args.sampleLabel
          : typeof source.meta?.sampleLabel === 'string'
            ? source.meta.sampleLabel
            : `${source.label}样本`;
      const isOrganicSample =
        capable(source, 'organic') ||
        capable(source, 'flora') ||
        typeof source.v.water === 'number' ||
        stockField === 'petals';

      const sample = draft.spawnEntity({
        prefix: sampleKind,
        label: sampleLabel,
        kind: sampleKind,
        caps: isOrganicSample ? ['portable', 'material', 'organic'] : ['portable', 'material'],
        v: {
          ...(isOrganicSample ? { water: 2, state: 'fresh' } : {}),
          mass: 0,
          area: 1,
          originId: sourceId,
        },
        limits: {
          ...(isOrganicSample ? { water: 2 } : {}),
        },
      });

      if (destContainer) {
        draft.link('inside', sample.id, destContainer.id);
      } else {
        draft.link('held', sample.id, actorId);
      }

      // Attach declarative organic drying process (no hardcoded petal specialization)
      if (isOrganicSample) {
        let dryingSpec = draft.read<ProcessSpec>(`proc:${GENERIC_ORGANIC_DRYING_SPEC_ID}`);
        if (!dryingSpec) {
          dryingSpec = {
            id: GENERIC_ORGANIC_DRYING_SPEC_ID,
            kind: 'equilibrate',
            quantity: 'water',
            targetValue: 0,
            ratePerStep: 1,
            intervalTicks: TICKS_PER_DAY,
            conservationSource: 'ambient_evaporation',
            transitionOnZero: { state: 'dried' },
          };
          registerProcess(draft, dryingSpec, [sample.id]);
        } else {
          scheduleProcessForEntity(draft, dryingSpec, sample.id);
        }
      }
      attachProcessesForEntity(draft, sample.id);

      validateSupports(draft);

      const sampleAspect =
        typeof source.meta?.aspect === 'string'
          ? source.meta.aspect
          : capable(source, 'flora')
            ? 'flora'
            : 'sample';

      draft.notice({
        who: actorId,
        ...(actorPlace ? { placeId: actorPlace } : {}),
        mode: 'self',
        topic: 'collectSample',
        subject: sample.id,
        aspect: sampleAspect,
        detail: {
          sourceId,
          sampleId: sample.id,
          containerId: destContainer?.id ?? null,
        },
        salience: 2,
      });

      broadcastCoPresentObservation(
        draft,
        actorPlace,
        actorId,
        sourceId,
        'collectSample',
        { actorId, sourceId },
        { aspect: sampleAspect, salience: 2 }
      );

      return ok('sample-collected', {
        sampleId: sample.id,
        sourceId,
        containerId: destContainer?.id ?? null,
        remainingStock,
      });
    }

    case 'disperse': {
      const targetId = asEntityId(args.targetId);
      if (!targetId) return rejected('shape', 'disperse requires targetId');
      const target = draft.entity(targetId);
      if (!target || !capable(target)) return blocked('missing-target');

      const targetPlace = location(draft, targetId);
      if (actorPlace && targetPlace && actorPlace !== targetPlace) {
        return blocked('not-co-located');
      }

      const isDispersible =
        capable(target, 'dispersible') ||
        target.v.dispersible === true ||
        Boolean(target.tags?.includes('dispersible')) ||
        typeof target.v.petals === 'number' ||
        typeof target.v.units === 'number';
      if (!isDispersible) {
        return blocked('not-dispersible', `${targetId} cannot be dispersed`);
      }

      const patchV: Record<string, ScalarValue> = { dispersed: true };
      const stockKeys = ['petals', 'units', 'density', 'leaves', 'samples'];
      if (typeof target.meta?.stockField === 'string') {
        stockKeys.push(target.meta.stockField);
      }
      for (const k of stockKeys) {
        if (Object.hasOwn(target.v, k)) patchV[k] = 0;
      }
      draft.alter(targetId, patchV);

      const disperseAspect =
        typeof target.meta?.aspect === 'string'
          ? target.meta.aspect
          : 'environment';

      broadcastCoPresentObservation(
        draft,
        targetPlace ?? actorPlace,
        actorId,
        targetId,
        'disperse',
        { actorId, targetId, dispersed: true },
        { aspect: disperseAspect, salience: 3 }
      );

      draft.retireEntity(targetId, 'retired', 'dispersed');

      draft.notice({
        who: actorId,
        ...(actorPlace ? { placeId: actorPlace } : {}),
        mode: 'self',
        topic: 'disperse',
        subject: targetId,
        salience: 2,
      });

      return ok('dispersed', { targetId });
    }

    case 'wrapProtect': {
      const targetId = asEntityId(args.targetId);
      if (!targetId) return rejected('shape', 'wrapProtect requires targetId');
      const target = draft.entity(targetId);
      if (!target || !capable(target)) return blocked('missing-target');

      const shieldField =
        typeof args.shieldField === 'string'
          ? args.shieldField
          : typeof target.meta?.shieldField === 'string'
            ? target.meta.shieldField
            : Object.hasOwn(target.v, 'frost_shield') || capable(target, 'flora')
              ? 'frost_shield'
              : Object.hasOwn(target.v, 'weather_shield')
                ? 'weather_shield'
                : capable(target, 'protectable')
                  ? 'weather_shield'
                  : null;
      if (!shieldField) {
        return blocked('not-protectable', `${targetId} does not support protective wrapping`);
      }
      if (!visible(draft, actorId, targetId)) return blocked('not-visible');

      if (args.materialId !== undefined) {
        const matId = asEntityId(args.materialId);
        if (!matId) return rejected('shape', 'Invalid materialId');
        const mat = draft.entity(matId);
        if (!mat || !capable(mat, 'portable')) return blocked('invalid-material');
        if (holderOf(draft, matId) !== actorId && !visible(draft, actorId, matId)) {
          return blocked('material-not-accessible');
        }
        detachPhysicalPlacement(draft, matId);
        draft.link('fixed', matId, targetId);
      }

      const maxShield = target.limits[shieldField] ?? 3;
      const requested = typeof args.shieldLevel === 'number' ? args.shieldLevel : 1;
      const shieldValue = Math.max(1, Math.min(maxShield, Math.round(requested)));

      draft.alter(targetId, { [shieldField]: shieldValue });

      for (const omen of listActiveOmens(draft, targetId)) {
        resolveOmen(draft, omen.id, 'averted');
      }

      validateSupports(draft);

      const protectAspect =
        typeof target.meta?.aspect === 'string'
          ? target.meta.aspect
          : capable(target, 'flora')
            ? 'flora'
            : 'protection';

      draft.notice({
        who: actorId,
        ...(actorPlace ? { placeId: actorPlace } : {}),
        mode: 'self',
        topic: 'wrapProtect',
        subject: targetId,
        aspect: protectAspect,
        detail: { shieldField, [shieldField]: shieldValue },
        salience: 2,
      });
      broadcastCoPresentObservation(
        draft,
        actorPlace,
        actorId,
        targetId,
        'wrapProtect',
        { actorId, targetId, shieldField, [shieldField]: shieldValue },
        { aspect: protectAspect, salience: 2 }
      );

      return ok('wrapped-protected', { targetId, shieldField, [shieldField]: shieldValue });
    }

    case 'repair': {
      const targetId = asEntityId(args.targetId);
      if (!targetId) return rejected('shape', 'repair requires targetId');
      const target = draft.entity(targetId);
      if (!target || !capable(target)) return blocked('missing-target');
      if (!visible(draft, actorId, targetId)) return blocked('not-visible');

      const field =
        typeof args.field === 'string'
          ? args.field
          : Object.hasOwn(target.v, 'integrity')
            ? 'integrity'
            : Object.hasOwn(target.v, 'viability')
              ? 'viability'
              : null;
      const delta = typeof args.amount === 'number' ? args.amount : 20;

      const patch: Record<string, ScalarValue> = {};
      if (Object.hasOwn(target.v, 'damaged')) patch.damaged = false;
      if (Object.hasOwn(target.v, 'broken')) patch.broken = false;
      if (field && typeof target.v[field] === 'number') {
        const lim = target.limits[field] ?? 100;
        patch[field] = Math.min(lim, (target.v[field] as number) + delta);
      }

      draft.alter(targetId, patch);
      return ok('repaired', { targetId, patch });
    }

    case 'borrow': {
      const itemId = asEntityId(args.itemId ?? args.targetId);
      if (!itemId) return rejected('shape', 'borrow requires itemId');
      const item = draft.entity(itemId);
      if (!capable(item, 'portable')) return blocked('not-portable');

      const lenderId =
        asEntityId(args.lenderId ?? args.ownerId ?? args.fromId) ??
        draft.first('owner', itemId) ??
        holderOf(draft, itemId);
      if (!lenderId || lenderId === actorId) return blocked('no-lender');

      const lender = draft.entity(lenderId);
      if (!canAcceptExternalAction(lender)) {
        return blocked('lender-unavailable', `${lenderId} cannot process borrow requests`);
      }

      if (actorPlace && location(draft, lenderId) !== actorPlace) {
        return blocked('not-co-located');
      }
      if (draft.links('loan', itemId, null).length > 0) {
        return blocked('already-on-loan');
      }

      const reqId = `loanreq:${itemId}:${actorId}`;
      const req: LoanRequestRecord = {
        id: reqId,
        itemId,
        borrowerId: actorId,
        lenderId,
        requestedAt: draft.at,
        status: 'pending',
      };
      draft.write(reqId, req);

      draft.notice({
        who: lenderId,
        ...(actorPlace ? { placeId: actorPlace } : {}),
        mode: 'heard',
        topic: 'borrow_request',
        subject: itemId,
        viaActor: actorId,
        detail: { borrowerId: actorId, itemId },
        salience: 2,
      });

      return ok('borrow-requested', {
        requestId: reqId,
        itemId,
        borrowerId: actorId,
        lenderId,
      });
    }

    case 'answerBorrow': {
      const itemId = asEntityId(args.itemId ?? args.targetId);
      const borrowerId = asEntityId(args.borrowerId ?? args.toActorId);
      const explicitReqId = typeof args.requestId === 'string' ? args.requestId : null;
      const reqId = explicitReqId ?? (itemId && borrowerId ? `loanreq:${itemId}:${borrowerId}` : null);
      if (!reqId) return rejected('shape', 'answerBorrow requires requestId or (itemId, borrowerId)');

      const req = draft.read<LoanRequestRecord>(reqId);
      if (!req || req.status !== 'pending') return blocked('missing-loan-request');
      if (req.lenderId !== actorId) return blocked('not-lender');

      let accept: boolean;
      if (typeof args.decision === 'string') {
        const d = args.decision.trim().toLowerCase();
        if (d === 'approve' || d === 'accept' || d === 'approved' || d === 'accepted') {
          accept = true;
        } else if (
          d === 'decline' ||
          d === 'reject' ||
          d === 'deny' ||
          d === 'declined' ||
          d === 'rejected'
        ) {
          accept = false;
        } else {
          return rejected('shape', `Invalid answerBorrow decision: ${args.decision}`);
        }
      } else if (typeof args.accept === 'boolean') {
        accept = args.accept;
      } else {
        return rejected(
          'shape',
          'answerBorrow requires explicit decision ("approve"|"decline") or boolean accept'
        );
      }

      if (!accept) {
        draft.write(reqId, { ...req, status: 'declined' });
        return ok('borrow-declined', {
          requestId: reqId,
          itemId: req.itemId,
          borrowerId: req.borrowerId,
        });
      }

      const item = draft.entity(req.itemId);
      const borrower = draft.entity(req.borrowerId);
      if (!capable(item, 'portable') || !canAcceptExternalAction(borrower)) {
        return blocked('invalid-loan-parties');
      }
      if (actorPlace && location(draft, req.borrowerId) !== actorPlace) {
        return blocked('not-co-located');
      }

      if (!draft.first('owner', req.itemId)) {
        draft.link('owner', req.itemId, actorId);
      }
      draft.link('permit', req.itemId, req.borrowerId, { loan: true, lenderId: actorId });
      draft.link('loan', req.itemId, actorId, {
        borrowerId: req.borrowerId,
        lenderId: actorId,
        lentAt: draft.at,
      });

      if (draft.links('on', null, req.itemId).length === 0) {
        detachPhysicalPlacement(draft, req.itemId);
        draft.link('held', req.itemId, req.borrowerId);
      }
      validateSupports(draft);

      const seq = draft.allocatePromiseSeq();
      const promiseId = `loan_${req.itemId}_${seq}`;
      const dueAt =
        typeof args.dueAt === 'number' && args.dueAt > draft.at ? Math.round(args.dueAt) : null;
      const loanPromise: PromiseRecord = {
        id: promiseId,
        proposer: req.borrowerId,
        counterparty: actorId,
        content: `return:${req.itemId}`,
        ...(actorPlace ? { placeId: actorPlace } : {}),
        createdAt: draft.at,
        dueAt,
        stage: 'agreed',
        updatedAt: draft.at,
        sourceRef: draft.id,
        history: [
          {
            at: draft.at,
            stage: 'agreed',
            by: actorId,
            note: `Lent ${req.itemId} to ${req.borrowerId}`,
            newDueAt: dueAt,
            ...(actorPlace ? { newPlaceId: actorPlace } : {}),
          },
        ],
      };
      draft.write(`prom:${promiseId}`, loanPromise);
      if (dueAt !== null) {
        draft.schedule(`p:promise:${promiseId}`, dueAt, [`prom:${promiseId}`], {
          kind: 'promise_due',
          subject: promiseId,
        });
      }

      draft.write(reqId, { ...req, status: 'approved', promiseId });

      draft.notice({
        who: req.borrowerId,
        ...(actorPlace ? { placeId: actorPlace } : {}),
        mode: 'seen',
        topic: 'borrow_approved',
        subject: req.itemId,
        viaActor: actorId,
        detail: { lenderId: actorId, promiseId },
        salience: 2,
      });

      upgradeBondBySharedExperience(draft, actorId, req.borrowerId, 'person', 14, 'borrow_approved');
      upgradeBondBySharedExperience(draft, req.borrowerId, actorId, 'person', 14, 'borrow_approved');

      return ok('borrow-granted', {
        itemId: req.itemId,
        lenderId: actorId,
        borrowerId: req.borrowerId,
        promiseId,
      });
    }

    case 'giveBack': {
      const itemId = asEntityId(args.itemId ?? args.targetId);
      if (!itemId) return rejected('shape', 'giveBack requires itemId');
      const item = draft.entity(itemId);
      if (!capable(item, 'portable')) return blocked('not-portable');

      const loanEdges = draft.links('loan', itemId, null);
      if (loanEdges.length === 0) return blocked('not-on-loan');

      const loanEdge = loanEdges[0];
      const lenderId = loanEdge.to;
      const borrowerId =
        typeof loanEdge.meta?.borrowerId === 'string' ? loanEdge.meta.borrowerId : actorId;
      if (borrowerId !== actorId) return blocked('not-borrower');

      if (holderOf(draft, itemId) !== actorId && !visible(draft, actorId, itemId)) {
        return blocked('item-not-in-possession');
      }

      const lender = draft.entity(lenderId);
      // If lender fossilized/retired (e.g. departed angler), cannot hand back in person;
      // loan relation edge and unfulfilled return obligation remain preserved!
      if (!lender || lender.lifecycle === 'retired') {
        return blocked(
          'lender-retired',
          `Lender ${lenderId} has retired; loan obligation and item remain preserved`
        );
      }
      if (!canAcceptExternalAction(lender)) {
        return blocked('lender-unavailable');
      }
      if (actorPlace && location(draft, lenderId) !== actorPlace) {
        return blocked('not-co-located');
      }
      if (draft.links('on', null, itemId).length > 0) {
        return blocked('supporting-children');
      }

      detachPhysicalPlacement(draft, itemId);
      draft.link('held', itemId, lenderId);
      draft.unlink('loan', itemId, lenderId);
      draft.unlink('permit', itemId, actorId);
      validateSupports(draft);

      // Mark associated return promise fulfilled
      for (const prom of draft.entries<PromiseRecord>(`promises:actor:${actorId}`)) {
        if (
          prom.counterparty === lenderId &&
          prom.content === `return:${itemId}` &&
          prom.stage !== 'fulfilled' &&
          prom.stage !== 'cancelled'
        ) {
          const fulfilled: PromiseRecord = {
            ...prom,
            stage: 'fulfilled',
            updatedAt: draft.at,
            history: [...prom.history, { at: draft.at, stage: 'fulfilled', by: actorId }],
          };
          draft.write(`prom:${prom.id}`, fulfilled);
          draft.unschedule(`p:promise:${prom.id}`);
        }
      }

      draft.notice({
        who: lenderId,
        ...(actorPlace ? { placeId: actorPlace } : {}),
        mode: 'seen',
        topic: 'item_returned',
        subject: itemId,
        viaActor: actorId,
        salience: 2,
      });

      upgradeBondBySharedExperience(draft, actorId, lenderId, 'person', 26, 'item_returned');
      upgradeBondBySharedExperience(draft, lenderId, actorId, 'person', 26, 'item_returned');

      return ok('given-back', { itemId, lenderId, borrowerId: actorId });
    }

    case 'visitStation': {
      const stationId = asEntityId(args.stationId ?? args.targetId);
      if (!stationId) return rejected('shape', 'visitStation requires stationId');
      const station = draft.entity(stationId);
      if (!station || !capable(station)) return blocked('missing-station');
      if (!capable(station, 'station') && !capable(station, 'market')) {
        return blocked('not-a-station');
      }

      const stationPlace = location(draft, stationId);
      if (actorPlace && stationPlace && actorPlace !== stationPlace) {
        return blocked('not-co-located');
      }

      const boost = typeof args.boost === 'number' ? Math.max(1, args.boost) : 8;
      const curViability =
        typeof station.v.viability === 'number' ? station.v.viability : 50;
      const maxViability = station.limits.viability ?? 100;
      const nextViability = Math.min(maxViability, curViability + boost);
      const nextFootfall =
        (typeof station.v.footfall === 'number' ? station.v.footfall : 0) + 1;

      draft.alter(stationId, {
        viability: nextViability,
        footfall: nextFootfall,
      });

      draft.notice({
        who: actorId,
        ...(actorPlace ? { placeId: actorPlace } : {}),
        mode: 'self',
        topic: 'visitStation',
        subject: stationId,
        detail: { viability: nextViability, footfall: nextFootfall },
        salience: 1,
      });
      broadcastCoPresentObservation(draft, actorPlace, actorId, stationId, 'visitStation', {
        actorId,
        stationId,
      });

      return ok('visited-station', {
        stationId,
        viability: nextViability,
        footfall: nextFootfall,
      });
    }

    case 'chat': {
      const targetActorId = asEntityId(args.targetActorId ?? args.targetId ?? args.to);
      if (!targetActorId) return rejected('shape', 'chat requires targetActorId');
      if (targetActorId === actorId) return blocked('self-chat');

      const other = draft.entity(targetActorId);
      if (!other || !capable(other, 'person')) return blocked('missing-person');
      if (!canAcceptExternalAction(other)) return blocked('target-inactive');
      if (!actorPlace || location(draft, targetActorId) !== actorPlace) {
        return blocked('not-co-located');
      }

      const pairKey = [actorId, targetActorId].sort().join(':');
      const prevTurns = draft.read<number>(`chat:turns:${pairKey}`) ?? 0;
      const nextTurns = prevTurns + 1;
      draft.write(`chat:turns:${pairKey}`, nextTurns);

      const threshold =
        typeof other.v.acquaintThreshold === 'number'
          ? Math.max(1, other.v.acquaintThreshold)
          : 1;
      const acquainted = nextTurns >= threshold;
      if (acquainted) {
        draft.link('acquainted', actorId, targetActorId, { turns: nextTurns });
        draft.link('acquainted', targetActorId, actorId, { turns: nextTurns });
      }

      const topic = typeof args.topic === 'string' ? args.topic : 'smalltalk';
      const chatDelta = nextTurns === 1 ? 22 : 28;
      upgradeBondBySharedExperience(draft, actorId, targetActorId, 'person', chatDelta, `chat_${topic}`);
      upgradeBondBySharedExperience(draft, targetActorId, actorId, 'person', chatDelta, `chat_${topic}`);
      draft.notice({
        who: actorId,
        placeId: actorPlace,
        mode: 'self',
        topic: 'chat',
        subject: targetActorId,
        detail: { chatTopic: topic, turns: nextTurns, acquainted },
        salience: 2,
      });
      draft.notice({
        who: targetActorId,
        placeId: actorPlace,
        mode: 'heard',
        topic: 'chat',
        subject: actorId,
        viaActor: actorId,
        detail: { chatTopic: topic, turns: nextTurns, acquainted },
        salience: 2,
      });

      return ok('chatted', {
        actorId,
        targetActorId,
        turns: nextTurns,
        acquainted,
      });
    }

    case 'teach': {
      const studentId = asEntityId(args.studentId ?? args.targetActorId ?? args.targetId);
      const skill = typeof args.skill === 'string' ? args.skill.trim() : '';
      if (!studentId || !skill) return rejected('shape', 'teach requires studentId and skill');
      if (studentId === actorId) return blocked('self-teach');

      const student = draft.entity(studentId);
      if (!student || !capable(student, 'person') || !canAcceptExternalAction(student)) {
        return blocked('invalid-student');
      }
      if (!actorPlace || location(draft, studentId) !== actorPlace) {
        return blocked('not-co-located');
      }

      const isAcquainted =
        draft.links('acquainted', actorId, studentId).length > 0 ||
        draft.links('acquainted', studentId, actorId).length > 0;
      if (!isAcquainted) {
        return blocked('not-acquainted', 'Must be acquainted before teaching');
      }

      const teacherTags = actor.tags ?? [];
      const hasSkill =
        teacherTags.includes(skill) ||
        teacherTags.includes(`skill:${skill}`) ||
        actor.v[`skill_${skill}`] === true;
      if (!hasSkill) {
        return blocked('missing-skill', `${actorId} does not possess skill ${skill}`);
      }

      const nextStudentTags = [...new Set([...(student.tags ?? []), skill])];
      draft.alter(studentId, { [`skill_${skill}`]: true }, { tags: nextStudentTags });

      draft.notice({
        who: studentId,
        placeId: actorPlace,
        mode: 'heard',
        topic: 'learned_skill',
        subject: skill,
        viaActor: actorId,
        detail: { teacherId: actorId, skill },
        salience: 3,
      });

      return ok('taught', { teacherId: actorId, studentId, skill });
    }

    case 'proposePromise': {
      const counterparty = asEntityId(args.counterparty ?? args.targetActorId ?? args.to);
      const content = typeof args.content === 'string' ? args.content.trim() : '';
      if (!counterparty || !content) {
        return rejected('shape', 'proposePromise requires counterparty and content');
      }
      if (counterparty === actorId) return blocked('self-promise');

      const other = draft.entity(counterparty);
      if (!other || !canAcceptExternalAction(other)) {
        return blocked('counterparty-unavailable');
      }

      const seq = draft.allocatePromiseSeq();
      const id =
        typeof args.id === 'string' && isValidEntityId(args.id)
          ? args.id
          : `prom_${seq}`;
      const dueAt =
        typeof args.dueAt === 'number' && Number.isFinite(args.dueAt)
          ? Math.max(draft.at + 1, Math.round(args.dueAt))
          : null;
      const placeId = asEntityId(args.placeId) ?? actorPlace ?? undefined;

      const record: PromiseRecord = {
        id,
        proposer: actorId,
        counterparty,
        content,
        ...(placeId ? { placeId } : {}),
        createdAt: draft.at,
        dueAt,
        stage: 'proposed',
        updatedAt: draft.at,
        sourceRef: draft.id,
        history: [
          {
            at: draft.at,
            stage: 'proposed',
            by: actorId,
            newDueAt: dueAt,
            ...(placeId ? { newPlaceId: placeId } : {}),
          },
        ],
      };

      draft.write(`prom:${id}`, record);
      if (dueAt !== null) {
        draft.schedule(`p:promise:${id}`, dueAt, [`prom:${id}`], {
          kind: 'promise_due',
          subject: id,
        });
      }

      draft.notice({
        who: counterparty,
        ...(placeId ? { placeId } : {}),
        mode: 'heard',
        topic: 'promise_proposed',
        subject: id,
        viaActor: actorId,
        detail: { proposer: actorId, content, dueAt },
        salience: 2,
      });

      return ok('promise-proposed', { promiseId: id, stage: 'proposed', dueAt });
    }

    case 'respondPromise': {
      const promiseId = typeof args.promiseId === 'string' ? args.promiseId : '';
      if (!isValidEntityId(promiseId)) return rejected('shape', 'respondPromise requires promiseId');

      const prom = draft.read<PromiseRecord>(`prom:${promiseId}`);
      if (!prom) return blocked('missing-promise');
      if (prom.stage === 'fulfilled' || prom.stage === 'cancelled') {
        return blocked('promise-closed');
      }

      const rawDecision = typeof args.decision === 'string' ? args.decision : 'agreed';
      const validDecisions = new Set<PromiseStage>([
        'agreed',
        'acknowledged',
        'cancelled',
        'rescheduled',
      ]);
      if (!validDecisions.has(rawDecision as PromiseStage)) {
        return rejected('shape', `Invalid decision: ${rawDecision}`);
      }
      const nextStage = rawDecision as PromiseStage;

      if (
        (nextStage === 'agreed' || nextStage === 'acknowledged') &&
        actorId !== prom.counterparty
      ) {
        return blocked('not-counterparty');
      }
      if (actorId !== prom.counterparty && actorId !== prom.proposer) {
        return blocked('not-promise-party');
      }

      let nextDueAt = prom.dueAt;
      let nextPlaceId = prom.placeId;
      if (nextStage === 'rescheduled') {
        if (typeof args.newDueAt === 'number') {
          nextDueAt = Math.max(draft.at + 1, Math.round(args.newDueAt));
        }
        const maybePlace = asEntityId(args.newPlaceId ?? args.placeId);
        if (maybePlace) {
          nextPlaceId = maybePlace;
        }
      }

      const updated: PromiseRecord = {
        ...prom,
        ...(nextPlaceId ? { placeId: nextPlaceId } : {}),
        stage: nextStage,
        dueAt: nextDueAt,
        updatedAt: draft.at,
        history: [
          ...prom.history,
          {
            at: draft.at,
            stage: nextStage,
            by: actorId,
            ...(nextDueAt !== prom.dueAt
              ? { oldDueAt: prom.dueAt, newDueAt: nextDueAt }
              : {}),
            ...(nextPlaceId !== prom.placeId
              ? { oldPlaceId: prom.placeId ?? null, newPlaceId: nextPlaceId ?? null }
              : {}),
          },
        ],
      };
      draft.write(`prom:${promiseId}`, updated);

      if (nextStage === 'cancelled') {
        draft.unschedule(`p:promise:${promiseId}`);
      } else if (nextDueAt !== null && nextDueAt > draft.at) {
        draft.schedule(`p:promise:${promiseId}`, nextDueAt, [`prom:${promiseId}`], {
          kind: 'promise_due',
          subject: promiseId,
        });
      }

      return ok('promise-responded', { promiseId, stage: nextStage, dueAt: nextDueAt });
    }

    case 'fulfillPromise': {
      const promiseId = typeof args.promiseId === 'string' ? args.promiseId : '';
      if (!isValidEntityId(promiseId)) return rejected('shape', 'fulfillPromise requires promiseId');

      const prom = draft.read<PromiseRecord>(`prom:${promiseId}`);
      if (!prom) return blocked('missing-promise');
      if (actorId !== prom.proposer && actorId !== prom.counterparty) {
        return blocked('not-promise-party');
      }
      if (prom.stage === 'fulfilled' || prom.stage === 'cancelled') {
        return blocked('promise-closed');
      }
      if (prom.stage === 'proposed') {
        return blocked('promise-not-agreed');
      }
      if (prom.placeId && actorPlace !== prom.placeId) {
        return blocked('wrong-promise-place');
      }

      const note = typeof args.note === 'string' ? args.note : undefined;
      const evidenceSeq =
        typeof args.evidenceSeq === 'number' ? Math.round(args.evidenceSeq) : undefined;
      const observationId =
        typeof args.observationId === 'string' ? args.observationId : undefined;
      const artifactRef = typeof args.artifactRef === 'string' ? args.artifactRef : undefined;
      const updated: PromiseRecord = {
        ...prom,
        stage: 'fulfilled',
        updatedAt: draft.at,
        history: [
          ...prom.history,
          {
            at: draft.at,
            stage: 'fulfilled',
            by: actorId,
            ...(note ? { note } : {}),
            ...(evidenceSeq !== undefined ? { evidenceSeq } : {}),
            ...(observationId ? { observationId } : {}),
            ...(artifactRef ? { artifactRef } : {}),
          },
        ],
      };
      draft.write(`prom:${promiseId}`, updated);
      draft.unschedule(`p:promise:${promiseId}`);

      const otherParty = actorId === prom.proposer ? prom.counterparty : prom.proposer;
      if (draft.entity(otherParty)?.lifecycle === 'active') {
        draft.notice({
          who: otherParty,
          ...(actorPlace ? { placeId: actorPlace } : {}),
          mode: 'seen',
          topic: 'promise_fulfilled',
          subject: promiseId,
          viaActor: actorId,
          detail: { content: prom.content },
          salience: 3,
        });
      }

      return ok('promise-fulfilled', { promiseId, stage: 'fulfilled' });
    }

    case 'proposeOuting':
    case 'inviteAttendance': {
      const invitee = asEntityId(args.inviteeId ?? args.to ?? args.targetActorId);
      const targetPlaceId = asEntityId(args.placeId ?? args.toPlaceId);
      if (!invitee || !targetPlaceId) {
        return rejected('shape', `${op} requires inviteeId and placeId`);
      }
      if (invitee === actorId) return blocked('self-attendance');
      const other = draft.entity(invitee);
      if (!other || !canAcceptExternalAction(other)) return blocked('invitee-unavailable');
      const dest = draft.entity(targetPlaceId);
      if (!dest || !capable(dest, 'place')) return blocked('invalid-destination');

      const seq = draft.allocateAttendanceSeq();
      const id =
        typeof args.id === 'string' && isValidEntityId(args.id) ? args.id : `attend_${seq}`;
      const stage = op === 'proposeOuting' ? 'proposed_solo' : 'invited_co_attend';
      const note = typeof args.note === 'string' ? args.note : undefined;
      const rec: AttendanceRecord = {
        id,
        proposer: actorId,
        invitee,
        placeId: targetPlaceId,
        stage,
        createdAt: draft.at,
        updatedAt: draft.at,
        ...(note ? { note } : {}),
        history: [{ at: draft.at, stage, by: actorId, ...(note ? { note } : {}) }],
      };
      draft.write(`attend:${id}`, rec);

      draft.notice({
        who: invitee,
        ...(actorPlace ? { placeId: actorPlace } : {}),
        mode: 'heard',
        topic: stage,
        subject: targetPlaceId,
        viaActor: actorId,
        detail: { attendanceId: id, proposer: actorId, placeId: targetPlaceId, stage },
        salience: 2,
      });

      return ok(stage, { attendanceId: id, stage, placeId: targetPlaceId, invitee });
    }

    case 'acceptAttendance': {
      const attendanceId = typeof args.attendanceId === 'string' ? args.attendanceId : '';
      if (!isValidEntityId(attendanceId)) {
        return rejected('shape', 'acceptAttendance requires attendanceId');
      }
      const rec = draft.read<AttendanceRecord>(`attend:${attendanceId}`);
      if (!rec) return blocked('missing-attendance');
      if (rec.invitee !== actorId) return blocked('not-invitee');
      if (rec.stage !== 'invited_co_attend') {
        return blocked('invalid-attendance-stage', `Cannot co-attend from stage ${rec.stage}`);
      }

      const updated: AttendanceRecord = {
        ...rec,
        stage: 'co_attending',
        updatedAt: draft.at,
        history: [...rec.history, { at: draft.at, stage: 'co_attending', by: actorId }],
      };
      draft.write(`attend:${attendanceId}`, updated);

      for (const [who, other] of [
        [rec.proposer, rec.invitee],
        [rec.invitee, rec.proposer],
      ] as const) {
        const ent = draft.entity(who);
        if (ent && ent.lifecycle === 'active') {
          draft.alter(
            who,
            {},
            {
              occupation: {
                kind: 'co_attending',
                since: draft.at,
                lockAutonomousMove: true,
                companionIds: [other],
                note: `attendance:${attendanceId}`,
              },
            }
          );
        }
      }

      return ok('co-attending', {
        attendanceId,
        stage: 'co_attending',
        proposer: rec.proposer,
        invitee: rec.invitee,
        placeId: rec.placeId,
      });
    }

    case 'leaveAttendance': {
      const attendanceId = typeof args.attendanceId === 'string' ? args.attendanceId : '';
      if (!isValidEntityId(attendanceId)) {
        return rejected('shape', 'leaveAttendance requires attendanceId');
      }
      const rec = draft.read<AttendanceRecord>(`attend:${attendanceId}`);
      if (!rec) return blocked('missing-attendance');
      if (rec.proposer !== actorId && rec.invitee !== actorId) {
        return blocked('not-attendance-party');
      }
      if (rec.stage === 'ended') return ok('attendance-already-ended', { attendanceId });

      const updated: AttendanceRecord = {
        ...rec,
        stage: 'ended',
        updatedAt: draft.at,
        history: [...rec.history, { at: draft.at, stage: 'ended', by: actorId }],
      };
      draft.write(`attend:${attendanceId}`, updated);

      for (const who of [rec.proposer, rec.invitee]) {
        const ent = draft.entity(who);
        if (ent && ent.occupation?.kind === 'co_attending') {
          draft.alter(who, {}, { occupation: null });
        }
      }

      return ok('attendance-ended', { attendanceId, stage: 'ended' });
    }

    case 'sendMessage':
    case 'dm': {
      const to = asEntityId(args.to ?? args.recipientId);
      const rawRecipients = Array.isArray(args.recipients)
        ? args.recipients.filter((r): r is EntityId => isValidEntityId(r) && r !== actorId)
        : [];
      const primaryTo = to ?? rawRecipients[0] ?? null;
      const body = typeof args.body === 'string' ? args.body.trim() : '';
      if (!primaryTo || !body) {
        return rejected('shape', 'sendMessage requires recipient `to` and non-empty `body`');
      }
      const recipients = [...new Set([primaryTo, ...rawRecipients])];
      const channel: MessageChannel =
        args.channel === 'say' ||
        args.channel === 'letter' ||
        args.channel === 'board' ||
        args.channel === 'group'
          ? args.channel
          : 'dm';
      const citedRefs: CitedRef[] = Array.isArray(args.citedRefs)
        ? args.citedRefs.filter(
            (r): r is CitedRef =>
              typeof r === 'string' ||
              (r !== null && typeof r === 'object' && typeof (r as { ref?: unknown }).ref === 'string')
          )
        : [];
      const subject = typeof args.subject === 'string' ? args.subject : primaryTo;

      const nextSeq = draft.allocateMessageSeq();
      const msgId =
        typeof args.id === 'string' && isValidEntityId(args.id) ? args.id : `msg_${nextSeq}`;

      const book = _context.scope?.world ?? 'book-default';
      const branch = _context.scope?.branch ?? 'main';
      const stage = args.autoDeliver === true ? 'delivered' : 'accepted';

      draft.write(`m:${msgId}`, {
        id: msgId,
        book,
        branch,
        channel,
        from: actorId,
        to: primaryTo,
        ...(recipients.length > 1 ? { recipients } : {}),
        body,
        citedRefs,
        createdAt: draft.at,
        updatedAt: draft.at,
        submittedAt: draft.at,
        stage,
        deliveredAt: stage === 'delivered' ? draft.at : null,
        readAt: null,
        withdrawnAt: null,
        revision: 1,
        addressVersion: 1,
      });

      draft.notice({
        who: actorId,
        ...(actorPlace ? { placeId: actorPlace } : {}),
        mode: 'self',
        topic: 'message_sent',
        subject,
        ref: `m:${msgId}`,
        detail: { messageId: msgId, to: primaryTo, recipients, channel, body, citedRefs },
        salience: 2,
      });

      return ok('message-accepted', { messageId: msgId, to: primaryTo, recipients, channel, stage });
    }

    case 'saveDraft': {
      const to = asEntityId(args.to ?? args.recipientId);
      const body = typeof args.body === 'string' ? args.body : '';
      if (!to) return rejected('shape', 'saveDraft requires recipient `to`');
      const channel: MessageChannel =
        args.channel === 'say' ||
        args.channel === 'letter' ||
        args.channel === 'board' ||
        args.channel === 'group'
          ? args.channel
          : 'dm';
      const citedRefs: CitedRef[] = Array.isArray(args.citedRefs)
        ? args.citedRefs.filter(
            (r): r is CitedRef =>
              typeof r === 'string' ||
              (r !== null && typeof r === 'object' && typeof (r as { ref?: unknown }).ref === 'string')
          )
        : [];

      const nextSeq = draft.allocateMessageSeq();
      const draftId =
        typeof args.id === 'string' && isValidEntityId(args.id) ? args.id : `draft_${nextSeq}`;

      const book = _context.scope?.world ?? 'book-default';
      const branch = _context.scope?.branch ?? 'main';

      draft.write(`m:${draftId}`, {
        id: draftId,
        book,
        branch,
        channel,
        from: actorId,
        to,
        body,
        citedRefs,
        createdAt: draft.at,
        updatedAt: draft.at,
        submittedAt: null,
        stage: 'draft',
        deliveredAt: null,
        readAt: null,
        withdrawnAt: null,
        revision: 1,
        addressVersion: 1,
      });

      return ok('draft-saved', { messageId: draftId, to, channel, stage: 'draft' });
    }

    case 'exploreFrontier': {
      if (!actorPlace) return blocked('no-origin-place');
      const requestedId = asEntityId(args.frontierId ?? args.targetId);
      const frontier = requestedId
        ? draft.entity(requestedId)
        : draft
            .entries<EntityState>('entities:all')
            .find(
              (e) =>
                e.lifecycle === 'active' &&
                e.tags?.includes('frontier_anchor') &&
                e.v.expanded !== true &&
                location(draft, e.id) === actorPlace
            ) ?? null;

      if (
        !frontier ||
        frontier.lifecycle !== 'active' ||
        !frontier.tags?.includes('frontier_anchor') ||
        location(draft, frontier.id) !== actorPlace
      ) {
        return blocked('no-frontier-anchor', 'No unexpanded frontier anchor at current place');
      }
      if (frontier.v.expanded === true) {
        return blocked('frontier-already-expanded', `Frontier ${frontier.id} is already expanded`);
      }

      const threshold =
        typeof frontier.v.discoveryThreshold === 'number' ? frontier.v.discoveryThreshold : 3;
      const prevFootfall =
        typeof frontier.v.discoveryFootfall === 'number' ? frontier.v.discoveryFootfall : 0;
      const nextFootfall = Math.max(threshold, prevFootfall + 1);
      draft.alter(frontier.id, { discoveryFootfall: nextFootfall });
      draft.write(`ecology:pendingFrontier:${frontier.id}`, {
        frontierId: frontier.id,
        anchorPlaceId: actorPlace,
        triggeredAt: draft.at,
        triggeredBy: actorId,
      });
      draft.schedule('p:ecology:heartbeat', draft.at + 1, [], {
        kind: 'ecology_heartbeat',
        subject: 'world',
        params: { intervalTicks: 360, triggeredByFrontier: frontier.id },
      });
      draft.notice({
        who: actorId,
        placeId: actorPlace,
        mode: 'self',
        topic: 'explore_frontier',
        subject: frontier.id,
        detail: { label: frontier.label, anchorPlaceId: actorPlace },
        salience: 2,
      });
      return ok('frontier-marked', {
        frontierId: frontier.id,
        anchorPlaceId: actorPlace,
        discoveryFootfall: nextFootfall,
      });
    }

    default:
      return rejected('unknown-op', `Unknown action verb: ${op}`);
  }
}

export function listAvailableVerbsForActor(draft: Draft, actorId: EntityId): AffordanceVerb[] {
  const actor = draft.entity(actorId);
  if (!actor || !canAcceptExternalAction(actor)) return [];

  const verbs: AffordanceVerb[] = [{ op: 'wait', requiredFields: [] }];
  if (typeof actor.v.enrouteTo === 'string' && actor.v.enrouteTo.length > 0) {
    return verbs;
  }

  const placeId = location(draft, actorId);
  if (!placeId) return verbs;

  const routes = draft.entries<RouteSpec>(`routes:${placeId}`).filter((r) => !r.blocked);
  if (routes.length > 0) {
    const targets = [...new Set(routes.map((r) => r.to))];
    verbs.push({ op: 'move', requiredFields: ['toPlaceId'], targets });
    verbs.push({
      op: 'detour',
      requiredFields: ['toPlaceId'],
      optionalFields: ['avoidPlaceId'],
      targets,
    });
  }

  const heldItems = draft
    .links('held', null, actorId)
    .map((r) => draft.entity(r.from))
    .filter((e): e is EntityState => Boolean(e && e.lifecycle === 'active'));

  const localVisible = draft
    .entries<EntityState>('entities:all')
    .filter(
      (e) =>
        e.id !== actorId &&
        e.lifecycle === 'active' &&
        location(draft, e.id) === placeId &&
        visible(draft, actorId, e.id)
    );

  if (localVisible.length > 0) {
    const ids = localVisible.map((e) => e.id);
    verbs.push({ op: 'inspect', requiredFields: ['targetId'], targets: ids });
    verbs.push({
      op: 'observe',
      requiredFields: ['targetId'],
      optionalFields: ['aspect', 'topic'],
      targets: ids,
    });
    const unexpandedFrontiers = localVisible.filter(
      (e) => e.tags?.includes('frontier_anchor') && e.v.expanded !== true
    );
    if (unexpandedFrontiers.length > 0) {
      verbs.push({
        op: 'exploreFrontier',
        requiredFields: [],
        optionalFields: ['frontierId', 'targetId'],
        targets: unexpandedFrontiers.map((f) => f.id),
      });
    }
  }

  const takable = localVisible.filter(
    (e) =>
      capable(e, 'portable') &&
      holderOf(draft, e.id) !== actorId &&
      permitted(draft, actorId, e.id)
  );
  if (takable.length > 0) {
    verbs.push({ op: 'take', requiredFields: ['itemId'], targets: takable.map((e) => e.id) });
  }

  const surfaces = localVisible.filter((e) => capable(e, 'surface'));
  const placeableItems = [
    ...heldItems,
    ...localVisible.filter(
      (e) =>
        capable(e, 'portable') &&
        holderOf(draft, e.id) === null &&
        permitted(draft, actorId, e.id)
    ),
  ];
  if (placeableItems.length > 0 && surfaces.length > 0) {
    verbs.push({
      op: 'place',
      requiredFields: ['itemId'],
      optionalFields: ['baseId', 'baseIds'],
      targets: surfaces.map((s) => s.id),
    });
  }

  const containers = [...heldItems, ...localVisible].filter((e) => isContainerEntity(e));
  if (heldItems.length > 0 && containers.length > 0) {
    verbs.push({
      op: 'putInside',
      requiredFields: ['itemId', 'containerId'],
      targets: containers.map((c) => c.id),
    });
  }

  const closables = [...heldItems, ...localVisible].filter(
    (e) => capable(e, 'closable') && permitted(draft, actorId, e.id)
  );
  const closedTargets = closables.filter((c) => c.v.opened !== true).map((c) => c.id);
  const openTargets = closables.filter((c) => c.v.opened === true).map((c) => c.id);
  if (closedTargets.length > 0) {
    verbs.push({ op: 'open', requiredFields: ['targetId'], targets: closedTargets });
  }
  if (openTargets.length > 0) {
    verbs.push({ op: 'close', requiredFields: ['targetId'], targets: openTargets });
  }

  const sampleSources = localVisible.filter(
    (e) =>
      e.v.dispersed !== true &&
      ((typeof e.v.petals === 'number' && e.v.petals >= 1) ||
        (typeof e.v.units === 'number' && e.v.units >= 1 && !capable(e, 'portable')))
  );
  if (sampleSources.length > 0) {
    verbs.push({
      op: 'collectSample',
      requiredFields: ['sourceId'],
      optionalFields: ['containerId'],
      targets: sampleSources.map((s) => s.id),
    });
  }

  const dispersibles = localVisible.filter(
    (e) =>
      capable(e, 'dispersible') ||
      e.v.dispersible === true ||
      Boolean(e.tags?.includes('dispersible')) ||
      Object.hasOwn(e.v, 'petals')
  );
  if (dispersibles.length > 0) {
    verbs.push({
      op: 'disperse',
      requiredFields: ['targetId'],
      targets: dispersibles.map((d) => d.id),
    });
  }

  const protectableTargets = localVisible.filter(
    (e) =>
      capable(e, 'protectable') ||
      capable(e, 'flora') ||
      typeof e.meta?.shieldField === 'string' ||
      Object.hasOwn(e.v, 'frost_shield') ||
      Object.hasOwn(e.v, 'weather_shield')
  );
  if (protectableTargets.length > 0) {
    verbs.push({
      op: 'wrapProtect',
      requiredFields: ['targetId'],
      optionalFields: ['materialId', 'shieldField'],
      targets: protectableTargets.map((f) => f.id),
    });
  }

  const repairableTargets = localVisible.filter(
    (e) =>
      e.v.damaged === true ||
      e.v.broken === true ||
      (typeof e.v.integrity === 'number' && e.v.integrity < (e.limits.integrity ?? 100)) ||
      (typeof e.v.viability === 'number' && e.v.viability < (e.limits.viability ?? 100))
  );
  if (repairableTargets.length > 0) {
    verbs.push({
      op: 'repair',
      requiredFields: ['targetId'],
      optionalFields: ['field', 'amount'],
      targets: repairableTargets.map((r) => r.id),
    });
  }

  const pendingLoanRequestIds: string[] = [];
  const candidateLoanKeys = new Set<string>();
  for (const k of draft.tables.records.keys()) {
    if (k.startsWith('loanreq:')) candidateLoanKeys.add(k);
  }
  for (const k of draft.pending.keys()) {
    if (k.startsWith('loanreq:')) candidateLoanKeys.add(k);
  }
  for (const lk of [...candidateLoanKeys].sort()) {
    const req = draft.read<LoanRequestRecord>(lk);
    if (req && req.status === 'pending' && req.lenderId === actorId) {
      pendingLoanRequestIds.push(req.id);
    }
  }
  if (pendingLoanRequestIds.length > 0) {
    verbs.push({
      op: 'answerBorrow',
      requiredFields: ['requestId', 'decision'],
      optionalFields: ['accept', 'dueAt'],
      targets: pendingLoanRequestIds,
    });
  }

  const stations = localVisible.filter((e) => capable(e, 'station') || capable(e, 'market'));
  if (capable(draft.entity(placeId), 'station') || capable(draft.entity(placeId), 'market')) {
    stations.push(draft.entity(placeId)!);
  }
  if (stations.length > 0) {
    verbs.push({
      op: 'visitStation',
      requiredFields: ['stationId'],
      targets: [...new Set(stations.map((s) => s.id))],
    });
  }

  const coPersons = localVisible.filter(
    (e) => capable(e, 'person') && canAcceptExternalAction(e)
  );
  if (coPersons.length > 0) {
    const personIds = coPersons.map((p) => p.id);
    verbs.push({
      op: 'chat',
      requiredFields: ['targetActorId'],
      optionalFields: ['topic'],
      targets: personIds,
    });
    verbs.push({
      op: 'proposePromise',
      requiredFields: ['counterparty', 'content'],
      optionalFields: ['dueAt', 'placeId'],
      targets: personIds,
    });

    const borrowables = localVisible.filter(
      (e) =>
        capable(e, 'portable') &&
        !permitted(draft, actorId, e.id) &&
        draft.links('loan', e.id, null).length === 0
    );
    if (borrowables.length > 0) {
      verbs.push({
        op: 'borrow',
        requiredFields: ['itemId'],
        optionalFields: ['lenderId'],
        targets: borrowables.map((b) => b.id),
      });
    }

    if ((actor.tags ?? []).length > 0) {
      const acquaintedPeers = coPersons.filter(
        (p) => draft.links('acquainted', actorId, p.id).length > 0
      );
      if (acquaintedPeers.length > 0) {
        verbs.push({
          op: 'teach',
          requiredFields: ['studentId', 'skill'],
          targets: acquaintedPeers.map((p) => p.id),
        });
      }
    }
  }

  const returnableLoans = [...heldItems, ...localVisible].filter((e) => {
    const loans = draft.links('loan', e.id, null);
    if (loans.length === 0) return false;
    const lender = draft.entity(loans[0].to);
    return Boolean(lender && lender.lifecycle === 'active' && location(draft, lender.id) === placeId);
  });
  if (returnableLoans.length > 0) {
    verbs.push({
      op: 'giveBack',
      requiredFields: ['itemId'],
      targets: returnableLoans.map((l) => l.id),
    });
  }

  const promises = draft.entries<PromiseRecord>(`promises:actor:${actorId}`);
  const pendingResponses = promises.filter(
    (p) => p.counterparty === actorId && p.stage === 'proposed'
  );
  if (pendingResponses.length > 0) {
    verbs.push({
      op: 'respondPromise',
      requiredFields: ['promiseId'],
      optionalFields: ['decision'],
      targets: pendingResponses.map((p) => p.id),
    });
  }

  const fulfillable = promises.filter(
    (p) =>
      (p.stage === 'agreed' || p.stage === 'due' || p.stage === 'rescheduled') &&
      (!p.placeId || p.placeId === placeId)
  );
  if (fulfillable.length > 0) {
    verbs.push({
      op: 'fulfillPromise',
      requiredFields: ['promiseId'],
      targets: fulfillable.map((p) => p.id),
    });
  }

  const allRemoteContacts = draft
    .byCap('person')
    .filter((p) => p.id !== actorId && p.lifecycle === 'active')
    .map((p) => p.id);
  if (capable(actor, 'person') && allRemoteContacts.length > 0) {
    verbs.push({
      op: 'sendMessage',
      requiredFields: ['to', 'body'],
      optionalFields: ['channel', 'citedRefs', 'subject', 'autoDeliver'],
      targets: allRemoteContacts,
    });
    verbs.push({
      op: 'saveDraft',
      requiredFields: ['to', 'body'],
      optionalFields: ['channel', 'citedRefs'],
      targets: allRemoteContacts,
    });
  }

  return verbs;
}
