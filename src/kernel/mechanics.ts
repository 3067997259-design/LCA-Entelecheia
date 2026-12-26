import type {
  ActionOutcome,
  CapabilityName,
  EntityId,
  EntityState,
  QuantitySpec,
  ScalarValue,
} from '../types.ts';
import { demand, Draft } from './store.ts';
import { allowsDisclosure } from './privacy.ts';

export const ok = <T = Record<string, unknown>>(
  code: string,
  data?: T,
  detail?: string
): ActionOutcome<T> => ({
  status: 'ok',
  code,
  ...(detail ? { detail } : {}),
  ...(data !== undefined ? { data } : {}),
});

export const blocked = <T = Record<string, unknown>>(
  code: string,
  detail?: string,
  data?: T
): ActionOutcome<T> => ({
  status: 'blocked',
  code,
  ...(detail ? { detail } : {}),
  ...(data !== undefined ? { data } : {}),
});

export const pending = <T = Record<string, unknown>>(
  code: string,
  detail?: string,
  data?: T
): ActionOutcome<T> => ({
  status: 'pending',
  code,
  ...(detail ? { detail } : {}),
  ...(data !== undefined ? { data } : {}),
});

export const rejected = <T = Record<string, unknown>>(
  code: string,
  detail?: string
): ActionOutcome<T> => ({
  status: 'rejected',
  code,
  ...(detail ? { detail } : {}),
});

export function isActive(entity: EntityState | null | undefined): entity is EntityState {
  return Boolean(entity && entity.lifecycle !== 'retired');
}

export function hasCap(
  entity: EntityState | null | undefined,
  cap: CapabilityName
): boolean {
  return isActive(entity) && entity.caps.includes(cap);
}

export function capable(entity: EntityState | null | undefined): entity is EntityState;
export function capable(
  entity: EntityState | null | undefined,
  cap: CapabilityName
): boolean;
export function capable(
  entity: EntityState | null | undefined,
  cap?: CapabilityName
): boolean {
  if (!isActive(entity)) return false;
  return cap === undefined ? true : entity.caps.includes(cap);
}

export function permitted(t: Draft, who: EntityId, targetId: EntityId): boolean {
  const owner = t.first('owner', targetId);
  if (!owner) return true;
  if (owner === who) return true;
  return t.links('permit', targetId, who).length > 0;
}

export function holderOf(t: Draft, id: EntityId): EntityId | null {
  const seen = new Set<EntityId>();
  let cur: EntityId | null = id;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const directHolder = t.first('held', cur);
    if (directHolder) return directHolder;
    cur = t.first('inside', cur) ?? t.first('on', cur) ?? t.first('fixed', cur);
  }
  return null;
}

// Multi-parent support DAG traversal (supports paired sawhorses / easel + single surfaces)
export function supportChain(t: Draft, id: EntityId): EntityId[] {
  const visited: EntityId[] = [];
  const stack = new Set<EntityId>();
  const done = new Set<EntityId>();

  function dfs(cur: EntityId): void {
    demand(!stack.has(cur), `support-cycle:${cur}`);
    if (done.has(cur)) return;
    stack.add(cur);
    visited.push(cur);
    for (const rel of t.links('on', cur, null)) {
      dfs(rel.to);
    }
    stack.delete(cur);
    done.add(cur);
  }

  dfs(id);
  return visited;
}

// Backwards-compatible alias
export const chain = supportChain;

export function grounded(t: Draft, id: EntityId): boolean {
  const e = t.entity(id);
  if (!e) return false;
  if (capable(e, 'anchor')) return true;
  if (t.links('fixed', id, null).some((l) => capable(t.entity(l.to), 'anchor'))) {
    return true;
  }
  const bases = t.links('on', id, null);
  if (bases.length === 0) return false;
  // Every support leg attached via `on` must itself be grounded.
  return bases.every((rel) => grounded(t, rel.to));
}

