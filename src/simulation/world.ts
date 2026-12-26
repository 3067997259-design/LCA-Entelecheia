import type {
  ActionOutcome,
  ActionProposal,
  ActorOccupation,
  AffordanceVerb,
  AttendanceRecord,
  BranchId,
  DecisionDriver,
  EntityId,
  EntityState,
  InterludeDelta,
  JournalRead,
  JournalRow,
  ObservationRecord,
  PendingWindow,
  PotentialBlueprint,
  PrecisionLevel,
  ProcessSpec,
  ReactiveInterruptTrigger,
  RoutineWindow,
  ScheduledTask,
  SerializedTablesSnapshot,
  Tick,
  WindowKind,
  WorldDraftRecord,
  WorldPersistenceAdapter,
  WorldScope,
} from '../types.ts';
import {
  capable,
  copy,
  demand,
  deterministicTieBreak,
  Draft,
  InMemoryCheckpointStore,
  isActorEligibleForReactiveInterrupt,
  isNonNegativeInt,
  isValidEntityId,
  location,
  pending,
  rejected,
  Tables,
  tryAcquireReactiveInterruptSlot,
  validateSupports,
  visible,
} from '../kernel/index.ts';
import { publicTraits } from '../kernel/privacy.ts';
import { labelForObserver } from '../epistemic/views.ts';
import {
  canAcceptExternalAction,
  executeDueProcesses,
  getAmbientField,
  getCalendarAt,
  getConsequencePolicy,
  nextSeasonBoundaryAfter,
  QUANTITIES_TABLE_KEY,
  QuantityRegistry,
} from '../registry/index.ts';
import {
  executeAction,
  listAvailableVerbsForActor,
  settleDuePromise,
  settleEnrouteArrival,
} from './actions.ts';
import {
  computeNextRoutineDue,
  evaluateNaturalExpansions,
  EXPANSION_TEMPLATES_KEY,
  expandSubgraph,
  registerRoutineInDraft,
} from './expansion.ts';

export interface WorldOptions {
  scope?: Partial<WorldScope>;
  seed?: string | number;
  initialAt?: Tick;
  tables?: Tables;
  store?: WorldPersistenceAdapter;
  quantityRegistry?: QuantityRegistry;
}

export interface StepUntilOptions {
  fastForwardQuietIntervals?: boolean;
  isOfflineCatchup?: boolean;
  pauseOnArrival?: boolean;
  openWindowsAtTargetForActors?: EntityId[];
}

export interface SettledEventSummary {
  at: Tick;
  seq: number;
  domain: string;
  summary: string;
}

export interface StepUntilResult {
  cursor: Tick;
  settledEvents: SettledEventSummary[];
  interludeDeltas: InterludeDelta[];
  pendingWindows: PendingWindow[];
  reachedTarget: boolean;
}

export interface AdjudicatedProposalOutcome {
  windowId: string;
  actorId: EntityId;
  op: string;
  outcome: ActionOutcome;
}

export interface AdjudicateWindowResult {
  committed: boolean;
  row: JournalRow | null;
  outcomes: AdjudicatedProposalOutcome[];
}

export interface ActorBinding {
  actorId: EntityId;
  at: Tick;
  seq: number;
  placeId: EntityId | null;
  reads: JournalRead[];
  availableVerbs: AffordanceVerb[];
}

export interface ScheduleWindowInput {
  id?: string;
  at: Tick;
  kind?: WindowKind;
  actorId?: EntityId;
  placeId?: EntityId;
  deadlineTicks?: number | null;
  interruptTrigger?: ReactiveInterruptTrigger;
}

interface ActiveOpenWindowMeta {
  window: PendingWindow;
  routineKey?: string;
  windowTaskKey?: string;
}

const VALID_PRECISIONS = new Set<PrecisionLevel>(['P0', 'P1', 'P2', 'P3', 'P4']);

function isAutonomousDecisionPrecision(p: PrecisionLevel): boolean {
  return p === 'P2' || p === 'P3' || p === 'P4';
}

const EXCLUDED_REACTIVE_INTERRUPT_TOPICS = new Set<string>([
  'arrival',
  'scene_presence',
  'grant',
  'inspect',
  'observe',
]);

export class World {
  private _now: Tick;
  private _seq: number;
  private _scope: WorldScope;
  readonly seed: string | number;
  readonly tables: Tables;
  readonly store: WorldPersistenceAdapter;
  readonly quantityRegistry: QuantityRegistry;

  private activeWindowsAt: Tick | null = null;
  private activeWindowsDelivered = false;
  private activeWindows = new Map<string, ActiveOpenWindowMeta>();

  constructor(options: WorldOptions = {}) {
    if (options.store) {
      this.store = options.store;
      this._now = options.store.getCursor();
      this._seq = options.store.getLatestSeq();
      if (options.tables) {
        this.tables = options.tables;
      } else {
        const { snapshot, tailRows } = options.store.loadSnapshotAtSeq(this._seq);
        const hydrated = Tables.fromSnapshot(snapshot);
        for (const r of tailRows) hydrated.apply(r);
        this.tables = hydrated;
      }
      const persistedSeed =
        options.store.getWorldSeed?.() ??
        this.tables.getRecord<string | number>('meta:worldSeed');
      this.seed = options.seed ?? persistedSeed ?? 'entelecheia-seed-1';
      if (persistedSeed === null || persistedSeed === undefined) {
        options.store.setWorldSeed?.(this.seed);
      }
    } else {
      const initAt = options.initialAt ?? 0;
      demand(isNonNegativeInt(initAt), 'invalid-initial-tick');
      this._now = initAt;
      this._seq = 0;
      this.tables = options.tables ? options.tables.clone() : new Tables();
      const existingSeed = this.tables.getRecord<string | number>('meta:worldSeed');
      this.seed = options.seed ?? existingSeed ?? 'entelecheia-seed-1';
      if (existingSeed === null || existingSeed === undefined) {
        this.tables.write('meta:worldSeed', null, this.seed, 0);
      }
      this.store = new InMemoryCheckpointStore({
        epoch: options.scope?.epoch ?? 1,
        initialAt: initAt,
        initialTables: this.tables.toSnapshot(),
        worldSeed: this.seed,
      });
    }

    this.tables.attachStore(this.store);
    this.quantityRegistry = options.quantityRegistry ?? QuantityRegistry.fromTables(this.tables);
    const policy = getConsequencePolicy(this.tables);

    this._scope = {
      world: options.scope?.world ?? 'book-default',
      branch: options.scope?.branch ?? 'main',
      epoch: this.store.epoch,
      rulesVersion: options.scope?.rulesVersion ?? '2.0.0',
      policyVersion: options.scope?.policyVersion ?? policy.version,
    };
  }

  get now(): Tick {
    return Math.max(this._now, this.store.getCursor());
  }

  get seq(): number {
    return Math.max(this._seq, this.store.getLatestSeq());
  }

  get scope(): WorldScope {
    return copy(this._scope);
  }

  snapshotTablesAt(at: Tick): Tables {
    demand(isNonNegativeInt(at), `invalid-snapshot-tick:${String(at)}`);
    const { snapshot, tailRows } = this.store.loadSnapshotAt(at);
    const reconstructed = Tables.fromSnapshot(snapshot);
    for (const row of tailRows) {
      reconstructed.apply(row);
    }
    return reconstructed;
  }

  commitDraft(
    draft: Draft,
    domain: string,
    actor: string | null = null,
    summary?: string,
    meta?: Record<string, unknown>
  ): JournalRow | null {
    this._now = Math.max(this._now, this.store.getCursor());
    this._seq = Math.max(this._seq, this.store.getLatestSeq());
    demand(draft.at >= this._now, `backward-draft-commit:${draft.at}<${this._now}`);
    draft.invalidate();
    validateSupports(draft);

    if (!draft.hasChanges()) {
      if (draft.at > this._now) {
        this._now = draft.at;
        this.store.advanceIdleCursor(draft.at);
      }
      return null;
    }

    const nextSeq = this._seq + 1;
    const row = draft.toJournalRow(nextSeq, domain, actor, summary, meta);

    // P0-5 #1 & P1-7: Persist to store FIRST before mutating in-memory tables,
    // and only materialize checkpoint snapshot on checkpoint boundaries!
    const cpInterval = Math.max(1, this.store.checkpointInterval ?? 32);
    let checkpointSnap: SerializedTablesSnapshot | null = null;
    if (nextSeq % cpInterval === 0) {
      const preview = this.tables.clone();
      preview.apply(row);
      checkpointSnap = preview.toSnapshot();
    }
    this.store.appendRow(row, checkpointSnap);
    this.tables.apply(row);
    if (row.changes.some(([k]) => k === QUANTITIES_TABLE_KEY)) {
      this.quantityRegistry.restoreFromTables(this.tables);
    }

    this._seq = nextSeq;
    if (row.at > this._now) {
      this._now = row.at;
    }

    const latestPolicy = getConsequencePolicy(this.tables);
    this._scope.policyVersion = latestPolicy.version;
    return row;
  }

