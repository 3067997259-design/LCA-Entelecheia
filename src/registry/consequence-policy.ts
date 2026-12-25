import type {
  ConsequenceAuditResult,
  ConsequencePolicy,
  ConsequenceTier,
  EntityId,
  EntityState,
  OmenRecord,
  ProcessTransitionSpec,
  RelationEdge,
  RouteSpec,
  Tick,
} from '../types.ts';
import { copy, demand, Draft, isValidEntityId, location, Tables } from '../kernel/index.ts';

export const CONSEQUENCE_POLICY_KEY = 'policy:consequence';
export const CONSEQUENCE_HISTORY_KEY = 'policy:consequence:history';

const TIER_RANK: Record<ConsequenceTier, number> = {
  L1: 1,
  L2: 2,
  L3: 3,
  L4: 4,
};

export function tierRank(tier: ConsequenceTier): number {
  const rank = TIER_RANK[tier];
  demand(typeof rank === 'number', `invalid-consequence-tier:${String(tier)}`);
  return rank;
}

function readRecord<T>(t: Tables | Draft, key: string): T | null {
  return t instanceof Draft ? t.read<T>(key) : t.getRecord<T>(key);
}

function listGroupFrom<T>(t: Tables | Draft, group: string): T[] {
  return t instanceof Draft ? t.entries<T>(group) : t.listGroup<T>(group);
}

export function getConsequencePolicy(tablesOrDraft: Tables | Draft): ConsequencePolicy {
  const stored = readRecord<ConsequencePolicy>(tablesOrDraft, CONSEQUENCE_POLICY_KEY);
  if (!stored) {
    return {
      ceiling: 'L2',
      version: 1,
      effectiveAt: 0,
      bondedEntities: [],
      havenPlaces: [],
      offlineCatchupSafe: true,
      l4Confirmed: false,
    };
  }
  return copy(stored);
}

export interface ConsequencePolicyPatch {
  ceiling?: ConsequenceTier;
  bondedEntities?: EntityId[];
  havenPlaces?: EntityId[];
  offlineCatchupSafe?: boolean;
  l4Confirmed?: boolean;
}

export function setConsequencePolicy(
  draft: Draft,
  patch: ConsequencePolicyPatch
): ConsequencePolicy {
  const prev = getConsequencePolicy(draft);
  const nextCeiling = patch.ceiling ?? prev.ceiling;
  tierRank(nextCeiling);

  const nextL4Confirmed =
    nextCeiling === 'L4'
      ? Boolean(patch.l4Confirmed ?? prev.l4Confirmed)
      : Boolean(patch.l4Confirmed ?? false);

  if (nextCeiling === 'L4') {
    demand(nextL4Confirmed === true, 'l4-confirmation-required');
  }

  const next: ConsequencePolicy = {
    ceiling: nextCeiling,
    version: prev.version + 1,
    effectiveAt: draft.at,
    bondedEntities: [...new Set(patch.bondedEntities ?? prev.bondedEntities)],
    havenPlaces: [...new Set(patch.havenPlaces ?? prev.havenPlaces)],
    offlineCatchupSafe: patch.offlineCatchupSafe ?? prev.offlineCatchupSafe,
    l4Confirmed: nextL4Confirmed,
  };

  draft.write(CONSEQUENCE_POLICY_KEY, next);
  const history = draft.read<ConsequencePolicy[]>(CONSEQUENCE_HISTORY_KEY) ?? [];
  draft.write(CONSEQUENCE_HISTORY_KEY, [...history, copy(next)]);
  return next;
}

export function markBonded(draft: Draft, entityId: EntityId): ConsequencePolicy {
  demand(isValidEntityId(entityId), `invalid-entity-id:${String(entityId)}`);
  const prev = getConsequencePolicy(draft);
  const bondedEntities = prev.bondedEntities.includes(entityId)
    ? prev.bondedEntities
    : [...prev.bondedEntities, entityId];

  const updatedPolicy: ConsequencePolicy = {
    ...prev,
    bondedEntities,
  };
  draft.write(CONSEQUENCE_POLICY_KEY, updatedPolicy);

  const ent = draft.entity(entityId);
  if (ent && !(ent.tags ?? []).includes('bonded')) {
    draft.alter(entityId, {}, { tags: [...new Set([...(ent.tags ?? []), 'bonded'])] });
  }
  return updatedPolicy;
}