export function ancestry(
  t: Draft,
  id: EntityId,
  visit: (relKind: 'on' | 'inside' | 'fixed' | 'held', parentId: EntityId) => boolean = () =>
    true
): boolean {
  const stack = new Set<EntityId>();
  const done = new Set<EntityId>();

  function walk(cur: EntityId): boolean {
    demand(!stack.has(cur), `ancestry-cycle:${cur}`);
    if (done.has(cur)) return true;
    stack.add(cur);
    for (const k of ['on', 'inside', 'fixed', 'held'] as const) {
      for (const rel of t.links(k, cur, null)) {
        if (!visit(k, rel.to) || !walk(rel.to)) {
          stack.delete(cur);
          return false;
        }
      }
    }
    stack.delete(cur);
    done.add(cur);
    return true;
  }

  return walk(id);
}

export function location(
  t: Draft,
  id: EntityId,
  seen = new Set<EntityId>()
): EntityId | null {
  if (!id || seen.has(id)) return null;
  seen.add(id);
  const ent = t.entity(id);
  if (!ent) return null;
  if (capable(ent, 'place')) return id;
  const parent =
    t.first('held', id) ??
    t.first('on', id) ??
    t.first('inside', id) ??
    t.first('fixed', id);
  return parent ? location(t, parent, seen) : t.first('at', id);
}

/**
 * Container visibility & privacy check (fixes Bug #2 from e23-2 while preserving E06/H07 privacy):
 * - Same place required when `who` is an embodied person at a place.
 * - For `inside` containment:
 *   1. `closable` containers (drawers, lidded boxes):
 *      - closed (`opened !== true`): hidden from physical sight (`false`).
 *      - open (`opened === true`): if held by someone else, private unless `who` is permitted;
 *        otherwise visible if `permitted(t, who, parent)`.
 *   2. Personal open pouches / paper bags / catchers (`pouch` or `catcher`, non-closable):
 *      - Visible & retrievable to the current holder (`holder === who`), OR to the explicit owner
 *        / permitted actor when not held by another person!
 *      - Hidden (`false`) from unpermitted outsiders when held by someone else or owned privately
 *        (so Qingxi can inspect & take petals from her own paper bag, while Taozi cannot x-ray it).
 */
export function visible(t: Draft, who: EntityId, targetId: EntityId): boolean {
  const target = t.entity(targetId);
  if (!capable(target) || !allowsDisclosure(t, target, [who])) return false;

  const observer = t.entity(who);
  if (observer && capable(observer, 'person')) {
    const observerPlace = location(t, who);
    const targetPlace = location(t, targetId);
    if (observerPlace && targetPlace && observerPlace !== targetPlace) {
      return false;
    }
  }

  return ancestry(t, targetId, (relKind, parentId) => {
    const parent = t.entity(parentId);
    if (!capable(parent) || !allowsDisclosure(t, parent, [who])) return false;
    if (relKind !== 'inside') return true;
    const holder = holderOf(t, parentId);
    const owner = t.first('owner', parentId);

    if (capable(parent, 'closable')) {
      if (parent.v.opened !== true) return false;
      if (holder && holder !== who) {
        return owner === who || t.links('permit', parentId, who).length > 0;
      }
      return permitted(t, who, parentId);
    }

    if (capable(parent, 'pouch') || capable(parent, 'catcher')) {
      if (holder) {
        return holder === who || t.links('permit', parentId, who).length > 0;
      }
      if (owner) {
        return owner === who || t.links('permit', parentId, who).length > 0;
      }
      return true;
    }

    // Open vessel / basket / tray without lid
    if (holder && holder !== who && parent.v.privateCarry === true) {
      return false;
    }
    return permitted(t, who, parentId);
  });
}