  mutate(
    domain: string,
    fn: (draft: Draft) => void,
    options: { at?: Tick; actor?: string | null; summary?: string } = {}
  ): JournalRow | null {
    const at = options.at ?? this.now;
    const draft = new Draft(this.tables, at, `${domain}:${at}:${this.seq + 1}`);
    fn(draft);
    return this.commitDraft(draft, domain, options.actor ?? null, options.summary);
  }

  registerRoutine(routine: RoutineWindow): ScheduledTask | null {
    let created: ScheduledTask | null = null;
    this.mutate('routine', (draft) => {
      created = registerRoutineInDraft(draft, routine, this._now);
    });
    return created;
  }

  scheduleWindow(input: ScheduleWindowInput): string {
    const id = input.id ?? `win_${input.actorId ?? 'public'}_${input.at}_${this._seq + 1}`;
    demand(isValidEntityId(id), `invalid-window-id:${id}`);

    if (input.at === this._now) {
      const probe = new Draft(this.tables, this._now, `probe:win:${id}`);
      const pw = this.buildPendingWindow(probe, {
        windowId: id,
        at: this._now,
        kind: input.kind ?? (input.actorId ? 'actor_decision' : 'public_opportunity'),
        actorId: input.actorId,
        placeId: input.placeId,
        deadlineTicks: input.deadlineTicks ?? null,
        interruptTrigger: input.interruptTrigger,
      });
      if (pw) {
        this.activeWindowsAt = this._now;
        this.activeWindowsDelivered = false;
        this.activeWindows.set(pw.windowId, { window: pw });
      }
      return id;
    }

    demand(input.at > this._now, `window-in-past:${input.at}<${this._now}`);
    this.mutate('schedule-window', (draft) => {
      draft.schedule(`p:window:${id}`, input.at, [], {
        kind: 'decision_window',
        subject: input.actorId ?? input.placeId ?? 'world',
        params: {
          windowId: id,
          windowKind: input.kind ?? (input.actorId ? 'actor_decision' : 'public_opportunity'),
          ...(input.actorId ? { actorId: input.actorId } : {}),
          ...(input.placeId ? { placeId: input.placeId } : {}),
          deadlineTicks: input.deadlineTicks ?? null,
          ...(input.interruptTrigger ? { interruptTrigger: copy(input.interruptTrigger) } : {}),
        },
      });
    });
    return id;
  }

  private buildPendingWindow(
    draft: Draft,
    spec: {
      windowId: string;
      at: Tick;
      kind: WindowKind;
      actorId?: EntityId;
      placeId?: EntityId;
      deadlineTicks?: number | null;
      interruptTrigger?: ReactiveInterruptTrigger;
    }
  ): PendingWindow | null {
    let placeId = spec.placeId ?? null;

    if (spec.actorId) {
      const actor = draft.entity(spec.actorId);
      if (!actor || !canAcceptExternalAction(actor)) return null;
      if (!isAutonomousDecisionPrecision(actor.precision)) return null;
      if (actor.occupation?.lockAutonomousMove === true) return null;
      if (spec.kind === 'reactive_interrupt' && actor.v.dshManaged === true) return null;
      if (typeof actor.v.enrouteTo === 'string' && actor.v.enrouteTo.length > 0) return null;
      placeId = placeId ?? location(draft, spec.actorId);
    }

    if (!placeId) {
      const firstPlace = draft.byCap('place').find((p) => p.lifecycle === 'active');
      placeId = firstPlace?.id ?? null;
    }
    if (!placeId) return null;

    const availableVerbs = spec.actorId
      ? listAvailableVerbsForActor(draft, spec.actorId)
      : [{ op: 'wait', requiredFields: [] }];

    const calendar = getCalendarAt(draft, spec.at);
    const ambient = getAmbientField(draft, spec.at);
    const visibleEntities = draft
      .entries<EntityState>('entities:all')
      .filter((e) => {
        if (e.lifecycle !== 'active') return false;
        if (location(draft, e.id) !== placeId) return false;
        return visible(draft, spec.actorId ?? '__public_camera__', e.id);
      })
      .map((e) => ({
        id: e.id,
        label: spec.actorId ? labelForObserver(draft, spec.actorId, e) : e.label,
        kind: e.kind,
        caps: [...e.caps],
        v: spec.actorId === e.id ? copy(e.v) : publicTraits(e.v),
      }));

    return {
      windowId: spec.windowId,
      at: spec.at,
      kind: spec.kind,
      ...(spec.actorId ? { actorId: spec.actorId } : {}),
      placeId,
      snapshotSeq: this._seq,
      deadlineTicks: spec.deadlineTicks ?? null,
      ...(spec.interruptTrigger ? { interruptTrigger: copy(spec.interruptTrigger) } : {}),
      availableVerbs,
      viewSlice: {
        calendar,
        ambient,
        placeId,
        visibleEntities,
      },
    };
  }

  private nextExpansionSeasonBoundary(targetAt: Tick): Tick | null {
    const templates = this.tables.getRecord<string[]>(EXPANSION_TEMPLATES_KEY);
    if (!templates || templates.length === 0) return null;
    const nextBoundary = nextSeasonBoundaryAfter(this.tables, this._now);
    return nextBoundary > this._now && nextBoundary <= targetAt ? nextBoundary : null;
  }

  private computeFastForwardBatch(
    candidateTick: Tick,
    targetAt: Tick,
    procKeys: string[]
  ): { effectiveTick: Tick; batchStepsByTask: Record<string, number> } | null {
    if (procKeys.length === 0 || candidateTick >= targetAt) return null;

    // Find earliest cap tick: targetAt, next season boundary, or next other scheduled task
    let capTick = Math.min(targetAt, nextSeasonBoundaryAfter(this.tables, candidateTick) - 1);
    for (const dueTick of this.tables.due.keys()) {
      if (dueTick > candidateTick && dueTick < capTick) {
        capTick = dueTick - 1;
      }
    }
    if (capTick <= candidateTick) return null;

    // Only batch when ALL due processes at candidateTick are pure single-subject equilibrate/metabolism
    const specs: Array<{ key: string; task: ScheduledTask; spec: ProcessSpec; interval: number }> = [];
    for (const k of procKeys) {
      const task = this.tables.getRecord<ScheduledTask>(k);
      if (!task) return null;
      const specId = typeof task.params?.specId === 'string' ? task.params.specId : k.split(':')[2];
      const spec = this.tables.getRecord<ProcessSpec>(`proc:${specId}`);
      if (!spec || (spec.kind !== 'equilibrate' && spec.kind !== 'metabolism')) return null;
      const interval = Math.max(1, Math.round(spec.intervalTicks ?? (spec.kind === 'metabolism' ? 60 : 1)));
      specs.push({ key: k, task, spec, interval });
    }
    if (specs.length !== 1) return null;

    const { key, task, spec, interval } = specs[0];
    const maxPossibleSteps = Math.floor((capTick - candidateTick) / interval) + 1;
    if (maxPossibleSteps <= 1) return null;

    const subject = this.tables.getRecord<EntityState>(`e:${task.subject}`);
    if (!subject || subject.lifecycle === 'retired') return null;

    let safeSteps = maxPossibleSteps;

    // Clamp steps so we stop cleanly at any bifurcate threshold watching this entity+quantity
    if (spec.quantity) {
      const curVal = subject.v[spec.quantity];
      if (typeof curVal === 'number') {
        const watchers = this.tables.watches.get(`v:${subject.id}:${spec.quantity}`);
        if (watchers) {
          for (const wKey of watchers) {
            const wTask = this.tables.getRecord<ScheduledTask>(wKey);
            if (!wTask || wTask.kind !== 'proc:bifurcate') continue;
            const wSpecId =
              typeof wTask.params?.specId === 'string' ? wTask.params.specId : wKey.split(':')[2];
            const wSpec = this.tables.getRecord<ProcessSpec>(`proc:${wSpecId}`);
            if (!wSpec || wSpec.threshold === undefined) continue;
            const stepRate =
              spec.kind === 'equilibrate'
                ? Math.max(0.0001, Math.abs(spec.ratePerStep ?? 1))
                : Math.abs(spec.deltaPerCycle ?? 0);
            if (stepRate > 0) {
              const dist = Math.abs(curVal - wSpec.threshold);
              const stepsToHit = Math.max(1, Math.ceil(dist / stepRate));
              safeSteps = Math.min(safeSteps, stepsToHit);
            }
          }
        }
      }
    }

    if (safeSteps <= 1) return null;
    const effectiveTick = candidateTick + (safeSteps - 1) * interval;
    return {
      effectiveTick,
      batchStepsByTask: { [key]: safeSteps },
    };
  }

