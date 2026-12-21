import type {
  EntityId,
  ReactiveInterruptTrigger,
  Tick,
} from '../types.ts';
import { copy, Draft, Tables } from './store.ts';

export const INTERRUPT_DEDUPE_TICKS = 30;
export const INTERRUPT_BURST_WINDOW_TICKS = 10;
export const INTERRUPT_BURST_MAX = 3;
export const INTERRUPT_PAIR_WINDOW_TICKS = 15;
export const INTERRUPT_PAIR_MAX = 2;

export interface InterruptCooldownState {
  dedupeUntilByKey: Record<string, Tick>;
  recentInterruptTicks: Tick[];
  pairReplyCounts: Record<string, { windowStart: Tick; count: number }>;
}

export interface InterruptPairCooldownState {
  pairKey: string;
  replyTicks: Tick[];
}

export function interruptCooldownKey(actorId: EntityId): string {
  return `interrupt:cooldown:${actorId}`;
}

export function interruptPairKey(actorA: EntityId, actorB: EntityId): string {
  return `interrupt:pair:${[actorA, actorB].sort().join('<->')}`;
}

export function getInterruptPairCooldownState(
  tablesOrDraft: Tables | Draft,
  actorA: EntityId,
  actorB: EntityId
): InterruptPairCooldownState {
  const key = interruptPairKey(actorA, actorB);
  const pairKey = [actorA, actorB].sort().join('<->');
  const raw =
    tablesOrDraft instanceof Draft
      ? tablesOrDraft.read<InterruptPairCooldownState>(key)
      : tablesOrDraft.getRecord<InterruptPairCooldownState>(key);
  if (!raw || !Array.isArray(raw.replyTicks)) {
    return { pairKey, replyTicks: [] };
  }
  return copy(raw);
}

export function getInterruptCooldownState(
  tablesOrDraft: Tables | Draft,
  actorId: EntityId
): InterruptCooldownState {
  const raw =
    tablesOrDraft instanceof Draft
      ? tablesOrDraft.read<InterruptCooldownState>(interruptCooldownKey(actorId))
      : tablesOrDraft.getRecord<InterruptCooldownState>(interruptCooldownKey(actorId));
  if (!raw) {
    return {
      dedupeUntilByKey: {},
      recentInterruptTicks: [],
      pairReplyCounts: {},
    };
  }
  return copy(raw);
}

export function isActorEligibleForReactiveInterrupt(
  draft: Draft,
  actorId: EntityId,
  options: { allowEnroute?: boolean } = {}
): boolean {
  const actor = draft.entity(actorId);
  if (!actor || actor.lifecycle !== 'active') return false;
  if (!actor.caps.includes('person')) return false;
  if (actor.precision !== 'P2' && actor.precision !== 'P3' && actor.precision !== 'P4') {
    return false;
  }
  if (actor.occupation?.lockAutonomousMove === true) return false;
  if (actor.v.dshManaged === true) return false;
  if (
    !options.allowEnroute &&
    typeof actor.v.enrouteTo === 'string' &&
    actor.v.enrouteTo.length > 0
  ) {
    return false;
  }
  return true;
}

export function tryAcquireReactiveInterruptSlot(
  draft: Draft,
  actorId: EntityId,
  params: {
    dedupeKey: string;
    fromActorId?: EntityId;
    dedupeTicks?: number;
  }
): { allowed: boolean; reason?: string } {
  const now = draft.at;
  const state = getInterruptCooldownState(draft, actorId);

  const until = state.dedupeUntilByKey[params.dedupeKey];
  if (typeof until === 'number' && until > now) {
    return { allowed: false, reason: 'dedupe-active' };
  }

  const recent = state.recentInterruptTicks.filter(
    (t) => t > now - INTERRUPT_BURST_WINDOW_TICKS && t <= now
  );
  if (recent.length >= INTERRUPT_BURST_MAX) {
    return { allowed: false, reason: 'burst-throttled' };
  }

  let pairKey: string | null = null;
  let activePairTicks: Tick[] = [];
  if (params.fromActorId && params.fromActorId !== actorId) {
    pairKey = [actorId, params.fromActorId].sort().join('<->');
    const sharedPair = getInterruptPairCooldownState(draft, actorId, params.fromActorId);
    activePairTicks = sharedPair.replyTicks.filter(
      (t) => t > now - INTERRUPT_PAIR_WINDOW_TICKS && t <= now
    );
    if (activePairTicks.length >= INTERRUPT_PAIR_MAX) {
      return { allowed: false, reason: 'ping-pong-throttled' };
    }
  }

  // Prune expired dedupe & pair records before writing to WAL
  const nextDedupe: Record<string, Tick> = {};
  for (const [k, exp] of Object.entries(state.dedupeUntilByKey)) {
    if (exp > now) nextDedupe[k] = exp;
  }
  nextDedupe[params.dedupeKey] = now + Math.max(1, params.dedupeTicks ?? INTERRUPT_DEDUPE_TICKS);

  const nextPairs: Record<string, { windowStart: Tick; count: number }> = {};
  for (const [pk, entry] of Object.entries(state.pairReplyCounts)) {
    if (now - entry.windowStart < INTERRUPT_PAIR_WINDOW_TICKS) {
      nextPairs[pk] = entry;
    }
  }
  if (pairKey && params.fromActorId) {
    const nextPairTicks = [...activePairTicks, now];
    draft.write(interruptPairKey(actorId, params.fromActorId), {
      pairKey,
      replyTicks: nextPairTicks,
    } satisfies InterruptPairCooldownState);
    nextPairs[pairKey] = {
      windowStart: nextPairTicks[0] ?? now,
      count: nextPairTicks.length,
    };
  }

  draft.write(interruptCooldownKey(actorId), {
    dedupeUntilByKey: nextDedupe,
    recentInterruptTicks: [...recent, now],
    pairReplyCounts: nextPairs,
  } satisfies InterruptCooldownState);

  return { allowed: true };
}

export function scheduleReactiveInterruptTask(
  draft: Draft,
  actorId: EntityId,
  dueAt: Tick,
  trigger: ReactiveInterruptTrigger,
  options: {
    dedupeKey?: string;
    dedupeTicks?: number;
    windowId?: string;
  } = {}
): { scheduled: boolean; reason?: string; windowId?: string } {
  if (!isActorEligibleForReactiveInterrupt(draft, actorId, { allowEnroute: dueAt > draft.at })) {
    return { scheduled: false, reason: 'actor-ineligible' };
  }
  const dedupeKey = options.dedupeKey ?? `${trigger.source}:${trigger.topic}:${trigger.ref}`;
  const slot = tryAcquireReactiveInterruptSlot(draft, actorId, {
    dedupeKey,
    fromActorId: trigger.fromActorId,
    dedupeTicks: options.dedupeTicks,
  });
  if (!slot.allowed) {
    return { scheduled: false, reason: slot.reason };
  }

  const safeRef = trigger.ref.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
  const windowId =
    options.windowId ?? `interrupt_${trigger.source}_${actorId}_${safeRef}_${dueAt}`;
  draft.schedule(`p:window:${windowId}`, dueAt, [`e:${actorId}`], {
    kind: 'decision_window',
    subject: actorId,
    params: {
      windowId,
      windowKind: 'reactive_interrupt',
      actorId,
      interruptTrigger: copy(trigger),
    },
  });
  return { scheduled: true, windowId };
}
