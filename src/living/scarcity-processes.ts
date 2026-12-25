import type {
  ActionOutcome,
  AffordanceVerb,
  CharacterIdentityAnchor,
  ConcurrentActivityProcess,
  EntityId,
  EntityState,
  M2DecisionOutput,
  RoutineWindow,
  ScarcityVector,
  Tick,
} from '../types.ts';
import type { DecisionViewSlice } from '../epistemic/index.ts';
import {
  blocked,
  capable,
  copy,
  demand,
  Draft,
  hash,
  location,
  ok,
  scheduleReactiveInterruptTask,
  Tables,
} from '../kernel/index.ts';
import { setBondEdge, upgradeBondBySharedExperience } from './iceberg-bond.ts';

export const CONCURRENT_PROC_INDEX_KEY = 'living:cproc:ids';
export const CO_PARTICIPATION_KEY = 'living:copart:counts';

function numOr(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function seededInt(parts: readonly unknown[], min: number, max: number): number {
  const u = parseInt(hash(parts).slice(0, 8), 16) / 0xffffffff;
  return min + Math.floor(u * (max - min + 1));
}

export function readActorScarcities(
  tablesOrDraft: Tables | Draft,
  actorId: EntityId
): ScarcityVector {
  const ent =
    tablesOrDraft instanceof Draft
      ? tablesOrDraft.entity(actorId)
      : tablesOrDraft.getRecord<EntityState>(`e:${actorId}`);
  const v = ent?.v ?? {};
  return {
    timeSlack: clamp(numOr(v.time_slack, 65), 0, 100),
    money: clamp(numOr(v.money, 80), 0, 500),
    stamina: clamp(numOr(v.stamina, 75), 0, 100),
    mentalEnergy: clamp(numOr(v.mental_energy, 75), 0, 100),
  };
}

export function initActorScarcities(
  worldSeed: string | number,
  actorId: EntityId,
  anchor?: CharacterIdentityAnchor
): {
  scarcities: ScarcityVector;
  currentActivity: string;
} {
  const cohort = anchor?.ageCohort ?? 'college_18_23';
  const baseMoney =
    cohort === 'college_18_23'
      ? seededInt([String(worldSeed), actorId, 'money'], 32, 78)
      : seededInt([String(worldSeed), actorId, 'money'], 75, 165);
  const timeSlack = seededInt([String(worldSeed), actorId, 'time'], 38, 82);
  const stamina = seededInt([String(worldSeed), actorId, 'stam'], 58, 92);
  const mentalEnergy = seededInt([String(worldSeed), actorId, 'ment'], 54, 88);

  const liv = anchor?.livelihoodId ?? 'resident';
  const currentActivity =
    /shop|owner|keeper|bakery/.test(liv)
      ? 'keeping_shop_and_sorting'
      : /survey|arch|marine|tide/.test(liv)
        ? 'field_checking_and_notes'
        : /cosplay|ceramics|watch|boat/.test(liv)
          ? 'hand_crafting_and_tuning'
          : 'daily_errand_and_stroll';

  return {
    scarcities: {
      timeSlack,
      money: baseMoney,
      stamina,
      mentalEnergy,
    },
    currentActivity,
  };
}

/**
 * Generates an asynchronous, non-pendulum daily routine window for a newly emerged resident
 * so characters wake, work, rest, and stroll on distinct schedules (eliminating uniform 07:00-18:00 sync).
 */
export function buildStaggeredResidentRoutine(params: {
  worldSeed: string | number;
  actorId: EntityId;
  anchor: CharacterIdentityAnchor;
  targetPlaceId: EntityId;
  at: Tick;
  isIndoorKeeper?: boolean;
}): RoutineWindow {
  const { worldSeed, actorId, anchor, targetPlaceId, at, isIndoorKeeper } = params;
  const liv = anchor.livelihoodId;
  const jitterStart = seededInt([String(worldSeed), actorId, 'r-start'], -35, 45);
  const jitterEnd = seededInt([String(worldSeed), actorId, 'r-end'], -40, 50);
  const jitterInterval = seededInt([String(worldSeed), actorId, 'r-int'], -25, 35);

  let baseStart = 510; // 08:30
  let baseEnd = 1110; // 18:30
  let baseInterval = 195;
  let preferredOps = ['observe', 'chat', 'move', 'inspect'];

  if (liv.startsWith('night_bakery_apprentice')) {
    baseStart = 345; // 05:45 early morning after night bake!
    baseEnd = 750; // 12:30 afternoon nap
    baseInterval = 135;
    preferredOps = ['chat', 'move', 'observe'];
  } else if (liv.startsWith('campus_radio_freshman')) {
    baseStart = 870; // 14:30 afternoon-evening shift!
    baseEnd = 1335; // 22:15
    baseInterval = 165;
    preferredOps = ['observe', 'inspect', 'chat', 'move'];
  } else if (isIndoorKeeper || /shop|owner|keeper|ceramics/.test(liv)) {
    baseStart = 570; // 09:30 shop hours
    baseEnd = 1200; // 20:00
    baseInterval = 225;
    preferredOps = ['visitStation', 'inspect', 'chat', 'observe'];
  } else if (/rowing|nursery|tide/.test(liv)) {
    baseStart = 390; // 06:30 morning waterfront
    baseEnd = 980; // 16:20
    baseInterval = 170;
    preferredOps = ['observe', 'wrapProtect', 'inspect', 'chat'];
  } else if (/cosplay|arch|marine|watch/.test(liv)) {
    baseStart = 640; // 10:40 late-morning student schedule
    baseEnd = 1230; // 20:30
    baseInterval = 155;
    preferredOps = ['inspect', 'observe', 'chat', 'move'];
  }

  const startMinuteOfDay = clamp(baseStart + jitterStart, 300, 1080);
  const endMinuteOfDay = clamp(Math.max(startMinuteOfDay + 240, baseEnd + jitterEnd), 600, 1380);
  const intervalTicks = clamp(baseInterval + jitterInterval, 110, 290);

  return {
    id: `routine_${actorId}_${at}`,
    actorId,
    startMinuteOfDay,
    endMinuteOfDay,
    targetPlaceId,
    preferredOps,
    intervalTicks,
  };
}

// --- Indoor Venue Vacancy Detection & Keeper Recruitment (Fixes 174-Day Empty Bookstore!) ---

export interface OpenVenueVacancy {
  venueEntityId: EntityId;
  placeId: EntityId;
  venueLabel: string;
  venueKind: string;
  preferredRoleHint: string;
}

export function findOpenVenueVacancies(tablesOrDraft: Tables | Draft): OpenVenueVacancy[] {
  const all =
    tablesOrDraft instanceof Draft
      ? tablesOrDraft.entries<EntityState>('entities:all')
      : tablesOrDraft.listGroup<EntityState>('entities:all');
  const probe =
    tablesOrDraft instanceof Draft ? tablesOrDraft : new Draft(tablesOrDraft, 0, 'probe:vacancies');

  const vacancies: OpenVenueVacancy[] = [];

  for (const ent of all) {
    if (ent.lifecycle !== 'active') continue;
    const isShopStation =
      !capable(ent, 'person') &&
      (capable(ent, 'station') ||
        capable(ent, 'market') ||
        /book|shop|store|studio|stall|书店|画材|旧货|铺/.test(`${ent.kind} ${ent.label}`));
    const isIndoorShopPlace =
      capable(ent, 'place') &&
      ent.id !== 'room' &&
      (ent.v.indoor === true ||
        ent.v.outdoor === false ||
        /book|shop|store|street|lane|书店|画材|旧街|铺/.test(`${ent.kind} ${ent.label}`));

    if (!isShopStation && !isIndoorShopPlace) continue;
    if (typeof ent.v.keeperActorId === 'string' && ent.v.keeperActorId.length > 0) {
      const keeper = probe.entity(ent.v.keeperActorId);
      if (keeper && keeper.lifecycle === 'active') continue;
    }

    const placeId = capable(ent, 'place') ? ent.id : (location(probe, ent.id) ?? 'coast');
    const roleHint = /画材|陶艺|手作/.test(ent.label)
      ? '陶艺与版画工作室青年手艺人'
      : /五金|锁|车/.test(ent.label)
        ? '街口五金配钥匙女店主'
        : '二手旧货铺干练老板娘';

    vacancies.push({
      venueEntityId: ent.id,
      placeId,
      venueLabel: ent.label,
      venueKind: ent.kind,
      preferredRoleHint: roleHint,
    });
  }

  return vacancies;
}

// --- Multi-Slot Concurrent Processes & Bottleneck `[assist_slot]` Coupling ---

function readProcIds(t: Tables | Draft): string[] {
  return (t instanceof Draft
    ? t.read<string[]>(CONCURRENT_PROC_INDEX_KEY)
    : t.getRecord<string[]>(CONCURRENT_PROC_INDEX_KEY)) ?? [];
}

export function listConcurrentProcesses(
  tablesOrDraft: Tables | Draft,
  filter?: { placeId?: EntityId; onlyActive?: boolean }
): ConcurrentActivityProcess[] {
  const ids = readProcIds(tablesOrDraft);
  const out: ConcurrentActivityProcess[] = [];
  for (const id of ids) {
    const rec =
      tablesOrDraft instanceof Draft
        ? tablesOrDraft.read<ConcurrentActivityProcess>(`living:cproc:${id}`)
        : tablesOrDraft.getRecord<ConcurrentActivityProcess>(`living:cproc:${id}`);
    if (!rec) continue;
    if (filter?.placeId && rec.placeId !== filter.placeId) continue;
    if (filter?.onlyActive && (rec.status === 'completed' || rec.status === 'paused')) continue;
    out.push(copy(rec));
  }
  return out;
}

export function openConcurrentProcess(
  draft: Draft,
  input: {
    id: string;
    title: string;
    placeId: EntityId;
    kind: ConcurrentActivityProcess['kind'];
    primaryActorId: EntityId | null;
    primaryRole?: 'keeper' | 'primary';
    deadlineAt?: Tick | null;
    targetProgress?: number;
  }
): ConcurrentActivityProcess {
  demand(input.id.trim().length > 0, 'invalid-cproc-id');
  const proc: ConcurrentActivityProcess = {
    id: input.id,
    title: input.title,
    placeId: input.placeId,
    kind: input.kind,
    status: 'running',
    startedAt: draft.at,
    deadlineAt: input.deadlineAt ?? null,
    progress: 0,
    targetProgress: Math.max(1, input.targetProgress ?? 3),
    bottleneckReason: null,
    slots: [
      {
        slotId: `${input.id}_slot_0`,
        role: input.primaryRole ?? 'primary',
        occupantActorId: input.primaryActorId,
        joinedAt: input.primaryActorId ? draft.at : null,
      },
    ],
  };

  draft.write(`living:cproc:${proc.id}`, proc);
  const ids = readProcIds(draft);
  if (!ids.includes(proc.id)) {
    draft.write(CONCURRENT_PROC_INDEX_KEY, [...ids, proc.id]);
  }
  return copy(proc);
}

/**
 * Expands a single-person or venue process that hit a scarcity/weather/deadline bottleneck
 * by opening `1..N` `[assist]` participant slots and notifying local or acquainted residents!
 */
export function openBottleneckAssistSlot(
  draft: Draft,
  processId: string,
  params: {
    reason: string;
    requiredSkill?: string;
    extraSlots?: number;
    notifyPlacePeers?: boolean;
  }
): ConcurrentActivityProcess | null {
  const existing = draft.read<ConcurrentActivityProcess>(`living:cproc:${processId}`);
  if (!existing || existing.status === 'completed') return null;

  const count = Math.max(1, params.extraSlots ?? 1);
  const updatedSlots = [...existing.slots];
  for (let i = 0; i < count; i++) {
    updatedSlots.push({
      slotId: `${existing.id}_assist_${updatedSlots.length}`,
      role: 'assist',
      ...(params.requiredSkill ? { requiredSkill: params.requiredSkill } : {}),
      occupantActorId: null,
      joinedAt: null,
    });
  }

  const updated: ConcurrentActivityProcess = {
    ...existing,
    status: 'bottlenecked',
    bottleneckReason: params.reason,
    slots: updatedSlots,
  };
  draft.write(`living:cproc:${processId}`, updated);

  const primaryActor = existing.slots.find((s) => s.occupantActorId)?.occupantActorId ?? null;

  if (params.notifyPlacePeers !== false) {
    for (const person of draft.byCap('person')) {
      if (person.lifecycle !== 'active' || person.id === primaryActor) continue;
      const pLoc = location(draft, person.id);
      const isSamePlace = pLoc === existing.placeId;
      const isAcquainted =
        primaryActor !== null &&
        (draft.links('acquainted', person.id, primaryActor).length > 0 ||
          draft.links('bond', person.id, existing.placeId).length > 0);
      if (!isSamePlace && !isAcquainted) continue;

      const obs = draft.notice({
        who: person.id,
        placeId: existing.placeId,
        mode: isSamePlace ? 'seen' : 'heard',
        topic: 'assist_requested',
        subject: existing.placeId,
        detail: {
          processId: existing.id,
          title: existing.title,
          reason: params.reason,
          requesterId: primaryActor,
        },
        salience: 3,
      });

      scheduleReactiveInterruptTask(
        draft,
        person.id,
        draft.at + 1,
        {
          source: 'observation',
          ref: `o:${obs.id}`,
          topic: 'assist_requested',
          salience: 3,
          ...(primaryActor ? { fromActorId: primaryActor } : {}),
        },
        { dedupeKey: `assist:${existing.id}` }
      );
    }
  }

  return copy(updated);
}

/**
 * Actor joins an open slot (`keeper` or `assist`) in a concurrent process:
 * - Advances process progress collaboratively (`T2` multi-actor rescue completes faster than solo!).
 * - Costs realistic stamina/timeSlack while deepening `person <-> person` and `person <-> place` `bond` edges!
 * - Forms an emergent group entity (`kind: 'emergent_circle'`) once `>= 3` actors co-complete `>= 2` times!
 */
export function joinConcurrentProcessSlot(
  draft: Draft,
  processId: string,
  actorId: EntityId
): ActionOutcome<{
  process: ConcurrentActivityProcess;
  completedNow: boolean;
  emergentGroupId: EntityId | null;
}> {
  const proc = draft.read<ConcurrentActivityProcess>(`living:cproc:${processId}`);
  if (!proc) return blocked('missing-concurrent-process', processId);
  if (proc.status === 'completed') return blocked('process-already-completed', processId);

  const actor = draft.entity(actorId);
  if (!actor || actor.lifecycle !== 'active') return blocked('inactive-actor', actorId);

  let targetSlotIdx = proc.slots.findIndex((s) => s.occupantActorId === actorId);
  if (targetSlotIdx < 0) {
    targetSlotIdx = proc.slots.findIndex((s) => s.occupantActorId === null);
  }
  if (targetSlotIdx < 0) {
    return blocked('no-open-slot', `Process ${processId} has no open slot`);
  }

  const nextSlots = copy(proc.slots);
  nextSlots[targetSlotIdx] = {
    ...nextSlots[targetSlotIdx],
    occupantActorId: actorId,
    joinedAt: nextSlots[targetSlotIdx].joinedAt ?? draft.at,
  };

  const activeParticipants = [
    ...new Set(
      nextSlots
        .map((s) => s.occupantActorId)
        .filter((id): id is EntityId => typeof id === 'string' && id.length > 0)
    ),
  ];

  // Collaborative synergy: 1 person = +1 progress, 2+ co-working people = +activeParticipants.length progress!
  const nextProgress = Math.min(
    proc.targetProgress,
    proc.progress + Math.max(1, activeParticipants.length)
  );
  const completedNow = nextProgress >= proc.targetProgress;

  const updated: ConcurrentActivityProcess = {
    ...proc,
    status: completedNow ? 'completed' : 'running',
    ...(completedNow ? { bottleneckReason: null } : {}),
    progress: nextProgress,
    slots: nextSlots,
  };
  draft.write(`living:cproc:${processId}`, updated);

  // Deduct realistic physical stamina & time slack for pitching in
  const curScarcity = readActorScarcities(draft, actorId);
  draft.alter(actorId, {
    stamina: clamp(curScarcity.stamina - 10, 5, 100),
    time_slack: clamp(curScarcity.timeSlack - 8, 0, 100),
    currentActivity: completedNow ? 'resting_after_collab' : `collab:${proc.kind}`,
  });

  // Upgrade actor -> place bond
  upgradeBondBySharedExperience(
    draft,
    actorId,
    proc.placeId,
    'place',
    completedNow ? 26 : 16,
    proc.title
  );

  // Upgrade pairwise bonds among all co-participants!
  for (const peerId of activeParticipants) {
    if (peerId === actorId) continue;
    upgradeBondBySharedExperience(draft, actorId, peerId, 'person', completedNow ? 26 : 16, proc.title);
    upgradeBondBySharedExperience(draft, peerId, actorId, 'person', completedNow ? 26 : 16, proc.title);

    draft.notice({
      who: peerId,
      placeId: proc.placeId,
      mode: 'seen',
      topic: completedNow ? 'collab_salvage_completed' : 'collab_assist_joined',
      subject: proc.placeId,
      detail: {
        processId: proc.id,
        title: proc.title,
        helperId: actorId,
        participants: activeParticipants,
      },
      salience: completedNow ? 3 : 2,
    });
  }

  draft.notice({
    who: actorId,
    placeId: proc.placeId,
    mode: 'self',
    topic: completedNow ? 'collab_salvage_completed' : 'collab_assist_joined',
    subject: proc.placeId,
    detail: {
      processId: proc.id,
      title: proc.title,
      participants: activeParticipants,
    },
    salience: completedNow ? 3 : 2,
  });

  let emergentGroupId: EntityId | null = null;
  if (completedNow && activeParticipants.length >= 3) {
    const cohortKey = [...activeParticipants].sort().join('+');
    const counts = draft.read<Record<string, number>>(CO_PARTICIPATION_KEY) ?? {};
    const nextCount = (counts[cohortKey] ?? 0) + 1;
    draft.write(CO_PARTICIPATION_KEY, { ...counts, [cohortKey]: nextCount });

    const groupEntId = `circle_${hash([proc.placeId, cohortKey]).slice(0, 8)}`;
    if (nextCount >= 2 && !draft.entity(groupEntId)) {
      const placeLabel = draft.entity(proc.placeId)?.label ?? proc.placeId;
      const spawnedGroup = draft.spawnEntity({
        id: groupEntId,
        label: `${placeLabel}熟客互助圈`,
        kind: 'emergent_circle',
        caps: ['anchor'],
        precision: 'P2',
        v: { memberCount: activeParticipants.length, sharedRuns: nextCount },
        tags: ['emergent_group', 'community_venue'],
      });
      draft.link('at', spawnedGroup.id, proc.placeId);
      for (const memberId of activeParticipants) {
        setBondEdge(draft, memberId, proc.placeId, {
          tier: 'R3',
          targetKind: 'place',
          weight: 88,
          sharedCompletions: nextCount,
          note: `${placeLabel}共同据点`,
        });
      }
      emergentGroupId = spawnedGroup.id;
    }
  }

  return ok('joined-process-slot', {
    process: copy(updated),
    completedNow,
    emergentGroupId,
  });
}

// --- Two-Tier Decision Engine: Zero-Cost Inertia Tier vs Open-Intent Deliberative Grounding ---

export interface TwoTierDecisionPlan {
  tier: 'inertia' | 'deliberative';
  reasons: string[];
  inertiaDecision?: M2DecisionOutput;
}

/**
 * Classifies whether a window can run on zero-cost habit/inertia (`tier: 'inertia'`)
 * or involves competing scarcities / urgent bottleneck / weather shock / social interrupt
 * requiring true LLM deliberation (`tier: 'deliberative'`, Doc 32 §3.2).
 */
export function classifyDecisionTier(params: {
  worldSeed: string | number;
  slice: DecisionViewSlice;
  availableVerbs: AffordanceVerb[];
  scarcities: ScarcityVector;
  isInterrupt?: boolean;
  weather?: string;
}): TwoTierDecisionPlan {
  const { worldSeed, slice, availableVerbs, scarcities, isInterrupt, weather } = params;
  const conflictReasons: string[] = [];

  if (isInterrupt) conflictReasons.push('reactive_interrupt');
  if (slice.deadlineTicks !== null && slice.deadlineTicks <= 45) {
    conflictReasons.push('urgent_deadline');
  }
  if (weather === 'rain' || weather === 'frost') {
    conflictReasons.push(`severe_weather:${weather}`);
  }
  if (scarcities.timeSlack <= 25 || scarcities.stamina <= 25 || scarcities.mentalEnergy <= 30) {
    conflictReasons.push('low_scarcity_pressure');
  }
  if (
    slice.observations.some(
      (o) =>
        o.salience >= 3 &&
        slice.at - o.at <= 180 &&
        (o.topic === 'assist_requested' ||
          o.topic === 'weather_shift' ||
          o.topic === 'intent_landed_premise_changed')
    )
  ) {
    conflictReasons.push('high_salience_recent_event');
  }

  const coPresentPeers = slice.visibleEntities.filter((e) => e.caps.includes('person'));
  if (coPresentPeers.length > 0 && slice.readMessages.length > 0) {
    conflictReasons.push('active_social_exchange');
  }

  if (conflictReasons.length > 0) {
    return {
      tier: 'deliberative',
      reasons: conflictReasons,
    };
  }

  // Zero-cost inertia tier with seeded temperament micro-jitter so idle behavior isn't robotic!
  const jitterPick = seededInt([String(worldSeed), slice.actorId, slice.at, 'inertia'], 0, 99);
  const coPerson = coPresentPeers[0];
  const chatVerb = availableVerbs.find((v) => v.op === 'chat');
  if (coPerson && chatVerb && jitterPick < 35) {
    return {
      tier: 'inertia',
      reasons: ['habit_casual_greeting'],
      inertiaDecision: {
        op: 'chat',
        args: { targetActorId: coPerson.id },
        reason: 'inertia_casual_encounter',
      },
    };
  }

  const inspectVerb = availableVerbs.find((v) => v.op === 'inspect' || v.op === 'observe');
  const localTarget = slice.visibleEntities.find((e) => !e.caps.includes('person'));
  if (inspectVerb && localTarget && jitterPick < 72) {
    return {
      tier: 'inertia',
      reasons: ['habit_local_work_focus'],
      inertiaDecision: {
        op: inspectVerb.op,
        args: { targetId: localTarget.id },
        reason: 'inertia_routine_attention',
      },
    };
  }

  const moveVerb = availableVerbs.find((v) => v.op === 'move');
  const moveTargets = (moveVerb?.targets ?? []).filter((t) => t !== 'room' && t !== slice.placeId);
  if (moveVerb && moveTargets.length > 0 && jitterPick >= 80) {
    const dest = moveTargets[jitterPick % moveTargets.length];
    return {
      tier: 'inertia',
      reasons: ['habit_stroll_shift'],
      inertiaDecision: {
        op: 'move',
        args: { toPlaceId: dest },
        reason: 'inertia_stroll',
      },
    };
  }

  return {
    tier: 'inertia',
    reasons: ['habit_steady_continuation'],
    inertiaDecision: {
      op: availableVerbs.find((v) => v.op === 'wait')?.op ?? availableVerbs[0]?.op ?? 'wait',
      args: {},
      reason: 'inertia_continue_activity',
    },
  };
}

/**
 * Step 2 of Doc 32 §3.2 ("意图开放、落地收窄"):
 * When an LLM `M2` response states a reasonable natural-language intent (or picks a near-miss
 * verb/label/cross-place target), deterministically grounds that intent onto a legal local
 * `AffordanceVerb` — or settles a physically impossible attempt into a safe `wait` carrying
 * `attempt_impeded:<intent>` so story momentum continues with near-0% formal rejection!
 */
export function groundOpenIntentToAffordance(
  rawCandidate: unknown,
  slice: DecisionViewSlice,
  availableVerbs: AffordanceVerb[]
): { grounded: M2DecisionOutput; impededNote: string | null } {
  const c =
    rawCandidate && typeof rawCandidate === 'object' && !Array.isArray(rawCandidate)
      ? (rawCandidate as Record<string, unknown>)
      : {};
  const intentText = [
    typeof c.intent === 'string' ? c.intent : '',
    typeof c.reason === 'string' ? c.reason : '',
    typeof c.op === 'string' ? c.op : '',
    JSON.stringify(c.args ?? {}),
  ]
    .filter(Boolean)
    .join(' ');

  // Match label or partial ID mentioned in args/intent to accessible entities
  const findMentionedEntity = (filterFn: (id: string, label: string) => boolean): string | null => {
    for (const ent of [...slice.visibleEntities, ...slice.heldItems]) {
      if (
        filterFn(ent.id, ent.label) &&
        (intentText.includes(ent.id) ||
          intentText.includes(ent.localCode) ||
          (ent.label.length >= 2 && intentText.includes(ent.label)))
      ) {
        return ent.id;
      }
    }
    return null;
  };

  // 1. Move / seek shelter intent (e.g. T1 sudden rain -> move to sheltered place)
  const moveVerb = availableVerbs.find((v) => v.op === 'move');
  if (moveVerb && /避雨|回屋|躲雨|去|前往|move|shelter|转移/.test(intentText)) {
    const allowedMoves = (moveVerb.targets ?? []).filter((t) => t !== slice.placeId);
    const matchedDest =
      allowedMoves.find((id) => intentText.includes(id)) ??
      allowedMoves.find((id) => /shop|book|store|lane|street/.test(id)) ??
      allowedMoves[0];
    if (matchedDest) {
      return {
        grounded: {
          op: 'move',
          args: { toPlaceId: matchedDest },
          reason: `grounded_move:${intentText.slice(0, 48)}`,
        },
        impededNote: null,
      };
    }
  }

  // 2. Social / help / chat intent
  const chatVerb = availableVerbs.find((v) => v.op === 'chat');
  if (chatVerb && /搭话|帮忙|招呼|提醒|问|聊|chat|help|递/.test(intentText)) {
    const peerId =
      findMentionedEntity((_id, _lbl) => true) ??
      slice.visibleEntities.find((e) => e.caps.includes('person'))?.id ??
      chatVerb.targets?.[0];
    if (peerId && (!chatVerb.targets || chatVerb.targets.includes(peerId))) {
      return {
        grounded: {
          op: 'chat',
          args: { targetActorId: peerId },
          reason: `grounded_social:${intentText.slice(0, 48)}`,
        },
        impededNote: null,
      };
    }
  }

  // 3. Visit station / shop / salvage intent
  const stationVerb = availableVerbs.find((v) => v.op === 'visitStation');
  if (stationVerb && /看店|书店|铺|抢救|搬|整理|station|shop/.test(intentText)) {
    const stId =
      stationVerb.targets?.[0] ??
      slice.visibleEntities.find((e) => e.caps.includes('station') || e.caps.includes('market'))?.id;
    if (stId) {
      return {
        grounded: {
          op: 'visitStation',
          args: { stationId: stId },
          reason: `grounded_station:${intentText.slice(0, 48)}`,
        },
        impededNote: null,
      };
    }
  }

  // 4. Inspect / observe local object
  const obsVerb = availableVerbs.find((v) => v.op === 'observe' || v.op === 'inspect');
  if (obsVerb) {
    const targetId =
      findMentionedEntity((id) => !obsVerb.targets || obsVerb.targets.includes(id)) ??
      obsVerb.targets?.[0] ??
      slice.visibleEntities[0]?.id;
    if (targetId && (!obsVerb.targets || obsVerb.targets.includes(targetId))) {
      return {
        grounded: {
          op: obsVerb.op,
          args: { targetId },
          reason: `grounded_inspect:${intentText.slice(0, 48)}`,
        },
        impededNote: null,
      };
    }
  }

  // 5. Physically impeded fallback (valid story beat instead of hard format error)
  const waitVerb = availableVerbs.find((v) => v.op === 'wait') ?? availableVerbs[0];
  return {
    grounded: {
      op: waitVerb?.op ?? 'wait',
      args: {},
      reason: `attempt_impeded:${intentText.slice(0, 60) || 'no_reachable_target'}`,
    },
    impededNote: intentText.slice(0, 80) || '手头条件暂不具备，原地停顿调整',
  };
}