export function numOrNull(v: ScalarValue | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function mass(t: Draft, id: EntityId): number | null {
  const ent = t.entity(id);
  if (!ent) return null;
  const selfMass = ent.v.mass === undefined ? 0 : numOrNull(ent.v.mass);
  if (selfMass === null) return null;
  const carried = weight(t, id);
  return carried === null ? null : selfMass + carried;
}

export function weight(t: Draft, baseId: EntityId): number | null {
  let total = 0;
  for (const rel of t.links('on', null, baseId)) {
    const childMass = mass(t, rel.from);
    if (childMass === null) return null;
    const numSupports = Math.max(1, t.links('on', rel.from, null).length);
    total += childMass / numSupports;
  }
  for (const rel of t.links('inside', null, baseId)) {
    const childMass = mass(t, rel.from);
    if (childMass === null) return null;
    total += childMass;
  }
  return total;
}

export function capacity(
  t: Draft,
  baseId: EntityId,
  extra?: EntityState | null
): 'no-seat' | 'unresolved' | 'no-space' | null {
  const base = t.entity(baseId);
  if (!base || !capable(base, 'surface')) return 'no-seat';
  const seat = base.v.seat ?? 'flat';
  if (seat === null) return 'unresolved';

  const children = t
    .links('on', null, baseId)
    .map((r) => t.entity(r.from))
    .filter((c): c is EntityState => c !== null);
  if (extra) children.push(extra);

  if (seat === 'slope' && children.length > 0) return 'no-seat';
  if (seat === 'paired') {
    if (children.length > 1 || children.some((c) => !capable(c, 'rigid'))) {
      return 'no-space';
    }
    return null;
  }

  // flat or general surface
  if (base.v.area === null) return 'unresolved';
  const baseArea = typeof base.v.area === 'number' ? base.v.area : Infinity;
  let usedArea = 0;
  for (const c of children) {
    if (c.v.area === null) return 'unresolved';
    const cArea = typeof c.v.area === 'number' ? c.v.area : 0;
    usedArea += cArea;
  }
  if (usedArea > baseArea) return 'no-space';
  return null;
}

export type PlaceCheckStatus =
  | 'stable'
  | 'cycle'
  | 'unstable'
  | 'no-seat'
  | 'no-space'
  | 'unresolved'
  | 'overload';

export function checkPlace(
  t: Draft,
  itemId: EntityId,
  baseIds: EntityId | EntityId[]
): PlaceCheckStatus {
  const item = t.entity(itemId);
  const bases = Array.isArray(baseIds) ? [...new Set(baseIds)] : [baseIds];
  if (!item || !capable(item, 'portable') || bases.length === 0) return 'cycle';
  for (const baseId of bases) {
    if (
      itemId === baseId ||
      !ancestry(t, baseId, (_kind, ancestorId) => ancestorId !== itemId)
    ) {
      return 'cycle';
    }
    if (!grounded(t, baseId)) return 'unstable';
    const fit = capacity(t, baseId, item);
    if (fit) return fit;
  }

  const itemMass = mass(t, itemId);
  if (itemMass === null) return 'unresolved';
  const shareMass = itemMass / bases.length;

  for (const baseId of bases) {
    for (const supportId of supportChain(t, baseId)) {
      const support = t.entity(supportId);
      if (!support) return 'unstable';
      const w = weight(t, supportId);
      if (w === null) return 'unresolved';
      const rawLimit = support.v.limit ?? support.limits.load;
      if (support.v.limit === null) return 'unresolved';
      const lim = typeof rawLimit === 'number' ? rawLimit : Infinity;
      if (w + shareMass > lim) return 'overload';
    }
  }
  return 'stable';
}

export function validateSupports(t: Draft): void {
  for (const [k, raw] of t.pending) {
    if (k.startsWith('e:') && raw !== null) {
      const e = raw as EntityState;
      ancestry(t, e.id);
      const activeModes = (['at', 'on', 'inside', 'held'] as const).filter(
        (mode) => t.first(mode, e.id) !== null
      );
      demand(activeModes.length <= 1, `multiple-location:${e.id}`);

      const places = new Set<EntityId>();
      for (const mode of ['held', 'at', 'inside', 'on', 'fixed', 'landing'] as const) {
        for (const r of t.links(mode, e.id, null)) {
          const where = location(t, r.to);
          if (where) places.add(where);
        }
      }
      demand(places.size <= 1, `inconsistent-location:${e.id}`);
    }
  }

  for (const e of t.byCap('portable')) {
    const activeModes = (['held', 'on', 'inside', 'at'] as const).filter(
      (mode) => t.first(mode, e.id) !== null
    );
    demand(
      activeModes.length <= 1 &&
        !(t.first('held', e.id) !== null && t.first('fixed', e.id) !== null),
      `multiple-location:${e.id}`
    );
    if (t.first('on', e.id)) {
      demand(grounded(t, e.id), `unsupported:${e.id}`);
    }
  }

  for (const p of t.byCap('surface')) {
    if (t.links('on', null, p.id).length > 0) {
      const w = weight(t, p.id);
      const rawLimit = p.v.limit ?? p.limits.load;
      const lim = typeof rawLimit === 'number' ? rawLimit : Infinity;
      demand(
        capacity(t, p.id) === null &&
          w !== null &&
          p.v.limit !== null &&
          w <= lim,
        `support:${p.id}`
      );
    }
  }
}

export function isSupportChainStable(t: Draft, id: EntityId): boolean {
  if (!grounded(t, id)) return false;
  for (const rel of t.links('on', id, null)) {
    for (const supId of supportChain(t, rel.to)) {
      const sup = t.entity(supId);
      if (!sup || !capable(sup, 'surface')) continue;
      if (capacity(t, supId) !== null) return false;
      const w = weight(t, supId);
      const rawLimit = sup.v.limit ?? sup.limits.load;
      if (w === null || sup.v.limit === null) return false;
      const lim = typeof rawLimit === 'number' ? rawLimit : Infinity;
      if (w > lim) return false;
    }
  }
  return true;
}

export function destabilize(t: Draft, id: EntityId, fallbackPlace?: EntityId | null): void {
  if (isSupportChainStable(t, id)) return;
  const oldPlace = location(t, id) ?? fallbackPlace ?? null;
  t.unlink('on', id, null);
  const landingSurface = t.first('landing', id);
  if (landingSurface && checkPlace(t, id, landingSurface) === 'stable') {
    t.link('on', id, landingSurface);
    return;
  }
  if (oldPlace) {
    t.link('at', id, oldPlace);
  }
  for (const r of t.links('on', null, id)) {
    destabilize(t, r.from, oldPlace);
  }
}

export function retireSupport(t: Draft, id: EntityId): void {
  const children = [...t.links('on', null, id), ...t.links('fixed', null, id)];
  const oldPlace = location(t, id);
  t.unlink('on', null, id);
  t.unlink('on', id, null);
  t.unlink('fixed', null, id);
  for (const r of children) {
    destabilize(t, r.from, oldPlace);
    if (oldPlace && !location(t, r.from)) {
      t.link('at', r.from, oldPlace);
    }
  }
}

/**
 * Registry-aware conserved stock transfer:
 * - Never fabricates stock; `null` unknown values return `null` (caller suspends as `pending`).
 * - Respects receiver capacity in `b.limits[medium]` (defaults to `spec?.max ?? Infinity` if unbounded).
 */
export function transfer(
  t: Draft,
  medium: string,
  fromId: EntityId,
  toId: EntityId,
  limit: number,
  spec?: QuantitySpec
): number | null {
  const a = t.entity(fromId);
  const b = t.entity(toId);
  demand(
    a && b && a.id !== b.id && Number.isFinite(limit) && limit >= 0,
    `transfer-path:${medium}`
  );
  if (spec) {
    demand(spec.conserved, `non-conserved-transfer:${medium}`);
  }
  demand(
    Object.hasOwn(a.v, medium) && Object.hasOwn(b.v, medium),
    `missing-quantity:${medium}`
  );
  const aVal = a.v[medium];
  const bVal = b.v[medium];
  if (aVal === null || bVal === null) return null;
  demand(typeof aVal === 'number' && typeof bVal === 'number', `non-numeric:${medium}`);

  const maxB =
    typeof b.limits[medium] === 'number'
      ? b.limits[medium]
      : (spec?.max ?? Infinity);
  const moved = Math.max(0, Math.min(limit, aVal, maxB - bVal));
  if (moved > 0) {
    t.alter(fromId, { [medium]: aVal - moved });
    t.alter(toId, { [medium]: bVal + moved });
  }
  return moved;
}

export interface DivideOptions {
  carrier?: string;
  coupledStocks?: string[];
  inheritedIntensities?: string[];
  requirePathLink?: boolean;
  allowIntegerRounding?: boolean;
}

/**
 * Generalized proportional divide:
 * - Moves `amount` of `carrier` (default `'water'`).
 * - Proportionally splits coupled conserved stocks (default `['solute']` if present on both).
 * - Copies intensive properties (default `['warmth']` if present) without halving them!
 * - Suspends (`pending('unresolved')`) if any required stock/intensity is `null`.
 */
export function divide(
  t: Draft,
  fromId: EntityId,
  toId: EntityId,
  amount: number,
  options: DivideOptions = {}
): ActionOutcome<{ moved: Record<string, number> }> {
  const carrier = options.carrier ?? 'water';
  const requirePath = options.requirePathLink ?? true;
  const a = t.entity(fromId);
  const b = t.entity(toId);
  if (!a || !b || a.id === b.id) return blocked('path');
  if (requirePath && t.links('path', fromId, toId).length === 0) {
    return blocked('path');
  }
  if (!Object.hasOwn(a.v, carrier) || !Object.hasOwn(b.v, carrier)) {
    return blocked('unit');
  }

  const coupled =
    options.coupledStocks ??
    (['solute'].filter((q) => Object.hasOwn(a.v, q) && Object.hasOwn(b.v, q)));
  const intensities =
    options.inheritedIntensities ??
    (['warmth'].filter((q) => Object.hasOwn(a.v, q)));

  const aCarrier = a.v[carrier];
  const bCarrier = b.v[carrier];
  if (aCarrier === null || bCarrier === null) return pending('unresolved');
  for (const q of coupled) {
    if (a.v[q] === null || b.v[q] === null) return pending('unresolved');
  }
  for (const q of intensities) {
    if (a.v[q] === null) return pending('unresolved');
  }

  if (
    typeof aCarrier !== 'number' ||
    typeof bCarrier !== 'number' ||
    amount <= 0 ||
    amount > aCarrier
  ) {
    return blocked('capacity');
  }
  const bCarrierLimit =
    typeof b.limits[carrier] === 'number' ? b.limits[carrier] : Infinity;
  if (bCarrier + amount > bCarrierLimit) {
    return blocked('capacity');
  }

  const shares: Record<string, number> = {};
  for (const q of coupled) {
    const aQ = a.v[q] as number;
    const bQ = b.v[q] as number;
    const rawShare = aCarrier === 0 ? 0 : (aQ * amount) / aCarrier;
    const share = options.allowIntegerRounding ? Math.round(rawShare) : rawShare;
    if (!options.allowIntegerRounding && !Number.isSafeInteger(share)) {
      return pending('granularity');
    }
    const bQLimit = typeof b.limits[q] === 'number' ? b.limits[q] : Infinity;
    if (bQ + share > bQLimit) {
      return blocked('capacity');
    }
    shares[q] = share;
  }

  const moved: Record<string, number> = {};
  const movedCarrier = transfer(t, carrier, fromId, toId, amount);
  if (movedCarrier === null) return pending('unresolved');
  moved[carrier] = movedCarrier;

  for (const q of coupled) {
    const movedQ = transfer(t, q, fromId, toId, shares[q]);
    if (movedQ === null) return pending('unresolved');
    moved[q] = movedQ;
  }

  const intensityPatch: Record<string, ScalarValue> = {};
  for (const q of intensities) {
    const targetCurrent = b.v[q];
    const sourceVal = a.v[q];
    // Empty receiver inherits source intensity directly; non-empty blends weighted by carrier
    if (bCarrier === 0 || typeof targetCurrent !== 'number' || typeof sourceVal !== 'number') {
      intensityPatch[q] = sourceVal;
    } else {
      intensityPatch[q] = Math.round(
        (targetCurrent * bCarrier + sourceVal * amount) / (bCarrier + amount)
      );
    }
  }
  if (Object.keys(intensityPatch).length > 0) {
    t.alter(toId, intensityPatch);
  }

  return ok('divided', { moved });
}
