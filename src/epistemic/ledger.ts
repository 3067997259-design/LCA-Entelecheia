import type {
  EntityId,
  EntityState,
  ObservationMode,
  ObservationRecord,
  RetirementStamp,
  Tick,
  TimeGranularity,
} from '../types.ts';
import {
  capable,
  copy,
  demand,
  Draft,
  isActive,
  isNonNegativeInt,
  isValidEntityId,
  location,
  Tables,
  visible,
} from '../kernel/index.ts';

export const TICKS_PER_DAY = 1440;
export const MEMORY_DECAY_DAY_THRESHOLD_TICKS = TICKS_PER_DAY * 30;
export const MEMORY_DECAY_SEASON_THRESHOLD_TICKS = TICKS_PER_DAY * 90;

export interface SupersededStamp {
  olderObsId: string;
  by: string;
  supersededAt: Tick;
}

export interface RecordObservationInput {
  id?: string;
  who: EntityId;
  at?: Tick;
  placeId?: EntityId;
  mode: ObservationMode;
  topic: string;
  subject: string;
  detail?: Record<string, unknown>;
  aspect?: string;
  ref?: string;
  rootSourceId?: string;
  viaActor?: EntityId | null;
  precision?: TimeGranularity;
  salience?: number;
}

export interface SceneAspectSpec {
  aspect: string;
  salience?: number;
  detail?: Record<string, unknown>;
}

export interface SceneEventInput {
  placeId: EntityId;
  subjectId: EntityId;
  topic: string;
  aspect?: string;
  salience?: number;
  detail?: Record<string, unknown>;
  aspectDetails?: Record<string, Record<string, unknown>>;
  aspects?: SceneAspectSpec[];
  ref?: string;
  rootSourceId?: string;
  precision?: TimeGranularity;
  excludeActors?: EntityId[];
}

export interface ForwardHearsayInput {
  fromActor: EntityId;
  toActor: EntityId;
  sourceObservation: ObservationRecord | string;
  ref?: string;
  placeId?: EntityId;
  detailOverride?: Record<string, unknown>;
  salience?: number;
}

export interface QueryObservationsOptions {
  includeSuperseded?: boolean;
  applyMemoryDecay?: boolean;
  deduplicateByRoot?: boolean;
  mode?: ObservationMode | ObservationMode[];
  topic?: string;
  subject?: string;
  minSalience?: number;
}

function normalizeObsId(rawId: string): string {
  return rawId.startsWith('o:') ? rawId.slice(2) : rawId;
}

function readRecordFrom<T>(store: Tables | Draft, key: string): T | null {
  return store instanceof Draft ? store.read<T>(key) : store.getRecord<T>(key);
}

function listGroupFrom<T>(store: Tables | Draft, group: string): T[] {
  return store instanceof Draft ? store.entries<T>(group) : store.listGroup<T>(group);
}

function isKeyRetiredAt(store: Tables | Draft, targetKey: string, queryAt: Tick): boolean {
  if (store instanceof Draft) {
    const raw = store.read<RetirementStamp | boolean>(`retired:${targetKey}`);
    if (raw == null) return false;
    if (typeof raw === 'boolean') return raw;
    return typeof raw.retiredAt === 'number' && raw.retiredAt <= queryAt;
  }
  return store.isRetiredAt(targetKey, queryAt);
}

export function recordObservation(
  draft: Draft,
  input: RecordObservationInput
): ObservationRecord {
  demand(isValidEntityId(input.who), `invalid-observer:${String(input.who)}`);
  demand(typeof input.topic === 'string' && input.topic.length > 0, 'invalid-topic');
  demand(typeof input.subject === 'string' && input.subject.length > 0, 'invalid-subject');
  return draft.notice(input);
}

export function recordSelfAction(
  draft: Draft,
  who: EntityId,
  topic: string,
  subject: string,
  detail?: Record<string, unknown>,
  options?: { placeId?: EntityId; ref?: string; salience?: number; aspect?: string }
): ObservationRecord {
  return recordObservation(draft, {
    who,
    mode: 'self',
    topic,
    subject,
    ...(detail ? { detail } : {}),
    ...(options?.placeId ? { placeId: options.placeId } : {}),
    ...(options?.ref ? { ref: options.ref } : {}),
    ...(options?.aspect ? { aspect: options.aspect } : {}),
    salience: options?.salience ?? 1,
  });
}

