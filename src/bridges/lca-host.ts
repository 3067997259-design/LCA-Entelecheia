import type {
  ActionOutcome,
  BookId,
  BranchId,
  DeliveryStage,
  EntityId,
  EntityState,
  HostGrantV2,
  HostOperationName,
  HostRequestV2,
  HostResultV2,
  JournalRead,
  MessageChannel,
  MessageRecord,
  ObservationRecord,
  PromiseRecord,
  Rc1TargetSpec,
  RelationEdge,
  Tick,
  TimeGranularity,
  WorldPersistenceAdapter,
  WorldScope,
} from '../types.ts';
import {
  blocked,
  canonicalize,
  capable,
  checkPlace,
  copy,
  divide,
  Draft,
  equal,
  holderOf,
  isNonNegativeInt,
  isValidEntityId,
  location,
  ok,
  scheduleReactiveInterruptTask,
  Tables,
} from '../kernel/index.ts';
import {
  applyHandoffAction,
  compileToRc1Scene,
  exportVisualSnapshot,
  exportVisualSnapshotV2,
} from './atelier-snapshot.ts';
import { saveDraftMessage } from '../epistemic/index.ts';

export type PomodoroPhase = 'focus' | 'break' | 'idle';
export type NotificationUrgency = 'normal' | 'urgent' | 'approval_required';

export interface SuppressedNotification {
  id: string;
  atWallMs: number;
  atTick: Tick;
  urgency: NotificationUrgency;
  summary: string;
}

export interface WallClockMappingResult {
  targetTick: Tick;
  deltaTicks: number;
  frozen: boolean;
  quietCompanionship: boolean;
  pomodoroPhase: PomodoroPhase;
  utc8Formatted: string;
}

export interface WallClockMapperOptions {
  anchorWallMs: number;
  anchorTick?: Tick;
  msPerTick?: number;
  utcOffsetMinutes?: number;
  lightsOut?: boolean;
  pomodoroPhase?: PomodoroPhase;
}

/**
 * Converts UTC+8 wall-clock timestamps (ms) to discrete book ticks (`Tick`).
 * - Lights-out (`lightsOut: true`): freezes cursor progression and manufactures zero events;
 *   resuming re-anchors cleanly without backfilling offline sleep as rapid ticks.
 * - Pomodoro focus (`pomodoroPhase: 'focus'`): enables quiet companionship mode and suppresses
 *   non-urgent interruptions until transition to `'break'`.
 */
export class WallClockMapper {
  private anchorWallMs: number;
  private anchorTick: Tick;
  readonly msPerTick: number;
  readonly utcOffsetMinutes: number;
  private lightsOut: boolean;
  private pomodoroPhase: PomodoroPhase;
  private suppressedQueue: SuppressedNotification[] = [];

  constructor(options: WallClockMapperOptions) {
    this.anchorWallMs = options.anchorWallMs;
    this.anchorTick = options.anchorTick ?? 0;
    this.msPerTick = Math.max(1, options.msPerTick ?? 60_000);
    this.utcOffsetMinutes = options.utcOffsetMinutes ?? 480; // UTC+8
    this.lightsOut = options.lightsOut ?? false;
    this.pomodoroPhase = options.pomodoroPhase ?? 'idle';
  }

  isLightsOut(): boolean {
    return this.lightsOut;
  }

  getPomodoroPhase(): PomodoroPhase {
    return this.pomodoroPhase;
  }

  getCurrentTick(wallMs?: number): Tick {
    if (this.lightsOut || wallMs === undefined) {
      return this.anchorTick;
    }
    if (wallMs <= this.anchorWallMs) {
      return this.anchorTick;
    }
    const elapsedTicks = Math.floor((wallMs - this.anchorWallMs) / this.msPerTick);
    return this.anchorTick + elapsedTicks;
  }

  formatUtc8(wallMs: number): string {
    const shifted = new Date(wallMs + this.utcOffsetMinutes * 60_000);
    const yyyy = shifted.getUTCFullYear();
    const mm = String(shifted.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(shifted.getUTCDate()).padStart(2, '0');
    const hh = String(shifted.getUTCHours()).padStart(2, '0');
    const mi = String(shifted.getUTCMinutes()).padStart(2, '0');
    let tz = 'UTC';
    if (this.utcOffsetMinutes !== 0) {
      const sign = this.utcOffsetMinutes > 0 ? '+' : '-';
      const absMin = Math.abs(this.utcOffsetMinutes);
      const offH = Math.floor(absMin / 60);
      const offM = absMin % 60;
      tz =
        offM === 0
          ? `UTC${sign}${offH}`
          : `UTC${sign}${offH}:${String(offM).padStart(2, '0')}`;
    }
    return `${yyyy}-${mm}-${dd} ${hh}:${mi} ${tz}`;
  }

  setLightsOut(enabled: boolean, atWallMs: number): Tick {
    if (enabled === this.lightsOut) {
      return this.getCurrentTick(atWallMs);
    }
    if (enabled) {
      // Settle tick up to the exact moment lights went out, then freeze
      const settled = this.getCurrentTick(atWallMs);
      this.anchorTick = settled;
      this.anchorWallMs = atWallMs;
      this.lightsOut = true;
      return settled;
    }
    // Wake from lights-out: re-anchor wall clock at frozen tick without backfilling sleep duration
    this.anchorWallMs = atWallMs;
    this.lightsOut = false;
    return this.anchorTick;
  }

  setPomodoroPhase(
    phase: PomodoroPhase,
    _atWallMs?: number
  ): { phase: PomodoroPhase; releasedNotifications: SuppressedNotification[] } {
    this.pomodoroPhase = phase;
    if (phase === 'break' || phase === 'idle') {
      const released = this.suppressedQueue.splice(0, this.suppressedQueue.length);
      return { phase, releasedNotifications: released };
    }
    return { phase, releasedNotifications: [] };
  }

  evaluateNotification(
    notification: SuppressedNotification
  ): { deliverNow: boolean; reason: 'urgent' | 'approval_required' | 'quiet_focus_queued' | 'lights_out_paused' | 'normal' } {
    if (notification.urgency === 'urgent') {
      return { deliverNow: true, reason: 'urgent' };
    }
    if (notification.urgency === 'approval_required') {
      return { deliverNow: true, reason: 'approval_required' };
    }
    if (this.lightsOut) {
      return { deliverNow: false, reason: 'lights_out_paused' };
    }
    if (this.pomodoroPhase === 'focus') {
      this.suppressedQueue.push(copy(notification));
      return { deliverNow: false, reason: 'quiet_focus_queued' };
    }
    return { deliverNow: true, reason: 'normal' };
  }

  getSuppressedCount(): number {
    return this.suppressedQueue.length;
  }

  mapWallClock(wallMs: number, currentCursor?: Tick): WallClockMappingResult {
    const baseCursor = currentCursor ?? this.anchorTick;
    if (baseCursor > this.anchorTick) {
      this.anchorTick = baseCursor;
      if (wallMs > this.anchorWallMs) {
        this.anchorWallMs = wallMs;
      }
    }

    if (this.lightsOut) {
      return {
        targetTick: this.anchorTick,
        deltaTicks: 0,
        frozen: true,
        quietCompanionship: false,
        pomodoroPhase: this.pomodoroPhase,
        utc8Formatted: this.formatUtc8(wallMs),
      };
    }

    const rawTarget = this.getCurrentTick(wallMs);
    const targetTick = Math.max(baseCursor, rawTarget);
    const deltaTicks = Math.max(0, targetTick - baseCursor);
    return {
      targetTick,
      deltaTicks,
      frozen: false,
      quietCompanionship: this.pomodoroPhase === 'focus',
      pomodoroPhase: this.pomodoroPhase,
      utc8Formatted: this.formatUtc8(wallMs),
    };
  }

  syncCursor(settledTick: Tick, atWallMs: number): void {
    this.anchorTick = settledTick;
    this.anchorWallMs = atWallMs;
  }
}

export interface HostRegisteredSource {
  ref: string;
  revision: number;
  from: EntityId;
  to: EntityId;
  channel: MessageChannel;
  topic: string;
  body?: string;
  boundDelivery?: string | null;
}

export interface HostRegisteredItem {
  ref: EntityId;
  revision: number;
  owner: EntityId;
  reply?: 'lend' | 'refuse';
  licensedTo?: EntityId | null;
}

export interface HostRegisteredWindow {
  ref: string;
  actor: EntityId;
  from: Tick;
  until: Tick;
  objects?: EntityId[];
  allowedActions?: string[];
  consumed?: boolean;
  consumedBy?: string | null;
}

export interface HostEngineDriver {
  nextBoundary?: (tables: Tables, from: Tick) => Tick | null;
  advance?: (context: {
    tables: Tables;
    store: WorldPersistenceAdapter;
    from: Tick;
    to: Tick;
    quietMode: boolean;
  }) => { settled: Tick; nextBoundary: Tick | null };
  attempt?: (context: {
    draft: Draft;
    grant: HostGrantV2;
    at: Tick;
    action: string;
    object?: EntityId;
    owner?: EntityId;
    args?: Record<string, unknown>;
  }) => ActionOutcome<{
    object?: EntityId | null;
    licensedTo?: EntityId | null;
    revision: number;
    outcome?: Record<string, unknown>;
  }>;
}

interface IdempotencyLedgerRecord {
  id: string;
  book: BookId;
  branch: BranchId;
  op: HostOperationName;
  normalizedPayload: unknown;
  result: HostResultV2;
  deliveryId?: string | null;
  sourceRef?: string | null;
}

const KNOWN_OPS = new Set<HostOperationName>([
  'advance',
  'input',
  'context',
  'attempt',
  'delivery',
  'page',
]);

const REQ_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,127}$/;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function stripEpochFromPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const cloned = copy(payload);
  if (isPlainObject(cloned.scope)) {
    const scopeCopy = { ...cloned.scope };
    delete scopeCopy.epoch;
    cloned.scope = scopeCopy;
  }
  return cloned;
}