  stepUntilDecision(targetAt: Tick, options: StepUntilOptions = {}): StepUntilResult {
    this._now = Math.max(this._now, this.store.getCursor());
    this._seq = Math.max(this._seq, this.store.getLatestSeq());
    demand(
      isNonNegativeInt(targetAt) && targetAt >= this._now,
      `invalid-target-tick:${String(targetAt)}<${this._now}`
    );

    const settledEvents: SettledEventSummary[] = [];
    const interludeDeltas: InterludeDelta[] = [];

    if (options.fastForwardQuietIntervals) {
      this.activeWindows.clear();
      this.activeWindowsAt = null;
      this.activeWindowsDelivered = false;
    } else if (this.activeWindows.size > 0 && this.activeWindowsAt === this._now) {
      if (!this.activeWindowsDelivered || targetAt === this._now) {
        this.activeWindowsDelivered = true;
        return {
          cursor: this._now,
          settledEvents,
          interludeDeltas,
          pendingWindows: [...this.activeWindows.values()].map((w) => copy(w.window)),
          reachedTarget: this._now === targetAt,
        };
      }
      // Caller intentionally stepped past previously delivered unanswered windows without adjudicating:
      // auto-close/reschedule those tasks at `this._now` so raw stepUntilDecision callers never stall.
      const toClose = [...this.activeWindows.values()];
      this.activeWindows.clear();
      this.activeWindowsAt = null;
      this.activeWindowsDelivered = false;
      this.mutate('expire-unanswered-windows', (d) => {
        for (const meta of toClose) {
          if (meta.windowTaskKey) d.unschedule(meta.windowTaskKey);
          if (meta.routineKey) {
            const rTask = d.read<ScheduledTask>(meta.routineKey);
            const rId =
              typeof rTask?.params?.routineId === 'string'
                ? rTask.params.routineId
                : meta.routineKey.slice(10);
            const routine = d.read<RoutineWindow>(`routine:${rId}`);
            if (routine && rTask) {
              const nextDue = computeNextRoutineDue(d, routine, this._now);
              d.schedule(meta.routineKey, nextDue, rTask.watch, {
                kind: rTask.kind,
                subject: rTask.subject,
                params: rTask.params,
              });
            } else {
              d.unschedule(meta.routineKey);
            }
          }
        }
      });
    }

    const fastForward = Boolean(options.fastForwardQuietIntervals);
    const isOfflineCatchup = Boolean(options.isOfflineCatchup ?? fastForward);

    while (true) {
      const nextDue = this.tables.nextDue();
      if (nextDue !== null && nextDue < this._now) {
        this.mutate('drain-overdue-tasks', (d) => {
          for (const k of this.tables.dueKeysAt(nextDue)) {
            const task = d.read<ScheduledTask>(k);
            if (!task) continue;
            if (k.startsWith('p:window:')) {
              d.unschedule(k);
            } else if (k.startsWith('p:routine:')) {
              const rId =
                typeof task.params?.routineId === 'string' ? task.params.routineId : k.slice(10);
              const routine = d.read<RoutineWindow>(`routine:${rId}`);
              if (routine) {
                d.schedule(k, computeNextRoutineDue(d, routine, this._now), task.watch, {
                  kind: task.kind,
                  subject: task.subject,
                  params: task.params,
                });
              } else {
                d.unschedule(k);
              }
            } else {
              // A host commit can advance the cursor past an existing task.
              // Move this older deadline forward to the current drain batch.
              // schedule() is for new deadlines, which must be strictly later.
              demand(task.due !== null && task.due < d.at, `invalid-overdue-task:${k}`);
              d.write(k, { ...task, due: d.at });
            }
          }
        });
        continue;
      }
      const nextSeasonExp = this.nextExpansionSeasonBoundary(targetAt);

      let candidateTick: Tick | null = null;
      if (nextDue !== null && nextDue <= targetAt) {
        candidateTick = nextDue;
      }
      if (
        nextSeasonExp !== null &&
        nextSeasonExp <= targetAt &&
        (candidateTick === null || nextSeasonExp < candidateTick)
      ) {
        candidateTick = nextSeasonExp;
      }

      if (candidateTick === null) {
        if (targetAt > this._now) {
          this._now = targetAt;
          this.store.advanceIdleCursor(targetAt);
        }

        if (
          !fastForward &&
          options.openWindowsAtTargetForActors &&
          options.openWindowsAtTargetForActors.length > 0
        ) {
          const probe = new Draft(this.tables, targetAt, `probe:target:${targetAt}`);
          const targetWindows: PendingWindow[] = [];
          this.activeWindows.clear();
          this.activeWindowsAt = targetAt;

          for (const actorId of options.openWindowsAtTargetForActors) {
            const pw = this.buildPendingWindow(probe, {
              windowId: `win_${actorId}_${targetAt}`,
              at: targetAt,
              kind: 'actor_decision',
              actorId,
            });
            if (pw) {
              this.activeWindows.set(pw.windowId, { window: pw });
              targetWindows.push(pw);
            }
          }

          if (targetWindows.length > 0) {
            this.activeWindowsDelivered = true;
            return {
              cursor: targetAt,
              settledEvents,
              interludeDeltas,
              pendingWindows: targetWindows.map((w) => copy(w)),
              reachedTarget: true,
            };
          }
        }

        return {
          cursor: targetAt,
          settledEvents,
          interludeDeltas,
          pendingWindows: [],
          reachedTarget: true,
        };
      }

      // Guard strictly monotonic tick progress
      demand(candidateTick > this._now || this.tables.dueKeysAt(candidateTick).length > 0, 'stall');
      const dueKeys = this.tables.dueKeysAt(candidateTick);

      const enrouteKeys = dueKeys.filter((k) => k.startsWith('p:enroute:'));
      const promiseKeys = dueKeys.filter((k) => k.startsWith('p:promise:'));
      const procKeys = dueKeys.filter((k) => k.startsWith('p:proc:'));
      const routineKeys = dueKeys.filter((k) => k.startsWith('p:routine:'));
      const windowKeys = dueKeys.filter((k) => k.startsWith('p:window:'));
      const ecologyKeys = dueKeys.filter((k) => k.startsWith('p:ecology:'));
      const otherDueKeys = dueKeys.filter(
        (k) =>
          !k.startsWith('p:enroute:') &&
          !k.startsWith('p:promise:') &&
          !k.startsWith('p:proc:') &&
          !k.startsWith('p:routine:') &&
          !k.startsWith('p:window:') &&
          !k.startsWith('p:ecology:')
      );

      let effectiveTick = candidateTick;
      let batchStepsByTask: Record<string, number> | undefined;
      if (
        fastForward &&
        enrouteKeys.length === 0 &&
        promiseKeys.length === 0 &&
        routineKeys.length === 0 &&
        windowKeys.length === 0 &&
        ecologyKeys.length === 0 &&
        otherDueKeys.length === 0 &&
        procKeys.length > 0
      ) {
        const batchPlan = this.computeFastForwardBatch(candidateTick, targetAt, procKeys);
        if (batchPlan) {
          effectiveTick = batchPlan.effectiveTick;
          batchStepsByTask = batchPlan.batchStepsByTask;
        }
      }

      const settleDraft = new Draft(
        this.tables,
        effectiveTick,
        `settle:${effectiveTick}:${this._seq + 1}`
      );
      const arrivedActors: EntityId[] = [];
      const summaryParts: string[] = [];
      const tickDeltas: InterludeDelta[] = [];

      for (const k of enrouteKeys) {
        const task = settleDraft.read<ScheduledTask>(k);
        if (task) {
          const res = settleEnrouteArrival(settleDraft, task);
          if (res) {
            arrivedActors.push(res.actorId);
            summaryParts.push(`arrive:${res.actorId}->${res.toPlaceId}`);
            tickDeltas.push({
              at: effectiveTick,
              kind: 'arrival',
              involvedEntities: [res.actorId, res.toPlaceId],
              placeId: res.toPlaceId,
              summary: `${res.actorId} arrived at ${res.toPlaceId}`,
              causalChain: [`enroute:${res.actorId}`, `arrive:${res.toPlaceId}`],
            });
          }
        }
      }

      for (const k of promiseKeys) {
        const task = settleDraft.read<ScheduledTask>(k);
        if (task) {
          const prom = settleDuePromise(settleDraft, task);
          if (prom) {
            summaryParts.push(`promise-due:${prom.id}`);
            tickDeltas.push({
              at: effectiveTick,
              kind: 'promise_due',
              involvedEntities: [prom.proposer, prom.counterparty],
              placeId: prom.placeId ?? null,
              summary: `Promise ${prom.id} reached due time`,
              causalChain: [`promise:${prom.id}`],
              visibleToActors: [prom.proposer, prom.counterparty],
            });
          }
        }
      }

      if (procKeys.length > 0) {
        const procReports = executeDueProcesses(settleDraft, procKeys, {
          quantityRegistry: this.quantityRegistry,
          isOfflineCatchup,
          batchStepsByTask,
        });
        if (procReports.length > 0) {
          summaryParts.push(`procs:${procReports.length}`);
          for (const pr of procReports) {
            if (
              pr.outcome.code === 'bifurcated' ||
              pr.outcome.code === 'bifurcated-degraded' ||
              (pr.outcome.data && 'spawnedId' in pr.outcome.data) ||
              (pr.outcome.code === 'equilibrated-step' && pr.outcome.data?.reachedTarget === true)
            ) {
              const spawnedId =
                typeof pr.outcome.data?.spawnedId === 'string'
                  ? pr.outcome.data.spawnedId
                  : null;
              const involved = spawnedId ? [pr.subjectId, spawnedId] : [pr.subjectId];
              const pLoc = location(settleDraft, spawnedId ?? pr.subjectId);
              tickDeltas.push({
                at: effectiveTick,
                kind: pr.kind === 'bifurcate' ? 'bifurcation' : spawnedId ? 'spawn' : 'equilibrated',
                involvedEntities: involved,
                placeId: pLoc,
                summary: `${pr.specId}:${pr.outcome.code}(${involved.join(',')})`,
                causalChain: [`proc:${pr.specId}`, pr.outcome.code],
              });
            }
          }
        }
      }

      const expReports = evaluateNaturalExpansions(
        settleDraft,
        getAmbientField(settleDraft, effectiveTick)
      );
      if (expReports.length > 0) {
        summaryParts.push(`exp:${expReports.map((e) => e.templateId).join(',')}`);
        for (const er of expReports) {
          tickDeltas.push({
            at: effectiveTick,
            kind: 'expansion',
            involvedEntities: [...er.spawnedIds],
            placeId: er.anchorPlaceId,
            summary: `Natural expansion ${er.templateId} at ${er.anchorPlaceId}`,
            causalChain: [`expansion:${er.templateId}`],
          });
        }
      }

      for (const ek of ecologyKeys) {
        const eTask = settleDraft.read<ScheduledTask>(ek);
        const interval =
          typeof eTask?.params?.intervalTicks === 'number' && eTask.params.intervalTicks >= 1
            ? Math.round(eTask.params.intervalTicks)
            : 360;
        const nextDue = fastForward ? Math.max(effectiveTick + interval, targetAt + 1) : effectiveTick + interval;
        settleDraft.write('meta:ecologyHeartbeatPendingAt', effectiveTick);
        settleDraft.schedule(ek, nextDue, [], {
          kind: 'ecology_heartbeat',
          subject: 'world',
          params: { intervalTicks: interval },
        });
        summaryParts.push(`ecology-heartbeat@${effectiveTick}`);
      }

      for (const k of otherDueKeys) {
        settleDraft.unschedule(k);
      }

      // During quiet fast-forward jumps, leapfrog recurring routine windows straight past targetAt
      if (fastForward) {
        for (const rk of routineKeys) {
          const task = settleDraft.read<ScheduledTask>(rk);
          const routineId =
            typeof task?.params?.routineId === 'string' ? task.params.routineId : rk.slice(10);
          const routine = settleDraft.read<RoutineWindow>(`routine:${routineId}`);
          if (routine && task) {
            const nextRoutineDue = computeNextRoutineDue(settleDraft, routine, targetAt);
            settleDraft.schedule(rk, nextRoutineDue, task.watch, {
              kind: task.kind,
              subject: task.subject,
              params: task.params,
            });
          } else {
            settleDraft.unschedule(rk);
          }
        }
        for (const wk of windowKeys) {
          settleDraft.unschedule(wk);
        }
      } else {
        // Even in interactive mode, skip routine windows whose actor is occupied/enroute/inactive/P0-P1
        for (const rk of routineKeys) {
          const task = settleDraft.read<ScheduledTask>(rk);
          const routineId =
            typeof task?.params?.routineId === 'string' ? task.params.routineId : rk.slice(10);
          const routine = settleDraft.read<RoutineWindow>(`routine:${routineId}`);
          if (!routine || !task) {
            settleDraft.unschedule(rk);
            continue;
          }
          const actor = settleDraft.entity(routine.actorId);
          const cannotOpen =
            !actor ||
            !canAcceptExternalAction(actor) ||
            !isAutonomousDecisionPrecision(actor.precision) ||
            actor.occupation?.lockAutonomousMove === true ||
            (typeof actor.v.enrouteTo === 'string' && actor.v.enrouteTo.length > 0);
          if (cannotOpen) {
            const nextRoutineDue = computeNextRoutineDue(settleDraft, routine, effectiveTick);
            settleDraft.schedule(rk, nextRoutineDue, task.watch, {
              kind: task.kind,
              subject: task.subject,
              params: task.params,
            });
          }
        }
      }

      // Phase 0.3: Collect high-salience (`salience >= 2`) seen/promise observations written in this settleDraft
      // without mutating the 4 frozen physical primitives in `registry/processes.ts`.
      const triggeredReactiveInterrupts: Array<{
        actorId: EntityId;
        placeId?: EntityId;
        trigger: ReactiveInterruptTrigger;
      }> = [];
      if (!fastForward) {
        const obsKeys = [...settleDraft.pending.keys()]
          .filter((k) => k.startsWith('o:'))
          .sort();
        for (const okKey of obsKeys) {
          const rawObs = settleDraft.pending.get(okKey) as ObservationRecord | null | undefined;
          if (!rawObs || rawObs.at !== effectiveTick) continue;
          if (typeof rawObs.salience !== 'number' || rawObs.salience < 2) continue;
          const isPromiseDue = rawObs.topic === 'promise_due';
          const isSalientSeen =
            rawObs.mode === 'seen' && !EXCLUDED_REACTIVE_INTERRUPT_TOPICS.has(rawObs.topic);
          if (!isPromiseDue && !isSalientSeen) continue;
          if (!isActorEligibleForReactiveInterrupt(settleDraft, rawObs.who)) continue;
          if (triggeredReactiveInterrupts.some((t) => t.actorId === rawObs.who)) continue;

          const slot = tryAcquireReactiveInterruptSlot(settleDraft, rawObs.who, {
            dedupeKey: `${rawObs.mode}:${rawObs.topic}:${rawObs.subject}`,
          });
          if (!slot.allowed) continue;

          triggeredReactiveInterrupts.push({
            actorId: rawObs.who,
            ...(rawObs.placeId ? { placeId: rawObs.placeId } : {}),
            trigger: {
              source: isPromiseDue ? 'promise' : 'observation',
              ref: rawObs.ref || `o:${rawObs.id}`,
              topic: rawObs.topic,
              salience: rawObs.salience,
            },
          });
        }
      }

      const settledSummary = summaryParts.join('; ') || `tick:${effectiveTick}`;
      const row = this.commitDraft(settleDraft, 'settle', null, settledSummary);
      if (row) {
        settledEvents.push({
          at: effectiveTick,
          seq: row.seq,
          domain: 'settle',
          summary: settledSummary,
        });
        for (const delta of tickDeltas) {
          interludeDeltas.push({ ...delta, seq: row.seq });
        }
      } else if (effectiveTick > this._now) {
        this._now = effectiveTick;
        this.store.advanceIdleCursor(effectiveTick);
      }

      if (!fastForward) {
        const probe = new Draft(this.tables, effectiveTick, `probe:win:${effectiveTick}`);
        const opened: ActiveOpenWindowMeta[] = [];

        for (const wk of this.tables.dueKeysAt(effectiveTick).filter((k) => k.startsWith('p:window:'))) {
          const task = probe.read<ScheduledTask>(wk);
          if (!task) continue;
          const windowId =
            typeof task.params?.windowId === 'string' ? task.params.windowId : wk.slice(9);
          const kind =
            (task.params?.windowKind as WindowKind | undefined) ?? 'actor_decision';
          const actorId =
            typeof task.params?.actorId === 'string' ? task.params.actorId : undefined;
          const placeId =
            typeof task.params?.placeId === 'string' ? task.params.placeId : undefined;
          const deadlineTicks =
            typeof task.params?.deadlineTicks === 'number' ? task.params.deadlineTicks : null;
          const interruptTrigger = task.params?.interruptTrigger as
            | ReactiveInterruptTrigger
            | undefined;

          const pw = this.buildPendingWindow(probe, {
            windowId,
            at: effectiveTick,
            kind,
            actorId,
            placeId,
            deadlineTicks,
            interruptTrigger,
          });
          if (pw) {
            opened.push({ window: pw, windowTaskKey: wk });
          } else {
            // Invalid/expired window target: clean up immediately so scheduler never stalls
            this.mutate('cleanup-window', (d) => d.unschedule(wk));
          }
        }

        for (const rk of this.tables.dueKeysAt(effectiveTick).filter((k) => k.startsWith('p:routine:'))) {
          const task = probe.read<ScheduledTask>(rk);
          if (!task) continue;
          const routineId =
            typeof task.params?.routineId === 'string' ? task.params.routineId : rk.slice(10);
          const routine = probe.read<RoutineWindow>(`routine:${routineId}`);
          if (!routine) {
            this.mutate('cleanup-routine', (d) => d.unschedule(rk));
            continue;
          }
          const actorEnt = probe.entity(routine.actorId);
          if (actorEnt?.occupation?.lockAutonomousMove === true) {
            this.mutate('pause-occupied-routine', (d) => {
              d.schedule(rk, null, task.watch, {
                kind: task.kind,
                subject: task.subject,
                params: task.params,
              });
            });
            continue;
          }
          const pw = this.buildPendingWindow(probe, {
            windowId: `routine_${routine.id}_${effectiveTick}`,
            at: effectiveTick,
            kind: 'actor_decision',
            actorId: routine.actorId,
          });
          if (pw) {
            opened.push({ window: pw, routineKey: rk });
          } else {
            this.mutate('advance-routine', (d) => {
              const nextDue = computeNextRoutineDue(d, routine, effectiveTick);
              d.schedule(rk, nextDue, task.watch, {
                kind: task.kind,
                subject: task.subject,
                params: task.params,
              });
            });
          }
        }

        if (options.pauseOnArrival && arrivedActors.length > 0) {
          for (const actorId of arrivedActors) {
            if (opened.some((o) => o.window.actorId === actorId)) continue;
            const pw = this.buildPendingWindow(probe, {
              windowId: `arrival_${actorId}_${effectiveTick}`,
              at: effectiveTick,
              kind: 'actor_decision',
              actorId,
            });
            if (pw) opened.push({ window: pw });
          }
        }

        for (const trig of triggeredReactiveInterrupts) {
          if (opened.some((o) => o.window.actorId === trig.actorId)) continue;
          const pw = this.buildPendingWindow(probe, {
            windowId: `interrupt_${trig.trigger.source}_${trig.actorId}_${effectiveTick}`,
            at: effectiveTick,
            kind: 'reactive_interrupt',
            actorId: trig.actorId,
            placeId: trig.placeId,
            interruptTrigger: trig.trigger,
          });
          if (pw) opened.push({ window: pw });
        }

        if (opened.length > 0) {
          this.activeWindows.clear();
          this.activeWindowsAt = effectiveTick;
          this.activeWindowsDelivered = true;
          for (const meta of opened) {
            this.activeWindows.set(meta.window.windowId, meta);
          }
          return {
            cursor: effectiveTick,
            settledEvents,
            interludeDeltas,
            pendingWindows: opened.map((o) => copy(o.window)),
            reachedTarget: effectiveTick === targetAt,
          };
        }
      }

      if (effectiveTick >= targetAt && this.tables.dueKeysAt(effectiveTick).length === 0) {
        return {
          cursor: targetAt,
          settledEvents,
          interludeDeltas,
          pendingWindows: [],
          reachedTarget: true,
        };
      }
    }
  }

