import type {
  AmbientField,
  CustomOperatorAstEffect,
  CustomOperatorAstExpr,
  CustomOperatorAstSpec,
  EntityId,
  EntityState,
  ExtendedProcessKind,
  PhysicsOperatorPolicy,
  ProcessSpec,
  QuantitySpec,
  RelationKind,
  ScheduledTask,
  Tick,
} from '../types.ts';
import {
  blocked,
  copy,
  demand,
  Draft,
  location,
  ok,
  Tables,
  transfer,
} from '../kernel/index.ts';
import { QuantityRegistry } from './quantities.ts';
import { auditTransitionConsequence } from './consequence-policy.ts';
import {
  isProcessGateOpen,
  processTaskKey,
  scheduleProcessForEntity,
  type ProcessStepReport,
} from './processes.ts';

export const PHYSICS_OPERATOR_POLICY_KEY = 'policy:physicsOperators';
export const CUSTOM_AST_MAX_STEPS = 128;
export const CUSTOM_AST_MAX_DEPTH = 12;

export const EXTENDED_PROCESS_KINDS: readonly ExtendedProcessKind[] = [
  'coupled_exchange',
  'spatial_diffusion',
  'wave_cycle',
  'custom_ast',
];

export function isExtendedProcessKind(kind: string): kind is ExtendedProcessKind {
  return (
    kind === 'coupled_exchange' ||
    kind === 'spatial_diffusion' ||
    kind === 'wave_cycle' ||
    kind === 'custom_ast'
  );
}

export function getPhysicsOperatorPolicy(source: Tables | Draft): PhysicsOperatorPolicy {
  const stored =
    source instanceof Draft
      ? source.read<PhysicsOperatorPolicy>(PHYSICS_OPERATOR_POLICY_KEY)
      : source.getRecord<PhysicsOperatorPolicy>(PHYSICS_OPERATOR_POLICY_KEY);
  if (stored && typeof stored.allowCustomPhysicsAst === 'boolean') {
    return copy(stored);
  }
  return {
    allowCustomPhysicsAst: false,
    version: 1,
    updatedAt: 0,
  };
}

export function setPhysicsOperatorPolicy(
  draft: Draft,
  patch: { allowCustomPhysicsAst: boolean }
): PhysicsOperatorPolicy {
  const prev = getPhysicsOperatorPolicy(draft);
  const next: PhysicsOperatorPolicy = {
    allowCustomPhysicsAst: Boolean(patch.allowCustomPhysicsAst),
    version: prev.version + 1,
    updatedAt: draft.at,
  };
  draft.write(PHYSICS_OPERATOR_POLICY_KEY, next);
  return next;
}

/**
 * Versioned ProcessSpec Evolution (`Phase 0.4`):
 * Upgrades a registered `ProcessSpec` in-place while archiving prior versions in `proc_history:${specId}`
 * with `effectiveAt` so `v1 -> v2` affects only ticks `>= effectiveAt`, never mutating historical replay.
 */
export function upgradeProcessSpec(
  draft: Draft,
  specId: string,
  nextSpec: Omit<ProcessSpec, 'id'> & { id?: string }
): ProcessSpec {
  const prev = draft.read<ProcessSpec>(`proc:${specId}`);
  demand(prev !== null, `missing-process-spec:${specId}`);

  const prevVersion = prev.version ?? 1;
  const effectiveAt = nextSpec.effectiveAt ?? draft.at;
  demand(effectiveAt >= draft.at, `backward-process-upgrade:${effectiveAt}<${draft.at}`);

  const historyKey = `proc_history:${specId}`;
  const history = draft.read<ProcessSpec[]>(historyKey) ?? [];
  const archivedPrev: ProcessSpec = {
    ...copy(prev),
    version: prevVersion,
    effectiveAt: prev.effectiveAt ?? 0,
  };

  const upgraded: ProcessSpec = {
    ...copy(nextSpec as ProcessSpec),
    id: specId,
    version: nextSpec.version ?? prevVersion + 1,
    effectiveAt,
  };

  draft.write(historyKey, [...history, archivedPrev]);
  draft.write(`proc:${specId}`, upgraded);

  // Reschedule existing targets cleanly when due at/after effectiveAt
  const targetIds = new Set<EntityId>();
  if (upgraded.subjectId) {
    targetIds.add(upgraded.subjectId);
  } else if (upgraded.subjectCap) {
    for (const ent of draft.byCap(upgraded.subjectCap)) {
      if (ent.lifecycle !== 'retired') targetIds.add(ent.id);
    }
  }
  for (const sid of targetIds) {
    const existingTask = draft.read<ScheduledTask>(processTaskKey(specId, sid));
    if (existingTask) {
      const nextDue = Math.max(effectiveAt, draft.at + Math.max(1, Math.round(upgraded.intervalTicks ?? 1)));
      scheduleProcessForEntity(draft, upgraded, sid, nextDue);
    }
  }

  return upgraded;
}