function canTransitionDeliveryStage(from: DeliveryStage, to: DeliveryStage): boolean {
  if (from === to && to !== 'draft') return true;
  if (from === 'withdrawn') return false;
  if (to === 'withdrawn') return true;
  if (from === 'accepted') return to === 'sent' || to === 'unknown';
  if (from === 'sent') return to === 'delivered' || to === 'unknown';
  if (from === 'unknown') return to === 'sent' || to === 'delivered';
  if (from === 'delivered') return to === 'read';
  return false;
}

export interface LcaHostBridgeOptions {
  scope: WorldScope;
  tables: Tables;
  store: WorldPersistenceAdapter;
  clockMapper?: WallClockMapper;
  driver?: HostEngineDriver;
  indexed?: boolean;
  externalExportAllowed?: boolean;
  nextBoundary?: Tick | null;
  addressVersion?: number;
}

/**
 * Canonical L6 Host Bridge implementing `Entelecheia Host Contract v2.0.0`.
 */
export class LcaHostBridge {
  private scope: WorldScope;
  readonly tables: Tables;
  private store: WorldPersistenceAdapter;
  readonly clockMapper?: WallClockMapper;
  private driver?: HostEngineDriver;
  private indexed: boolean;
  private externalExportAllowed: boolean;

  constructor(options: LcaHostBridgeOptions) {
    this.scope = copy({
      ...options.scope,
      epoch: options.store.epoch ?? options.scope.epoch,
    });
    this.tables = options.tables;
    this.store = options.store;
    this.clockMapper = options.clockMapper;
    this.driver = options.driver;
    this.indexed = options.indexed ?? true;
    this.externalExportAllowed = options.externalExportAllowed ?? false;

    if (options.nextBoundary !== undefined && this.tables.getRecord('meta:nextBoundary') === null) {
      this.tables.records.set('meta:nextBoundary', options.nextBoundary);
    }
    if (options.addressVersion !== undefined && this.tables.getRecord('meta:addressVersion') === null) {
      this.tables.records.set('meta:addressVersion', options.addressVersion);
    }
  }

  getScope(): WorldScope {
    return copy(this.scope);
  }

  getCursor(): Tick {
    return this.store.getCursor();
  }

  setIndexed(indexed: boolean): void {
    this.indexed = indexed;
  }

  setExternalExportAllowed(allowed: boolean): void {
    this.externalExportAllowed = allowed;
  }

  /**
   * Simulates or binds post-crash recovery onto a new persistence store / incremented epoch.
   * Re-fences the bridge so stale-epoch grants are rejected while business-identical replays
   * carrying the new epoch return their idempotent receipts.
   */
  rebindEpoch(newStore: WorldPersistenceAdapter, newTables?: Tables): WorldScope {
    this.store = newStore;
    if (newTables) {
      this.tables.records = newTables.records;
      this.tables.versions = newTables.versions;
      this.tables.ranges = newTables.ranges;
      this.tables.watches = newTables.watches;
      this.tables.due = newTables.due;
    }
    this.scope = {
      ...this.scope,
      epoch: newStore.epoch,
    };
    return this.getScope();
  }

  registerSource(source: HostRegisteredSource): void {
    const draft = new Draft(
      this.tables,
      this.store.getCursor(),
      `reg-source:${source.ref}:${this.store.getLatestSeq() + 1}`
    );
    draft.write(`source:${source.ref}`, {
      ...copy(source),
      boundDelivery: source.boundDelivery ?? null,
    });
    this.commitDraft(draft, 'host-register', 'host', `register-source:${source.ref}`);
  }

  registerItem(item: HostRegisteredItem): void {
    const draft = new Draft(
      this.tables,
      this.store.getCursor(),
      `reg-item:${item.ref}:${this.store.getLatestSeq() + 1}`
    );
    draft.write(`item:${item.ref}`, {
      ref: item.ref,
      revision: item.revision,
      owner: item.owner,
      reply: item.reply ?? 'lend',
      licensedTo: item.licensedTo ?? null,
    });
    this.commitDraft(draft, 'host-register', 'host', `register-item:${item.ref}`);
  }

  registerWindow(win: HostRegisteredWindow): void {
    const draft = new Draft(
      this.tables,
      this.store.getCursor(),
      `reg-window:${win.ref}:${this.store.getLatestSeq() + 1}`
    );
    draft.write(`window:${win.ref}`, {
      ...copy(win),
      consumed: win.consumed ?? false,
      consumedBy: win.consumedBy ?? null,
    });
    this.commitDraft(draft, 'host-register', 'host', `register-window:${win.ref}`);
  }

  private reject(id: string, op: HostOperationName | null, code: string): HostResultV2 {
    return {
      version: '2.0.0',
      id,
      op,
      status: 'rejected',
      code,
      cursor: this.store.getCursor(),
      data: null,
    };
  }

  private commitDraft(
    draft: Draft,
    domain: string,
    actor: string | null,
    summary: string,
    idem?: IdempotencyLedgerRecord
  ): void {
    if (idem) {
      draft.write(this.idemKey(idem.id), idem);
    }
    if (!draft.hasChanges()) {
      return;
    }
    draft.invalidate();
    const seq = this.store.getLatestSeq() + 1;
    const row = draft.toJournalRow(seq, domain, actor, summary);
    const cpInterval = this.store.checkpointInterval ?? 200;
    let checkpointSnap;
    if (seq % cpInterval === 0) {
      const snapTables = this.tables.clone();
      snapTables.apply(row);
      checkpointSnap = snapTables.toSnapshot();
    }
    this.store.appendRow(row, checkpointSnap);
    this.tables.apply(row);
  }