export function markHavenPlace(draft: Draft, placeId: EntityId): ConsequencePolicy {
  demand(isValidEntityId(placeId), `invalid-place-id:${String(placeId)}`);
  const prev = getConsequencePolicy(draft);
  const havenPlaces = prev.havenPlaces.includes(placeId)
    ? prev.havenPlaces
    : [...prev.havenPlaces, placeId];

  const updatedPolicy: ConsequencePolicy = {
    ...prev,
    havenPlaces,
  };
  draft.write(CONSEQUENCE_POLICY_KEY, updatedPolicy);

  const ent = draft.entity(placeId);
  if (ent && !(ent.tags ?? []).includes('haven')) {
    draft.alter(placeId, {}, { tags: [...new Set([...(ent.tags ?? []), 'haven'])] });
  }
  return updatedPolicy;
}

function resolvePlaceInTables(t: Tables | Draft, entityId: EntityId): EntityId | null {
  if (t instanceof Draft) {
    return location(t, entityId);
  }
  const probe = new Draft(t, 0, 'probe:location');
  return location(probe, entityId);
}

function collectAllBondedIds(t: Tables | Draft, policy: ConsequencePolicy): EntityId[] {
  const bonded = new Set<EntityId>(policy.bondedEntities);
  for (const ent of listGroupFrom<EntityState>(t, 'entities:all')) {
    if (ent.lifecycle !== 'retired' && ent.tags?.includes('bonded')) {
      bonded.add(ent.id);
    }
  }
  for (const rel of listGroupFrom<RelationEdge>(t, 'g:bonded:*:*')) {
    bonded.add(rel.from);
    bonded.add(rel.to);
  }
  // Unified Chassis 1 `bond` edges: R2/R3 bonds (regular venues, close peers, or cherished keepsakes)
  // escalate carrier (`rel.to`) severance/destruction to L3 protection under an L2 ceiling (Doc 32 §3.1).
  // Only `targetKind === 'person'` at R2/R3 marks `rel.from` as a mutually bonded person;
  // owning a cherished tool (`targetKind === 'item'`) protects the item without locking the owner forever!
  for (const rel of listGroupFrom<RelationEdge>(t, 'g:bond:*:*')) {
    const tier = typeof rel.meta?.tier === 'string' ? rel.meta.tier : 'R1';
    const targetKind = typeof rel.meta?.targetKind === 'string' ? rel.meta.targetKind : 'person';
    const cherished = rel.meta?.cherishedLock === true;
    if (tier === 'R2' || tier === 'R3' || cherished) {
      bonded.add(rel.to);
      if (targetKind === 'person' && (tier === 'R2' || tier === 'R3')) {
        bonded.add(rel.from);
      }
    }
  }
  return [...bonded];
}

function reachablePlaces(
  routes: RouteSpec[],
  startPlace: EntityId,
  excludedId?: EntityId
): Set<EntityId> {
  const visited = new Set<EntityId>();
  if (startPlace === excludedId) return visited;
  visited.add(startPlace);
  const queue: EntityId[] = [startPlace];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const r of routes) {
      if (r.blocked) continue;
      if (r.id === excludedId || r.from === excludedId || r.to === excludedId) continue;
      if (r.from === cur && !visited.has(r.to)) {
        visited.add(r.to);
        queue.push(r.to);
      }
    }
  }
  return visited;
}

export interface BondProtectionInspection {
  protected: boolean;
  affectedBonded: EntityId[];
  reason: string | null;
}

