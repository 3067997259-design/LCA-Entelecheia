import type {
  ActionOutcome,
  AmbientField,
  CapabilityName,
  CustomOperatorAstExpr,
  EntityId,
  EntityState,
  ProcessSpec,
  ProcessTransitionSpec,
  RelationKind,
  ScalarValue,
  ScheduledTask,
  Tick,
} from '../types.ts';
import {
  capable,
  copy,
  demand,
  Draft,
  holderOf,
  isValidEntityId,
  location,
  ok,
  pending,
  range,
  retireSupport,
  transfer,
} from '../kernel/index.ts';
import { QuantityRegistry } from './quantities.ts';
import {
  getAmbientField,
  nextMatchingSeasonTick,
  SUBSTRATE_WEATHER_KEY,
} from './substrate.ts';
import {
  auditTransitionConsequence,
  CONSEQUENCE_POLICY_KEY,
  listActiveOmens,
  resolveOmen,
  tierRank,
} from './consequence-policy.ts';
import {
  executeExtendedProcessTask,
  isExtendedProcessKind,
  PHYSICS_OPERATOR_POLICY_KEY,
  resolveProcessSpecAt,
} from './extended-operators.ts';

export const PROCESS_IDS_KEY = 'registry:processIds';

export function processTaskKey(specId: string, subjectId: EntityId): string {
  return `p:proc:${specId}:${subjectId}`;
}

export function isProcessGateOpen(
  spec: ProcessSpec,
  subject: EntityState,
  ambient: AmbientField
): boolean {
  const gate = spec.gate;
  if (!gate) return true;
  if (gate.weatherIn && !gate.weatherIn.includes(ambient.weather)) return false;
  if (gate.seasonIn && !gate.seasonIn.includes(ambient.season)) return false;
  if (gate.field !== undefined) {
    const val = subject.v[gate.field];
    if (gate.equals !== undefined && val !== gate.equals) return false;
    if (gate.min !== undefined && (typeof val !== 'number' || val < gate.min)) return false;
    if (gate.max !== undefined && (typeof val !== 'number' || val > gate.max)) return false;
  }
  return true;
}

function collectAstSubjectFields(expr: CustomOperatorAstExpr | undefined, fields: Set<string>): void {
  if (!expr || typeof expr !== 'object') return;
  switch (expr.op) {
    case 'get_v':
    case 'get_limit':
      if ((expr.target === undefined || expr.target === 'subject') && typeof expr.field === 'string') {
        fields.add(expr.field);
      }
      return;
    case 'unary':
      collectAstSubjectFields(expr.arg, fields);
      return;
    case 'binary':
    case 'compare':
      collectAstSubjectFields(expr.left, fields);
      collectAstSubjectFields(expr.right, fields);
      return;
    case 'clamp':
      collectAstSubjectFields(expr.value, fields);
      collectAstSubjectFields(expr.min, fields);
      collectAstSubjectFields(expr.max, fields);
      return;
    case 'if':
      collectAstSubjectFields(expr.cond, fields);
      collectAstSubjectFields(expr.then, fields);
      collectAstSubjectFields(expr.else, fields);
      return;
    default:
      return;
  }
}

function buildProcessWatches(spec: ProcessSpec, subjectId: EntityId): string[] {
  const watches = new Set<string>([`e:${subjectId}`, SUBSTRATE_WEATHER_KEY]);
  if (spec.quantity) watches.add(`v:${subjectId}:${spec.quantity}`);
  if (spec.watchQuantity) watches.add(`v:${subjectId}:${spec.watchQuantity}`);
  if (spec.gate?.field) watches.add(`v:${subjectId}:${spec.gate.field}`);
  if (spec.shieldField) watches.add(`v:${subjectId}:${spec.shieldField}`);
  if (spec.blockedByField?.field) watches.add(`v:${subjectId}:${spec.blockedByField.field}`);
  if (spec.kind === 'flow') {
    const via = spec.viaRelation ?? 'path';
    watches.add(range(via, subjectId, null));
    if (spec.overflowToRelation) {
      watches.add(range(spec.overflowToRelation, subjectId, null));
    }
  }
  if (spec.kind === 'bifurcate') {
    watches.add(CONSEQUENCE_POLICY_KEY);
    watches.add(`omen:latest:${subjectId}`);
  }
  if (spec.kind === 'coupled_exchange' && spec.viaRelation) {
    watches.add(range(spec.viaRelation, subjectId, null));
  }
  if (spec.kind === 'spatial_diffusion') {
    watches.add(range(spec.viaRelation ?? 'adjacent', subjectId, null));
  }
  if (spec.kind === 'custom_ast') {
    watches.add(PHYSICS_OPERATOR_POLICY_KEY);
    if (spec.customAst) {
      const astFields = new Set<string>();
      for (const b of spec.customAst.bindings ?? []) {
        collectAstSubjectFields(b.expr, astFields);
      }
      for (const eff of spec.customAst.effects ?? []) {
        if (typeof eff.quantity === 'string') astFields.add(eff.quantity);
        if (eff.kind === 'set_delta') {
          collectAstSubjectFields(eff.delta, astFields);
        } else if (eff.kind === 'transfer_conserved') {
          collectAstSubjectFields(eff.amount, astFields);
        }
      }
      for (const f of astFields) {
        watches.add(`v:${subjectId}:${f}`);
      }
    }
  }
  return [...watches];
}

export function scheduleProcessForEntity(
  draft: Draft,
  spec: ProcessSpec,
  subjectId: EntityId,
  initialDue?: Tick | null
): ScheduledTask | null {
  const ent = draft.entity(subjectId);
  if (!ent || ent.lifecycle === 'retired') return null;

  const key = processTaskKey(spec.id, subjectId);
  const interval = Math.max(1, Math.round(spec.intervalTicks ?? 1));
  const due = initialDue !== undefined ? initialDue : draft.at + interval;

  return draft.schedule(
    key,
    due === null ? null : Math.max(draft.at + 1, due),
    buildProcessWatches(spec, subjectId),
    {
      kind: `proc:${spec.kind}`,
      subject: subjectId,
      params: { specId: spec.id },
    }
  );
}