  private idemKey(reqId: string): string {
    return `host:idem:${this.scope.world}:${this.scope.branch}:${reqId}`;
  }

  private validateScopeMatch(candidate: unknown): boolean {
    if (!isPlainObject(candidate)) return false;
    return (
      candidate.world === this.scope.world &&
      candidate.branch === this.scope.branch &&
      candidate.epoch === this.scope.epoch &&
      candidate.rulesVersion === this.scope.rulesVersion &&
      candidate.policyVersion === this.scope.policyVersion
    );
  }

  private checkMaterialPermit(grant: HostGrantV2, refs: string[]): boolean {
    if (grant.materials === undefined) return true;
    const allowed = new Set(grant.materials);
    return refs.every((r) => allowed.has(r));
  }

  private resolveNextBoundary(fromTick: Tick): Tick | null {
    if (this.driver?.nextBoundary) {
      const dNext = this.driver.nextBoundary(this.tables, fromTick);
      if (dNext !== null) return dNext;
    }
    const dueNext = this.tables.nextDue();
    const metaNext = this.tables.getRecord<Tick | null>('meta:nextBoundary');
    const candidates = [dueNext, metaNext].filter(
      (v): v is Tick => typeof v === 'number' && v > fromTick
    );
    if (candidates.length === 0) return null;
    return Math.min(...candidates);
  }

  private reconstructHistoricalTables(at: Tick): Tables {
    if (at >= this.store.getCursor()) {
      return this.tables;
    }
    const { snapshot, tailRows } = this.store.loadSnapshotAt(at);
    const reconstructed = Tables.fromSnapshot(snapshot);
    for (const row of tailRows) {
      reconstructed.apply(row);
    }
    return reconstructed;
  }

  execute(grant: HostGrantV2, rawRequest: unknown): HostResultV2 {
    if (!isPlainObject(rawRequest)) {
      return this.reject('', null, 'shape');
    }

    const rawId = typeof rawRequest.id === 'string' ? rawRequest.id : '';
    const rawOp = rawRequest.op;
    if (typeof rawOp !== 'string' || !KNOWN_OPS.has(rawOp as HostOperationName)) {
      // Unknown op: fixed `{ op: null, status: 'rejected', code: 'shape', data: null }`, never echo unknown op.
      return this.reject(rawId, null, 'shape');
    }
    const op = rawOp as HostOperationName;

    if (rawRequest.version !== '2.0.0') {
      return this.reject(rawId, op, 'version');
    }

    if (
      !REQ_ID_PATTERN.test(rawId) ||
      !isNonNegativeInt(rawRequest.at) ||
      !isPlainObject(rawRequest.payload)
    ) {
      return this.reject(rawId, op, 'shape');
    }

    const req = rawRequest as unknown as HostRequestV2;
    const payload = req.payload;

    // 1. Verify trusted HostGrantV2 scope & optional payload.scope
    if (!grant || !isPlainObject(grant.scope) || !this.validateScopeMatch(grant.scope)) {
      return this.reject(req.id, op, 'scope');
    }
    if (payload.scope !== undefined && !this.validateScopeMatch(payload.scope)) {
      return this.reject(req.id, op, 'scope');
    }

    // 2. Verify operation-level grant bindings BEFORE idempotency lookup or state reads ("先复核权限")
    const bindingError = this.verifyOperationGrantBinding(grant, op, payload);
    if (bindingError !== null) {
      return this.reject(req.id, op, bindingError);
    }

    // 3. Read operations (`context`, `page`) have zero side effects
    if (op === 'context') {
      return this.handleContext(grant, req);
    }
    if (op === 'page') {
      return this.handlePage(grant, req);
    }

    // 4. Write operations (`advance`, `input`, `attempt`, `delivery`): check Idempotency Ledger
    const normalizedInput = canonicalize({
      op,
      at: req.at,
      actor: grant.actor,
      channel: grant.channel,
      audience: grant.audience,
      purpose: grant.purpose,
      payload: stripEpochFromPayload(payload),
    });

    const priorIdem = this.tables.getRecord<IdempotencyLedgerRecord>(this.idemKey(req.id));
    if (priorIdem !== null) {
      if (priorIdem.op !== op || !equal(priorIdem.normalizedPayload, normalizedInput)) {
        return this.reject(req.id, op, 'id-conflict');
      }
      // Special post-withdrawal & current-stage rules for `input` / `delivery`
      if (priorIdem.sourceRef && this.tables.isRetiredAt(`source:${priorIdem.sourceRef}`, this.store.getCursor())) {
        return this.reject(req.id, op, 'source');
      }
      if (priorIdem.deliveryId) {
        const liveMsg = this.tables.getRecord<MessageRecord>(`m:${priorIdem.deliveryId}`);
        if (liveMsg) {
          if (liveMsg.stage === 'withdrawn' && op === 'input') {
            return this.reject(req.id, op, 'source');
          }
          return {
            ...copy(priorIdem.result),
            cursor: this.store.getCursor(),
            data: {
              delivery: priorIdem.deliveryId,
              stage: liveMsg.stage,
            },
          };
        }
      }
      return {
        ...copy(priorIdem.result),
        cursor: this.store.getCursor(),
      };
    }

    // 5. Time-window verification for fresh writes (`at === now` and `until >= now`)
    const now = this.store.getCursor();
    if (req.at > now) {
      return this.reject(req.id, op, 'future');
    }
    if (req.at < now) {
      return this.reject(req.id, op, 'clock');
    }
    const until =
      typeof payload.until === 'number'
        ? payload.until
        : (typeof grant.until === 'number' ? grant.until : req.at);
    if (!isNonNegativeInt(until)) {
      return this.reject(req.id, op, 'shape');
    }
    if (until < now) {
      return this.reject(req.id, op, 'expired');
    }

    if (op === 'advance') {
      return this.handleAdvance(grant, req, until, normalizedInput);
    }
    if (op === 'input') {
      return this.handleInput(grant, req, normalizedInput);
    }
    if (op === 'attempt') {
      return this.handleAttempt(grant, req, normalizedInput);
    }
    return this.handleDelivery(grant, req, normalizedInput);
  }