/**
 * Resolves the ProcessSpec version active at tick `at` (`effectiveAt <= at`),
 * ensuring versioned upgrades (`v1 -> v2`) never overwrite earlier-tick behavior.
 */
export function resolveProcessSpecAt(
  source: Tables | Draft,
  specId: string,
  at: Tick
): ProcessSpec | null {
  const latest =
    source instanceof Draft
      ? source.read<ProcessSpec>(`proc:${specId}`)
      : source.getRecord<ProcessSpec>(`proc:${specId}`);
  if (!latest) return null;

  const latestEff = latest.effectiveAt ?? 0;
  if (at >= latestEff) return latest;

  const history =
    (source instanceof Draft
      ? source.read<ProcessSpec[]>(`proc_history:${specId}`)
      : source.getRecord<ProcessSpec[]>(`proc_history:${specId}`)) ?? [];

  let chosen: ProcessSpec | null = null;
  for (const item of history) {
    const eff = item.effectiveAt ?? 0;
    if (eff <= at) {
      if (!chosen || (item.version ?? 1) >= (chosen.version ?? 1)) {
        chosen = item;
      }
    }
  }
  return chosen ?? latest;
}

const VALID_BINARY_FNS = new Set(['+', '-', '*', '/', 'min', 'max']);
const VALID_UNARY_FNS = new Set(['abs', 'neg', 'sin', 'cos']);
const VALID_CMP_OPS = new Set(['<', '<=', '==', '>=', '>']);
const VALID_AMBIENT_FIELDS = new Set(['temperatureC', 'humidity', 'windLevel', 'tick']);

function validateAstExpr(
  expr: unknown,
  depth: number,
  knownVars: Set<string>,
  errors: string[]
): void {
  if (depth > CUSTOM_AST_MAX_DEPTH) {
    errors.push(`custom-ast-depth-exceeded:${depth}>${CUSTOM_AST_MAX_DEPTH}`);
    return;
  }
  if (!expr || typeof expr !== 'object' || Array.isArray(expr)) {
    errors.push('custom-ast-invalid-node');
    return;
  }
  const node = expr as Record<string, unknown>;
  const op = node.op;
  if (typeof op !== 'string') {
    errors.push('custom-ast-missing-op');
    return;
  }

  switch (op) {
    case 'const':
      if (typeof node.value !== 'number' || !Number.isFinite(node.value)) {
        errors.push('custom-ast-invalid-const');
      }
      return;
    case 'get_v':
    case 'get_limit':
      if (typeof node.field !== 'string' || !/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(node.field)) {
        errors.push(`custom-ast-invalid-field:${String(node.field)}`);
      }
      if (node.target !== undefined && node.target !== 'subject' && node.target !== 'neighbor') {
        errors.push(`custom-ast-invalid-target:${String(node.target)}`);
      }
      return;
    case 'get_ambient':
      if (typeof node.field !== 'string' || !VALID_AMBIENT_FIELDS.has(node.field)) {
        errors.push(`custom-ast-invalid-ambient:${String(node.field)}`);
      }
      return;
    case 'var':
      if (typeof node.name !== 'string' || !knownVars.has(node.name)) {
        errors.push(`custom-ast-unknown-var:${String(node.name)}`);
      }
      return;
    case 'binary':
      if (typeof node.fn !== 'string' || !VALID_BINARY_FNS.has(node.fn)) {
        errors.push(`custom-ast-invalid-binary:${String(node.fn)}`);
      }
      validateAstExpr(node.left, depth + 1, knownVars, errors);
      validateAstExpr(node.right, depth + 1, knownVars, errors);
      return;
    case 'unary':
      if (typeof node.fn !== 'string' || !VALID_UNARY_FNS.has(node.fn)) {
        errors.push(`custom-ast-invalid-unary:${String(node.fn)}`);
      }
      validateAstExpr(node.arg, depth + 1, knownVars, errors);
      return;
    case 'clamp':
      validateAstExpr(node.value, depth + 1, knownVars, errors);
      validateAstExpr(node.min, depth + 1, knownVars, errors);
      validateAstExpr(node.max, depth + 1, knownVars, errors);
      return;
    case 'compare':
      if (typeof node.cmp !== 'string' || !VALID_CMP_OPS.has(node.cmp)) {
        errors.push(`custom-ast-invalid-compare:${String(node.cmp)}`);
      }
      validateAstExpr(node.left, depth + 1, knownVars, errors);
      validateAstExpr(node.right, depth + 1, knownVars, errors);
      return;
    case 'if':
      validateAstExpr(node.cond, depth + 1, knownVars, errors);
      validateAstExpr(node.then, depth + 1, knownVars, errors);
      validateAstExpr(node.else, depth + 1, knownVars, errors);
      return;
    default:
      errors.push(`custom-ast-forbidden-op:${op}`);
  }
}