  private extractExclusiveTargets(draft: Draft, proposal: ActionProposal): EntityId[] {
    const args = proposal.args ?? {};
    const targets: EntityId[] = [];
    const addIfValid = (v: unknown) => {
      if (isValidEntityId(v) && !targets.includes(v)) targets.push(v);
    };

    switch (proposal.op) {
      case 'take':
      case 'borrow':
      case 'giveBack':
        addIfValid(args.itemId ?? args.targetId);
        break;
      case 'place': {
        addIfValid(args.itemId ?? args.targetId);
        const bases = Array.isArray(args.baseIds)
          ? args.baseIds
          : args.baseId !== undefined
            ? [args.baseId]
            : [];
        for (const b of bases) {
          if (isValidEntityId(b)) {
            const bEnt = draft.entity(b);
            if (bEnt && (bEnt.v.seat === 'paired' || typeof bEnt.v.area === 'number')) {
              addIfValid(b);
            }
          }
        }
        break;
      }
      case 'putInside':
        addIfValid(args.itemId);
        break;
      case 'open':
      case 'close':
        addIfValid(args.targetId ?? args.containerId);
        break;
      case 'disperse':
      case 'wrapProtect':
      case 'repair':
        addIfValid(args.targetId);
        break;
      case 'collectSample':
        addIfValid(args.sourceId ?? args.targetId);
        break;
      default:
        break;
    }
    return targets;
  }

