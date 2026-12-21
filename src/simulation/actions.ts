import type {
  ActionOutcome,
  AffordanceVerb,
  CapabilityName,
  EntityId,
  EntityState,
  ProcessSpec,
  PromiseRecord,
  PromiseStage,
  RouteSpec,
  ScalarValue,
  ScheduledTask,
  Tick,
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

const PETAL_DRYING_SPEC_ID = 'organic_petal_drying';

function isContainerEntity(ent: EntityState | null | undefined): ent is EntityState {
  if (!capable(ent)) return false;
  return CONTAINER_CAPS.some((c) => ent.caps.includes(c));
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

    for (const ent of visibleAtDest) {
      const aspect = ent.caps.includes('flora')
        ? 'flora'
        : ent.kind === 'petal_raft'
          ? 'water_surface'
          : undefined;
      const baseSalience = ent.kind === 'petal_raft' || ent.caps.includes('flora') ? 2 : 1;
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
      draft.alter(actorId, {
        enrouteFrom: actorPlace,
        enrouteTo: toPlaceId,
        enrouteArrivalAt: arrivalAt,
        ...(avoidPlaceId ? { lastDetourAvoided: avoidPlaceId } : {}),
      });

      draft.schedule(`p:enroute:${actorId}`, arrivalAt, [`e:${actorId}`], {
        kind: 'enroute_arrival',
        subject: actorId,
        params: {
          fromPlaceId: actorPlace,
          toPlaceId,
          routeId: chosenRouteId,
          detour: op === 'detour',
          ...(avoidPlaceId ? { avoidPlaceId } : {}),
        },
      });

      broadcastCoPresentObservation(
        draft,
        actorPlace,
        actorId,
        actorId,
        'depart',
        { actorId, fromPlaceId: actorPlace, toPlaceId, arrivalAt },
        { salience: 1 }
      );

      return ok(op === 'detour' ? 'detour-started' : 'enroute', {
        actorId,
        fromPlaceId: actorPlace,
        toPlaceId,
        routeId: chosenRouteId,
        travelTicks,
        arrivalAt,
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
        v: copy(target.v),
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

      const stockField =
        typeof args.quantity === 'string'
          ? args.quantity
          : Object.hasOwn(source.v, 'petals')
            ? 'petals'
            : 'units';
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
          : stockField === 'petals'
            ? 'petal'
            : 'sample';
      const sampleLabel =
        typeof args.sampleLabel === 'string'
          ? args.sampleLabel
          : stockField === 'petals'
            ? '樱花瓣'
            : `${source.label}样本`;

      const sample = draft.spawnEntity({
        prefix: sampleKind,
        label: sampleLabel,
        kind: sampleKind,
        caps: ['portable', 'material', 'organic'],
        v: {
          water: 2,
          mass: 0,
          area: 1,
          state: 'fresh',
          originId: sourceId,
        },
        limits: {
          water: 2,
        },
      });

      if (destContainer) {
        draft.link('inside', sample.id, destContainer.id);
      } else {
        draft.link('held', sample.id, actorId);
      }

      // Attach natural drying equilibrate process so the fresh petal dries over days
      let dryingSpec = draft.read<ProcessSpec>(`proc:${PETAL_DRYING_SPEC_ID}`);
      if (!dryingSpec) {
        dryingSpec = {
          id: PETAL_DRYING_SPEC_ID,
          kind: 'equilibrate',
          quantity: 'water',
          targetValue: 0,
          ratePerStep: 1,
          intervalTicks: TICKS_PER_DAY,
        };
        registerProcess(draft, dryingSpec, [sample.id]);
      } else {
        scheduleProcessForEntity(draft, dryingSpec, sample.id);
      }
      attachProcessesForEntity(draft, sample.id);

      validateSupports(draft);

      draft.notice({
        who: actorId,
        ...(actorPlace ? { placeId: actorPlace } : {}),
        mode: 'self',
        topic: 'collectSample',
        subject: sample.id,
        aspect: 'flora',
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
        { aspect: 'flora', salience: 2 }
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

      const patchV: Record<string, ScalarValue> = {
        dispersed: true,
        ...(Object.hasOwn(target.v, 'petals') ? { petals: 0 } : {}),
      };
      draft.alter(targetId, patchV);

      broadcastCoPresentObservation(
        draft,
        targetPlace ?? actorPlace,
        actorId,
        targetId,
        'disperse',
        { actorId, targetId, dispersed: true },
        { aspect: 'water_surface', salience: 3 }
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
      if (!capable(target, 'flora') && !Object.hasOwn(target.v, 'frost_shield')) {
        return blocked('not-protectable-flora');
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

      const maxShield = target.limits.frost_shield ?? 3;
      const requested = typeof args.shieldLevel === 'number' ? args.shieldLevel : 1;
      const frostShield = Math.max(1, Math.min(maxShield, Math.round(requested)));

      draft.alter(targetId, { frost_shield: frostShield });

      for (const omen of listActiveOmens(draft, targetId)) {
        resolveOmen(draft, omen.id, 'averted');
      }

      validateSupports(draft);

      draft.notice({
        who: actorId,
        ...(actorPlace ? { placeId: actorPlace } : {}),
        mode: 'self',
        topic: 'wrapProtect',
        subject: targetId,
        aspect: 'flora',
        detail: { frost_shield: frostShield },
        salience: 2,
      });
      broadcastCoPresentObservation(
        draft,
        actorPlace,
        actorId,
        targetId,
        'wrapProtect',
        { actorId, targetId, frost_shield: frostShield },
        { aspect: 'flora', salience: 2 }
      );

      return ok('wrapped-protected', { targetId, frost_shield: frostShield });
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
        asEntityId(args.lenderId ?? args.ownerId) ??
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

      const accept = args.accept !== false;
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

      const seq = draft.allocateCreationSeq();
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

      const seq = draft.allocateCreationSeq();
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
        history: [{ at: draft.at, stage: 'proposed', by: actorId }],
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
      if (nextStage === 'rescheduled' && typeof args.newDueAt === 'number') {
        nextDueAt = Math.max(draft.at + 1, Math.round(args.newDueAt));
      }

      const updated: PromiseRecord = {
        ...prom,
        stage: nextStage,
        dueAt: nextDueAt,
        updatedAt: draft.at,
        history: [...prom.history, { at: draft.at, stage: nextStage, by: actorId }],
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
      const updated: PromiseRecord = {
        ...prom,
        stage: 'fulfilled',
        updatedAt: draft.at,
        history: [
          ...prom.history,
          { at: draft.at, stage: 'fulfilled', by: actorId, ...(note ? { note } : {}) },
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

    case 'sendMessage':
    case 'dm': {
      const to = asEntityId(args.to ?? args.recipientId);
      const body = typeof args.body === 'string' ? args.body.trim() : '';
      if (!to || !body) {
        return rejected('shape', 'sendMessage requires recipient `to` and non-empty `body`');
      }
      const channel =
        args.channel === 'say' || args.channel === 'letter' || args.channel === 'board'
          ? args.channel
          : 'dm';
      const citedRefs = Array.isArray(args.citedRefs)
        ? args.citedRefs.filter((r): r is string => typeof r === 'string')
        : [];
      const subject = typeof args.subject === 'string' ? args.subject : to;

      const curSeq = draft.read<number>('meta:messageSeq') ?? 0;
      const nextSeq = curSeq + 1;
      draft.write('meta:messageSeq', nextSeq);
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
        to,
        body,
        citedRefs,
        createdAt: draft.at,
        updatedAt: draft.at,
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
        detail: { messageId: msgId, to, channel, body, citedRefs },
        salience: 2,
      });

      return ok('message-accepted', { messageId: msgId, to, channel, stage });
    }

    case 'saveDraft': {
      const to = asEntityId(args.to ?? args.recipientId);
      const body = typeof args.body === 'string' ? args.body : '';
      if (!to) return rejected('shape', 'saveDraft requires recipient `to`');
      const channel =
        args.channel === 'say' || args.channel === 'letter' || args.channel === 'board'
          ? args.channel
          : 'dm';
      const citedRefs = Array.isArray(args.citedRefs)
        ? args.citedRefs.filter((r): r is string => typeof r === 'string')
        : [];

      const curSeq = draft.read<number>('meta:messageSeq') ?? 0;
      const nextSeq = curSeq + 1;
      draft.write('meta:messageSeq', nextSeq);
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
        stage: 'draft',
        deliveredAt: null,
        readAt: null,
        withdrawnAt: null,
        revision: 1,
        addressVersion: 1,
      });

      return ok('draft-saved', { messageId: draftId, to, channel, stage: 'draft' });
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
  if (heldItems.length > 0 && surfaces.length > 0) {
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
    (e) => e.kind === 'petal_raft' || Object.hasOwn(e.v, 'petals')
  );
  if (dispersibles.length > 0) {
    verbs.push({
      op: 'disperse',
      requiredFields: ['targetId'],
      targets: dispersibles.map((d) => d.id),
    });
  }

  const floraTargets = localVisible.filter(
    (e) => capable(e, 'flora') || Object.hasOwn(e.v, 'frost_shield')
  );
  if (floraTargets.length > 0) {
    verbs.push({
      op: 'wrapProtect',
      requiredFields: ['targetId'],
      optionalFields: ['materialId'],
      targets: floraTargets.map((f) => f.id),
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