export function validateCustomOperatorAst(
  ast: CustomOperatorAstSpec | undefined,
  quantityMap: Map<string, QuantitySpec>
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!ast || typeof ast !== 'object') {
    return { valid: false, errors: ['custom-ast-missing'] };
  }
  if (ast.astVersion !== 1) {
    errors.push(`custom-ast-unsupported-version:${String(ast.astVersion)}`);
  }
  if (ast.maxSteps !== undefined) {
    if (
      typeof ast.maxSteps !== 'number' ||
      !Number.isFinite(ast.maxSteps) ||
      ast.maxSteps < 1 ||
      ast.maxSteps > CUSTOM_AST_MAX_STEPS
    ) {
      errors.push(`custom-ast-invalid-max-steps:${String(ast.maxSteps)}`);
    }
  }
  if (!Array.isArray(ast.effects) || ast.effects.length === 0 || ast.effects.length > 8) {
    errors.push('custom-ast-invalid-effects-count');
    return { valid: false, errors };
  }

  const knownVars = new Set<string>();
  if (ast.bindings !== undefined) {
    if (!Array.isArray(ast.bindings) || ast.bindings.length > 16) {
      errors.push('custom-ast-invalid-bindings');
    } else {
      for (const b of ast.bindings) {
        if (!b || typeof b.name !== 'string' || !/^[a-zA-Z_][a-zA-Z0-9_]{0,31}$/.test(b.name)) {
          errors.push(`custom-ast-invalid-binding-name:${String(b?.name)}`);
          continue;
        }
        validateAstExpr(b.expr, 1, knownVars, errors);
        knownVars.add(b.name);
      }
    }
  }

  for (const eff of ast.effects) {
    if (!eff || typeof eff !== 'object') {
      errors.push('custom-ast-invalid-effect');
      continue;
    }
    const qSpec = quantityMap.get(eff.quantity);
    if (!qSpec) {
      errors.push(`custom-ast-unregistered-quantity:${String(eff.quantity)}`);
      continue;
    }
    if (eff.kind === 'set_delta') {
      // Conserved quantities MUST NEVER be modified via ungrounded set_delta!
      if (qSpec.conserved) {
        errors.push(`custom-ast-conservation-violation:${eff.quantity}`);
      }
      validateAstExpr(eff.delta, 1, knownVars, errors);
    } else if (eff.kind === 'transfer_conserved') {
      validateAstExpr(eff.amount, 1, knownVars, errors);
    } else {
      errors.push(`custom-ast-unknown-effect:${String((eff as { kind?: unknown }).kind)}`);
    }
  }

  return { valid: errors.length === 0, errors };
}

interface AstEvalEnv {
  subject: EntityState;
  neighbor: EntityState | null;
  ambient: AmbientField;
  tick: Tick;
  vars: Map<string, number>;
  stepsRemaining: number;
}