export function inspectBondOrHavenProtection(
  t: Tables | Draft,
  entityId: EntityId,
  policy: ConsequencePolicy = getConsequencePolicy(t)
): BondProtectionInspection {
  const allBonded = collectAllBondedIds(t, policy);
  const affected = new Set<EntityId>();
  let reason: string | null = null;

  if (allBonded.includes(entityId)) {
    affected.add(entityId);
    reason = 'bonded-entity';
  }

  const targetEnt = readRecord<EntityState>(t, `e:${entityId}`);
  if (policy.havenPlaces.includes(entityId) || targetEnt?.tags?.includes('haven')) {
    for (const b of allBonded) affected.add(b);
    reason = reason ?? 'haven-place';
  }

  // Check if any bonded entity currently resides at `entityId` (if `entityId` is a place)
  const bondedPlaces = new Map<EntityId, EntityId>();
  for (const bId of allBonded) {
    const bPlace = resolvePlaceInTables(t, bId);
    if (bPlace) {
      bondedPlaces.set(bId, bPlace);
      if (bPlace === entityId) {
        affected.add(bId);
        reason = reason ?? 'occupied-by-bonded';
      }
    }
  }

  // Check if retiring `entityId` (place, bridge/connector, or route/channel) severs
  // the sole route or contact channel to any bonded entity!
  const allRoutes = listGroupFrom<RouteSpec>(t, 'routes:all');
  // Connector entities located at or linked via `adjacent` / `fixed` / route mode
  const connectorFixedTargets = new Set<EntityId>();
  if (targetEnt?.caps.includes('connector')) {
    for (const rel of listGroupFrom<RelationEdge>(t, `g:fixed:${entityId}:*`)) {
      connectorFixedTargets.add(rel.to);
    }
    for (const rel of listGroupFrom<RelationEdge>(t, `g:at:${entityId}:*`)) {
      connectorFixedTargets.add(rel.to);
    }
  }

  const filteredRoutes = allRoutes.filter((r) => {
    if (r.id === entityId || r.from === entityId || r.to === entityId) return false;
    if (r.mode === entityId) return false;
    if (
      connectorFixedTargets.size >= 2 &&
      connectorFixedTargets.has(r.from) &&
      connectorFixedTargets.has(r.to)
    ) {
      return false;
    }
    return true;
  });

  if (filteredRoutes.length < allRoutes.length || targetEnt?.caps.includes('place')) {
    const allPlaces = listGroupFrom<EntityState>(t, 'cap:place')
      .filter((p) => p.lifecycle !== 'retired' && p.id !== entityId)
      .map((p) => p.id);

    for (const [bId, bPlace] of bondedPlaces.entries()) {
      const beforeReach = reachablePlaces(allRoutes, bPlace);
      const afterReach = reachablePlaces(filteredRoutes, bPlace, entityId);

      const referenceTargets = new Set<EntityId>();
      for (const h of policy.havenPlaces) {
        if (h !== bPlace && beforeReach.has(h)) referenceTargets.add(h);
      }
      for (const [otherB, otherPlace] of bondedPlaces.entries()) {
        if (otherB !== bId && otherPlace !== bPlace && beforeReach.has(otherPlace)) {
          referenceTargets.add(otherPlace);
        }
      }
      if (referenceTargets.size === 0) {
        for (const p of allPlaces) {
          if (p !== bPlace && beforeReach.has(p)) referenceTargets.add(p);
        }
      }

      if (referenceTargets.size > 0) {
        const anyStillReachable = [...referenceTargets].some((dest) => afterReach.has(dest));
        if (!anyStillReachable) {
          affected.add(bId);
          reason = reason ?? 'severs-sole-route-to-bonded';
        }
      }
    }
  }

  // Also check explicit contact_channel edges (`r:contact_channel:<channelId>:<bondedId>`)
  for (const bId of allBonded) {
    const channels = listGroupFrom<RelationEdge>(t, `g:contact_channel:*:${bId}`).filter((rel) => {
      const ch = readRecord<EntityState>(t, `e:${rel.from}`);
      return !ch || ch.lifecycle !== 'retired';
    });
    if (channels.length === 1 && channels[0].from === entityId) {
      affected.add(bId);
      reason = reason ?? 'severs-sole-contact-channel';
    }
  }

  return {
    protected: reason !== null || affected.size > 0,
    affectedBonded: [...affected],
    reason,
  };
}

export function isProtectedBondOrHaven(
  t: Tables | Draft,
  entityId: EntityId,
  policy: ConsequencePolicy = getConsequencePolicy(t)
): boolean {
  return inspectBondOrHavenProtection(t, entityId, policy).protected;
}

export interface IssueOmenInput {
  id?: string;
  target: EntityId;
  tier: ConsequenceTier;
  reason: string;
  notifiedActors?: EntityId[];
  windowClosesAt?: Tick;
  windowTicks?: number;
}

