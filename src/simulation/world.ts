import type {
  ActionOutcome,
  ActionProposal,
  AffordanceVerb,
  BranchId,
  DecisionDriver,
  EntityId,
  EntityState,
  JournalRead,
  JournalRow,
  PendingWindow,
  PotentialBlueprint,
  PrecisionLevel,
  RoutineWindow,
  ScheduledTask,
  Tick,
  WindowKind,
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
  isNonNegativeInt,
  isValidEntityId,
  location,
  pending,
  rejected,
  Tables,
  validateSupports,
  visible,
} from '../kernel/index.ts';
import {
  canAcceptExternalAction,
  executeDueProcesses,
  getAmbientField,
  getCalendarAt,
  getConsequencePolicy,
  QuantityRegistry,
  TICKS_PER_SEASON,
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

export class World {
  private _now: Tick;
  private _seq: number;
  private _scope: WorldScope;
  readonly seed: string | number;
  readonly tables: Tables;
  readonly store: WorldPersistenceAdapter;
  readonly quantityRegistry: QuantityRegistry;

  private activeWindowsAt: Tick | null = null;
  private activeWindows = new Map<string, ActiveOpenWindowMeta>();

  constructor(options: WorldOptions = {}) {
    this.seed = options.seed ?? 'entelecheia-seed-1';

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
    } else {
      const initAt = options.initialAt ?? 0;
      demand(isNonNegativeInt(initAt), 'invalid-initial-tick');
      this._now = initAt;
      this._seq = 0;
      this.tables = options.tables ? options.tables.clone() : new Tables();
      this.store = new InMemoryCheckpointStore({
        epoch: options.scope?.epoch ?? 1,
        initialAt: initAt,
        initialTables: this.tables.toSnapshot(),
      });
    }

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
    return this._now;
  }

  get seq(): number {
    return this._seq;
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
    this.tables.apply(row);
    this.store.appendRow(row, this.tables.toSnapshot());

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
    const at = options.at ?? this._now;
    const draft = new Draft(this.tables, at, `${domain}:${at}:${this._seq + 1}`);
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
      });
      if (pw) {
        this.activeWindowsAt = this._now;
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
    }
  ): PendingWindow | null {
    let placeId = spec.placeId ?? null;

    if (spec.actorId) {
      const actor = draft.entity(spec.actorId);
      if (!actor || !canAcceptExternalAction(actor)) return null;
      if (!isAutonomousDecisionPrecision(actor.precision)) return null;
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
        return spec.actorId ? visible(draft, spec.actorId, e.id) : true;
      })
      .map((e) => ({
        id: e.id,
        label: e.label,
        kind: e.kind,
        caps: [...e.caps],
        v: copy(e.v),
      }));

    return {
      windowId: spec.windowId,
      at: spec.at,
      kind: spec.kind,
      ...(spec.actorId ? { actorId: spec.actorId } : {}),
      placeId,
      snapshotSeq: this._seq,
      deadlineTicks: spec.deadlineTicks ?? null,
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
    const nextBoundary = (Math.floor(this._now / TICKS_PER_SEASON) + 1) * TICKS_PER_SEASON;
    return nextBoundary > this._now && nextBoundary <= targetAt ? nextBoundary : null;
  }

  stepUntilDecision(targetAt: Tick, options: StepUntilOptions = {}): StepUntilResult {
    demand(
      isNonNegativeInt(targetAt) && targetAt >= this._now,
      `invalid-target-tick:${String(targetAt)}<${this._now}`
    );

    const settledEvents: SettledEventSummary[] = [];

    if (
      !options.fastForwardQuietIntervals &&
      this.activeWindows.size > 0 &&
      this.activeWindowsAt === this._now
    ) {
      return {
        cursor: this._now,
        settledEvents,
        pendingWindows: [...this.activeWindows.values()].map((w) => copy(w.window)),
        reachedTarget: this._now === targetAt,
      };
    }

    const fastForward = Boolean(options.fastForwardQuietIntervals);
    const isOfflineCatchup = Boolean(options.isOfflineCatchup ?? fastForward);

    while (true) {
      const nextDue = this.tables.nextDue();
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
            return {
              cursor: targetAt,
              settledEvents,
              pendingWindows: targetWindows.map((w) => copy(w)),
              reachedTarget: true,
            };
          }
        }

        return {
          cursor: targetAt,
          settledEvents,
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
      const otherDueKeys = dueKeys.filter(
        (k) =>
          !k.startsWith('p:enroute:') &&
          !k.startsWith('p:promise:') &&
          !k.startsWith('p:proc:') &&
          !k.startsWith('p:routine:') &&
          !k.startsWith('p:window:')
      );

      const settleDraft = new Draft(
        this.tables,
        candidateTick,
        `settle:${candidateTick}:${this._seq + 1}`
      );
      const arrivedActors: EntityId[] = [];
      const summaryParts: string[] = [];

      for (const k of enrouteKeys) {
        const task = settleDraft.read<ScheduledTask>(k);
        if (task) {
          const res = settleEnrouteArrival(settleDraft, task);
          if (res) {
            arrivedActors.push(res.actorId);
            summaryParts.push(`arrive:${res.actorId}->${res.toPlaceId}`);
          }
        }
      }

      for (const k of promiseKeys) {
        const task = settleDraft.read<ScheduledTask>(k);
        if (task) {
          const prom = settleDuePromise(settleDraft, task);
          if (prom) summaryParts.push(`promise-due:${prom.id}`);
        }
      }

      if (procKeys.length > 0) {
        const procReports = executeDueProcesses(settleDraft, procKeys, {
          quantityRegistry: this.quantityRegistry,
          isOfflineCatchup,
        });
        if (procReports.length > 0) {
          summaryParts.push(`procs:${procReports.length}`);
        }
      }

      const expReports = evaluateNaturalExpansions(
        settleDraft,
        getAmbientField(settleDraft, candidateTick)
      );
      if (expReports.length > 0) {
        summaryParts.push(`exp:${expReports.map((e) => e.templateId).join(',')}`);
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
        // Even in interactive mode, skip routine windows whose actor is currently enroute/inactive/P0-P1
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
            (typeof actor.v.enrouteTo === 'string' && actor.v.enrouteTo.length > 0);
          if (cannotOpen) {
            const nextRoutineDue = computeNextRoutineDue(settleDraft, routine, candidateTick);
            settleDraft.schedule(rk, nextRoutineDue, task.watch, {
              kind: task.kind,
              subject: task.subject,
              params: task.params,
            });
          }
        }
      }

      const settledSummary = summaryParts.join('; ') || `tick:${candidateTick}`;
      const row = this.commitDraft(settleDraft, 'settle', null, settledSummary);
      if (row) {
        settledEvents.push({
          at: candidateTick,
          seq: row.seq,
          domain: 'settle',
          summary: settledSummary,
        });
      } else if (candidateTick > this._now) {
        this._now = candidateTick;
        this.store.advanceIdleCursor(candidateTick);
      }

      if (!fastForward) {
        const probe = new Draft(this.tables, candidateTick, `probe:win:${candidateTick}`);
        const opened: ActiveOpenWindowMeta[] = [];

        for (const wk of this.tables.dueKeysAt(candidateTick).filter((k) => k.startsWith('p:window:'))) {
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

          const pw = this.buildPendingWindow(probe, {
            windowId,
            at: candidateTick,
            kind,
            actorId,
            placeId,
            deadlineTicks,
          });
          if (pw) {
            opened.push({ window: pw, windowTaskKey: wk });
          } else {
            // Invalid/expired window target: clean up immediately so scheduler never stalls
            this.mutate('cleanup-window', (d) => d.unschedule(wk));
          }
        }

        for (const rk of this.tables.dueKeysAt(candidateTick).filter((k) => k.startsWith('p:routine:'))) {
          const task = probe.read<ScheduledTask>(rk);
          if (!task) continue;
          const routineId =
            typeof task.params?.routineId === 'string' ? task.params.routineId : rk.slice(10);
          const routine = probe.read<RoutineWindow>(`routine:${routineId}`);
          if (!routine) {
            this.mutate('cleanup-routine', (d) => d.unschedule(rk));
            continue;
          }
          const pw = this.buildPendingWindow(probe, {
            windowId: `routine_${routine.id}_${candidateTick}`,
            at: candidateTick,
            kind: 'actor_decision',
            actorId: routine.actorId,
          });
          if (pw) {
            opened.push({ window: pw, routineKey: rk });
          } else {
            this.mutate('advance-routine', (d) => {
              const nextDue = computeNextRoutineDue(d, routine, candidateTick);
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
              windowId: `arrival_${actorId}_${candidateTick}`,
              at: candidateTick,
              kind: 'actor_decision',
              actorId,
            });
            if (pw) opened.push({ window: pw });
          }
        }

        if (opened.length > 0) {
          this.activeWindows.clear();
          this.activeWindowsAt = candidateTick;
          for (const meta of opened) {
            this.activeWindows.set(meta.window.windowId, meta);
          }
          return {
            cursor: candidateTick,
            settledEvents,
            pendingWindows: opened.map((o) => copy(o.window)),
            reachedTarget: candidateTick === targetAt,
          };
        }
      }

      if (candidateTick >= targetAt && this.tables.dueKeysAt(candidateTick).length === 0) {
        return {
          cursor: targetAt,
          settledEvents,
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
    adjudications: AdjudicateWindowResult[];
  }> {
    const allSettled: SettledEventSummary[] = [];
    const adjudications: AdjudicateWindowResult[] = [];

    let safetyGuard = 0;
    while (true) {
      safetyGuard += 1;
      demand(safetyGuard <= 100000, 'advance-loop-limit');

      const step = this.stepUntilDecision(targetAt, options);
      allSettled.push(...step.settledEvents);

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
      adjudications,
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

  fork(newBranchId: BranchId): World {
    demand(isValidEntityId(newBranchId), `invalid-branch-id:${String(newBranchId)}`);
    let forkedStore: InMemoryCheckpointStore;

    if (this.store instanceof InMemoryCheckpointStore) {
      forkedStore = this.store.fork(1);
    } else {
      const { snapshot: genesisSnap } = this.store.loadSnapshotAtSeq(0);
      forkedStore = new InMemoryCheckpointStore({
        epoch: 1,
        initialAt: 0,
        initialTables: genesisSnap,
      });
      const allRows = this.store.listRows(1, this._seq);
      const replayTables = Tables.fromSnapshot(genesisSnap);
      for (const r of allRows) {
        replayTables.apply(r);
        forkedStore.appendRow(r, replayTables.toSnapshot());
      }
      if (this._now > forkedStore.getCursor()) {
        forkedStore.advanceIdleCursor(this._now);
      }
    }

    return new World({
      scope: {
        ...this._scope,
        branch: newBranchId,
        epoch: 1,
      },
      seed: this.seed,
      tables: this.tables.clone(),
      store: forkedStore,
      quantityRegistry: QuantityRegistry.fromTables(this.tables),
    });
  }
}