  adjudicateWindow(
    at: Tick,
    proposals: ActionProposal[],
    options: { contentionMode?: 'tie-break' | 'suspend-all' } = {}
  ): AdjudicateWindowResult {
    this._now = Math.max(this._now, this.store.getCursor());
    this._seq = Math.max(this._seq, this.store.getLatestSeq());
    demand(isNonNegativeInt(at) && at >= this._now, `invalid-window-tick:${at}<${this._now}`);
    if (at > this._now) {
      this._now = at;
      this.store.advanceIdleCursor(at);
    }

    const adjDraft = new Draft(this.tables, at, `adjudicate:${at}:${this._seq + 1}`);

    // Close / reschedule due window & routine tasks at `at` so the scheduler always makes forward progress
    const consumedRoutineKeys = new Set<string>();
    const consumedWindowKeys = new Set<string>();
    for (const meta of this.activeWindows.values()) {
      if (meta.routineKey) consumedRoutineKeys.add(meta.routineKey);
      if (meta.windowTaskKey) consumedWindowKeys.add(meta.windowTaskKey);
    }
    for (const dueKey of this.tables.dueKeysAt(at)) {
      if (dueKey.startsWith('p:routine:')) consumedRoutineKeys.add(dueKey);
      if (dueKey.startsWith('p:window:')) consumedWindowKeys.add(dueKey);
    }

    for (const wk of consumedWindowKeys) {
      adjDraft.unschedule(wk);
    }
    for (const rk of consumedRoutineKeys) {
      const task = adjDraft.read<ScheduledTask>(rk);
      const routineId =
        typeof task?.params?.routineId === 'string' ? task.params.routineId : rk.slice(10);
      const routine = adjDraft.read<RoutineWindow>(`routine:${routineId}`);
      if (routine && task) {
        const nextDue = computeNextRoutineDue(adjDraft, routine, at);
        adjDraft.schedule(rk, nextDue, task.watch, {
          kind: task.kind,
          subject: task.subject,
          params: task.params,
        });
      } else {
        adjDraft.unschedule(rk);
      }
    }
    this.activeWindows.clear();
    this.activeWindowsAt = null;
    this.activeWindowsDelivered = false;

    const outcomesByIndex = new Array<AdjudicatedProposalOutcome>(proposals.length);

    interface IndexedProposal {
      index: number;
      proposal: ActionProposal;
      creationSeq: number;
      tieKey: string;
      targets: EntityId[];
    }

    const validCandidates: IndexedProposal[] = [];

    for (let i = 0; i < proposals.length; i++) {
      const p = proposals[i];
      if (p.preReads && p.preReads.length > 0) {
        const staleEntry = p.preReads.find(([k, ver]) => this.tables.rev(k) !== ver);
        if (staleEntry) {
          outcomesByIndex[i] = {
            windowId: p.windowId,
            actorId: p.actorId,
            op: p.op,
            outcome: rejected(
              'stale-read',
              `Stale read on ${staleEntry[0]}: expected ${staleEntry[1]}, actual ${this.tables.rev(
                staleEntry[0]
              )}`
            ),
          };
          continue;
        }
      }

      const actorEnt = adjDraft.entity(p.actorId);
      const creationSeq = actorEnt?.creationSeq ?? 0;
      const tieKey = deterministicTieBreak(
        this.seed,
        at,
        creationSeq,
        `${p.actorId}:${p.op}:${JSON.stringify(p.args ?? {})}`
      );
      const targets = this.extractExclusiveTargets(adjDraft, p);
      validCandidates.push({
        index: i,
        proposal: p,
        creationSeq,
        tieKey,
        targets,
      });
    }

    // Sort strictly by deterministicTieBreak so proposal array order NEVER biases execution!
    validCandidates.sort((a, b) => a.tieKey.localeCompare(b.tieKey));

    // Detect simultaneous multi-actor contention on shared physical targets
    const proposalsByTarget = new Map<EntityId, IndexedProposal[]>();
    for (const c of validCandidates) {
      for (const tId of c.targets) {
        const list = proposalsByTarget.get(tId) ?? [];
        list.push(c);
        proposalsByTarget.set(tId, list);
      }
    }

    const suspendedIndices = new Map<number, ActionOutcome>();

    for (const [targetId, contenders] of proposalsByTarget.entries()) {
      const distinctActors = new Set(contenders.map((c) => c.proposal.actorId));
      if (distinctActors.size < 2) continue;

      // Check if all contenders are `collectSample` on an aggregate stock with enough stock for everyone
      const allCollectSample = contenders.every((c) => c.proposal.op === 'collectSample');
      const targetEnt = adjDraft.entity(targetId);
      let allowedWinners = 1;
      if (allCollectSample && targetEnt) {
        const stockField = Object.hasOwn(targetEnt.v, 'petals') ? 'petals' : 'units';
        const avail = typeof targetEnt.v[stockField] === 'number' ? (targetEnt.v[stockField] as number) : 0;
        if (avail >= contenders.length) {
          continue; // Stock satisfies all concurrent sample collectors without contention
        }
        allowedWinners = Math.max(0, Math.floor(avail));
      }

      // Rank contenders deterministically for this specific shared target
      const ranked = [...contenders].sort((a, b) => {
        const ka = deterministicTieBreak(
          this.seed,
          at,
          a.creationSeq,
          `shared-contact:${targetId}:${a.proposal.actorId}:${a.proposal.op}`
        );
        const kb = deterministicTieBreak(
          this.seed,
          at,
          b.creationSeq,
          `shared-contact:${targetId}:${b.proposal.actorId}:${b.proposal.op}`
        );
        return ka.localeCompare(kb);
      });

      if (options.contentionMode === 'suspend-all' || allowedWinners === 0) {
        for (const loser of ranked) {
          if (!suspendedIndices.has(loser.index)) {
            suspendedIndices.set(
              loser.index,
              pending('shared-contact', `Simultaneous multi-actor contention on ${targetId}`, {
                targetId,
              })
            );
          }
        }
      } else {
        const winners = ranked.slice(0, allowedWinners);
        const winnerIds = winners.map((w) => w.proposal.actorId);
        for (const loser of ranked.slice(allowedWinners)) {
          if (!suspendedIndices.has(loser.index)) {
            suspendedIndices.set(
              loser.index,
              pending(
                'shared-contact',
                `Simultaneous contact on ${targetId} arbitrated via deterministicTieBreak`,
                { targetId, winnerId: winnerIds[0] }
              )
            );
          }
        }
      }
    }

    for (const c of validCandidates) {
      const suspended = suspendedIndices.get(c.index);
      if (suspended) {
        outcomesByIndex[c.index] = {
          windowId: c.proposal.windowId,
          actorId: c.proposal.actorId,
          op: c.proposal.op,
          outcome: suspended,
        };
        continue;
      }

      const savedPending = new Map(adjDraft.pending);
      const outcome = executeAction(
        adjDraft,
        c.proposal.actorId,
        c.proposal.op,
        c.proposal.args ?? {},
        {
          worldSeed: this.seed,
          scope: this._scope,
          quantityRegistry: this.quantityRegistry,
        }
      );

      if (outcome.status !== 'ok') {
        adjDraft.pending = savedPending;
      } else if (
        c.proposal.conditionalPlan?.ifGranted &&
        !(c.proposal.conditionalPlan.stopOn ?? []).includes(outcome.code)
      ) {
        const follow = c.proposal.conditionalPlan.ifGranted;
        const savedBeforeFollow = new Map(adjDraft.pending);
        const followOutcome = executeAction(
          adjDraft,
          c.proposal.actorId,
          follow.op,
          follow.args ?? {},
          {
            worldSeed: this.seed,
            scope: this._scope,
            quantityRegistry: this.quantityRegistry,
          }
        );
        if (followOutcome.status !== 'ok') {
          adjDraft.pending = savedBeforeFollow;
        }
      }

      outcomesByIndex[c.index] = {
        windowId: c.proposal.windowId,
        actorId: c.proposal.actorId,
        op: c.proposal.op,
        outcome,
      };
    }

    const row = this.commitDraft(adjDraft, 'window', null, `window@${at}`);
    return {
      committed: row !== null,
      row,
      outcomes: outcomesByIndex,
    };
  }