export function issueOmen(draft: Draft, omenInput: IssueOmenInput): OmenRecord {
  demand(isValidEntityId(omenInput.target), `invalid-omen-target:${String(omenInput.target)}`);
  tierRank(omenInput.tier);
  demand(
    typeof omenInput.reason === 'string' && omenInput.reason.trim().length > 0,
    'invalid-omen-reason'
  );

  const windowClosesAt =
    omenInput.windowClosesAt ?? draft.at + Math.max(1, Math.round(omenInput.windowTicks ?? 60));
  demand(windowClosesAt > draft.at, 'omen-window-must-be-future');

  const seq = draft.allocateOmenSeq();
  const id = omenInput.id ?? `omen_${omenInput.target}_${seq}`;
  demand(isValidEntityId(id), `invalid-omen-id:${id}`);

  const notifiedActors = [...new Set(omenInput.notifiedActors ?? [])];
  const record: OmenRecord = {
    id,
    target: omenInput.target,
    tier: omenInput.tier,
    issuedAt: draft.at,
    reason: omenInput.reason,
    notifiedActors,
    windowClosesAt,
    acknowledgedBy: [],
    resolvedAt: null,
  };

  draft.write(`omen:${id}`, record);
  draft.write(`omen:latest:${omenInput.target}`, id);

  for (const actorId of notifiedActors) {
    if (draft.entity(actorId)) {
      draft.notice({
        who: actorId,
        mode: 'seen',
        topic: 'omen',
        subject: omenInput.target,
        detail: {
          omenId: id,
          tier: omenInput.tier,
          reason: omenInput.reason,
          windowClosesAt,
        },
        salience: 3,
      });
    }
  }

  return record;
}

export function acknowledgeOmen(draft: Draft, omenId: string, actorId: EntityId): OmenRecord {
  const existing = draft.read<OmenRecord>(`omen:${omenId}`);
  demand(existing !== null, `missing-omen:${omenId}`);
  const acknowledgedBy = existing.acknowledgedBy.includes(actorId)
    ? existing.acknowledgedBy
    : [...existing.acknowledgedBy, actorId];
  const updated: OmenRecord = {
    ...existing,
    acknowledgedBy,
  };
  draft.write(`omen:${omenId}`, updated);
  return updated;
}

export function resolveOmen(
  draft: Draft,
  omenId: string,
  resolution: 'averted' | 'accepted' | 'expired'
): OmenRecord {
  const existing = draft.read<OmenRecord>(`omen:${omenId}`);
  demand(existing !== null, `missing-omen:${omenId}`);
  const updated: OmenRecord = {
    ...existing,
    resolvedAt: draft.at,
    resolution,
  };
  draft.write(`omen:${omenId}`, updated);
  draft.write(`omen:latest:${existing.target}`, `${omenId}:${resolution}`);
  return updated;
}

export function listActiveOmens(t: Tables | Draft, targetId?: EntityId): OmenRecord[] {
  const group = targetId ? `omens:target:${targetId}` : 'omens:all';
  return listGroupFrom<OmenRecord>(t, group).filter(
    (o) => (o.resolvedAt === null || o.resolvedAt === undefined) && !o.resolution
  );
}

export function recordMinorLoss(draft: Draft, targetId: EntityId): number {
  demand(isValidEntityId(targetId), `invalid-target-id:${String(targetId)}`);
  const prev = draft.read<number>(`loss:minor:${targetId}`) ?? 0;
  const next = prev + 1;
  draft.write(`loss:minor:${targetId}`, next);
  return next;
}

export function getMinorLossCount(t: Tables | Draft, targetId: EntityId): number {
  return readRecord<number>(t, `loss:minor:${targetId}`) ?? 0;
}

export interface AuditTransitionInput {
  targetId: EntityId;
  proposedTier: ConsequenceTier;
  transition?: ProcessTransitionSpec;
  fallbackL2Transition?: ProcessTransitionSpec;
  isOfflineCatchup?: boolean;
  isTagDrivenExpiry?: boolean;
}