export function registerProcess(
  draft: Draft,
  spec: ProcessSpec,
  targetEntityIds?: EntityId[]
): ScheduledTask[] {
  demand(isValidEntityId(spec.id), `invalid-process-id:${String(spec.id)}`);
  demand(
    spec.kind === 'flow' ||
      spec.kind === 'equilibrate' ||
      spec.kind === 'metabolism' ||
      spec.kind === 'bifurcate' ||
      isExtendedProcessKind(spec.kind),
    `invalid-process-kind:${String(spec.kind)}`
  );

  draft.write(`proc:${spec.id}`, copy(spec));
  const ids = draft.read<string[]>(PROCESS_IDS_KEY) ?? [];
  if (!ids.includes(spec.id)) {
    draft.write(PROCESS_IDS_KEY, [...ids, spec.id].sort());
  }

  const targets = new Set<EntityId>();
  if (Array.isArray(targetEntityIds)) {
    for (const id of targetEntityIds) targets.add(id);
  } else if (spec.subjectId) {
    targets.add(spec.subjectId);
  } else if (spec.subjectCap) {
    for (const ent of draft.byCap(spec.subjectCap)) {
      if (ent.lifecycle !== 'retired') targets.add(ent.id);
    }
  }

  const scheduled: ScheduledTask[] = [];
  for (const subjectId of targets) {
    const task = scheduleProcessForEntity(draft, spec, subjectId);
    if (task) scheduled.push(task);
  }
  return scheduled;
}

export function listRegisteredProcesses(draft: Draft): ProcessSpec[] {
  const ids = draft.read<string[]>(PROCESS_IDS_KEY) ?? [];
  const out: ProcessSpec[] = [];
  for (const id of ids) {
    const spec = draft.read<ProcessSpec>(`proc:${id}`);
    if (spec) out.push(spec);
  }
  return out;
}

export function attachProcessesForEntity(draft: Draft, entityId: EntityId): ScheduledTask[] {
  const ent = draft.entity(entityId);
  if (!ent || ent.lifecycle === 'retired') return [];
  const out: ScheduledTask[] = [];
  for (const spec of listRegisteredProcesses(draft)) {
    const matchesId = spec.subjectId === entityId;
    const matchesCap = !spec.subjectId && spec.subjectCap && ent.caps.includes(spec.subjectCap);
    if (matchesId || matchesCap) {
      const existing = draft.read<ScheduledTask>(processTaskKey(spec.id, entityId));
      if (!existing) {
        const task = scheduleProcessForEntity(draft, spec, entityId);
        if (task) out.push(task);
      }
    }
  }
  return out;
}

export function applyProcessTransition(
  draft: Draft,
  subjectId: EntityId,
  transition: ProcessTransitionSpec,
  reason?: string
): void {
  const cur = draft.entity(subjectId);
  if (!cur) return;

  let nextCaps = [...cur.caps];
  if (transition.addCaps) {
    nextCaps = [...new Set([...nextCaps, ...transition.addCaps])];
  }
  if (transition.removeCaps) {
    const rem = new Set(transition.removeCaps);
    nextCaps = nextCaps.filter((c) => !rem.has(c));
  }

  let nextTags = cur.tags ? [...cur.tags] : undefined;
  if (transition.addTags && transition.addTags.length > 0) {
    nextTags = [...new Set([...(nextTags ?? []), ...transition.addTags])];
  }

  draft.alter(
    subjectId,
    transition.patchV ?? {},
    {
      caps: nextCaps,
      ...(nextTags ? { tags: nextTags } : {}),
    }
  );

  if (transition.retireSupport) {
    retireSupport(draft, subjectId);
  }

  if (transition.fossilize || transition.setLifecycle === 'retired') {
    draft.retireEntity(subjectId, 'retired', reason);
  } else if (transition.setLifecycle === 'dormant') {
    draft.retireEntity(subjectId, 'dormant', reason);
  } else if (transition.setLifecycle === 'active') {
    draft.alter(subjectId, {}, { lifecycle: 'active' });
  }

  if (transition.emitTopic) {
    const placeId = location(draft, subjectId);
    if (placeId) {
      for (const person of draft.byCap('person')) {
        if (person.lifecycle === 'active' && location(draft, person.id) === placeId) {
          draft.notice({
            who: person.id,
            placeId,
            mode: 'seen',
            topic: transition.emitTopic,
            subject: subjectId,
            salience: 2,
          });
        }
      }
    }
  }
}

export interface ProcessStepReport {
  taskKey: string;
  specId: string;
  kind: ProcessSpec['kind'];
  subjectId: EntityId;
  outcome: ActionOutcome;
}

class UnionFind {
  private parent: number[];

  constructor(n: number) {
    this.parent = Array.from({ length: n }, (_, i) => i);
  }

  find(x: number): number {
    let root = x;
    while (this.parent[root] !== root) {
      root = this.parent[root];
    }
    let cur = x;
    while (cur !== root) {
      const next = this.parent[cur];
      this.parent[cur] = root;
      cur = next;
    }
    return root;
  }

  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) {
      this.parent[rb] = ra;
    }
  }
}

interface CandidateFlowEdge {
  task: ScheduledTask;
  spec: ProcessSpec;
  medium: string;
  fromId: EntityId;
  toId: EntityId;
  rate: number;
  desired: number;
  watches: string[];
}