  private verifyOperationGrantBinding(
    grant: HostGrantV2,
    op: HostOperationName,
    payload: Record<string, unknown>
  ): string | null {
    if (!Array.isArray(grant.audience)) return 'binding';

    if (op === 'advance') {
      if (
        grant.actor !== 'clock' ||
        grant.channel !== 'clock' ||
        grant.purpose !== 'settle' ||
        grant.audience.length !== 0
      ) {
        return 'binding';
      }
      return null;
    }

    if (op === 'input') {
      if (
        grant.purpose !== 'say' ||
        (grant.channel !== 'dm' && grant.channel !== 'say') ||
        grant.actor === 'clock' ||
        grant.actor === 'host' ||
        !isValidEntityId(grant.actor)
      ) {
        return 'binding';
      }
      const recipient = payload.recipient;
      if (!isValidEntityId(recipient)) return 'shape';
      if (grant.channel === 'dm') {
        if (grant.audience.length !== 1 || grant.audience[0] !== recipient) {
          return 'binding';
        }
      } else {
        const expectedRecipients = Array.isArray(payload.recipients)
          ? (payload.recipients as string[])
          : [recipient];
        if (!equal([...grant.audience].sort(), [...expectedRecipients].sort())) {
          return 'binding';
        }
      }
      const source = payload.source;
      if (!isValidEntityId(source)) return 'shape';
      if (!this.checkMaterialPermit(grant, [source])) return 'permit';
      return null;
    }

    if (op === 'context') {
      const subject = payload.subject;
      if (!isValidEntityId(subject) || !Array.isArray(payload.materials)) {
        return 'shape';
      }
      const mats = payload.materials as unknown[];
      if (!mats.every((m) => isValidEntityId(m))) {
        return 'shape';
      }
      if (
        grant.channel !== 'self' ||
        grant.purpose !== 'decide' ||
        grant.audience.length !== 0 ||
        grant.actor !== subject
      ) {
        return 'binding';
      }
      if (!this.checkMaterialPermit(grant, mats as string[])) {
        return 'permit';
      }
      return null;
    }

    if (op === 'attempt') {
      if (
        grant.channel !== 'local' ||
        grant.purpose !== 'act' ||
        grant.actor === 'clock' ||
        grant.actor === 'host' ||
        !isValidEntityId(grant.actor)
      ) {
        return 'binding';
      }
      if (!isValidEntityId(payload.window) || typeof payload.action !== 'string' || payload.action.length === 0) {
        return 'shape';
      }
      if (payload.owner !== undefined) {
        if (!isValidEntityId(payload.owner)) return 'shape';
        if (grant.audience.length !== 1 || grant.audience[0] !== payload.owner) {
          return 'binding';
        }
      } else if (grant.audience.length > 1) {
        return 'binding';
      }
      if (payload.object !== undefined) {
        if (!isValidEntityId(payload.object)) return 'shape';
        if (!this.checkMaterialPermit(grant, [payload.object])) {
          return 'permit';
        }
      }
      return null;
    }

    if (op === 'delivery') {
      const recipient = payload.recipient;
      const deliveryId = payload.delivery;
      if (!isValidEntityId(recipient) || !isValidEntityId(deliveryId)) {
        return 'shape';
      }
      if (
        grant.actor !== 'host' ||
        grant.purpose !== 'verify' ||
        (grant.channel !== 'dm' && grant.channel !== 'say') ||
        grant.audience.length !== 1 ||
        grant.audience[0] !== recipient
      ) {
        return 'binding';
      }
      return null;
    }

    if (op === 'page') {
      if (grant.channel !== 'page' || grant.purpose !== 'display') {
        return 'binding';
      }
      if (grant.display !== true) {
        return 'permit';
      }
      const permit = payload.permit;
      if (permit !== 'local' && permit !== 'external') {
        return 'shape';
      }
      if (permit === 'external' && !this.externalExportAllowed) {
        return 'permit';
      }
      const format = (payload.format as string | undefined) ?? 'slice';
      const viewMode = (payload.viewMode as string | undefined) ?? 'first_person';
      if (format === 'slice' || viewMode === 'first_person') {
        if (!isValidEntityId(payload.observer)) return 'shape';
        if (
          grant.actor !== payload.observer ||
          grant.audience.length !== 1 ||
          grant.audience[0] !== payload.observer
        ) {
          return 'binding';
        }
      } else if (grant.actor !== 'host' && grant.actor !== payload.observer) {
        return 'binding';
      }
      if (payload.materials !== undefined) {
        if (!Array.isArray(payload.materials) || !payload.materials.every((m) => isValidEntityId(m))) {
          return 'shape';
        }
        if (!this.checkMaterialPermit(grant, payload.materials as string[])) {
          return 'permit';
        }
      }
      return null;
    }

    return 'shape';
  }

  private handleAdvance(
    grant: HostGrantV2,
    req: HostRequestV2,
    until: Tick,
    normalizedPayload: unknown
  ): HostResultV2 {
    const payload = req.payload;
    const cursor = this.store.getCursor();

    if (payload.continuity !== 'trusted' || grant.trustedClock === false) {
      return this.reject(req.id, 'advance', 'clock');
    }

    if (typeof payload.pomodoroPhase === 'string' && this.clockMapper) {
      const phase = payload.pomodoroPhase as PomodoroPhase;
      if (phase === 'focus' || phase === 'break' || phase === 'idle') {
        this.clockMapper.setPomodoroPhase(phase, typeof payload.wallClockMs === 'number' ? payload.wallClockMs : undefined);
      }
    }

    if (typeof payload.lightsOut === 'boolean' && this.clockMapper && typeof payload.wallClockMs === 'number') {
      this.clockMapper.setLightsOut(payload.lightsOut, payload.wallClockMs);
    }

    const expectedCursor =
      typeof payload.expectedCursor === 'number'
        ? payload.expectedCursor
        : (isPlainObject(payload.expected) && typeof payload.expected.cursor === 'number'
            ? payload.expected.cursor
            : cursor);

    if (expectedCursor !== cursor) {
      return this.reject(req.id, 'advance', 'precondition');
    }

    const from = typeof payload.from === 'number' ? payload.from : cursor;
    if (from !== cursor) {
      return this.reject(req.id, 'advance', 'precondition');
    }

    let mappedUtc8: string | undefined;
    let quietMode = this.clockMapper?.getPomodoroPhase() === 'focus';
    if (payload.pomodoroPhase === 'focus') quietMode = true;

    const explicitLightsOut =
      payload.lightsOut === true || (this.clockMapper?.isLightsOut() ?? false);
    const explicitPaused = payload.paused === true || grant.paused === true;

    // Wall-clock driven lights-out freeze: cursor stays frozen at `cursor` with 0 manufactured events
    if (typeof payload.wallClockMs === 'number' && this.clockMapper) {
      const mapped = this.clockMapper.mapWallClock(payload.wallClockMs, cursor);
      mappedUtc8 = mapped.utc8Formatted;
      quietMode = mapped.quietCompanionship;
      if (mapped.frozen || explicitPaused) {
        const nextBoundary = this.resolveNextBoundary(cursor);
        const res: HostResultV2 = {
          version: '2.0.0',
          id: req.id,
          op: 'advance',
          status: 'ok',
          code: 'frozen',
          cursor,
          data: {
            settled: cursor,
            next: nextBoundary,
            remaining: null,
            paused: true,
            quietMode: false,
            suppressedInterrupts: this.clockMapper.getSuppressedCount(),
            utc8Time: mappedUtc8,
          },
        };
        const draft = new Draft(this.tables, cursor, req.id);
        this.commitDraft(draft, 'clock', 'clock', 'lights-out-freeze', {
          id: req.id,
          book: this.scope.world,
          branch: this.scope.branch,
          op: 'advance',
          normalizedPayload,
          result: res,
        });
        return res;
      }
    }

    const to =
      typeof payload.to === 'number'
        ? payload.to
        : (typeof payload.wallClockMs === 'number' && this.clockMapper
            ? Math.min(until, this.clockMapper.mapWallClock(payload.wallClockMs, cursor).targetTick)
            : cursor);

    if (!isNonNegativeInt(to) || to < from || to > until) {
      return this.reject(req.id, 'advance', 'clock');
    }

    // Explicit `paused: true` while trying to advance `to > from` is rejected (`clock`) per v1/v2 contract
    if ((explicitPaused || explicitLightsOut) && to > from) {
      return this.reject(req.id, 'advance', 'clock');
    }

    const nextBoundary = this.resolveNextBoundary(from);
    let settled = to;
    let remaining: { from: Tick; to: Tick } | null = null;
    let reportedNext: Tick | null = nextBoundary;

    if (nextBoundary !== null && nextBoundary < to) {
      settled = nextBoundary;
      remaining = { from: nextBoundary, to };
      reportedNext = nextBoundary;
    }

    if (this.driver?.advance && settled > from) {
      const driven = this.driver.advance({
        tables: this.tables,
        store: this.store,
        from,
        to: settled,
        quietMode,
      });
      settled = driven.settled;
      reportedNext = driven.nextBoundary;
      if (settled < to) {
        remaining = { from: settled, to };
      }
    } else if (settled > this.store.getCursor()) {
      this.store.advanceIdleCursor(settled);
    }

    if (typeof payload.wallClockMs === 'number' && this.clockMapper) {
      this.clockMapper.syncCursor(settled, payload.wallClockMs);
    }

    const data: Record<string, unknown> = {
      settled,
      next: reportedNext,
      remaining,
      ...(quietMode ? { quietMode: true } : {}),
      ...(this.clockMapper ? { suppressedInterrupts: this.clockMapper.getSuppressedCount() } : {}),
      ...(mappedUtc8 ? { utc8Time: mappedUtc8 } : {}),
    };

    const result: HostResultV2 = {
      version: '2.0.0',
      id: req.id,
      op: 'advance',
      status: 'ok',
      code: 'settled',
      cursor: this.store.getCursor(),
      data,
    };

    const draft = new Draft(this.tables, settled, req.id);
    this.commitDraft(draft, 'clock', 'clock', `advance:${from}->${settled}`, {
      id: req.id,
      book: this.scope.world,
      branch: this.scope.branch,
      op: 'advance',
      normalizedPayload,
      result,
    });

    return {
      ...result,
      cursor: this.store.getCursor(),
    };
  }