  async advance(
    targetAt: Tick,
    driver?: DecisionDriver,
    options: StepUntilOptions = {}
  ): Promise<{
    cursor: Tick;
    settledEvents: SettledEventSummary[];
    interludeDeltas: InterludeDelta[];
    adjudications: AdjudicateWindowResult[];
  }> {
    const allSettled: SettledEventSummary[] = [];
    const allDeltas: InterludeDelta[] = [];
    const adjudications: AdjudicateWindowResult[] = [];

    let safetyGuard = 0;
    while (true) {
      safetyGuard += 1;
      demand(safetyGuard <= 100000, 'advance-loop-limit');

      const step = this.stepUntilDecision(targetAt, options);
      allSettled.push(...step.settledEvents);
      allDeltas.push(...step.interludeDeltas);

      if (step.pendingWindows.length === 0) {
        if (step.reachedTarget) break;
        continue;
      }

      const proposals = driver ? await driver(step.pendingWindows) : [];
      const adj = this.adjudicateWindow(step.cursor, proposals);
      adjudications.push(adj);

      if (step.reachedTarget && this.tables.dueKeysAt(targetAt).length === 0 && this.activeWindows.size === 0) {
        break;
      }
    }

    return {
      cursor: this._now,
      settledEvents: allSettled,
      interludeDeltas: allDeltas,
      adjudications,
    };
  }