export function recordInferredBelief(
  draft: Draft,
  who: EntityId,
  topic: string,
  subject: string,
  detail?: Record<string, unknown>,
  options?: { placeId?: EntityId; ref?: string; rootSourceId?: string; salience?: number }
): ObservationRecord {
  return recordObservation(draft, {
    who,
    mode: 'inferred',
    topic,
    subject,
    ...(detail ? { detail } : {}),
    ...(options?.placeId ? { placeId: options.placeId } : {}),
    ...(options?.ref ? { ref: options.ref } : {}),
    ...(options?.rootSourceId ? { rootSourceId: options.rootSourceId } : {}),
    salience: options?.salience ?? 1,
  });
}

/**
 * Asymmetric Attention Filter (`B`):
 * Evaluates each co-present person's `AttentionProfile` (`interests`, `blindspots`,
 * `distracted`, `bandwidth`) when recording eyewitness (`mode: 'seen'`) observations.
 */
export function recordSceneEventObservations(
  draft: Draft,
  input: SceneEventInput
): ObservationRecord[] {
  demand(isValidEntityId(input.placeId), `invalid-place:${input.placeId}`);
  demand(isValidEntityId(input.subjectId), `invalid-subject:${input.subjectId}`);

  const excluded = new Set<EntityId>(input.excludeActors ?? []);
  const baseSalience = input.salience ?? 1;
  const ref = input.ref ?? draft.id;
  const rootSourceId = input.rootSourceId ?? ref;

  // Resolve candidate aspects to evaluate
  const multiAspectMode =
    (Array.isArray(input.aspects) && input.aspects.length > 0) ||
    (!input.aspect &&
      input.aspectDetails !== undefined &&
      Object.keys(input.aspectDetails).length > 1);

  const candidateAspects: Array<{
    aspect?: string;
    salience: number;
    specificDetail?: Record<string, unknown>;
  }> = [];

  if (Array.isArray(input.aspects) && input.aspects.length > 0) {
    for (const a of input.aspects) {
      candidateAspects.push({
        aspect: a.aspect,
        salience: a.salience ?? baseSalience,
        specificDetail: {
          ...(input.aspectDetails?.[a.aspect] ?? {}),
          ...(a.detail ?? {}),
        },
      });
    }
  } else if (multiAspectMode && input.aspectDetails) {
    for (const [aspectKey, specDetail] of Object.entries(input.aspectDetails)) {
      candidateAspects.push({
        aspect: aspectKey,
        salience: baseSalience,
        specificDetail: specDetail,
      });
    }
  } else {
    candidateAspects.push({
      ...(input.aspect !== undefined ? { aspect: input.aspect } : {}),
      salience: baseSalience,
      ...(input.aspect && input.aspectDetails?.[input.aspect]
        ? { specificDetail: input.aspectDetails[input.aspect] }
        : {}),
    });
  }

  const created: ObservationRecord[] = [];
  const people = draft
    .byCap('person')
    .filter((p): p is EntityState => isActive(p) && !excluded.has(p.id))
    .sort((a, b) => a.id.localeCompare(b.id));

  for (const person of people) {
    if (location(draft, person.id) !== input.placeId) continue;
    if (!visible(draft, person.id, input.subjectId)) continue;

    const att = person.attention;
    const interests = att?.interests ?? [];
    const blindspots = att?.blindspots ?? [];
    const isDistracted = att?.distracted === true;
    const bandwidth =
      typeof att?.bandwidth === 'number' && att.bandwidth >= 0
        ? att.bandwidth
        : Infinity;

    const personCandidates: Array<{
      aspect?: string;
      effectiveSalience: number;
      matchedInterest: boolean;
      mergedDetail?: Record<string, unknown>;
    }> = [];

    for (const cand of candidateAspects) {
      const s = cand.salience;
      const asp = cand.aspect;

      // "不在状态权" (right to be out-of-sorts): distracted actors skip subtle details (< 2)
      if (isDistracted && s < 2) {
        continue;
      }

      // Blindspot suppression: skips unless urgent/unmissable (salience >= 3)
      if (asp && blindspots.includes(asp) && s < 3) {
        continue;
      }

      const matched =
        (asp !== undefined && interests.includes(asp)) ||
        (asp === undefined && interests.includes(input.topic));

      // In multi-aspect bundles, if actor has defined interests, drop non-matching low-salience aspects
      if (multiAspectMode && interests.length > 0 && !matched && s < 2) {
        continue;
      }

      // Sub-unit micro-details (< 1) require matching interest
      if (s < 1 && !matched) {
        continue;
      }

      const effectiveSalience = matched ? s + 1 : s;
      let mergedDetail: Record<string, unknown> | undefined;

      if (matched) {
        mergedDetail = {
          ...(input.detail ? copy(input.detail) : {}),
          ...(cand.specificDetail ? copy(cand.specificDetail) : {}),
          focusedAspect: asp ?? input.topic,
          matchedInterest: asp ?? input.topic,
        };
      } else if (input.detail) {
        mergedDetail = copy(input.detail);
      }

      personCandidates.push({
        ...(asp !== undefined ? { aspect: asp } : {}),
        effectiveSalience,
        matchedInterest: matched,
        ...(mergedDetail ? { mergedDetail } : {}),
      });
    }

    if (personCandidates.length === 0) continue;

    // Sort by interest match first, then effective salience descending, then aspect name
    personCandidates.sort((a, b) => {
      if (a.matchedInterest !== b.matchedInterest) {
        return a.matchedInterest ? -1 : 1;
      }
      if (b.effectiveSalience !== a.effectiveSalience) {
        return b.effectiveSalience - a.effectiveSalience;
      }
      return (a.aspect ?? '').localeCompare(b.aspect ?? '');
    });

    // Respect per-tick attention bandwidth for non-emergency (< 3) scene observations
    let existingSameTickCount = 0;
    if (Number.isFinite(bandwidth)) {
      const existingEyes = draft.entries<ObservationRecord>(`eyes:${person.id}`);
      existingSameTickCount = existingEyes.filter(
        (o) => o.at === draft.at && o.mode === 'seen' && o.salience < 3
      ).length;
    }

    let remainingSlots = Math.max(0, bandwidth - existingSameTickCount);
    for (const selected of personCandidates) {
      if (selected.effectiveSalience < 3) {
        if (remainingSlots <= 0) continue;
        remainingSlots -= 1;
      }

      const aspectSuffix = selected.aspect ? `:${selected.aspect}` : '';
      const obs = draft.notice({
        who: person.id,
        placeId: input.placeId,
        mode: 'seen',
        topic: input.topic,
        subject: input.subjectId,
        ...(selected.aspect !== undefined ? { aspect: selected.aspect } : {}),
        ...(selected.mergedDetail ? { detail: selected.mergedDetail } : {}),
        ref,
        rootSourceId: `${rootSourceId}${aspectSuffix}`,
        precision: input.precision ?? 'minute',
        salience: selected.effectiveSalience,
      });
      created.push(obs);
    }
  }

  return created;
}