  private handleInput(
    grant: HostGrantV2,
    req: HostRequestV2,
    normalizedPayload: unknown
  ): HostResultV2 {
    const payload = req.payload;
    const inputType = payload.type;
    if (inputType !== 'statement' && inputType !== 'draft') {
      return this.reject(req.id, 'input', 'shape');
    }
    const recipient = payload.recipient as EntityId;
    const sourceRef = payload.source as string;
    const deliveryId = typeof payload.delivery === 'string' ? payload.delivery : null;

    if (inputType === 'statement' && (!deliveryId || !isValidEntityId(deliveryId))) {
      return this.reject(req.id, 'input', 'shape');
    }

    const currentAddressVer = this.tables.getRecord<number>('meta:addressVersion') ?? 1;
    const expectedObj = isPlainObject(payload.expected) ? payload.expected : null;
    if (
      expectedObj &&
      typeof expectedObj.address === 'number' &&
      expectedObj.address !== currentAddressVer
    ) {
      return this.reject(req.id, 'input', 'binding');
    }

    if (this.tables.isRetiredAt(`source:${sourceRef}`, req.at)) {
      return this.reject(req.id, 'input', 'source');
    }

    const registeredSource = this.tables.getRecord<HostRegisteredSource>(`source:${sourceRef}`);
    if (registeredSource) {
      if (
        registeredSource.from !== grant.actor ||
        registeredSource.to !== recipient ||
        registeredSource.channel !== grant.channel
      ) {
        return this.reject(req.id, 'input', 'binding');
      }
      if (
        expectedObj &&
        typeof expectedObj.source === 'number' &&
        registeredSource.revision !== expectedObj.source
      ) {
        return this.reject(req.id, 'input', 'source');
      }
      if (inputType === 'statement' && registeredSource.boundDelivery) {
        return this.reject(req.id, 'input', 'duplicate-source');
      }
    } else if (typeof payload.body !== 'string') {
      // Source not registered and no authorized inline body supplied
      return this.reject(req.id, 'input', 'source');
    }

    const draft = new Draft(this.tables, req.at, req.id);

    if (inputType === 'draft') {
      // Unified draft storage via L3 `saveDraftMessage`: never enters delivery queue (`m:*`)
      saveDraftMessage(draft, {
        id: `draft-${req.id}`,
        book: this.scope.world,
        branch: this.scope.branch,
        channel: grant.channel as MessageChannel,
        from: String(grant.actor),
        to: recipient,
        body: typeof payload.body === 'string' ? payload.body : (registeredSource?.body ?? ''),
        citedRefs: [sourceRef],
        addressVersion: currentAddressVer,
      });
      const result: HostResultV2 = {
        version: '2.0.0',
        id: req.id,
        op: 'input',
        status: 'ok',
        code: 'draft',
        cursor: this.store.getCursor(),
        data: {
          delivery: null,
          stage: 'draft',
        },
      };
      this.commitDraft(draft, 'input', String(grant.actor), `draft:${sourceRef}`, {
        id: req.id,
        book: this.scope.world,
        branch: this.scope.branch,
        op: 'input',
        normalizedPayload,
        result,
        sourceRef,
      });
      return result;
    }

    // `statement`
    if (this.tables.getRecord(`m:${deliveryId!}`) !== null) {
      return this.reject(req.id, 'input', 'id-conflict');
    }

    const revision = registeredSource?.revision ?? 1;
    const topic =
      registeredSource?.topic ??
      (typeof payload.topic === 'string' ? payload.topic : 'statement');
    const bodyText =
      typeof payload.body === 'string'
        ? payload.body
        : (registeredSource?.body ?? topic);
    const citedRefs = Array.isArray(payload.citedRefs)
      ? (payload.citedRefs as string[])
      : [sourceRef];

    const msgRecord: MessageRecord = {
      id: deliveryId!,
      book: this.scope.world,
      branch: this.scope.branch,
      channel: grant.channel as MessageChannel,
      from: String(grant.actor),
      to: recipient,
      body: bodyText,
      citedRefs,
      createdAt: req.at,
      updatedAt: req.at,
      stage: 'accepted',
      deliveredAt: null,
      readAt: null,
      withdrawnAt: null,
      revision,
      addressVersion: currentAddressVer,
      sourceId: sourceRef,
    };

    draft.write(`m:${deliveryId!}`, msgRecord);
    if (registeredSource) {
      draft.write(`source:${sourceRef}`, {
        ...registeredSource,
        boundDelivery: deliveryId!,
      });
    } else {
      draft.write(`source:${sourceRef}`, {
        ref: sourceRef,
        revision,
        from: String(grant.actor),
        to: recipient,
        channel: grant.channel as MessageChannel,
        topic,
        body: bodyText,
        boundDelivery: deliveryId!,
      } satisfies HostRegisteredSource);
    }

    const result: HostResultV2 = {
      version: '2.0.0',
      id: req.id,
      op: 'input',
      status: 'ok',
      code: 'accepted',
      cursor: this.store.getCursor(),
      data: {
        delivery: deliveryId!,
        stage: 'accepted',
      },
    };

    this.commitDraft(draft, 'input', String(grant.actor), `input:${deliveryId!}`, {
      id: req.id,
      book: this.scope.world,
      branch: this.scope.branch,
      op: 'input',
      normalizedPayload,
      result,
      deliveryId: deliveryId!,
      sourceRef,
    });

    return result;
  }