function evalAstExpr(expr: CustomOperatorAstExpr, env: AstEvalEnv, depth = 1): number {
  if (depth > CUSTOM_AST_MAX_DEPTH) {
    throw new Error('custom-ast-depth-limit');
  }
  if (env.stepsRemaining <= 0) {
    throw new Error('custom-ast-step-limit');
  }
  env.stepsRemaining -= 1;

  switch (expr.op) {
    case 'const':
      return expr.value;
    case 'get_v': {
      const target = expr.target === 'neighbor' ? env.neighbor : env.subject;
      const val = target?.v[expr.field];
      return typeof val === 'number' && Number.isFinite(val) ? val : 0;
    }
    case 'get_limit': {
      const target = expr.target === 'neighbor' ? env.neighbor : env.subject;
      const val = target?.limits[expr.field];
      return typeof val === 'number' && Number.isFinite(val) ? val : 0;
    }
    case 'get_ambient': {
      if (expr.field === 'tick') return env.tick;
      return env.ambient[expr.field];
    }
    case 'var': {
      const val = env.vars.get(expr.name);
      if (val === undefined) throw new Error(`custom-ast-unbound:${expr.name}`);
      return val;
    }
    case 'unary': {
      const a = evalAstExpr(expr.arg, env, depth + 1);
      if (expr.fn === 'abs') return Math.abs(a);
      if (expr.fn === 'neg') return -a;
      if (expr.fn === 'sin') return Math.sin(a);
      return Math.cos(a);
    }
    case 'binary': {
      const l = evalAstExpr(expr.left, env, depth + 1);
      const r = evalAstExpr(expr.right, env, depth + 1);
      if (expr.fn === '+') return l + r;
      if (expr.fn === '-') return l - r;
      if (expr.fn === '*') return l * r;
      if (expr.fn === '/') {
        if (Math.abs(r) < 1e-12) throw new Error('custom-ast-div-zero');
        return l / r;
      }
      if (expr.fn === 'min') return Math.min(l, r);
      return Math.max(l, r);
    }
    case 'clamp': {
      const v = evalAstExpr(expr.value, env, depth + 1);
      const lo = evalAstExpr(expr.min, env, depth + 1);
      const hi = evalAstExpr(expr.max, env, depth + 1);
      return Math.max(lo, Math.min(hi, v));
    }
    case 'compare': {
      const l = evalAstExpr(expr.left, env, depth + 1);
      const r = evalAstExpr(expr.right, env, depth + 1);
      if (expr.cmp === '<') return l < r ? 1 : 0;
      if (expr.cmp === '<=') return l <= r ? 1 : 0;
      if (expr.cmp === '==') return Math.abs(l - r) < 1e-9 ? 1 : 0;
      if (expr.cmp === '>=') return l >= r ? 1 : 0;
      return l > r ? 1 : 0;
    }
    case 'if': {
      const c = evalAstExpr(expr.cond, env, depth + 1);
      return c !== 0
        ? evalAstExpr(expr.then, env, depth + 1)
        : evalAstExpr(expr.else, env, depth + 1);
    }
  }
}

function findPartnerEntity(
  draft: Draft,
  subjectId: EntityId,
  viaRelation?: RelationKind
): EntityState | null {
  if (viaRelation) {
    const out = draft.links(viaRelation, subjectId, null);
    for (const edge of out) {
      const ent = draft.entity(edge.to);
      if (ent && ent.lifecycle === 'active' && ent.id !== subjectId) return ent;
    }
    const inc = draft.links(viaRelation, null, subjectId);
    for (const edge of inc) {
      const ent = draft.entity(edge.from);
      if (ent && ent.lifecycle === 'active' && ent.id !== subjectId) return ent;
    }
    return null;
  }

  // Default fallback: partner linked via 'on' or co-located at the same place
  const onBase = draft.first('on', subjectId);
  if (onBase) {
    const ent = draft.entity(onBase);
    if (ent && ent.lifecycle === 'active') return ent;
  }
  const placeId = location(draft, subjectId);
  if (placeId) {
    const coLocated = draft
      .links('at', null, placeId)
      .map((r) => draft.entity(r.from))
      .find((e): e is EntityState => Boolean(e && e.lifecycle === 'active' && e.id !== subjectId));
    if (coLocated) return coLocated;
  }
  return null;
}

/**
 * Tier 1 Extended Operator: `coupled_exchange`
 * Paired quantity coupling/exchange between linked or co-located entities.
 * Conserved quantities strictly use `transfer()` to preserve totals.
 */
