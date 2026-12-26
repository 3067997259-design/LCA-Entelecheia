import type {
  AppellationEntry,
  AppellationRecord,
  EntityId,
  EntityState,
  ResolvedAppellation,
  Tick,
} from '../types.ts';
import {
  copy,
  demand,
  Draft,
  isNonNegativeInt,
  isValidEntityId,
  Tables,
} from '../kernel/index.ts';

export interface SetAppellationInput {
  appellation: string;
  basis: string;
  recognized?: boolean;
  sinceAt?: Tick;
}

export interface ResolveAppellationOptions {
  currentAt?: Tick;
  fallbackLabel?: string;
}

function readRecordFrom<T>(store: Tables | Draft, key: string): T | null {
  return store instanceof Draft ? store.read<T>(key) : store.getRecord<T>(key);
}

function listGroupFrom<T>(store: Tables | Draft, group: string): T[] {
  return store instanceof Draft ? store.entries<T>(group) : store.listGroup<T>(group);
}

export function appellationKey(observerId: EntityId, entityId: EntityId): string {
  return `appellation:${observerId}:${entityId}`;
}

/** Old LCA journal rows share this key but store {atTick, label}. Read
 * both formats without changing a stored row or its replay preconditions. */
export function appellationHistory(record: AppellationRecord | null): AppellationEntry[] {
  if (!Array.isArray(record?.history)) return [];
  const result: AppellationEntry[] = [];
  for (const row of record.history) {
    const legacy = row as { atTick?: unknown; label?: unknown; sourceEventId?: unknown };
    if (isNonNegativeInt(row?.sinceAt) && typeof row.appellation === 'string' && typeof row.basis === 'string') {
      result.push(copy(row));
    } else if (isNonNegativeInt(legacy?.atTick) && typeof legacy.label === 'string') {
      result.push({
        sinceAt: legacy.atTick,
        appellation: legacy.label,
        basis: typeof legacy.sourceEventId === 'string' ? legacy.sourceEventId : 'host_legacy',
        recognized: result.length > 0 || Boolean(legacy.sourceEventId),
      });
    }
  }
  return result.sort((a, b) => a.sinceAt - b.sinceAt);
}

/**
 * Per-observer appellation & recognition ledger (`P1-4`):
 * Records how `observerId` refers to `entityId` starting from `sinceAt` (default `draft.at`).
 * Append-only history ensures later recognition (e.g. learning "晴汐" on Day 68) never
 * rewrites historical queries on earlier pages (e.g. "翻图鉴的来客" on Day 13).
 */
export function setAppellation(
  draft: Draft,
  observerId: EntityId,
  entityId: EntityId,
  input: SetAppellationInput
): AppellationRecord {
  demand(isValidEntityId(observerId), `invalid-observer:${String(observerId)}`);
  demand(isValidEntityId(entityId), `invalid-entity:${String(entityId)}`);
  demand(
    typeof input.appellation === 'string' && input.appellation.trim().length > 0,
    'invalid-appellation'
  );
  demand(
    typeof input.basis === 'string' && input.basis.trim().length > 0,
    'invalid-appellation-basis'
  );
  const sinceAt = input.sinceAt ?? draft.at;
  demand(isNonNegativeInt(sinceAt), `invalid-sinceAt:${String(sinceAt)}`);

  const key = appellationKey(observerId, entityId);
  const existing = draft.read<AppellationRecord>(key);
  const entry: AppellationEntry = {
    sinceAt,
    appellation: input.appellation.trim(),
    basis: input.basis.trim(),
    recognized: Boolean(input.recognized),
  };

  const nextHistory = [...appellationHistory(existing), entry];
  nextHistory.sort((a, b) => a.sinceAt - b.sinceAt);

  const record: AppellationRecord = {
    observerId,
    entityId,
    history: nextHistory,
  };
  draft.write(key, record);
  return record;
}

/**
 * Resolves `observerId`'s appellation for `entityId` at tick `at`.
 * - Primary `label` strictly uses the latest entry with `sinceAt <= at` (or fallback).
 * - If a later entry (`sinceAt > at` and `<= currentAt`) has `recognized: true` and differs
 *   from the historical primary label, attaches optional `todayMarginalia` without overwriting
 *   the historical page's primary `label`.
 */
export function resolveAppellationAt(
  tablesOrDraft: Tables | Draft,
  observerId: EntityId,
  entityId: EntityId,
  at: Tick,
  options: ResolveAppellationOptions = {}
): ResolvedAppellation {
  demand(isNonNegativeInt(at), `invalid-tick:${String(at)}`);
  const rec = readRecordFrom<AppellationRecord>(
    tablesOrDraft,
    appellationKey(observerId, entityId)
  );

  let activeAt: AppellationEntry | null = null;
  let latestRecognizedAfter: AppellationEntry | null = null;
  const ceiling = options.currentAt ?? Number.POSITIVE_INFINITY;

  for (const h of appellationHistory(rec)) {
    if (h.sinceAt <= at) {
      activeAt = h;
    } else if (h.sinceAt <= ceiling && h.recognized) {
      latestRecognizedAfter = h;
    }
  }

  let label: string;
  let recognized = false;
  let basis: string | undefined;

  if (activeAt) {
    label = activeAt.appellation;
    recognized = activeAt.recognized;
    basis = activeAt.basis;
  } else if (options.fallbackLabel !== undefined) {
    label = options.fallbackLabel;
  } else {
    const ent = readRecordFrom<EntityState>(tablesOrDraft, `e:${entityId}`);
    label = ent?.label ?? entityId;
  }

  const out: ResolvedAppellation = {
    label,
    recognized,
    ...(basis !== undefined ? { basis } : {}),
  };

  if (latestRecognizedAfter && latestRecognizedAfter.appellation !== label) {
    out.todayMarginalia = {
      label: latestRecognizedAfter.appellation,
      recognizedAt: latestRecognizedAfter.sinceAt,
      basis: latestRecognizedAfter.basis,
    };
  }

  return out;
}

export function listAppellationsForObserver(
  tablesOrDraft: Tables | Draft,
  observerId: EntityId,
  at?: Tick,
  options: ResolveAppellationOptions = {}
): Array<{ entityId: EntityId; resolved: ResolvedAppellation }> {
  const recs = listGroupFrom<AppellationRecord>(
    tablesOrDraft,
    `appellations:observer:${observerId}`
  );
  const queryAt = at ?? 1e12;
  return recs
    .map((r) => r.entityId ?? (r as { actorId?: EntityId }).actorId)
    .filter((id): id is EntityId => isValidEntityId(id))
    .map((entityId) => ({
      entityId,
      resolved: resolveAppellationAt(tablesOrDraft, observerId, entityId, queryAt, options),
    }))
    .sort((a, b) => a.entityId.localeCompare(b.entityId));
}