  private handleDelivery(
    _grant: HostGrantV2,
    req: HostRequestV2,
    normalizedPayload: unknown
  ): HostResultV2 {
    const payload = req.payload;
    const deliveryId = payload.delivery as string;
    const recipient = payload.recipient as EntityId;
    const stage = payload.stage as DeliveryStage;
    const evidenceAt = payload.evidenceAt;

    if (
      !['sent', 'unknown', 'delivered', 'read', 'withdrawn'].includes(stage) ||
      !isNonNegativeInt(evidenceAt)
    ) {
      return this.reject(req.id, 'delivery', 'shape');
    }

    const msg = this.tables.getRecord<MessageRecord>(`m:${deliveryId}`);
    if (!msg) {
      return this.reject(req.id, 'delivery', 'source');
    }
    if (msg.to !== recipient) {
      return this.reject(req.id, 'delivery', 'binding');
    }

    const expectedObj = isPlainObject(payload.expected) ? payload.expected : null;
    if (expectedObj) {
      if (typeof expectedObj.address === 'number' && expectedObj.address !== msg.addressVersion) {
        return this.reject(req.id, 'delivery', 'binding');
      }
      if (typeof expectedObj.source === 'number' && expectedObj.source !== msg.revision) {
        return this.reject(req.id, 'delivery', 'source');
      }
    }

    if (evidenceAt < msg.updatedAt || evidenceAt > req.at) {
      return this.reject(req.id, 'delivery', 'clock');
    }

    if (!canTransitionDeliveryStage(msg.stage, stage)) {
      return this.reject(req.id, 'delivery', 'stage');
    }

    const draft = new Draft(this.tables, req.at, req.id);
    const sameStage = msg.stage === stage;

    if (!sameStage) {
      const updatedMsg: MessageRecord = {
        ...msg,
        stage,
        updatedAt: evidenceAt,
        ...(stage === 'delivered' ? { deliveredAt: evidenceAt } : {}),
        ...(stage === 'read' ? { readAt: evidenceAt } : {}),
        ...(stage === 'withdrawn' ? { withdrawnAt: evidenceAt } : {}),
      };
      draft.write(`m:${deliveryId}`, updatedMsg);

      const sourceRef = msg.sourceId ?? deliveryId;
      const srcRecord = this.tables.getRecord<HostRegisteredSource>(`source:${sourceRef}`);
      const topic = srcRecord?.topic ?? msg.body;

      if (stage === 'read') {
        // Only `read` creates `heard` observation; never `seen`.
        draft.notice({
          id: `heard:${recipient}:${deliveryId}:${sourceRef}`,
          who: recipient,
          at: evidenceAt,
          mode: 'heard',
          topic,
          subject: msg.from,
          ref: sourceRef,
          rootSourceId: sourceRef,
          viaActor: msg.from,
          precision: 'minute',
          detail: { phase: 'read', delivery: deliveryId },
        });
      } else if (stage === 'withdrawn') {
        draft.retireRecord(`source:${sourceRef}`, `withdrawn:${deliveryId}`);
        draft.retireRecord(`o:heard:${recipient}:${deliveryId}:${sourceRef}`, `withdrawn:${deliveryId}`);
      }

      if (stage === 'delivered' || stage === 'read') {
        scheduleReactiveInterruptTask(
          draft,
          recipient,
          req.at + 1,
          {
            source: 'message',
            ref: `m:${deliveryId}`,
            topic: `message_${stage}`,
            salience: 2,
            fromActorId: msg.from,
          },
          {
            dedupeKey: `message:${deliveryId}`,
            windowId: `interrupt_msg_${recipient}_${deliveryId}`,
          }
        );
      }
    }

    const status = stage === 'unknown' ? 'pending' : 'ok';
    const code = stage === 'unknown' ? 'unconfirmed' : 'recorded';

    const result: HostResultV2 = {
      version: '2.0.0',
      id: req.id,
      op: 'delivery',
      status,
      code,
      cursor: this.store.getCursor(),
      data: {
        delivery: deliveryId,
        stage,
      },
    };

    this.commitDraft(draft, 'delivery', 'host', `delivery:${deliveryId}:${stage}`, {
      id: req.id,
      book: this.scope.world,
      branch: this.scope.branch,
      op: 'delivery',
      normalizedPayload,
      result,
      deliveryId,
    });

    return result;
  }

  private handleContext(_grant: HostGrantV2, req: HostRequestV2): HostResultV2 {
    if (!this.indexed) {
      return {
        version: '2.0.0',
        id: req.id,
        op: 'context',
        status: 'unavailable',
        code: 'index',
        cursor: this.store.getCursor(),
        data: null,
      };
    }

    if (req.at > this.store.getCursor()) {
      return this.reject(req.id, 'context', 'future');
    }

    const subject = req.payload.subject as EntityId;
    const materials = req.payload.materials as string[];
    const materialSet = new Set(materials);

    const tablesAt = this.reconstructHistoricalTables(req.at);

    const rawObs = tablesAt.listGroup<ObservationRecord>(`eyes:${subject}`);
    const observations = rawObs
      .filter((o) => {
        if (o.at > req.at) return false;
        if (o.retiredAt !== null && o.retiredAt !== undefined && o.retiredAt <= req.at) {
          return false;
        }
        if (tablesAt.isRetiredAt(`o:${o.id}`, req.at)) return false;
        if (tablesAt.isRetiredAt(`source:${o.ref}`, req.at)) return false;
        return materialSet.has(o.ref) || materialSet.has(o.rootSourceId);
      })
      .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
      .map((o) => ({
        at: o.at,
        phase:
          typeof o.detail?.phase === 'string'
            ? o.detail.phase
            : (o.mode === 'heard' ? 'read' : 'observe'),
        mode: o.mode,
        topic: o.topic,
        ref: o.ref,
        precision: o.precision as TimeGranularity | 'step',
      }));

    // Collect currently open action windows allocated to `subject`
    const options: string[] = [];
    for (const [k, rawWin] of tablesAt.records.entries()) {
      if (!k.startsWith('window:')) continue;
      const win = rawWin as HostRegisteredWindow;
      if (
        win.actor === subject &&
        !win.consumed &&
        win.from <= req.at &&
        req.at <= win.until
      ) {
        options.push(win.ref);
      }
    }
    options.sort();

    const data: Record<string, unknown> = {
      subject,
      observations,
      options,
      rules: this.scope.rulesVersion,
    };

    if (req.payload.includePromises === true) {
      data.promises = tablesAt.listGroup<PromiseRecord>(`promises:actor:${subject}`);
    }
    if (req.payload.includeInbox === true) {
      data.inbox = tablesAt
        .listGroup<MessageRecord>(`inbox:${subject}`)
        .filter((m) => m.stage === 'delivered' || m.stage === 'read')
        .map((m) => ({
          id: m.id,
          from: m.from,
          channel: m.channel,
          stage: m.stage,
          at: m.updatedAt,
        }));
    }

    return {
      version: '2.0.0',
      id: req.id,
      op: 'context',
      status: 'ok',
      code: 'view',
      cursor: this.store.getCursor(),
      data,
    };
  }