function executeCoupledExchangeTask(
  draft: Draft,
  task: ScheduledTask,
  spec: ProcessSpec,
  ambient: AmbientField,
  quantityRegistry: QuantityRegistry,
  watches: string[]
): ProcessStepReport | null {
  const subject = draft.entity(task.subject);
  if (!subject || subject.lifecycle === 'retired') {
    draft.unschedule(task.key);
    return null;
  }

  const interval = Math.max(1, Math.round(spec.intervalTicks ?? 5));
  if (!isProcessGateOpen(spec, subject, ambient)) {
    draft.schedule(task.key, null, watches, {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'coupled_exchange',
      subjectId: subject.id,
      outcome: ok('gate-closed'),
    };
  }

  const primaryQ = spec.quantity ?? 'warmth';
  const secondaryQ = spec.secondaryQuantity ?? primaryQ;
  const partner = findPartnerEntity(draft, subject.id, spec.viaRelation);
  if (!partner) {
    draft.schedule(task.key, null, watches, {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'coupled_exchange',
      subjectId: subject.id,
      outcome: ok('no-coupled-partner'),
    };
  }

  const primarySpec = quantityRegistry.get(primaryQ);
  const secondarySpec = quantityRegistry.get(secondaryQ);
  const mode =
    spec.couplingMode ??
    (primarySpec?.conserved ? 'conserved_transfer' : 'proportional_sync');
  const ratio = Math.max(0.01, Math.min(2, spec.exchangeRatio ?? 0.25));
  const rate = Math.max(0.01, spec.ratePerStep ?? 1);
  const fullWatches = [...new Set([...watches, `v:${partner.id}:${secondaryQ}`, `e:${partner.id}`])];

  if (mode === 'conserved_transfer') {
    const a = typeof subject.v[primaryQ] === 'number' ? (subject.v[primaryQ] as number) : 0;
    const b = typeof partner.v[primaryQ] === 'number' ? (partner.v[primaryQ] as number) : 0;
    const diff = a - b;
    if (Math.abs(diff) < 1e-6) {
      draft.schedule(task.key, null, fullWatches, {
        kind: task.kind,
        subject: task.subject,
        params: task.params,
      });
      return {
        taskKey: task.key,
        specId: spec.id,
        kind: 'coupled_exchange',
        subjectId: subject.id,
        outcome: ok('coupled-at-equilibrium', { quantity: primaryQ, moved: 0 }),
      };
    }
    const desired = Math.min(rate, Math.abs(diff) * Math.min(0.5, ratio));
    const moved =
      diff > 0
        ? (transfer(draft, primaryQ, subject.id, partner.id, desired, primarySpec ?? undefined) ?? 0)
        : (transfer(draft, primaryQ, partner.id, subject.id, desired, primarySpec ?? undefined) ?? 0);

    draft.schedule(task.key, moved > 0 ? draft.at + interval : null, fullWatches, {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'coupled_exchange',
      subjectId: subject.id,
      outcome: ok('coupled-transfer-step', {
        quantity: primaryQ,
        partnerId: partner.id,
        moved,
      }),
    };
  }

  // Non-conserved paired equilibration / opposing exchange (e.g. thermal conduction or moisture/warmth coupling)
  if (primarySpec?.conserved || secondarySpec?.conserved) {
    draft.schedule(task.key, null, fullWatches, {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'coupled_exchange',
      subjectId: subject.id,
      outcome: blocked('conservation-requires-conserved-transfer'),
    };
  }

  const a = typeof subject.v[primaryQ] === 'number' ? (subject.v[primaryQ] as number) : 0;
  const b = typeof partner.v[secondaryQ] === 'number' ? (partner.v[secondaryQ] as number) : 0;
  const delta =
    mode === 'opposing_delta'
      ? Math.min(rate, Math.max(0.01, ratio))
      : Math.max(-rate, Math.min(rate, (b - a) * Math.min(0.5, ratio)));

  const nextA = quantityRegistry.clamp(primaryQ, a + delta, subject.limits[primaryQ]);
  const nextB = quantityRegistry.clamp(secondaryQ, b - delta, partner.limits[secondaryQ]);

  if (nextA !== a) draft.alter(subject.id, { [primaryQ]: nextA });
  if (nextB !== b) draft.alter(partner.id, { [secondaryQ]: nextB });

  const changed = nextA !== a || nextB !== b;
  draft.schedule(task.key, changed ? draft.at + interval : null, fullWatches, {
    kind: task.kind,
    subject: task.subject,
    params: task.params,
  });

  return {
    taskKey: task.key,
    specId: spec.id,
    kind: 'coupled_exchange',
    subjectId: subject.id,
    outcome: ok('coupled-exchange-step', {
      primaryQ,
      secondaryQ,
      partnerId: partner.id,
      subjectAfter: nextA,
      partnerAfter: nextB,
    }),
  };
}

/**
 * Tier 1 Extended Operator: `spatial_diffusion`
 * Attenuating spatial diffusion across `adjacent` places.
 * Conserved stocks strictly transfer via `transfer()` so the global sum never drifts.
 */
function executeSpatialDiffusionTask(
  draft: Draft,
  task: ScheduledTask,
  spec: ProcessSpec,
  ambient: AmbientField,
  quantityRegistry: QuantityRegistry,
  watches: string[]
): ProcessStepReport | null {
  const subject = draft.entity(task.subject);
  if (!subject || subject.lifecycle === 'retired') {
    draft.unschedule(task.key);
    return null;
  }

  const quantity = spec.quantity ?? 'water';
  const interval = Math.max(1, Math.round(spec.intervalTicks ?? 5));
  if (!isProcessGateOpen(spec, subject, ambient)) {
    draft.schedule(task.key, null, watches, {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'spatial_diffusion',
      subjectId: subject.id,
      outcome: ok('gate-closed'),
    };
  }

  const curVal = subject.v[quantity];
  if (typeof curVal !== 'number') {
    draft.schedule(task.key, null, watches, {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'spatial_diffusion',
      subjectId: subject.id,
      outcome: ok('missing-diffusion-quantity'),
    };
  }

  const via: RelationKind = spec.viaRelation ?? 'adjacent';
  const neighborIds = new Set<EntityId>();
  for (const r of draft.links(via, subject.id, null)) neighborIds.add(r.to);
  for (const r of draft.links(via, null, subject.id)) neighborIds.add(r.from);
  neighborIds.delete(subject.id);

  const neighbors = [...neighborIds]
    .sort()
    .map((id) => draft.entity(id))
    .filter((e): e is EntityState => Boolean(e && e.lifecycle === 'active'));

  const fullWatches = new Set<string>(watches);
  for (const n of neighbors) fullWatches.add(`v:${n.id}:${quantity}`);

  if (neighbors.length === 0) {
    draft.schedule(task.key, null, [...fullWatches], {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'spatial_diffusion',
      subjectId: subject.id,
      outcome: ok('no-adjacent-neighbors'),
    };
  }

  const diffRate = Math.max(0.01, Math.min(0.5, spec.diffusionRate ?? 0.2));
  const perNeighborRate = diffRate / neighbors.length;
  const qSpec = quantityRegistry.get(quantity);
  let totalMoved = 0;

  if (qSpec?.conserved) {
    // Strictly conserved spatial diffusion via `transfer()`
    for (const n of neighbors) {
      const liveSub = draft.entity(subject.id)!;
      const sVal = typeof liveSub.v[quantity] === 'number' ? (liveSub.v[quantity] as number) : 0;
      const nVal = typeof n.v[quantity] === 'number' ? (n.v[quantity] as number) : 0;
      const gap = sVal - nVal;
      if (gap <= 1e-6) continue;
      const amount = Math.round(gap * perNeighborRate * 1000) / 1000;
      if (amount <= 0) continue;
      const moved = transfer(draft, quantity, subject.id, n.id, amount, qSpec) ?? 0;
      totalMoved += moved;
    }
  } else {
    // Non-conserved field diffusion (e.g. scent / mist intensity)
    for (const n of neighbors) {
      const liveSub = draft.entity(subject.id)!;
      const sVal = typeof liveSub.v[quantity] === 'number' ? (liveSub.v[quantity] as number) : 0;
      const nVal = typeof n.v[quantity] === 'number' ? (n.v[quantity] as number) : 0;
      const gap = sVal - nVal;
      if (gap <= 1e-6) continue;
      const delta = Math.round(gap * perNeighborRate * 1000) / 1000;
      if (delta <= 0) continue;
      const nextSub = quantityRegistry.clamp(quantity, sVal - delta, liveSub.limits[quantity]);
      const nextN = quantityRegistry.clamp(quantity, nVal + delta, n.limits[quantity]);
      draft.alter(subject.id, { [quantity]: nextSub });
      draft.alter(n.id, { [quantity]: nextN });
      totalMoved += delta;
    }
  }

  draft.schedule(task.key, totalMoved > 1e-6 ? draft.at + interval : null, [...fullWatches], {
    kind: task.kind,
    subject: task.subject,
    params: task.params,
  });

  return {
    taskKey: task.key,
    specId: spec.id,
    kind: 'spatial_diffusion',
    subjectId: subject.id,
    outcome: ok('spatial-diffusion-step', {
      quantity,
      moved: Math.round(totalMoved * 1000) / 1000,
      neighbors: neighbors.length,
    }),
  };
}

/**
 * Tier 1 Extended Operator: `wave_cycle`
 * Deterministic periodic modulation (e.g. tidal height, diurnal warmth wave) for non-conserved intensity fields.
 */
function executeWaveCycleTask(
  draft: Draft,
  task: ScheduledTask,
  spec: ProcessSpec,
  ambient: AmbientField,
  quantityRegistry: QuantityRegistry,
  watches: string[]
): ProcessStepReport | null {
  const subject = draft.entity(task.subject);
  if (!subject || subject.lifecycle === 'retired') {
    draft.unschedule(task.key);
    return null;
  }

  const quantity = spec.quantity ?? 'warmth';
  const qSpec = quantityRegistry.get(quantity);
  if (qSpec?.conserved) {
    draft.schedule(task.key, null, watches, {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'wave_cycle',
      subjectId: subject.id,
      outcome: blocked('wave-cycle-forbids-conserved-quantity'),
    };
  }

  const interval = Math.max(1, Math.round(spec.intervalTicks ?? 30));
  if (!isProcessGateOpen(spec, subject, ambient)) {
    draft.schedule(task.key, null, watches, {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'wave_cycle',
      subjectId: subject.id,
      outcome: ok('gate-closed'),
    };
  }

  const period = Math.max(2, spec.periodTicks ?? 720);
  const amplitude = spec.amplitude ?? 2;
  const baseline = spec.baseline ?? 0;
  const phase = spec.phaseTicks ?? 0;
  const raw = baseline + amplitude * Math.sin((2 * Math.PI * (draft.at - phase)) / period);
  const rounded = Math.round(raw * 1000) / 1000;
  const nextVal = quantityRegistry.clamp(quantity, rounded, subject.limits[quantity]);

  if (subject.v[quantity] !== nextVal) {
    draft.alter(subject.id, { [quantity]: nextVal });
  }

  draft.schedule(task.key, draft.at + interval, watches, {
    kind: task.kind,
    subject: task.subject,
    params: task.params,
  });

  return {
    taskKey: task.key,
    specId: spec.id,
    kind: 'wave_cycle',
    subjectId: subject.id,
    outcome: ok('wave-cycle-step', {
      quantity,
      value: nextVal,
      version: spec.version ?? 1,
    }),
  };
}

/**
 * Tier 2 Opt-in Sandbox Operator: `custom_ast` (DEFAULT OFF)
 * Pure JSON AST evaluated with bounded steps (`<= 128`), bounded depth (`<= 12`),
 * zero `eval`/`Function`/`vm`/I/O/`Math.random`, and post-step micro-kernel audit.
 */
function executeCustomAstTask(
  draft: Draft,
  task: ScheduledTask,
  spec: ProcessSpec,
  ambient: AmbientField,
  quantityRegistry: QuantityRegistry,
  watches: string[],
  options: { isOfflineCatchup?: boolean }
): ProcessStepReport | null {
  const subject = draft.entity(task.subject);
  if (!subject || subject.lifecycle === 'retired') {
    draft.unschedule(task.key);
    return null;
  }

  const policy = getPhysicsOperatorPolicy(draft);
  const fullWatches = [...new Set([...watches, PHYSICS_OPERATOR_POLICY_KEY])];
  if (!policy.allowCustomPhysicsAst) {
    draft.schedule(task.key, null, fullWatches, {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'custom_ast',
      subjectId: subject.id,
      outcome: blocked('custom-physics-ast-disabled'),
    };
  }

  const qMap = new Map<string, QuantitySpec>();
  for (const q of quantityRegistry.list()) qMap.set(q.name, q);

  const staticCheck = validateCustomOperatorAst(spec.customAst, qMap);
  if (!staticCheck.valid || !spec.customAst) {
    draft.schedule(task.key, null, fullWatches, {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'custom_ast',
      subjectId: subject.id,
      outcome: blocked(`custom-ast-invalid:${staticCheck.errors[0] ?? 'unknown'}`),
    };
  }

  const ast = spec.customAst;
  const interval = Math.max(1, Math.round(spec.intervalTicks ?? 10));
  if (!isProcessGateOpen(spec, subject, ambient)) {
    draft.schedule(task.key, null, fullWatches, {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'custom_ast',
      subjectId: subject.id,
      outcome: ok('gate-closed'),
    };
  }

  const partner = findPartnerEntity(draft, subject.id, spec.viaRelation);
  const env: AstEvalEnv = {
    subject,
    neighbor: partner,
    ambient,
    tick: draft.at,
    vars: new Map<string, number>(),
    stepsRemaining: Math.min(CUSTOM_AST_MAX_STEPS, ast.maxSteps ?? CUSTOM_AST_MAX_STEPS),
  };

  // Phase A: Pure read-only AST evaluation (ZERO mutations until all effects validate!)
  const plannedEffects: Array<
    | { kind: 'set_delta'; quantity: string; delta: number }
    | { kind: 'transfer_conserved'; quantity: string; toId: EntityId; amount: number }
  > = [];

  try {
    for (const b of ast.bindings ?? []) {
      const val = evalAstExpr(b.expr, env, 1);
      if (!Number.isFinite(val)) throw new Error('custom-ast-non-finite');
      env.vars.set(b.name, val);
    }

    for (const eff of ast.effects as CustomOperatorAstEffect[]) {
      const qSpec = quantityRegistry.get(eff.quantity);
      if (!qSpec) throw new Error(`custom-ast-unknown-qty:${eff.quantity}`);

      if (eff.kind === 'set_delta') {
        if (qSpec.conserved) throw new Error(`custom-ast-conserved-delta:${eff.quantity}`);
        const delta = evalAstExpr(eff.delta, env, 1);
        if (!Number.isFinite(delta)) throw new Error('custom-ast-non-finite');
        plannedEffects.push({ kind: 'set_delta', quantity: eff.quantity, delta });
      } else {
        const dest = findPartnerEntity(draft, subject.id, eff.viaRelation ?? spec.viaRelation);
        const amount = evalAstExpr(eff.amount, env, 1);
        if (!Number.isFinite(amount)) throw new Error('custom-ast-non-finite');
        if (dest && amount > 0) {
          plannedEffects.push({
            kind: 'transfer_conserved',
            quantity: eff.quantity,
            toId: dest.id,
            amount,
          });
        }
      }
    }
  } catch (err) {
    const code = err instanceof Error ? err.message : 'custom-ast-runtime-error';
    draft.schedule(task.key, null, fullWatches, {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'custom_ast',
      subjectId: subject.id,
      outcome: blocked(code),
    };
  }

  // Phase B: Micro-kernel consequence policy audit before committing any effect
  const proposedTier = spec.consequenceTier ?? 'L1';
  const policyAudit = auditTransitionConsequence(draft, {
    targetId: subject.id,
    proposedTier,
    transition: {},
    isOfflineCatchup: options.isOfflineCatchup,
  });
  if (!policyAudit.allowed) {
    draft.schedule(task.key, null, fullWatches, {
      kind: task.kind,
      subject: task.subject,
      params: task.params,
    });
    return {
      taskKey: task.key,
      specId: spec.id,
      kind: 'custom_ast',
      subjectId: subject.id,
      outcome: blocked(`custom-ast-consequence-blocked:${policyAudit.reasonCode}`),
    };
  }

  // Phase C: Apply audited effects with strict conservation & [min, max] clamping
  let appliedCount = 0;
  for (const eff of plannedEffects) {
    if (eff.kind === 'set_delta') {
      const live = draft.entity(subject.id)!;
      const cur = typeof live.v[eff.quantity] === 'number' ? (live.v[eff.quantity] as number) : 0;
      const nextVal = quantityRegistry.clamp(
        eff.quantity,
        Math.round((cur + eff.delta) * 1000) / 1000,
        live.limits[eff.quantity]
      );
      if (nextVal !== cur) {
        draft.alter(subject.id, { [eff.quantity]: nextVal });
        appliedCount += 1;
      }
    } else {
      const qSpec = quantityRegistry.get(eff.quantity) ?? undefined;
      const beforeSrc =
        typeof draft.entity(subject.id)?.v[eff.quantity] === 'number'
          ? (draft.entity(subject.id)!.v[eff.quantity] as number)
          : 0;
      const beforeDst =
        typeof draft.entity(eff.toId)?.v[eff.quantity] === 'number'
          ? (draft.entity(eff.toId)!.v[eff.quantity] as number)
          : 0;
      const moved = transfer(draft, eff.quantity, subject.id, eff.toId, eff.amount, qSpec) ?? 0;
      const afterSrc =
        typeof draft.entity(subject.id)?.v[eff.quantity] === 'number'
          ? (draft.entity(subject.id)!.v[eff.quantity] as number)
          : 0;
      const afterDst =
        typeof draft.entity(eff.toId)?.v[eff.quantity] === 'number'
          ? (draft.entity(eff.toId)!.v[eff.quantity] as number)
          : 0;
      // Post-step conservation invariant verification
      demand(
        Math.abs(beforeSrc + beforeDst - (afterSrc + afterDst)) < 1e-6,
        `custom-ast-conservation-drift:${eff.quantity}`
      );
      if (moved > 0) appliedCount += 1;
    }
  }

  draft.schedule(task.key, appliedCount > 0 ? draft.at + interval : null, fullWatches, {
    kind: task.kind,
    subject: task.subject,
    params: task.params,
  });

  return {
    taskKey: task.key,
    specId: spec.id,
    kind: 'custom_ast',
    subjectId: subject.id,
    outcome: ok('custom-ast-step', {
      appliedCount,
      stepsUsed: Math.min(CUSTOM_AST_MAX_STEPS, ast.maxSteps ?? CUSTOM_AST_MAX_STEPS) - env.stepsRemaining,
    }),
  };
}

export function executeExtendedProcessTask(
  draft: Draft,
  task: ScheduledTask,
  spec: ProcessSpec,
  ambient: AmbientField,
  quantityRegistry: QuantityRegistry,
  watches: string[],
  options: { isOfflineCatchup?: boolean } = {}
): ProcessStepReport | null {
  switch (spec.kind) {
    case 'coupled_exchange':
      return executeCoupledExchangeTask(draft, task, spec, ambient, quantityRegistry, watches);
    case 'spatial_diffusion':
      return executeSpatialDiffusionTask(draft, task, spec, ambient, quantityRegistry, watches);
    case 'wave_cycle':
      return executeWaveCycleTask(draft, task, spec, ambient, quantityRegistry, watches);
    case 'custom_ast':
      return executeCustomAstTask(draft, task, spec, ambient, quantityRegistry, watches, options);
    default:
      return null;
  }
}