/**
 * Multi-hop rumor forwarding:
 * Preserves the original `rootSourceId` across arbitrary forwarding hops and records
 * `viaActor: fromActor` with `mode: 'heard'` (never fabricating `'seen'` eyewitness proof).
 */
export function forwardHearsay(
  draft: Draft,
  params: ForwardHearsayInput
): ObservationRecord {
  demand(isValidEntityId(params.fromActor), `invalid-from:${params.fromActor}`);
  demand(isValidEntityId(params.toActor), `invalid-to:${params.toActor}`);
  demand(params.fromActor !== params.toActor, 'self-hearsay');

  const sourceObs =
    typeof params.sourceObservation === 'string'
      ? draft.read<ObservationRecord>(`o:${normalizeObsId(params.sourceObservation)}`)
      : params.sourceObservation;

  demand(sourceObs !== null && sourceObs !== undefined, 'missing-source-observation');
  demand(sourceObs.who === params.fromActor, 'source-owner-mismatch');
  demand(!draft.isRetired(`o:${sourceObs.id}`, draft.at), 'retired-source-observation');
  demand(!draft.isRetired(sourceObs.ref, draft.at), 'retired-source-ref');

  const ref = params.ref ?? draft.id;
  const obsId = `${params.toActor}:${ref}:heard:${sourceObs.topic}:${sourceObs.subject}:via:${params.fromActor}${
    sourceObs.aspect ? ':' + sourceObs.aspect : ''
  }`;

  return draft.notice({
    id: obsId,
    who: params.toActor,
    ...(params.placeId ? { placeId: params.placeId } : {}),
    mode: 'heard',
    topic: sourceObs.topic,
    subject: sourceObs.subject,
    ...(params.detailOverride
      ? { detail: params.detailOverride }
      : sourceObs.detail
        ? { detail: sourceObs.detail }
        : {}),
    ...(sourceObs.aspect ? { aspect: sourceObs.aspect } : {}),
    ref,
    rootSourceId: sourceObs.rootSourceId,
    viaActor: params.fromActor,
    precision: sourceObs.precision,
    salience: params.salience ?? Math.max(1, sourceObs.salience),
  });
}