  private handleAttempt(
    grant: HostGrantV2,
    req: HostRequestV2,
    normalizedPayload: unknown
  ): HostResultV2 {
    const payload = req.payload;
    const windowRef = payload.window as string;
    const action = payload.action as string;
    const objectId = typeof payload.object === 'string' ? (payload.object as EntityId) : undefined;
    const ownerId = typeof payload.owner === 'string' ? (payload.owner as EntityId) : undefined;
    const actor = String(grant.actor);

    const win = this.tables.getRecord<HostRegisteredWindow>(`window:${windowRef}`);
    if (
      !win ||
      win.actor !== actor ||
      win.consumed ||
      req.at < win.from ||
      req.at > win.until
    ) {
      return this.reject(req.id, 'attempt', 'window');
    }

    if (win.objects && objectId && !win.objects.includes(objectId)) {
      return this.reject(req.id, 'attempt', 'window');
    }
    if (win.allowedActions && !win.allowedActions.includes(action)) {
      return this.reject(req.id, 'attempt', 'window');
    }

    // Optimistic concurrency `preReads` check (`Array<[key, expectedRevision]>`)
    if (Array.isArray(payload.preReads)) {
      for (const tuple of payload.preReads as unknown[]) {
        if (
          !Array.isArray(tuple) ||
          tuple.length !== 2 ||
          typeof tuple[0] !== 'string' ||
          !isNonNegativeInt(tuple[1])
        ) {
          return this.reject(req.id, 'attempt', 'shape');
        }
        const [readKey, expectedRev] = tuple as JournalRead;
        if (this.tables.rev(readKey) !== expectedRev) {
          return this.reject(req.id, 'attempt', 'precondition');
        }
      }
    }

    // Backward-compatible `expected.object` revision check
    const expectedObj = isPlainObject(payload.expected) ? payload.expected : null;
    const regItem = objectId
      ? this.tables.getRecord<HostRegisteredItem>(`item:${objectId}`)
      : null;
    const entItem = objectId ? this.tables.getRecord<EntityState>(`e:${objectId}`) : null;

    if (expectedObj && typeof expectedObj.object === 'number' && objectId) {
      const actualObjRev = regItem
        ? regItem.revision
        : (typeof entItem?.v.stateRevision === 'number'
            ? entItem.v.stateRevision
            : Math.max(1, this.tables.rev(`e:${objectId}`)));
      if (actualObjRev !== expectedObj.object) {
        return this.reject(req.id, 'attempt', 'precondition');
      }
    }

    const draft = new Draft(this.tables, req.at, req.id);
    // Mark window consumed on valid attempt execution (including owner refusal!)
    draft.write(`window:${windowRef}`, {
      ...win,
      consumed: true,
      consumedBy: req.id,
    });

    if (action === 'borrow') {
      if (!objectId || !ownerId) {
        return this.reject(req.id, 'attempt', 'shape');
      }
      const actualOwner = regItem ? regItem.owner : draft.first('owner', objectId);
      if (!actualOwner || actualOwner !== ownerId) {
        return this.reject(req.id, 'attempt', 'binding');
      }
      const currentRev = regItem
        ? regItem.revision
        : (typeof entItem?.v.stateRevision === 'number'
            ? entItem.v.stateRevision
            : Math.max(1, this.tables.rev(`e:${objectId}`)));
      const ownerReply =
        regItem?.reply ??
        (entItem?.v.borrowReply === 'refuse' ? 'refuse' : 'lend');

      if (ownerReply === 'refuse') {
        const result: HostResultV2 = {
          version: '2.0.0',
          id: req.id,
          op: 'attempt',
          status: 'blocked',
          code: 'refused',
          cursor: this.store.getCursor(),
          data: {
            action: 'borrow',
            object: objectId,
            licensedTo: null,
            revision: currentRev,
          },
        };
        this.commitDraft(draft, 'attempt', actor, `borrow-refused:${objectId}`, {
          id: req.id,
          book: this.scope.world,
          branch: this.scope.branch,
          op: 'attempt',
          normalizedPayload,
          result,
        });
        return result;
      }

      const nextRev = currentRev + 1;
      if (regItem) {
        draft.write(`item:${objectId}`, {
          ...regItem,
          licensedTo: actor,
          revision: nextRev,
        });
      }
      if (entItem) {
        draft.link('permit', objectId, actor);
        draft.alter(objectId, { stateRevision: nextRev, licensedTo: actor });
      }

      const result: HostResultV2 = {
        version: '2.0.0',
        id: req.id,
        op: 'attempt',
        status: 'ok',
        code: 'licensed',
        cursor: this.store.getCursor(),
        data: {
          action: 'borrow',
          object: objectId,
          licensedTo: actor,
          revision: nextRev,
        },
      };
      this.commitDraft(draft, 'attempt', actor, `borrow-licensed:${objectId}`, {
        id: req.id,
        book: this.scope.world,
        branch: this.scope.branch,
        op: 'attempt',
        normalizedPayload,
        result,
      });
      return result;
    }

    // Pluggable driver handler for general simulation verbs
    if (this.driver?.attempt) {
      const outcome = this.driver.attempt({
        draft,
        grant,
        at: req.at,
        action,
        object: objectId,
        owner: ownerId,
        args: isPlainObject(payload.args) ? payload.args : undefined,
      });
      if (outcome.status === 'rejected') {
        return this.reject(req.id, 'attempt', outcome.code);
      }
      const result: HostResultV2 = {
        version: '2.0.0',
        id: req.id,
        op: 'attempt',
        status: outcome.status,
        code: outcome.code,
        cursor: this.store.getCursor(),
        data: {
          action,
          object: outcome.data?.object ?? objectId ?? null,
          licensedTo: outcome.data?.licensedTo ?? null,
          revision: outcome.data?.revision ?? this.store.getLatestSeq() + 1,
          ...(outcome.data?.outcome ? { outcome: outcome.data.outcome } : {}),
        },
      };
      this.commitDraft(draft, 'attempt', actor, `${action}:${objectId ?? 'world'}`, {
        id: req.id,
        book: this.scope.world,
        branch: this.scope.branch,
        op: 'attempt',
        normalizedPayload,
        result,
      });
      return result;
    }

    // Built-in kernel verbs (`reach`, `take`, `offer`, `receive`, `move`, `place`, `put_inside`, `divide`)
    const args = isPlainObject(payload.args) ? payload.args : {};
    let builtinOutcome: ActionOutcome<Record<string, unknown>>;

    if (
      (action === 'reach' || action === 'take' || action === 'offer' || action === 'receive') &&
      objectId
    ) {
      builtinOutcome = applyHandoffAction(draft, {
        actorId: actor,
        op: action,
        itemId: objectId,
        targetActorId: typeof args.targetActorId === 'string' ? args.targetActorId : undefined,
        basisId: req.id,
      });
    } else if (action === 'move' && typeof (objectId ?? args.toPlaceId) === 'string') {
      const destId = (typeof args.toPlaceId === 'string' ? args.toPlaceId : objectId)!;
      const dest = draft.entity(destId);
      const actorEnt = draft.entity(actor);
      if (!actorEnt || !dest || !capable(actorEnt, 'person') || !capable(dest, 'place')) {
        builtinOutcome = blocked('invalid-move-target');
      } else {
        draft.unlink('at', actor, null);
        draft.unlink('on', actor, null);
        draft.link('at', actor, destId);
        builtinOutcome = ok('moved', { placeId: destId });
      }
    } else if (action === 'place' && objectId && typeof args.surfaceId === 'string') {
      const surfaceId = args.surfaceId;
      if (holderOf(draft, objectId) !== actor) {
        builtinOutcome = blocked('not-holding');
      } else {
        const status = checkPlace(draft, objectId, surfaceId);
        if (status !== 'stable') {
          builtinOutcome = blocked(status);
        } else {
          draft.unlink('held', objectId, null);
          draft.link('on', objectId, surfaceId);
          const item = draft.entity(objectId)!;
          const nextRev =
            (typeof item.v.stateRevision === 'number' ? item.v.stateRevision : 1) + 1;
          draft.alter(objectId, { stateRevision: nextRev, handoffStage: null });
          builtinOutcome = ok('placed', { surfaceId, stateRevision: nextRev });
        }
      }
    } else if (action === 'put_inside' && objectId && typeof args.containerId === 'string') {
      const container = draft.entity(args.containerId);
      if (!container || (!capable(container, 'pouch') && !capable(container, 'closable') && !capable(container, 'vessel'))) {
        builtinOutcome = blocked('invalid-container');
      } else {
        draft.unlink('held', objectId, null);
        draft.unlink('on', objectId, null);
        draft.unlink('at', objectId, null);
        draft.link('inside', objectId, container.id);
        builtinOutcome = ok('stored', { containerId: container.id });
      }
    } else if (
      action === 'divide' &&
      objectId &&
      typeof args.toId === 'string' &&
      typeof args.amount === 'number'
    ) {
      builtinOutcome = divide(draft, objectId, args.toId, args.amount, {
        requirePathLink: args.requirePathLink !== false,
        allowIntegerRounding: true,
      });
    } else {
      return this.reject(req.id, 'attempt', 'shape');
    }

    const revAfter =
      typeof builtinOutcome.data?.stateRevision === 'number'
        ? (builtinOutcome.data.stateRevision as number)
        : this.store.getLatestSeq() + 1;

    const result: HostResultV2 = {
      version: '2.0.0',
      id: req.id,
      op: 'attempt',
      status: builtinOutcome.status === 'rejected' ? 'blocked' : builtinOutcome.status,
      code: builtinOutcome.code,
      cursor: this.store.getCursor(),
      data: {
        action,
        object: objectId ?? null,
        licensedTo: null,
        revision: revAfter,
        ...(builtinOutcome.data ? { outcome: builtinOutcome.data } : {}),
      },
    };

    this.commitDraft(draft, 'attempt', actor, `${action}:${objectId ?? 'self'}`, {
      id: req.id,
      book: this.scope.world,
      branch: this.scope.branch,
      op: 'attempt',
      normalizedPayload,
      result,
    });

    return result;
  }