  /**
   * Single-settlement offline catch-up (P1-7):
   * Advances environment & processes with `fastForwardQuietIntervals: true` + `isOfflineCatchup: true`,
   * then performs at most ONE lightweight autonomous life beat for idle unlocked `P2+` residents
   * without repeating for the same offline interval.
   */
  settleOfflineCatchup(
    targetAt: Tick,
    options: { allowLightweightResidentBeat?: boolean } = {}
  ): {
    cursor: Tick;
    alreadySettled: boolean;
    settledEvents: SettledEventSummary[];
    interludeDeltas: InterludeDelta[];
  } {
    demand(isNonNegativeInt(targetAt) && targetAt >= this._now, `invalid-target-tick:${String(targetAt)}`);
    const lastSettledAt = this.tables.getRecord<Tick>('meta:lastOfflineSettledAt');
    if (lastSettledAt !== null && targetAt <= lastSettledAt) {
      return {
        cursor: this._now,
        alreadySettled: true,
        settledEvents: [],
        interludeDeltas: [],
      };
    }

    const step = this.stepUntilDecision(targetAt, {
      fastForwardQuietIntervals: true,
      isOfflineCatchup: true,
    });
    const deltas = [...step.interludeDeltas];

    if (options.allowLightweightResidentBeat !== false) {
      const row = this.mutate(
        'offline-catchup',
        (draft) => {
          draft.write('meta:lastOfflineSettledAt', targetAt);
          const routineIds = draft.read<string[]>('registry:routineIds') ?? [];
          const movedActors = new Set<EntityId>();
          for (const rId of routineIds) {
            const routine = draft.read<RoutineWindow>(`routine:${rId}`);
            if (!routine || !routine.targetPlaceId || movedActors.has(routine.actorId)) continue;
            const actor = draft.entity(routine.actorId);
            if (
              !actor ||
              !canAcceptExternalAction(actor) ||
              !isAutonomousDecisionPrecision(actor.precision) ||
              actor.occupation?.lockAutonomousMove === true
            ) {
              continue;
            }
            const curPlace = location(draft, actor.id);
            const dest = draft.entity(routine.targetPlaceId);
            if (!curPlace || curPlace === routine.targetPlaceId || !dest || !capable(dest, 'place')) {
              continue;
            }
            const hasRoute = draft
              .entries<{ to: EntityId; blocked?: boolean }>(`routes:${curPlace}`)
              .some((r) => r.to === routine.targetPlaceId && !r.blocked);
            if (!hasRoute) continue;

            draft.unlink('at', actor.id, null);
            draft.link('at', actor.id, routine.targetPlaceId);
            draft.notice({
              who: actor.id,
              placeId: routine.targetPlaceId,
              mode: 'self',
              topic: 'offline_routine_visit',
              subject: routine.targetPlaceId,
              detail: { fromPlaceId: curPlace, toPlaceId: routine.targetPlaceId },
              salience: 1,
            });
            movedActors.add(actor.id);
            deltas.push({
              at: targetAt,
              kind: 'offline_resident_beat',
              involvedEntities: [actor.id, routine.targetPlaceId],
              placeId: routine.targetPlaceId,
              summary: `${actor.label} visited ${dest.label} during offline interval`,
              causalChain: [`routine:${routine.id}`, `offline_catchup:${targetAt}`],
              visibleToActors: [actor.id],
            });
          }
        },
        { at: targetAt, summary: `offline-catchup@${targetAt}` }
      );
      if (row) {
        step.settledEvents.push({
          at: targetAt,
          seq: row.seq,
          domain: 'offline-catchup',
          summary: `offline-catchup@${targetAt}`,
        });
      }
    } else {
      this.mutate(
        'offline-catchup',
        (draft) => {
          draft.write('meta:lastOfflineSettledAt', targetAt);
        },
        { at: targetAt, summary: `offline-catchup@${targetAt}` }
      );
    }

    return {
      cursor: this._now,
      alreadySettled: false,
      settledEvents: step.settledEvents,
      interludeDeltas: deltas,
    };
  }

  // --- P1-2: Actor Occupation Lock & Co-Attendance ---

  setOccupation(actorId: EntityId, occupation: ActorOccupation): EntityState {
    let updated: EntityState | null = null;
    this.mutate(
      'occupation',
      (draft) => {
        const actor = draft.entity(actorId);
        demand(actor !== null, `missing-actor:${actorId}`);
        updated = draft.alter(actorId, {}, { occupation: copy(occupation) });
        if (occupation.lockAutonomousMove) {
          const routineIds = draft.read<string[]>('registry:routineIds') ?? [];
          for (const rId of routineIds) {
            const routine = draft.read<RoutineWindow>(`routine:${rId}`);
            if (routine && routine.actorId === actorId) {
              const rk = `p:routine:${rId}`;
              const existingTask = draft.read<ScheduledTask>(rk);
              if (existingTask) {
                draft.schedule(rk, null, existingTask.watch, {
                  kind: existingTask.kind,
                  subject: existingTask.subject,
                  params: existingTask.params,
                });
              }
            }
          }
        }
      },
      { summary: `occupation:set:${actorId}:${occupation.kind}` }
    );
    return updated!;
  }

  clearOccupation(actorId: EntityId): EntityState {
    let updated: EntityState | null = null;
    this.mutate(
      'occupation',
      (draft) => {
        const actor = draft.entity(actorId);
        demand(actor !== null, `missing-actor:${actorId}`);
        updated = draft.alter(actorId, {}, { occupation: null });
        const routineIds = draft.read<string[]>('registry:routineIds') ?? [];
        for (const rId of routineIds) {
          const routine = draft.read<RoutineWindow>(`routine:${rId}`);
          if (routine && routine.actorId === actorId) {
            registerRoutineInDraft(draft, routine, draft.at);
          }
        }
      },
      { summary: `occupation:clear:${actorId}` }
    );
    return updated!;
  }

  getOccupation(actorId: EntityId): ActorOccupation | null {
    const actor = this.tables.getRecord<EntityState>(`e:${actorId}`);
    return actor?.occupation ? copy(actor.occupation) : null;
  }

  listAttendance(actorId?: EntityId): AttendanceRecord[] {
    return this.tables.listGroup<AttendanceRecord>(
      actorId ? `attendance:actor:${actorId}` : 'attendance:all'
    );
  }

  // --- P1-3: Two-Stage Pencil World Draft Lifecycle ---

  createWorldDraft(
    placeId: EntityId,
    blueprint: PotentialBlueprint,
    note?: string
  ): WorldDraftRecord {
    const place = this.tables.getRecord<EntityState>(`e:${placeId}`);
    demand(place !== null && capable(place, 'place'), `invalid-draft-place:${placeId}`);
    let created: WorldDraftRecord | null = null;
    this.mutate(
      'world-draft',
      (draft) => {
        const seq = draft.allocateDraftSeq();
        const id = `wdraft_${seq}`;
        created = {
          id,
          placeId,
          blueprint: copy(blueprint),
          createdAt: draft.at,
          updatedAt: draft.at,
          ...(note ? { note } : {}),
        };
        draft.write(`draft_entity:${id}`, created);
      },
      { summary: `world-draft:create:${blueprint.blueprintId}@${placeId}` }
    );
    return copy(created!);
  }

  eraseWorldDraft(draftId: string): boolean {
    const key = draftId.startsWith('draft_entity:') ? draftId : `draft_entity:${draftId}`;
    const existing = this.tables.getRecord<WorldDraftRecord>(key);
    if (!existing) return false;
    this.mutate(
      'world-draft',
      (draft) => {
        draft.write(key, null);
      },
      { summary: `world-draft:erase:${existing.id}` }
    );
    return true;
  }

  listWorldDrafts(placeId?: EntityId): WorldDraftRecord[] {
    return this.tables.listGroup<WorldDraftRecord>(
      placeId ? `world_drafts:place:${placeId}` : 'world_drafts:all'
    );
  }