function executeFlowBatch(
  draft: Draft,
  flowItems: Array<{ task: ScheduledTask; spec: ProcessSpec }>,
  ambient: AmbientField,
  quantityRegistry: QuantityRegistry
): ProcessStepReport[] {
  const reports: ProcessStepReport[] = [];
  const edges: CandidateFlowEdge[] = [];
  const idleTasks: Array<{
    task: ScheduledTask;
    spec: ProcessSpec;
    watches: string[];
    code: string;
    status: 'ok' | 'pending';
  }> = [];

  for (const { task, spec } of flowItems) {
    const subject = draft.entity(task.subject);
    if (!subject || subject.lifecycle === 'retired') {
      draft.unschedule(task.key);
      continue;
    }

    const medium = spec.quantity ?? 'water';
    const qSpec = quantityRegistry.get(medium);
    const via: RelationKind = spec.viaRelation ?? 'path';
    const rate = Math.max(0, spec.ratePerStep ?? 1);
    const baseWatches = buildProcessWatches(spec, subject.id);

    if (!isProcessGateOpen(spec, subject, ambient)) {
      const seasonNext =
        spec.gate?.seasonIn && !spec.gate.seasonIn.includes(ambient.season)
          ? nextMatchingSeasonTick(draft, draft.at, spec.gate.seasonIn)
          : null;
      idleTasks.push({
        task,
        spec,
        watches: baseWatches,
        code: 'gate-closed',
        status: 'ok',
      });
      if (seasonNext !== null) {
        draft.schedule(task.key, seasonNext, baseWatches, {
          kind: task.kind,
          subject: task.subject,
          params: task.params,
        });
        reports.push({
          taskKey: task.key,
          specId: spec.id,
          kind: 'flow',
          subjectId: subject.id,
          outcome: ok('gate-closed'),
        });
        idleTasks.pop();
      }
      continue;
    }

    const srcVal = subject.v[medium];
    if (srcVal === null) {
      idleTasks.push({
        task,
        spec,
        watches: baseWatches,
        code: 'unresolved',
        status: 'pending',
      });
      continue;
    }
    if (typeof srcVal !== 'number' || srcVal <= 0 || rate <= 0) {
      idleTasks.push({
        task,
        spec,
        watches: baseWatches,
        code: 'source-empty',
        status: 'ok',
      });
      continue;
    }

    const links = draft.links(via, subject.id, null);
    if (links.length === 0) {
      idleTasks.push({
        task,
        spec,
        watches: baseWatches,
        code: 'no-flow-link',
        status: 'ok',
      });
      continue;
    }

    let producedAnyEdge = false;
    let hadUnresolved = false;
    const extraWatches = new Set<string>(baseWatches);

    for (const rel of links) {
      const dst = draft.entity(rel.to);
      if (!dst || dst.lifecycle === 'retired') continue;
      extraWatches.add(`v:${dst.id}:${medium}`);
      const dstVal = dst.v[medium];
      if (dstVal === null) {
        hadUnresolved = true;
        continue;
      }
      if (typeof dstVal !== 'number') continue;

      const dstLimit =
        typeof dst.limits[medium] === 'number'
          ? dst.limits[medium]
          : (qSpec?.max ?? Infinity);
      const dstRem = Math.max(0, dstLimit - dstVal);
      const primaryDesired = Math.min(rate, srcVal, dstRem);

      if (primaryDesired > 0) {
        edges.push({
          task,
          spec,
          medium,
          fromId: subject.id,
          toId: dst.id,
          rate,
          desired: primaryDesired,
          watches: [...extraWatches],
        });
        producedAnyEdge = true;
      }

      // Check overflow bypass when primary sink cannot absorb the full requested rate
      const leftoverRate = Math.min(rate, srcVal) - primaryDesired;
      if (leftoverRate > 0 && spec.overflowToRelation) {
        const overflowLinks = [
          ...draft.links(spec.overflowToRelation, dst.id, null),
          ...draft.links(spec.overflowToRelation, subject.id, null),
        ];
        for (const oRel of overflowLinks) {
          const oDst = draft.entity(oRel.to);
          if (!oDst || oDst.lifecycle === 'retired' || oDst.id === subject.id) continue;
          extraWatches.add(`v:${oDst.id}:${medium}`);
          const oVal = oDst.v[medium];
          if (oVal === null) {
            hadUnresolved = true;
            continue;
          }
          if (typeof oVal !== 'number') continue;
          const oLimit =
            typeof oDst.limits[medium] === 'number'
              ? oDst.limits[medium]
              : (qSpec?.max ?? Infinity);
          const oRem = Math.max(0, oLimit - oVal);
          const oDesired = Math.min(leftoverRate, oRem);
          if (oDesired > 0) {
            edges.push({
              task,
              spec,
              medium,
              fromId: subject.id,
              toId: oDst.id,
              rate: leftoverRate,
              desired: oDesired,
              watches: [...extraWatches],
            });
            producedAnyEdge = true;
            break;
          }
        }
      }
    }

    if (!producedAnyEdge) {
      idleTasks.push({
        task,
        spec,
        watches: [...extraWatches],
        code: hadUnresolved ? 'unresolved' : 'sink-full',
        status: hadUnresolved ? 'pending' : 'ok',
      });
    }
  }

  for (const item of idleTasks) {
    draft.schedule(item.task.key, null, item.watches, {
      kind: item.task.kind,
      subject: item.task.subject,
      params: item.task.params,
    });
    reports.push({
      taskKey: item.task.key,
      specId: item.spec.id,
      kind: 'flow',
      subjectId: item.task.subject,
      outcome: item.status === 'pending' ? pending(item.code) : ok(item.code),
    });
  }

  if (edges.length === 0) return reports;

  // Union-Find contention analysis across simultaneous flows sharing a (medium, source) or (medium, sink)
  const uf = new UnionFind(edges.length);
  const bySource = new Map<string, number[]>();
  const bySink = new Map<string, number[]>();

  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    const sKey = `${e.medium}:${e.fromId}`;
    const tKey = `${e.medium}:${e.toId}`;
    const sList = bySource.get(sKey) ?? [];
    sList.push(i);
    bySource.set(sKey, sList);

    const tList = bySink.get(tKey) ?? [];
    tList.push(i);
    bySink.set(tKey, tList);
  }

  for (const group of bySource.values()) {
    for (let i = 1; i < group.length; i++) uf.union(group[0], group[i]);
  }
  for (const group of bySink.values()) {
    for (let i = 1; i < group.length; i++) uf.union(group[0], group[i]);
  }

  const components = new Map<number, number[]>();
  for (let i = 0; i < edges.length; i++) {
    const root = uf.find(i);
    const list = components.get(root) ?? [];
    list.push(i);
    components.set(root, list);
  }

  for (const idxs of components.values()) {
    let hasContention = false;
    const sourceTotals = new Map<string, { sum: number; count: number; medium: string; id: EntityId }>();
    const sinkTotals = new Map<string, { sum: number; count: number; medium: string; id: EntityId }>();

    for (const idx of idxs) {
      const e = edges[idx];
      const sKey = `${e.medium}:${e.fromId}`;
      const prevS = sourceTotals.get(sKey) ?? { sum: 0, count: 0, medium: e.medium, id: e.fromId };
      prevS.sum += e.desired;
      prevS.count += 1;
      sourceTotals.set(sKey, prevS);

      const tKey = `${e.medium}:${e.toId}`;
      const prevT = sinkTotals.get(tKey) ?? { sum: 0, count: 0, medium: e.medium, id: e.toId };
      prevT.sum += e.desired;
      prevT.count += 1;
      sinkTotals.set(tKey, prevT);
    }

    for (const s of sourceTotals.values()) {
      if (s.count >= 2) {
        const ent = draft.entity(s.id);
        const avail = typeof ent?.v[s.medium] === 'number' ? (ent.v[s.medium] as number) : 0;
        if (s.sum > avail) {
          hasContention = true;
          break;
        }
      }
    }

    if (!hasContention) {
      for (const t of sinkTotals.values()) {
        if (t.count >= 2) {
          const ent = draft.entity(t.id);
          const qSpec = quantityRegistry.get(t.medium);
          const cur = typeof ent?.v[t.medium] === 'number' ? (ent.v[t.medium] as number) : 0;
          const lim =
            ent && typeof ent.limits[t.medium] === 'number'
              ? ent.limits[t.medium]
              : (qSpec?.max ?? Infinity);
          if (t.sum > Math.max(0, lim - cur)) {
            hasContention = true;
            break;
          }
        }
      }
    }

    if (hasContention) {
      const componentWatches = new Set<string>();
      for (const idx of idxs) {
        for (const w of edges[idx].watches) componentWatches.add(w);
      }
      const seenTasks = new Set<string>();
      for (const idx of idxs) {
        const e = edges[idx];
        if (seenTasks.has(e.task.key)) continue;
        seenTasks.add(e.task.key);
        draft.schedule(e.task.key, null, [...componentWatches], {
          kind: e.task.kind,
          subject: e.task.subject,
          params: e.task.params,
        });
        reports.push({
          taskKey: e.task.key,
          specId: e.spec.id,
          kind: 'flow',
          subjectId: e.task.subject,
          outcome: pending('flow-contention', `Simultaneous ${e.medium} flow contention suspended`),
        });
      }
      continue;
    }

    // No contention in this component: execute conserved transfers deterministically
    const movedByTask = new Map<string, { edge: CandidateFlowEdge; moved: number; watches: Set<string> }>();
    for (const idx of idxs) {
      const e = edges[idx];
      const qSpec = quantityRegistry.get(e.medium) ?? undefined;
      const moved = transfer(draft, e.medium, e.fromId, e.toId, e.desired, qSpec) ?? 0;
      const rec = movedByTask.get(e.task.key) ?? {
        edge: e,
        moved: 0,
        watches: new Set<string>(),
      };
      rec.moved += moved;
      for (const w of e.watches) rec.watches.add(w);
      movedByTask.set(e.task.key, rec);
    }

    for (const { edge: e, moved, watches } of movedByTask.values()) {
      const srcAfter = draft.entity(e.fromId);
      const dstAfter = draft.entity(e.toId);
      const qSpec = quantityRegistry.get(e.medium);
      const srcRem =
        typeof srcAfter?.v[e.medium] === 'number' ? (srcAfter.v[e.medium] as number) : 0;
      const dstCur =
        typeof dstAfter?.v[e.medium] === 'number' ? (dstAfter.v[e.medium] as number) : 0;
      const dstLim =
        dstAfter && typeof dstAfter.limits[e.medium] === 'number'
          ? dstAfter.limits[e.medium]
          : (qSpec?.max ?? Infinity);
      const canContinue = moved > 0 && srcRem > 0 && (dstCur < dstLim || Boolean(e.spec.overflowToRelation));
      const interval = Math.max(1, Math.round(e.spec.intervalTicks ?? 1));

      draft.schedule(e.task.key, canContinue ? draft.at + interval : null, [...watches], {
        kind: e.task.kind,
        subject: e.task.subject,
        params: e.task.params,
      });

      reports.push({
        taskKey: e.task.key,
        specId: e.spec.id,
        kind: 'flow',
        subjectId: e.task.subject,
        outcome: ok('flow-step', { medium: e.medium, moved }),
      });
    }
  }

  return reports;
}