  private handlePage(_grant: HostGrantV2, req: HostRequestV2): HostResultV2 {
    if (!this.indexed) {
      return {
        version: '2.0.0',
        id: req.id,
        op: 'page',
        status: 'unavailable',
        code: 'index',
        cursor: this.store.getCursor(),
        data: null,
      };
    }

    if (req.at > this.store.getCursor()) {
      return this.reject(req.id, 'page', 'future');
    }

    const payload = req.payload;
    const format = (payload.format as string | undefined) ?? 'slice';
    const tablesAt = this.reconstructHistoricalTables(req.at);

    if (format === 'slice') {
      const observer = payload.observer as EntityId;
      const phase = typeof payload.phase === 'string' ? payload.phase : 'observe';
      const materials = Array.isArray(payload.materials)
        ? (payload.materials as string[])
        : [];
      const matSet = new Set(materials);

      const rawObs = tablesAt.listGroup<ObservationRecord>(`eyes:${observer}`);
      const matchedRefs = new Set<string>();
      const facts = rawObs
        .filter((o) => {
          const oPhase =
            typeof o.detail?.phase === 'string'
              ? o.detail.phase
              : (o.mode === 'heard' ? 'read' : 'observe');
          if (o.at !== req.at || oPhase !== phase) return false;
          if (o.retiredAt !== null && o.retiredAt !== undefined && o.retiredAt <= req.at) {
            return false;
          }
          if (tablesAt.isRetiredAt(`o:${o.id}`, req.at)) return false;
          if (tablesAt.isRetiredAt(`source:${o.ref}`, req.at)) return false;
          if (!matSet.has(o.ref) && !matSet.has(o.rootSourceId)) return false;
          matchedRefs.add(o.ref);
          return true;
        })
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((o) => ({
          at: o.at,
          phase,
          mode: o.mode,
          topic: o.topic,
          ref: o.ref,
          precision: o.precision as TimeGranularity | 'step',
        }));

      const draftAt = new Draft(tablesAt, req.at, 'page-slice-readonly');
      const obsPlace = location(draftAt, observer);
      const relations: Array<{ from: string; to: string; kind: string }> = [];
      for (const relKind of ['at', 'held', 'bonded', 'acquainted'] as const) {
        for (const r of tablesAt.listGroup<RelationEdge>(`g:${relKind}:${observer}:*`)) {
          if (r.since <= req.at && (!obsPlace || r.to === obsPlace || matSet.has(r.to))) {
            relations.push({ from: r.from, to: r.to, kind: r.kind });
          }
        }
      }

      const missing = materials.filter(
        (m) =>
          !matchedRefs.has(m) &&
          tablesAt.getRecord(`e:${m}`) === null &&
          tablesAt.getRecord(`item:${m}`) === null
      );
      // Note: if an observation exists for `m` at `(at, phase)` it is in `matchedRefs`;
      // if `m` is an authorized ref with no matching fact for `observer` at `(at, phase)`,
      // it is listed in `missing` ONLY if not matched (and in v1 page-ok `o1` is matched -> `missing: []`).

      return {
        version: '2.0.0',
        id: req.id,
        op: 'page',
        status: 'ok',
        code: 'slice',
        cursor: this.store.getCursor(),
        data: {
          format: 'slice',
          at: req.at,
          phase,
          observer,
          facts,
          relations,
          missing: facts.length > 0 ? missing.filter((m) => !matchedRefs.has(m)) : missing,
        },
      };
    }

    const viewMode =
      payload.viewMode === 'third_person' ? 'third_person' : 'first_person';
    const observer =
      typeof payload.observer === 'string' ? (payload.observer as EntityId) : undefined;
    const placeId =
      typeof payload.placeId === 'string' ? (payload.placeId as EntityId) : undefined;

    const snapshot = exportVisualSnapshot(tablesAt, {
      scope: {
        world: this.scope.world,
        branch: this.scope.branch,
        epoch: this.scope.epoch,
      },
      at: req.at,
      placeId,
      viewMode,
      observer,
      intent:
        payload.intent === 'memory' || payload.intent === 'preview'
          ? payload.intent
          : 'event',
      event: typeof payload.event === 'string' ? payload.event : undefined,
      step: typeof payload.step === 'number' ? payload.step : undefined,
      request: typeof payload.request === 'string' ? payload.request : undefined,
    });

    if (format === 'visual-snapshot/2') {
      const snapshotV2 = exportVisualSnapshotV2(tablesAt, {
        scope: {
          world: this.scope.world,
          branch: this.scope.branch,
          epoch: this.scope.epoch,
        },
        at: req.at,
        placeId,
        viewMode,
        observer,
        intent:
          payload.intent === 'memory' || payload.intent === 'preview'
            ? payload.intent
            : 'event',
        event: typeof payload.event === 'string' ? payload.event : undefined,
        step: typeof payload.step === 'number' ? payload.step : undefined,
        request: typeof payload.request === 'string' ? payload.request : undefined,
      });
      return {
        version: '2.0.0',
        id: req.id,
        op: 'page',
        status: 'ok',
        code: 'snapshot',
        cursor: this.store.getCursor(),
        data: {
          format: 'visual-snapshot/2',
          snapshot: snapshotV2 as unknown as Record<string, unknown>,
        },
      };
    }

    if (format === 'visual-snapshot/1') {
      return {
        version: '2.0.0',
        id: req.id,
        op: 'page',
        status: 'ok',
        code: 'snapshot',
        cursor: this.store.getCursor(),
        data: {
          format: 'visual-snapshot/1',
          snapshot: snapshot as unknown as Record<string, unknown>,
        },
      };
    }

    // `lca.scene/1`
    const compiled = compileToRc1Scene(snapshot, {
      target: isPlainObject(payload.target)
        ? (payload.target as unknown as Rc1TargetSpec)
        : undefined,
      encounter: typeof payload.encounter === 'number' ? payload.encounter : undefined,
      characterActions: isPlainObject(payload.characterActions)
        ? (payload.characterActions as Record<EntityId, string>)
        : undefined,
      characterOutfits: isPlainObject(payload.characterOutfits)
        ? (payload.characterOutfits as Record<EntityId, string>)
        : undefined,
    });

    if (compiled.status === 'refused_local_only') {
      return {
        version: '2.0.0',
        id: req.id,
        op: 'page',
        status: 'unavailable',
        code: 'capacity',
        cursor: this.store.getCursor(),
        data: {
          format: 'lca.scene/1',
          ...compiled,
        },
      };
    }

    return {
      version: '2.0.0',
      id: req.id,
      op: 'page',
      status: 'ok',
      code: 'rc1-scene',
      cursor: this.store.getCursor(),
      data: {
        format: 'lca.scene/1',
        scene: compiled.payload as unknown as Record<string, unknown>,
        snapshotId: compiled.snapshotId,
      },
    };
  }
}