function modePriority(mode: ObservationMode): number {
  switch (mode) {
    case 'seen':
      return 4;
    case 'self':
      return 3;
    case 'heard':
      return 2;
    case 'inferred':
      return 1;
  }
}

/**
 * Deduplicates observations sharing the same `rootSourceId`:
 * Hearing the same root rumor via 3 intermediaries collapses to 1 root source with
 * `mode: 'heard'`, never upgrading hearsay into `'seen'` eyewitness confirmation.
 */
export function deduplicateObservationsByRoot(
  observations: ObservationRecord[]
): ObservationRecord[] {
  const byRoot = new Map<string, ObservationRecord[]>();
  for (const obs of observations) {
    const key = obs.rootSourceId || obs.ref || obs.id;
    const list = byRoot.get(key);
    if (list) list.push(obs);
    else byRoot.set(key, [obs]);
  }

  const deduped: ObservationRecord[] = [];
  for (const group of byRoot.values()) {
    const sorted = [...group].sort((a, b) => {
      const mp = modePriority(b.mode) - modePriority(a.mode);
      if (mp !== 0) return mp;
      if (a.at !== b.at) return a.at - b.at;
      return a.id.localeCompare(b.id);
    });
    const primary = copy(sorted[0]);
    if (group.length > 1) {
      const viaActors = [
        ...new Set(
          group
            .map((g) => g.viaActor)
            .filter((v): v is EntityId => typeof v === 'string' && v.length > 0)
        ),
      ];
      if (viaActors.length > 1) {
        primary.detail = {
          ...(primary.detail ?? {}),
          viaIntermediaries: viaActors,
          duplicateHopCount: group.length,
        };
      }
    }
    deduped.push(primary);
  }

  return deduped.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

export function countIndependentRootSources(
  observations: ObservationRecord[],
  filter?: { topic?: string; subject?: string; mode?: ObservationMode }
): number {
  const filtered = observations.filter((o) => {
    if (filter?.topic && o.topic !== filter.topic) return false;
    if (filter?.subject && o.subject !== filter.subject) return false;
    if (filter?.mode && o.mode !== filter.mode) return false;
    return true;
  });
  return deduplicateObservationsByRoot(filtered).length;
}

/**
 * Belief falsification:
 * Marks an older false/stale observation as `supersededBy: newerObsId` without deleting it,
 * preserving exact historical belief states when querying earlier ticks (`at < supersededAt`).
 */
export function supersedeObservation(
  draft: Draft,
  olderObsId: string,
  newerObsId: string
): ObservationRecord {
  const cleanOlder = normalizeObsId(olderObsId);
  const cleanNewer = normalizeObsId(newerObsId);
  demand(cleanOlder !== cleanNewer, 'self-supersede');

  const older = draft.read<ObservationRecord>(`o:${cleanOlder}`);
  const newer = draft.read<ObservationRecord>(`o:${cleanNewer}`);
  demand(older !== null, `missing-older-observation:${cleanOlder}`);
  demand(newer !== null, `missing-newer-observation:${cleanNewer}`);
  demand(older.who === newer.who, 'supersede-actor-mismatch');
  demand(older.at <= draft.at && newer.at <= draft.at, 'future-observation');

  const updated: ObservationRecord = {
    ...older,
    supersededBy: cleanNewer,
  };
  draft.write(`o:${cleanOlder}`, updated);

  const stamp: SupersededStamp = {
    olderObsId: cleanOlder,
    by: cleanNewer,
    supersededAt: Math.max(draft.at, newer.at),
  };
  draft.write(`meta:superseded:${cleanOlder}`, stamp);
  return updated;
}

export function degradePrecisionForAge(
  precision: TimeGranularity,
  ageTicks: number,
  salience: number
): TimeGranularity {
  if (salience > 1 || ageTicks < MEMORY_DECAY_DAY_THRESHOLD_TICKS) {
    return precision;
  }
  if (ageTicks >= MEMORY_DECAY_SEASON_THRESHOLD_TICKS) {
    return 'season';
  }
  if (precision === 'minute' || precision === 'hour') {
    return 'day';
  }
  return precision;
}

function isSupersededAt(
  store: Tables | Draft,
  obs: ObservationRecord,
  queryAt: Tick
): boolean {
  if (!obs.supersededBy) return false;
  const cleanNewer = normalizeObsId(obs.supersededBy);
  const stamp = readRecordFrom<SupersededStamp>(store, `meta:superseded:${obs.id}`);
  const newer = readRecordFrom<ObservationRecord>(store, `o:${cleanNewer}`);

  // If the superseding observation itself was retired at or before queryAt, ignore supersession
  if (newer) {
    if (isKeyRetiredAt(store, newer.ref, queryAt)) return false;
    if (isKeyRetiredAt(store, `o:${newer.id}`, queryAt)) return false;
    if (newer.retiredAt != null && newer.retiredAt <= queryAt) return false;
  }

  const supersededAt = stamp?.supersededAt ?? newer?.at;
  if (typeof supersededAt === 'number') {
    return supersededAt <= queryAt;
  }
  return true;
}

/**
 * Historical epistemic query (`Fixes Bug #1` + Memory Precision Decay):
 * Strictly evaluates `obs.at <= at`, retirement timestamps on `obs.ref` and `o:${obs.id}`,
 * `obs.retiredAt`, and time-aware `supersededBy` against `at`.
 */
export function queryObservationsAt(
  tables: Tables | Draft,
  who: EntityId,
  at: Tick,
  options: QueryObservationsOptions = {}
): ObservationRecord[] {
  demand(isNonNegativeInt(at), `invalid-query-tick:${String(at)}`);
  const rawList = listGroupFrom<ObservationRecord>(tables, `eyes:${who}`);
  const modeFilter = options.mode
    ? Array.isArray(options.mode)
      ? new Set(options.mode)
      : new Set([options.mode])
    : null;
  const applyDecay = options.applyMemoryDecay !== false;

  const active: ObservationRecord[] = [];
  for (const obs of rawList) {
    if (obs.at > at) continue;
    if (isKeyRetiredAt(tables, obs.ref, at)) continue;
    if (isKeyRetiredAt(tables, `o:${obs.id}`, at)) continue;
    if (obs.retiredAt !== null && obs.retiredAt !== undefined && obs.retiredAt <= at) {
      continue;
    }
    if (!options.includeSuperseded && isSupersededAt(tables, obs, at)) {
      continue;
    }
    if (modeFilter && !modeFilter.has(obs.mode)) continue;
    if (options.topic !== undefined && obs.topic !== options.topic) continue;
    if (options.subject !== undefined && obs.subject !== options.subject) continue;
    if (options.minSalience !== undefined && obs.salience < options.minSalience) continue;

    const projected = copy(obs);
    // Clear future supersession marker when viewing an earlier historical tick
    if (projected.supersededBy && !isSupersededAt(tables, obs, at)) {
      projected.supersededBy = null;
    }
    if (applyDecay) {
      projected.precision = degradePrecisionForAge(
        projected.precision,
        at - projected.at,
        projected.salience
      );
    }
    active.push(projected);
  }

  active.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  return options.deduplicateByRoot ? deduplicateObservationsByRoot(active) : active;
}