function isEntityShelteredFromRain(draft: Draft, entityId: EntityId): boolean {
  if (holderOf(draft, entityId) !== null) return true;
  if (draft.first('inside', entityId) !== null) return true;
  const placeId = location(draft, entityId);
  if (!placeId) return false;
  const place = draft.entity(placeId);
  if (!place) return false;
  return (
    capable(place, 'shelter') ||
    place.v.shelter === 'indoor' ||
    place.v.roofed === true ||
    place.v.indoor === true
  );
}

function matchesAmbientCondition(
  draft: Draft,
  subjectId: EntityId,
  spec: ProcessSpec,
  ambient: AmbientField
): boolean {
  const cond = spec.ambientCondition;
  if (!cond) return true;
  if (cond.minTempC !== undefined && ambient.temperatureC < cond.minTempC) return false;
  if (cond.maxTempC !== undefined && ambient.temperatureC > cond.maxTempC) return false;
  if (cond.weatherIn && !cond.weatherIn.includes(ambient.weather)) return false;
  if (cond.weatherNotIn && cond.weatherNotIn.includes(ambient.weather)) return false;
  if (cond.unshelteredOnly && isEntityShelteredFromRain(draft, subjectId)) return false;
  return true;
}

function executeEquilibrateTask(
  draft: Draft,
  task: ScheduledTask,
  spec: ProcessSpec,
  ambient: AmbientField,
  quantityRegistry: QuantityRegistry,
  batchSteps = 1
): ProcessStepReport | null {
  const subject = draft.entity(task.subject);
  if (!subject || subject.lifecycle === 'retired') {
    draft.unschedule(task.key);
    return null;
  }

  const quantity = spec.quantity ?? 'warmth';
  const watches = new Set<string>(buildProcessWatches(spec, subject.id));

  if (!isProcessGateOpen(spec, subject, ambient)) {
    const seasonNext =
      spec.gate?.seasonIn && !spec.gate.seasonIn.includes(ambient.season)
        ? nextMatchingSeasonTick(draft, draft.at, spec.gate.seasonIn)
        : null;
    draft.schedule(task.key, seasonNext, [...watches], {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'equilibrate',
      subjectId: subject.id,
      outcome: ok('gate-closed'),
    };
  }

  if (!matchesAmbientCondition(draft, subject.id, spec, ambient)) {
    draft.schedule(task.key, null, [...watches], {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'equilibrate',
      subjectId: subject.id,
      outcome: ok('ambient-condition-unmet', { quantity, value: subject.v[quantity] ?? null }),
    };
  }

  const current = subject.v[quantity];
  if (current === null) {
    draft.schedule(task.key, null, [...watches], {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'equilibrate',
      subjectId: subject.id,
      outcome: pending('unresolved'),
    };
  }
  if (typeof current !== 'number') {
    draft.unschedule(task.key);
    return null;
  }

  const qSpec = quantityRegistry.get(quantity);
  const isAmbientRainMode =
    spec.conservationSource === 'ambient_rain' ||
    spec.ambientField === 'weather' ||
    spec.ambientField === 'weather_moisture';

  let target: number;
  if (spec.ambientField === 'temperatureC' || (quantity === 'warmth' && spec.targetValue === undefined)) {
    target = ambient.temperatureC;
  } else if (spec.ambientField === 'humidity') {
    target = ambient.humidity;
  } else if (spec.ambientField === 'windLevel') {
    target = ambient.windLevel;
  } else if (isAmbientRainMode) {
    if (ambient.weather === 'rain' && !isEntityShelteredFromRain(draft, subject.id)) {
      target = spec.targetValue ?? subject.limits[quantity] ?? 5;
    } else {
      target = 0;
    }
  } else {
    target = spec.targetValue ?? 0;
  }

  // Conservation guard: never conjure conserved stocks out of thin air without an ambient rain source
  if (qSpec?.conserved === true && target > current) {
    const allowedAmbientRainGain =
      isAmbientRainMode &&
      ambient.weather === 'rain' &&
      !isEntityShelteredFromRain(draft, subject.id);
    if (!allowedAmbientRainGain) {
      target = current;
    }
  }

  // Declarative shield guard (replaces hardcoded bud_vitality / frost_shield check)
  if (spec.shieldField && target < current) {
    const shield = typeof subject.v[spec.shieldField] === 'number' ? (subject.v[spec.shieldField] as number) : 0;
    if (shield > 0) {
      draft.schedule(task.key, null, [...watches], {
        kind: task.kind,
        subject: task.subject,
        params: task.params,
      });
      return {
        taskKey: task.key,
        specId: spec.id,
        kind: 'equilibrate',
        subjectId: subject.id,
        outcome: ok('shielded-at-rest', { quantity, value: current, shieldField: spec.shieldField }),
      };
    }
  }

  const clampedTarget = quantityRegistry.clamp(quantity, target, subject.limits[quantity]);
  if (current === clampedTarget) {
    // Zero-cost sleep when already at ambient target
    draft.schedule(task.key, null, [...watches], {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'equilibrate',
      subjectId: subject.id,
      outcome: ok('at-equilibrium', { quantity, value: current }),
    };
  }

  const steps = Math.max(1, Math.floor(batchSteps));
  const rate = Math.max(0.0001, Math.abs(spec.ratePerStep ?? 1)) * steps;
  const rawNext =
    current < clampedTarget
      ? Math.min(clampedTarget, current + rate)
      : Math.max(clampedTarget, current - rate);
  const nextVal = quantityRegistry.clamp(quantity, rawNext, subject.limits[quantity]);

  const patch: Record<string, ScalarValue> = { [quantity]: nextVal };
  if (nextVal === 0 && spec.transitionOnZero) {
    for (const [k, v] of Object.entries(spec.transitionOnZero)) {
      patch[k] = v;
    }
  }
  draft.alter(subject.id, patch);

  const interval = Math.max(1, Math.round(spec.intervalTicks ?? 1));
  const reachedTarget = nextVal === clampedTarget;
  draft.schedule(task.key, reachedTarget ? null : draft.at + interval, [...watches], {
    kind: task.kind,
    subject: task.subject,
    params: task.params,
  });

  return {
    taskKey: task.key,
    specId: spec.id,
    kind: 'equilibrate',
    subjectId: subject.id,
    outcome: ok('equilibrated-step', {
      quantity,
      before: current,
      after: nextVal,
      reachedTarget,
      steps,
    }),
  };
}

function matchesPlaceTraits(
  ent: EntityState,
  requiredTraits?: Record<string, ScalarValue>
): boolean {
  if (!requiredTraits) return true;
  for (const [k, expected] of Object.entries(requiredTraits)) {
    if (ent.v[k] !== expected) return false;
  }
  return true;
}

function executeMetabolismTask(
  draft: Draft,
  task: ScheduledTask,
  spec: ProcessSpec,
  ambient: AmbientField,
  quantityRegistry: QuantityRegistry,
  batchSteps = 1
): ProcessStepReport | null {
  const subject = draft.entity(task.subject);
  if (!subject || subject.lifecycle === 'retired') {
    draft.unschedule(task.key);
    return null;
  }

  const watches = buildProcessWatches(spec, subject.id);
  const interval = Math.max(1, Math.round(spec.intervalTicks ?? 60));

  if (spec.seasonFilter && !spec.seasonFilter.includes(ambient.season)) {
    const nextSeasonDue = nextMatchingSeasonTick(draft, draft.at, spec.seasonFilter);
    draft.schedule(task.key, nextSeasonDue, watches, {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'metabolism',
      subjectId: subject.id,
      outcome: ok('out-of-season'),
    };
  }

  if (spec.weatherFilter && !spec.weatherFilter.includes(ambient.weather)) {
    draft.schedule(task.key, null, watches, {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'metabolism',
      subjectId: subject.id,
      outcome: ok('weather-filtered'),
    };
  }

  if (!isProcessGateOpen(spec, subject, ambient)) {
    const seasonNext =
      spec.gate?.seasonIn && !spec.gate.seasonIn.includes(ambient.season)
        ? nextMatchingSeasonTick(draft, draft.at, spec.gate.seasonIn)
        : null;
    draft.schedule(task.key, seasonNext, watches, {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'metabolism',
      subjectId: subject.id,
      outcome: ok('gate-closed'),
    };
  }

  if (!matchesAmbientCondition(draft, subject.id, spec, ambient)) {
    draft.schedule(task.key, null, watches, {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'metabolism',
      subjectId: subject.id,
      outcome: ok('ambient-condition-unmet'),
    };
  }

  // Declarative field blocker (replaces hardcoded frostbitten / blossoms check)
  if (
    spec.blockedByField &&
    subject.v[spec.blockedByField.field] === spec.blockedByField.equals
  ) {
    if (spec.blockedByField.fallbackPatchV) {
      const needsPatch = Object.entries(spec.blockedByField.fallbackPatchV).some(
        ([k, v]) => subject.v[k] !== v
      );
      if (needsPatch) {
        draft.alter(subject.id, spec.blockedByField.fallbackPatchV);
      }
    }
    draft.schedule(
      task.key,
      null,
      [...new Set([...watches, `v:${subject.id}:${spec.blockedByField.field}`])],
      {
        kind: task.kind,
        subject: task.subject,
        params: task.params,
      }
    );
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'metabolism',
      subjectId: subject.id,
      outcome: ok('blocked-by-field', { field: spec.blockedByField.field }),
    };
  }

  const steps = Math.max(1, Math.floor(batchSteps));
  let nextVal: number | undefined;
  let hitFloor = false;
  let spawnedId: EntityId | null = null;

  for (let stepIdx = 0; stepIdx < steps; stepIdx++) {
    const curSub = draft.entity(subject.id);
    if (!curSub || curSub.lifecycle === 'retired') break;

    if (spec.quantity && typeof spec.deltaPerCycle === 'number' && spec.deltaPerCycle !== 0) {
      const cur =
        typeof curSub.v[spec.quantity] === 'number' ? (curSub.v[spec.quantity] as number) : 0;
      const raw = cur + spec.deltaPerCycle;
      const qSpec = quantityRegistry.get(spec.quantity);
      const min = qSpec?.min ?? 0;
      const max =
        spec.clampToLimits !== false
          ? (curSub.limits[spec.quantity] ?? qSpec?.max ?? Infinity)
          : Infinity;
      nextVal = Math.max(min, Math.min(max, raw));
      if (spec.deltaPerCycle < 0 && nextVal <= min) {
        hitFloor = true;
      }
      if (nextVal !== cur) {
        draft.alter(subject.id, { [spec.quantity]: nextVal });
      }
    }

    if (spec.spawn) {
      const sp = spec.spawn;
      const refreshed = draft.entity(subject.id)!;
      const avail =
        typeof refreshed.v[sp.costQuantity] === 'number'
          ? (refreshed.v[sp.costQuantity] as number)
          : 0;
      if (avail >= sp.minSourceAmount && avail >= sp.costAmount) {
        let targetPlaceId: EntityId | null = null;
        if (sp.targetEntity && draft.entity(sp.targetEntity)) {
          targetPlaceId = sp.targetEntity;
        } else if (sp.targetRelation) {
          const directLinks = draft.links(sp.targetRelation, subject.id, null);
          const subjectPlace = location(draft, subject.id);
          const placeLinks =
            directLinks.length > 0
              ? directLinks
              : subjectPlace
                ? draft.links(sp.targetRelation, subjectPlace, null)
                : [];
          const candidates = placeLinks
            .map((r) => draft.entity(r.to))
            .filter((e): e is EntityState => Boolean(e && e.lifecycle !== 'retired'));
          const preferred = sp.targetPlaceTraits
            ? candidates.find((e) => matchesPlaceTraits(e, sp.targetPlaceTraits))
            : candidates[0];
          targetPlaceId = preferred?.id ?? null;
        } else {
          targetPlaceId = location(draft, subject.id);
        }

        if (targetPlaceId) {
          draft.alter(subject.id, { [sp.costQuantity]: avail - sp.costAmount });

          const existingAtTarget =
            sp.mergeIntoExistingKind !== false
              ? draft
                  .links('at', null, targetPlaceId)
                  .map((r) => draft.entity(r.from))
                  .find(
                    (e): e is EntityState =>
                      Boolean(
                        e &&
                          e.lifecycle === 'active' &&
                          e.kind === sp.spawnKind &&
                          e.v.dispersed !== true
                      )
                  )
              : undefined;

          if (existingAtTarget) {
            const mergedPatch: Record<string, ScalarValue> = {};
            let anyChanged = false;
            for (const [k, v] of Object.entries(sp.spawnV)) {
              if (typeof v === 'number' && typeof existingAtTarget.v[k] === 'number') {
                const lim = existingAtTarget.limits[k] ?? Infinity;
                const updatedNum = Math.min(lim, (existingAtTarget.v[k] as number) + v);
                if (updatedNum !== existingAtTarget.v[k]) anyChanged = true;
                mergedPatch[k] = updatedNum;
              } else if (existingAtTarget.v[k] === undefined) {
                mergedPatch[k] = v;
                anyChanged = true;
              }
            }
            if (anyChanged) {
              draft.alter(existingAtTarget.id, mergedPatch);
            }
            spawnedId = existingAtTarget.id;
            // If batched and existing merged entity is already saturated, stop repeating early
            if (steps > 1 && !anyChanged && !spec.quantity) {
              break;
            }
          } else {
            const created = draft.spawnEntity({
              prefix: sp.spawnKind,
              label: sp.spawnLabel,
              kind: sp.spawnKind,
              caps: [...sp.spawnCaps] as CapabilityName[],
              v: copy(sp.spawnV),
              limits: copy(sp.spawnLimits ?? {}),
            });
            draft.link('at', created.id, targetPlaceId);
            attachProcessesForEntity(draft, created.id);
            spawnedId = created.id;

            for (const person of draft.byCap('person')) {
              if (person.lifecycle === 'active' && location(draft, person.id) === targetPlaceId) {
                draft.notice({
                  who: person.id,
                  placeId: targetPlaceId,
                  mode: 'seen',
                  topic: 'spawn',
                  subject: created.id,
                  detail: { kind: created.kind, label: created.label, v: copy(created.v) },
                  salience: 2,
                });
              }
            }
          }
        }
      } else if (steps > 1 && !spec.quantity) {
        break;
      }
    }
    if (hitFloor && !spec.spawn) break;
  }

  const stillAlive = draft.entity(subject.id);
  if (stillAlive && stillAlive.lifecycle !== 'retired') {
    draft.schedule(task.key, hitFloor && !spec.spawn ? null : draft.at + interval, watches, {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
  }

  return {
    taskKey: task.key,
    specId: spec.id,
    kind: 'metabolism',
    subjectId: subject.id,
    outcome: ok('metabolism-step', {
      ...(spec.quantity && nextVal !== undefined ? { [spec.quantity]: nextVal } : {}),
      ...(spawnedId ? { spawnedId } : {}),
      steps,
    }),
  };
}

function compareThreshold(
  val: ScalarValue | undefined,
  op: ProcessSpec['operator'],
  threshold: number | undefined
): boolean {
  if (threshold === undefined || op === undefined) return false;
  if (typeof val !== 'number') return false;
  switch (op) {
    case '<=':
      return val <= threshold;
    case '>=':
      return val >= threshold;
    case '==':
      return val === threshold;
    case '<':
      return val < threshold;
    case '>':
      return val > threshold;
    default:
      return false;
  }
}

function executeBifurcateTask(
  draft: Draft,
  task: ScheduledTask,
  spec: ProcessSpec,
  options: { isOfflineCatchup?: boolean }
): ProcessStepReport | null {
  const subject = draft.entity(task.subject);
  if (!subject || subject.lifecycle === 'retired') {
    draft.unschedule(task.key);
    return null;
  }

  const watchQ = spec.watchQuantity;
  if (!watchQ || !spec.transition) {
    draft.unschedule(task.key);
    return null;
  }

  const watches = buildProcessWatches(spec, subject.id);
  const currentVal = subject.v[watchQ];
  const triggered = compareThreshold(currentVal, spec.operator ?? '<=', spec.threshold);
  const latchKey = `proc:latched:${spec.id}:${subject.id}`;
  const isLatched =
    (spec.latchField ? subject.v[spec.latchField] === true : false) ||
    draft.read<boolean>(latchKey) === true;

  if (!triggered) {
    // Re-arm latch when value leaves threshold region unless `oncePerThreshold` is true
    if (isLatched && spec.oncePerThreshold !== true) {
      draft.write(latchKey, false);
    }
    // If an active omen existed for this target and condition was averted before/at window close, mark averted
    for (const omen of listActiveOmens(draft, subject.id)) {
      if (draft.at >= omen.windowClosesAt) {
        resolveOmen(draft, omen.id, 'averted');
      }
    }
    draft.schedule(task.key, null, watches, {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'bifurcate',
      subjectId: subject.id,
      outcome: ok('below-bifurcation-trigger'),
    };
  }

  if (isLatched) {
    draft.schedule(task.key, null, watches, {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'bifurcate',
      subjectId: subject.id,
      outcome: ok('bifurcation-latched'),
    };
  }

  const proposedTier = spec.consequenceTier ?? 'L2';
  const audit = auditTransitionConsequence(draft, {
    targetId: subject.id,
    proposedTier,
    transition: spec.transition,
    fallbackL2Transition: spec.fallbackL2Transition,
    isOfflineCatchup: options.isOfflineCatchup,
    isTagDrivenExpiry: Boolean(subject.tags?.includes('tag_expiry')),
  });

  if (audit.allowed) {
    for (const omen of listActiveOmens(draft, subject.id)) {
      if (tierRank(omen.tier) >= tierRank(audit.effectiveTier) && draft.at >= omen.windowClosesAt) {
        resolveOmen(draft, omen.id, 'accepted');
      }
    }
    applyProcessTransition(draft, subject.id, spec.transition, spec.id);
    draft.write(latchKey, true);
    if (spec.latchField && draft.entity(subject.id)?.lifecycle !== 'retired') {
      draft.alter(subject.id, { [spec.latchField]: true });
    }

    const afterEnt = draft.entity(subject.id);
    if (afterEnt && afterEnt.lifecycle !== 'retired') {
      draft.schedule(task.key, null, watches, {
        kind: task.kind,
        subject: task.subject,
        params: task.params,
      });
    } else {
      draft.unschedule(task.key);
    }

    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'bifurcate',
      subjectId: subject.id,
      outcome: ok('bifurcated', {
        effectiveTier: audit.effectiveTier,
        reasonCode: audit.reasonCode,
      }),
    };
  }

  if (audit.degradedAlternative) {
    applyProcessTransition(draft, subject.id, audit.degradedAlternative, `${spec.id}:degraded`);
    draft.write(latchKey, true);
    if (spec.latchField && draft.entity(subject.id)?.lifecycle !== 'retired') {
      draft.alter(subject.id, { [spec.latchField]: true });
    }
    const afterEnt = draft.entity(subject.id);
    if (afterEnt && afterEnt.lifecycle !== 'retired') {
      draft.schedule(task.key, null, watches, {
        kind: task.kind,
        subject: task.subject,
        params: task.params,
      });
    }
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'bifurcate',
      subjectId: subject.id,
      outcome: ok('bifurcated-degraded', {
        effectiveTier: audit.effectiveTier,
        reasonCode: audit.reasonCode,
      }),
    };
  }

  if (audit.reasonCode === 'omen-window-open') {
    const futureCloses = listActiveOmens(draft, subject.id)
      .map((o) => o.windowClosesAt)
      .filter((at) => at > draft.at)
      .sort((a, b) => a - b);
    const nextCheck = futureCloses.length > 0 ? futureCloses[0] : null;
    draft.schedule(task.key, nextCheck, watches, {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'bifurcate',
      subjectId: subject.id,
      outcome: pending('omen-window-open', `Waiting for omen window on ${subject.id}`),
    };
  }

  draft.schedule(task.key, null, watches, {
    kind: task.kind,
    subject: task.subject,
    params: task.params,
  });
  return {
    taskKey: task.key,
    specId: spec.id,
    kind: 'bifurcate',
    subjectId: subject.id,
    outcome: pending(audit.reasonCode, `Bifurcation gated by ${audit.reasonCode}`),
  };
}

export interface ExecuteProcessesOptions {
  quantityRegistry?: QuantityRegistry;
  isOfflineCatchup?: boolean;
  batchStepsByTask?: Record<string, number>;
}

export function executeDueProcesses(
  draft: Draft,
  dueTaskKeys: string[],
  options: ExecuteProcessesOptions = {}
): ProcessStepReport[] {
  const procTaskKeys = dueTaskKeys.filter((k) => k.startsWith('p:proc:')).sort();
  if (procTaskKeys.length === 0) return [];

  const ambient = getAmbientField(draft, draft.at);
  const quantityRegistry = options.quantityRegistry ?? QuantityRegistry.fromTables(draft);

  const flowBatch: Array<{ task: ScheduledTask; spec: ProcessSpec }> = [];
  const otherTasks: Array<{ task: ScheduledTask; spec: ProcessSpec }> = [];

  for (const key of procTaskKeys) {
    const task = draft.read<ScheduledTask>(key);
    if (!task) continue;
    const specId =
      typeof task.params?.specId === 'string'
        ? task.params.specId
        : key.split(':')[2];
    const spec = resolveProcessSpecAt(draft, specId, draft.at);
    if (!spec) {
      draft.unschedule(key);
      continue;
    }
    if (spec.kind === 'flow') {
      flowBatch.push({ task, spec });
    } else {
      otherTasks.push({ task, spec });
    }
  }

  const reports: ProcessStepReport[] = [];

  if (flowBatch.length > 0) {
    reports.push(...executeFlowBatch(draft, flowBatch, ambient, quantityRegistry));
  }

  // Run equilibrate & metabolism before bifurcate so same-tick threshold crossings are audited cleanly
  const nonBifurcate = otherTasks.filter((x) => x.spec.kind !== 'bifurcate');
  const bifurcates = otherTasks.filter((x) => x.spec.kind === 'bifurcate');

  for (const { task, spec } of nonBifurcate) {
    const steps = options.batchStepsByTask?.[task.key] ?? 1;
    if (spec.kind === 'equilibrate') {
      const r = executeEquilibrateTask(draft, task, spec, ambient, quantityRegistry, steps);
      if (r) reports.push(r);
    } else if (spec.kind === 'metabolism') {
      const r = executeMetabolismTask(draft, task, spec, ambient, quantityRegistry, steps);
      if (r) reports.push(r);
    } else if (isExtendedProcessKind(spec.kind)) {
      const r = executeExtendedProcessTask(
        draft,
        task,
        spec,
        ambient,
        quantityRegistry,
        buildProcessWatches(spec, task.subject),
        { isOfflineCatchup: options.isOfflineCatchup }
      );
      if (r) reports.push(r);
    }
  }

  for (const { task, spec } of bifurcates) {
    const r = executeBifurcateTask(draft, task, spec, {
      isOfflineCatchup: options.isOfflineCatchup,
    });
    if (r) reports.push(r);
  }

  return reports;
}