  commitWorldDraft(draftId: string): {
    row: JournalRow | null;
    entityMap: Record<string, EntityId>;
    spawnedIds: EntityId[];
    processIds: string[];
  } {
    const key = draftId.startsWith('draft_entity:') ? draftId : `draft_entity:${draftId}`;
    const existing = this.tables.getRecord<WorldDraftRecord>(key);
    demand(existing !== null, `missing-world-draft:${draftId}`);

    let expandedResult = {
      entityMap: {} as Record<string, EntityId>,
      spawnedIds: [] as EntityId[],
      processIds: [] as string[],
    };

    const row = this.mutate(
      'grant',
      (draft) => {
        draft.write(key, null);
        expandedResult = expandSubgraph(draft, existing.blueprint, existing.placeId);
        for (const person of draft.byCap('person')) {
          if (person.lifecycle !== 'active' || location(draft, person.id) !== existing.placeId) {
            continue;
          }
          for (const spawnedId of expandedResult.spawnedIds) {
            if (visible(draft, person.id, spawnedId)) {
              const ent = draft.entity(spawnedId)!;
              draft.notice({
                who: person.id,
                placeId: existing.placeId,
                mode: 'seen',
                topic: 'grant',
                subject: spawnedId,
                detail: { label: ent.label, kind: ent.kind },
                salience: 2,
              });
            }
          }
        }
      },
      { summary: `world-draft:commit:${existing.id}@${existing.placeId}` }
    );

    return {
      row,
      ...expandedResult,
    };
  }

  bind(actorId: EntityId): ActorBinding {
    demand(isValidEntityId(actorId), `invalid-actor-id:${String(actorId)}`);
    const probe = new Draft(this.tables, this._now, `bind:${actorId}:${this._seq}`);
    const actor = probe.entity(actorId);
    demand(actor !== null, `missing-actor:${actorId}`);

    const placeId = location(probe, actorId);
    if (placeId) {
      probe.entity(placeId);
    }
    const availableVerbs = listAvailableVerbsForActor(probe, actorId);

    return {
      actorId,
      at: this._now,
      seq: this._seq,
      placeId,
      reads: probe.readsList(),
      availableVerbs,
    };
  }

  dispatch(
    binding: ActorBinding,
    proposal: {
      op: string;
      args?: Record<string, unknown>;
      reason?: string;
      preReads?: JournalRead[];
    }
  ): ActionOutcome {
    const combinedReads = new Map<string, number>();
    for (const [k, v] of binding.reads) combinedReads.set(k, v);
    for (const [k, v] of proposal.preReads ?? []) {
      if (!combinedReads.has(k)) combinedReads.set(k, v);
    }

    for (const [key, expectedRev] of combinedReads.entries()) {
      const actualRev = this.tables.rev(key);
      if (actualRev !== expectedRev) {
        return rejected(
          'stale-read',
          `Optimistic concurrency check failed on ${key}: bound rev ${expectedRev}, current rev ${actualRev}`
        );
      }
    }

    const draft = new Draft(
      this.tables,
      this._now,
      `dispatch:${binding.actorId}:${proposal.op}:${this._seq + 1}`
    );
    for (const [k, v] of combinedReads.entries()) {
      draft.reads.set(k, v);
    }

    const outcome = executeAction(
      draft,
      binding.actorId,
      proposal.op,
      proposal.args ?? {},
      {
        worldSeed: this.seed,
        scope: this._scope,
        quantityRegistry: this.quantityRegistry,
      }
    );

    if (outcome.status === 'ok') {
      this.commitDraft(draft, 'dispatch', binding.actorId, `${binding.actorId}:${proposal.op}`);
    }

    return outcome;
  }

  grantBlueprint(
    blueprint: PotentialBlueprint,
    placeId: EntityId
  ): {
    row: JournalRow | null;
    entityMap: Record<string, EntityId>;
    spawnedIds: EntityId[];
    processIds: string[];
  } {
    let expandedResult = {
      entityMap: {} as Record<string, EntityId>,
      spawnedIds: [] as EntityId[],
      processIds: [] as string[],
    };

    const row = this.mutate(
      'grant',
      (draft) => {
        expandedResult = expandSubgraph(draft, blueprint, placeId);
        for (const person of draft.byCap('person')) {
          if (person.lifecycle !== 'active' || location(draft, person.id) !== placeId) continue;
          for (const spawnedId of expandedResult.spawnedIds) {
            if (visible(draft, person.id, spawnedId)) {
              const ent = draft.entity(spawnedId)!;
              draft.notice({
                who: person.id,
                placeId,
                mode: 'seen',
                topic: 'grant',
                subject: spawnedId,
                detail: { label: ent.label, kind: ent.kind },
                salience: 2,
              });
            }
          }
        }
      },
      { summary: `grant:${blueprint.blueprintId}@${placeId}` }
    );

    return {
      row,
      ...expandedResult,
    };
  }

  setPrecision(entityId: EntityId, level: PrecisionLevel): EntityState {
    demand(VALID_PRECISIONS.has(level), `invalid-precision:${String(level)}`);
    let updated: EntityState | null = null;

    this.mutate(
      'precision',
      (draft) => {
        const existing = draft.entity(entityId);
        demand(existing !== null, `missing-entity:${entityId}`);
        // Update precision forward from `this.now`; never fabricate past observations or memories
        updated = draft.alter(entityId, {}, { precision: level });

        const routineIds = draft.read<string[]>('registry:routineIds') ?? [];
        for (const rId of routineIds) {
          const routine = draft.read<RoutineWindow>(`routine:${rId}`);
          if (!routine || routine.actorId !== entityId) continue;
          const rk = `p:routine:${rId}`;
          if (!isAutonomousDecisionPrecision(level)) {
            draft.unschedule(rk);
          } else {
            registerRoutineInDraft(draft, routine, draft.at);
          }
        }
      },
      { summary: `precision:${entityId}->${level}` }
    );

    return updated!;
  }

  fork(
    newBranchId: BranchId,
    options: { at?: Tick; seq?: number } = {}
  ): World {
    demand(isValidEntityId(newBranchId), `invalid-branch-id:${String(newBranchId)}`);
    let forkedStore: WorldPersistenceAdapter;

    if (typeof this.store.forkBranch === 'function') {
      forkedStore = this.store.forkBranch(newBranchId, {
        ...(options.at !== undefined ? { at: options.at } : {}),
        ...(options.seq !== undefined ? { seq: options.seq } : {}),
        scope: { ...this._scope, branch: newBranchId, epoch: 1 },
      });
    } else if (this.store instanceof InMemoryCheckpointStore) {
      forkedStore = this.store.forkBranch(newBranchId, options);
    } else {
      const { snapshot: genesisSnap } = this.store.loadSnapshotAtSeq(0);
      const allRows =
        options.seq !== undefined
          ? this.store.listRows(1, options.seq)
          : options.at !== undefined
            ? this.store.listRows(1, this._seq).filter((r) => r.at <= options.at!)
            : this.store.listRows(1, this._seq);
      const initialAt = allRows.length > 0 ? Math.min(allRows[0].at, this._now) : 0;
      const mem = new InMemoryCheckpointStore({
        epoch: 1,
        initialAt,
        initialTables: genesisSnap,
        checkpointInterval: this.store.checkpointInterval ?? 32,
        worldSeed: this.seed,
      });
      const replayTables = Tables.fromSnapshot(genesisSnap);
      const cpInterval = Math.max(1, this.store.checkpointInterval ?? 32);
      for (const r of allRows) {
        replayTables.apply(r);
        mem.appendRow(r, r.seq % cpInterval === 0 ? replayTables.toSnapshot() : null);
      }
      const targetCursor =
        options.seq !== undefined
          ? (allRows.length > 0 ? allRows[allRows.length - 1].at : initialAt)
          : options.at !== undefined
            ? options.at
            : this._now;
      if (targetCursor > mem.getCursor()) {
        mem.advanceIdleCursor(targetCursor);
      }
      forkedStore = mem;
    }

    return new World({
      scope: {
        ...this._scope,
        branch: newBranchId,
        epoch: forkedStore.epoch,
      },
      seed: this.seed,
      store: forkedStore,
    });
  }
}