export function auditTransitionConsequence(
  draft: Draft,
  input: AuditTransitionInput
): ConsequenceAuditResult {
  const policy = getConsequencePolicy(draft);
  const protection = inspectBondOrHavenProtection(draft, input.targetId, policy);
  const cumulativeLossCount = getMinorLossCount(draft, input.targetId);

  let effectiveTier: ConsequenceTier = input.proposedTier;
  tierRank(effectiveTier);

  // 1. Block tag-driven mechanical eviction on protected / bonded entities
  if (input.isTagDrivenExpiry && protection.protected) {
    return {
      allowed: false,
      effectiveTier,
      reasonCode: 'anti-tag-fatalism',
      degradedAlternative: null,
      affectedBonded: protection.affectedBonded,
      cumulativeLossCount,
    };
  }

  // 2. Escalate repeated minor losses (>= 5 on a bonded/protected target) or retirement of protected bond/haven to >= L3
  if (protection.protected) {
    if (cumulativeLossCount >= 5 && tierRank(effectiveTier) < tierRank('L3')) {
      effectiveTier = 'L3';
    }
    if (
      (input.transition?.fossilize === true || input.transition?.setLifecycle === 'retired') &&
      tierRank(effectiveTier) < tierRank('L3')
    ) {
      effectiveTier = 'L3';
    }
  }

  // 3. Offline catch-up safety lock: never execute >= L3 or bonded degradation during offline catch-up
  if (input.isOfflineCatchup && policy.offlineCatchupSafe !== false) {
    if (
      tierRank(effectiveTier) >= tierRank('L3') ||
      (protection.protected && tierRank(effectiveTier) >= tierRank('L2'))
    ) {
      return {
        allowed: false,
        effectiveTier,
        reasonCode: 'offline-catchup-protected',
        degradedAlternative: null,
        affectedBonded: protection.affectedBonded,
        cumulativeLossCount,
      };
    }
  }

  // 4. Consequence ceiling check + graceful L2 degradation (e.g. winter cherry frostbite -> leaf-only instead of death)
  if (tierRank(effectiveTier) > tierRank(policy.ceiling)) {
    const canDegradeToL2 =
      input.fallbackL2Transition !== undefined &&
      tierRank('L2') <= tierRank(policy.ceiling) &&
      !(
        protection.protected &&
        (input.fallbackL2Transition.fossilize === true ||
          input.fallbackL2Transition.setLifecycle === 'retired')
      );

    if (canDegradeToL2 && input.fallbackL2Transition) {
      const fb = input.fallbackL2Transition;
      return {
        allowed: false,
        effectiveTier,
        reasonCode: 'degraded-to-ceiling',
        degradedAlternative: {
          ...(fb.patchV ? { patchV: copy(fb.patchV) } : {}),
          ...(fb.addTags ? { addTags: [...fb.addTags] } : {}),
          ...(fb.setLifecycle ? { setLifecycle: fb.setLifecycle } : {}),
          ...(fb.emitTopic ? { emitTopic: fb.emitTopic } : {}),
        },
        affectedBonded: protection.affectedBonded,
        cumulativeLossCount,
      };
    }

    return {
      allowed: false,
      effectiveTier,
      reasonCode: 'exceeds-consequence-ceiling',
      degradedAlternative: null,
      affectedBonded: protection.affectedBonded,
      cumulativeLossCount,
    };
  }

  // 5. L3 / L4 multi-step Omen Gate: requires a prior active OmenRecord with issuedAt < draft.at && draft.at >= windowClosesAt
  if (tierRank(effectiveTier) >= tierRank('L3')) {
    if (effectiveTier === 'L4' && policy.l4Confirmed !== true) {
      return {
        allowed: false,
        effectiveTier,
        reasonCode: 'l4-confirmation-required',
        degradedAlternative: null,
        affectedBonded: protection.affectedBonded,
        cumulativeLossCount,
      };
    }

    const activeOmens = listActiveOmens(draft, input.targetId).filter(
      (o) => tierRank(o.tier) >= tierRank(effectiveTier)
    );
    if (activeOmens.length === 0) {
      return {
        allowed: false,
        effectiveTier,
        reasonCode: 'missing-omen-window',
        degradedAlternative: null,
        affectedBonded: protection.affectedBonded,
        cumulativeLossCount,
      };
    }

    const maturedOmen = activeOmens.find(
      (o) => o.issuedAt < draft.at && draft.at >= o.windowClosesAt
    );
    if (!maturedOmen) {
      return {
        allowed: false,
        effectiveTier,
        reasonCode: 'omen-window-open',
        degradedAlternative: null,
        affectedBonded: protection.affectedBonded,
        cumulativeLossCount,
      };
    }

    return {
      allowed: true,
      effectiveTier,
      reasonCode: 'approved-after-omen',
      degradedAlternative: null,
      affectedBonded: protection.affectedBonded,
      cumulativeLossCount,
    };
  }

  return {
    allowed: true,
    effectiveTier,
    reasonCode: 'within-ceiling',
    degradedAlternative: null,
    affectedBonded: protection.affectedBonded,
    cumulativeLossCount,
  };
}
