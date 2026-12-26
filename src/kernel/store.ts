import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type {
  AttentionProfile,
  CapabilityName,
  CharacterIdentityAnchor,
  EntityId,
  EntityState,
  JournalChange,
  JournalRead,
  JournalRow,
  LifecycleState,
  ObservationRecord,
  PhysicalProfile,
  PrecisionLevel,
  RelationEdge,
  RelationKind,
  RetirementStamp,
  ScalarValue,
  ScheduledTask,
  SerializedTablesSnapshot,
  Tick,
  TimeGranularity,
  WorldPersistenceAdapter,
} from '../types.ts';

export const PRIVATE_V_KEYS = new Set<string>([
  'secret',
  'secretNote',
  'privateNote',
  'password',
  'privateCarry',
  'privateTo',
  'internalThought',
  'sealedKnot',
  'sealedIcebergHash',
  'money',
  'mental_energy',
  'time_slack',
]);

export function isPrivateVKey(key: string): boolean {
  return PRIVATE_V_KEYS.has(key) || key.startsWith('_');
}

export function hasPrivateMarker(entity: EntityState): boolean {
  return entity.v.private === true || entity.v.secret === true ||
    Boolean(entity.tags?.some((tag) => tag === 'private' || tag === 'secret' || tag.startsWith('secret:')));
}

export const copy = <T>(value: T): T => structuredClone(value);
export const equal = (a: unknown, b: unknown): boolean => isDeepStrictEqual(a, b);

export function demand(ok: unknown, code = 'shape'): asserts ok {
  if (!ok) {
    throw new Error(code);
  }
}

export function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[k];
      if (v !== undefined) {
        out[k] = canonicalize(v);
      }
    }
    return out;
  }
  return value;
}

export function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonicalize(value))).digest('hex');
}

export function deterministicTieBreak(
  worldSeed: string | number,
  at: Tick,
  creationSeq: number,
  domainTag: string
): string {
  return hash([String(worldSeed), at, creationSeq, domainTag]);
}

export function deriveLocalCode(
  worldSeed: string | number,
  observerId: EntityId,
  entityId: EntityId
): string {
  return 'ref_' + hash(['local-code', String(worldSeed), observerId, entityId]).slice(0, 8);
}

export function isValidEntityId(s: unknown): s is EntityId {
  return (
    typeof s === 'string' &&
    s.length >= 1 &&
    s.length <= 128 &&
    !/[:\s\r\n\0]/.test(s) &&
    !Object.hasOwn(Object.prototype, s)
  );
}

export function isNonNegativeInt(v: unknown, max = 1e12): v is number {
  return Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= max;
}

export const edge = (kind: RelationKind, from: EntityId, to: EntityId): string =>
  `r:${kind}:${from}:${to}`;

export const range = (
  kind: RelationKind,
  from?: EntityId | null,
  to?: EntityId | null
): string => `g:${kind}:${from || '*'}:${to || '*'}`;

export function members(key: string, value: unknown): string[] {
  if (!value || typeof value !== 'object') return [];
  const obj = value as Record<string, unknown>;

  if (key.startsWith('r:')) {
    const kind = String(obj.kind);
    const from = String(obj.from);
    const to = String(obj.to);
    return [range(kind, from, null), range(kind, null, to), range(kind, null, null)];
  }
  if (key.startsWith('e:')) {
    const caps = Array.isArray(obj.caps) ? (obj.caps as string[]) : [];
    const lifecycle = typeof obj.lifecycle === 'string' ? obj.lifecycle : 'active';
    return ['entities:all', `lifecycle:${lifecycle}`, ...caps.map((c) => `cap:${c}`)];
  }
  if (key.startsWith('route:')) {
    return ['routes:all', `routes:${String(obj.from)}`, `routes:to:${String(obj.to)}`];
  }
  if (key.startsWith('station:')) {
    const at = String(obj.at);
    const services = Array.isArray(obj.services) ? (obj.services as string[]) : [];
    const advertised = Boolean(obj.advertised);
    return [
      `sites:${at}`,
      ...services.map((s) => `sites:${at}:${s}`),
      ...(advertised ? [`listed:${at}`, ...services.map((s) => `listed:${at}:${s}`)] : []),
    ];
  }
  if (key.startsWith('o:')) {
    return [`eyes:${String(obj.who)}`, `obs:subject:${String(obj.subject)}`];
  }
  if (key.startsWith('m:')) {
    const groups = new Set<string>([
      'messages:all',
      `inbox:${String(obj.to)}`,
      `outbox:${String(obj.from)}`,
      `drafts:${String(obj.from)}:${String(obj.to)}:${String(obj.channel)}`,
      `drafts:from:${String(obj.from)}`,
      `drafts:scope:${String(obj.book ?? '')}:${String(obj.branch ?? '')}:${String(obj.from)}:${String(obj.to)}:${String(obj.channel)}:${String(obj.seatActorId ?? '')}:${String(obj.borrowSessionId ?? '')}`,
    ]);
    if (Array.isArray(obj.recipients)) {
      for (const r of obj.recipients) {
        if (typeof r === 'string' && r.length > 0) {
          groups.add(`inbox:${r}`);
        }
      }
    }
    return [...groups];
  }
  if (key.startsWith('prom:')) {
    return [
      'promises:all',
      `promises:actor:${String(obj.proposer)}`,
      `promises:actor:${String(obj.counterparty)}`,
    ];
  }
  if (key.startsWith('omen:')) {
    return ['omens:all', `omens:target:${String(obj.target)}`];
  }
  if (key.startsWith('appellation:')) {
    return [
      'appellations:all',
      `appellations:observer:${String(obj.observerId)}`,
      `appellations:entity:${String(obj.entityId)}`,
    ];
  }
  if (key.startsWith('sched:')) {
    return ['schedules:all', `schedules:actor:${String(obj.actorId)}`];
  }
  if (key.startsWith('attend:')) {
    return [
      'attendance:all',
      `attendance:actor:${String(obj.proposer)}`,
      `attendance:actor:${String(obj.invitee)}`,
    ];
  }
  if (key.startsWith('draft_entity:')) {
    return ['world_drafts:all', `world_drafts:place:${String(obj.placeId)}`];
  }
  return [];
}

function updateSetIndex<K>(
  idx: Map<K, Set<string>>,
  groupKey: K,
  memberKey: string,
  on: boolean
): void {
  let set = idx.get(groupKey);
  if (!set) {
    if (!on) return;
    set = new Set<string>();
    idx.set(groupKey, set);
  }
  if (on) set.add(memberKey);
  else set.delete(memberKey);
  if (set.size === 0) idx.delete(groupKey);
}

export class Tables {
  records = new Map<string, unknown>();
  versions = new Map<string, number>();
  ranges = new Map<string, Set<string>>();
  watches = new Map<string, Set<string>>();
  due = new Map<Tick, Set<string>>();
  private attachedStore: WorldPersistenceAdapter | null = null;

  attachStore(store: WorldPersistenceAdapter | null): void {
    this.attachedStore = store;
  }

  getAttachedStore(): WorldPersistenceAdapter | null {
    return this.attachedStore;
  }

  rev(key: string): number {
    return this.versions.get(key) ?? 0;
  }

  getRecord<T = unknown>(key: string): T | null {
    if (!this.records.has(key)) return null;
    return copy(this.records.get(key) as T);
  }

  listGroupKeys(group: string): string[] {
    const set = this.ranges.get(group);
    return set ? [...set].sort() : [];
  }

  listGroup<T = unknown>(group: string): T[] {
    return this.listGroupKeys(group)
      .map((k) => this.getRecord<T>(k))
      .filter((v): v is T => v !== null);
  }

  isRetiredAt(targetKey: string, queryAt: Tick): boolean {
    const raw = this.records.get(`retired:${targetKey}`);
    if (raw == null) return false;
    if (typeof raw === 'boolean') return raw;
    const stamp = raw as RetirementStamp;
    return typeof stamp.retiredAt === 'number' && stamp.retiredAt <= queryAt;
  }

  write(key: string, before: unknown, after: unknown, seq: number): void {
    const prev = before !== null && before !== undefined ? members(key, before) : [];
    const next = after !== null && after !== undefined ? members(key, after) : [];

    for (const g of prev) {
      if (!next.includes(g)) {
        updateSetIndex(this.ranges, g, key, false);
        this.versions.set(g, seq);
      }
    }
    for (const g of next) {
      if (!prev.includes(g)) {
        updateSetIndex(this.ranges, g, key, true);
        this.versions.set(g, seq);
      }
    }

    if (key.startsWith('p:')) {
      if (before && typeof before === 'object') {
        const bTask = before as ScheduledTask;
        if (bTask.due !== null && bTask.due !== undefined) {
          updateSetIndex(this.due, bTask.due, key, false);
        }
        for (const dep of bTask.watch ?? []) {
          updateSetIndex(this.watches, dep, key, false);
        }
      }
      if (after && typeof after === 'object') {
        const aTask = after as ScheduledTask;
        if (aTask.due !== null && aTask.due !== undefined) {
          updateSetIndex(this.due, aTask.due, key, true);
        }
        for (const dep of aTask.watch ?? []) {
          updateSetIndex(this.watches, dep, key, true);
        }
      }
    }

    if (after === null || after === undefined) {
      this.records.delete(key);
    } else {
      this.records.set(key, copy(after));
    }
    this.versions.set(key, seq);
  }

  apply(row: JournalRow): void {
    for (const [k, version] of row.reads) {
      demand(version === this.rev(k), `replay-read:${k}`);
    }
    for (const [k, before] of row.changes) {
      demand(equal(before, this.records.get(k) ?? null), `replay-before:${k}`);
    }
    for (const [k, before, after] of row.changes) {
      this.write(k, before, after, row.seq);
    }
  }

  nextDue(): Tick | null {
    let earliest: Tick | null = null;
    for (const at of this.due.keys()) {
      if (earliest === null || at < earliest) {
        earliest = at;
      }
    }
    return earliest;
  }

  dueKeysAt(at: Tick): string[] {
    const set = this.due.get(at);
    return set ? [...set].sort() : [];
  }

  toSnapshot(): SerializedTablesSnapshot {
    const records = [...this.records.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]): [string, unknown] => [k, copy(v)]);
    const versions = [...this.versions.entries()].sort(([a], [b]) => a.localeCompare(b));
    return { records, versions };
  }

  static fromSnapshot(snapshot: SerializedTablesSnapshot): Tables {
    const t = new Tables();
    for (const [k, v] of snapshot.records) {
      const cloned = copy(v);
      t.records.set(k, cloned);
      for (const g of members(k, cloned)) {
        updateSetIndex(t.ranges, g, k, true);
      }
      if (k.startsWith('p:') && cloned && typeof cloned === 'object') {
        const task = cloned as ScheduledTask;
        if (task.due !== null && task.due !== undefined) {
          updateSetIndex(t.due, task.due, k, true);
        }
        for (const dep of task.watch ?? []) {
          updateSetIndex(t.watches, dep, k, true);
        }
      }
    }
    for (const [k, ver] of snapshot.versions) {
      t.versions.set(k, ver);
    }
    return t;
  }

  clone(): Tables {
    return Tables.fromSnapshot(this.toSnapshot());
  }
}

export interface SpawnEntityInput {
  id?: EntityId;
  prefix?: string;
  label: string;
  kind: string;
  caps: CapabilityName[];
  lifecycle?: LifecycleState;
  precision?: PrecisionLevel;
  v?: Record<string, ScalarValue>;
  limits?: Record<string, number>;
  tags?: string[];
  profile?: PhysicalProfile;
  attention?: AttentionProfile;
  identityAnchor?: CharacterIdentityAnchor;
  meta?: Record<string, unknown>;
}

export class Draft {
  readonly tables: Tables;
  readonly at: Tick;
  readonly id: string;
  pending = new Map<string, unknown>();
  reads = new Map<string, number>();

  constructor(tables: Tables, at: Tick, id: string) {
    demand(isNonNegativeInt(at), 'invalid-tick');
    demand(typeof id === 'string' && id.length > 0, 'invalid-draft-id');
    this.tables = tables;
    this.at = at;
    this.id = id;
  }

  peek<T = unknown>(key: string): T | null {
    const raw = this.pending.has(key)
      ? this.pending.get(key)
      : (this.tables.records.get(key) ?? null);
    return raw === null || raw === undefined ? null : copy(raw as T);
  }

  read<T = unknown>(key: string): T | null {
    if (!this.reads.has(key)) {
      this.reads.set(key, this.tables.rev(key));
    }
    return this.peek<T>(key);
  }

  write(key: string, value: unknown): void {
    const normalized = value === undefined ? null : value;
    if (equal(this.read(key), normalized)) return;
    const committed = this.tables.records.get(key) ?? null;
    if (equal(committed, normalized)) {
      this.pending.delete(key);
    } else {
      this.pending.set(key, copy(normalized));
    }
  }

  entries<T = unknown>(group: string): T[] {
    if (!this.reads.has(group)) {
      this.reads.set(group, this.tables.rev(group));
    }
    const keys = new Set<string>(this.tables.ranges.get(group) ?? []);
    for (const [k, pendingVal] of this.pending) {
      if (pendingVal !== null && members(k, pendingVal).includes(group)) {
        keys.add(k);
      } else if (pendingVal === null || !members(k, pendingVal).includes(group)) {
        keys.delete(k);
      }
    }
    return [...keys]
      .sort()
      .map((k) => this.read<T>(k))
      .filter((v): v is T => v !== null);
  }

  allocateEntitySeq(): number {
    const existing = this.read<number>('meta:entitySeq');
    const current = existing ?? this.read<number>('meta:creationSeq') ?? 0;
    const next = current + 1;
    this.write('meta:entitySeq', next);
    return next;
  }

  allocateCreationSeq(): number {
    return this.allocateEntitySeq();
  }

  allocatePromiseSeq(): number {
    const current = this.read<number>('meta:promiseSeq') ?? 0;
    const next = current + 1;
    this.write('meta:promiseSeq', next);
    return next;
  }

  allocateOmenSeq(): number {
    const current = this.read<number>('meta:omenSeq') ?? 0;
    const next = current + 1;
    this.write('meta:omenSeq', next);
    return next;
  }

  allocateDraftSeq(): number {
    const current = this.read<number>('meta:draftSeq') ?? 0;
    const next = current + 1;
    this.write('meta:draftSeq', next);
    return next;
  }

  allocateMessageSeq(): number {
    const current = this.read<number>('meta:messageSeq') ?? 0;
    const next = current + 1;
    this.write('meta:messageSeq', next);
    return next;
  }

  allocateScheduleSeq(): number {
    const current = this.read<number>('meta:scheduleSeq') ?? 0;
    const next = current + 1;
    this.write('meta:scheduleSeq', next);
    return next;
  }

  allocateAttendanceSeq(): number {
    const current = this.read<number>('meta:attendanceSeq') ?? 0;
    const next = current + 1;
    this.write('meta:attendanceSeq', next);
    return next;
  }

  spawnEntity(spec: SpawnEntityInput): EntityState {
    const creationSeq = this.allocateEntitySeq();
    const prefix = spec.prefix ?? (spec.kind.replace(/[^a-zA-Z0-9_-]/g, '_') || 'ent');
    const id = spec.id ?? `${prefix}_${creationSeq}`;
    demand(isValidEntityId(id), `invalid-entity-id:${id}`);
    demand(this.entity(id) === null, `duplicate-entity:${id}`);
    demand(typeof spec.label === 'string' && spec.label.trim().length > 0, 'invalid-label');

    const uniqueCaps = [...new Set(spec.caps)];
    const state: EntityState = {
      id,
      label: spec.label,
      kind: spec.kind,
      caps: uniqueCaps,
      lifecycle: spec.lifecycle ?? 'active',
      precision: spec.precision ?? 'P2',
      creationSeq,
      createdAt: this.at,
      retiredAt: null,
      stateRevision: 1,
      v: copy(spec.v ?? {}),
      limits: copy(spec.limits ?? {}),
      ...(spec.tags ? { tags: [...new Set(spec.tags)] } : {}),
      ...(spec.profile ? { profile: copy(spec.profile) } : {}),
      ...(spec.attention ? { attention: copy(spec.attention) } : {}),
      ...(spec.identityAnchor ? { identityAnchor: copy(spec.identityAnchor) } : {}),
      ...(spec.meta ? { meta: copy(spec.meta) } : {}),
    };
    this.write(`e:${id}`, state);
    return state;
  }

  entity(id: EntityId): EntityState | null {
    return this.read<EntityState>(`e:${id}`);
  }

  alter(
    id: EntityId,
    deltaV: Record<string, ScalarValue>,
    patch?: Partial<Omit<EntityState, 'id' | 'creationSeq' | 'createdAt' | 'v'>>
  ): EntityState {
    const existing = this.entity(id);
    demand(existing !== null, `missing-entity:${id}`);

    let publicChanged = false;
    for (const [k, val] of Object.entries(deltaV)) {
      if (!isPrivateVKey(k) && !equal(existing.v[k], val)) {
        publicChanged = true;
        break;
      }
    }
    if (!publicChanged && patch) {
      const publicTopKeys: Array<keyof typeof patch> = [
        'label',
        'kind',
        'caps',
        'lifecycle',
        'precision',
        'retiredAt',
        'limits',
        'tags',
        'profile',
        'identityAnchor',
        'occupation',
      ];
      for (const k of publicTopKeys) {
        if (k in patch && !equal(existing[k], patch[k])) {
          publicChanged = true;
          break;
        }
      }
    }

    const baseRev = existing.stateRevision ?? 1;
    const nextStateRevision =
      patch?.stateRevision !== undefined
        ? patch.stateRevision
        : publicChanged
          ? baseRev + 1
          : baseRev;

    const updated: EntityState = {
      ...existing,
      ...(patch ? copy(patch) : {}),
      stateRevision: nextStateRevision,
      v: {
        ...existing.v,
        ...copy(deltaV),
      },
    };
    this.write(`e:${id}`, updated);
    return updated;
  }

  retireRecord(targetKey: string, reason?: string): RetirementStamp {
    const stamp: RetirementStamp = {
      target: targetKey,
      retiredAt: this.at,
      by: this.id,
      ...(reason ? { reason } : {}),
    };
    this.write(`retired:${targetKey}`, stamp);
    return stamp;
  }

  isRetired(targetKey: string, queryAt: Tick = this.at): boolean {
    const raw = this.read<RetirementStamp | boolean>(`retired:${targetKey}`);
    if (raw == null) return false;
    if (typeof raw === 'boolean') return raw;
    return raw.retiredAt <= queryAt;
  }

  retireEntity(
    id: EntityId,
    mode: 'dormant' | 'retired' = 'retired',
    reason?: string
  ): EntityState {
    const existing = this.entity(id);
    demand(existing !== null, `missing-entity:${id}`);
    const updated = this.alter(
      id,
      {},
      {
        lifecycle: mode,
        retiredAt: mode === 'retired' ? this.at : existing.retiredAt ?? this.at,
      }
    );
    if (mode === 'retired') {
      this.retireRecord(`e:${id}`, reason);
    }
    // Clear periodic scheduled tasks belonging to fossilized/retired entity
    // while preserving history, observations, loans, and promises in the ledger.
    const allTaskKeys = new Set<string>();
    for (const k of this.tables.records.keys()) {
      if (k.startsWith('p:')) allTaskKeys.add(k);
    }
    for (const [k, val] of this.pending) {
      if (k.startsWith('p:') && val !== null) allTaskKeys.add(k);
    }
    for (const k of allTaskKeys) {
      const task = this.read<ScheduledTask>(k);
      if (task && task.subject === id) {
        this.unschedule(k);
      }
    }
    return updated;
  }

  byCap(cap: CapabilityName): EntityState[] {
    return this.entries<EntityState>(`cap:${cap}`);
  }

  links(
    kind: RelationKind,
    from: EntityId | null = null,
    to: EntityId | null = null
  ): RelationEdge[] {
    if (from && to) {
      const found = this.read<RelationEdge>(edge(kind, from, to));
      return found ? [found] : [];
    }
    return this.entries<RelationEdge>(range(kind, from, to));
  }

  first(kind: RelationKind, from: EntityId): EntityId | null {
    return this.links(kind, from, null)[0]?.to ?? null;
  }

  link(
    kind: RelationKind,
    from: EntityId,
    to: EntityId,
    meta?: Record<string, unknown>
  ): void {
    const k = edge(kind, from, to);
    const existing = this.read<RelationEdge>(k);
    if (!existing) {
      const rel: RelationEdge = {
        kind,
        from,
        to,
        since: this.at,
        via: this.id,
        ...(meta ? { meta: copy(meta) } : {}),
      };
      this.write(k, rel);
    } else if (meta) {
      this.write(k, { ...existing, meta: { ...(existing.meta ?? {}), ...copy(meta) } });
    }
  }

  unlink(
    kind: RelationKind,
    from: EntityId | null = null,
    to: EntityId | null = null
  ): void {
    for (const rel of this.links(kind, from, to)) {
      this.write(edge(kind, rel.from, rel.to), null);
    }
  }

  notice(
    input: Omit<
      ObservationRecord,
      'id' | 'at' | 'ref' | 'rootSourceId' | 'precision' | 'salience'
    > & {
      id?: string;
      at?: Tick;
      ref?: string;
      rootSourceId?: string;
      precision?: TimeGranularity;
      salience?: number;
    }
  ): ObservationRecord {
    const ref = input.ref ?? this.id;
    const rootSourceId = input.rootSourceId ?? ref;
    // Preserve the disclosure boundary at capture time. Making an item public
    // later must not declassify notes taken while it belonged to a private view.
    const subject = this.entity(input.subject.startsWith('e:') ? input.subject.slice(2) : input.subject);
    const recipient = subject?.v.privateTo;
    let detail = input.detail ? copy(input.detail) : undefined;
    if (typeof recipient === 'string' && recipient.length > 0) {
      detail = { ...detail, privateTo: recipient };
    } else if (subject && hasPrivateMarker(subject)) {
      detail = { ...detail, private: true };
    }
    const obsId =
      input.id ??
      `${input.who}:${ref}:${input.mode}:${input.topic}:${input.subject}${
        input.aspect ? ':' + input.aspect : ''
      }`;
    const rec: ObservationRecord = {
      id: obsId,
      who: input.who,
      at: input.at ?? this.at,
      ...(input.placeId ? { placeId: input.placeId } : {}),
      mode: input.mode,
      topic: input.topic,
      subject: input.subject,
      ...(detail ? { detail } : {}),
      ...(input.aspect ? { aspect: input.aspect } : {}),
      ref,
      rootSourceId,
      viaActor: input.viaActor ?? null,
      precision: input.precision ?? 'minute',
      salience: input.salience ?? 1,
      retiredAt: input.retiredAt ?? null,
      supersededBy: input.supersededBy ?? null,
    };
    this.write(`o:${obsId}`, rec);
    return rec;
  }

  schedule(
    key: string,
    due: Tick | null,
    watch: string[] = [],
    meta: Omit<ScheduledTask, 'key' | 'due' | 'watch'> = {
      kind: 'generic',
      subject: 'world',
    }
  ): ScheduledTask {
    const taskKey = key.startsWith('p:') ? key : `p:${key}`;
    demand(
      due === null || (isNonNegativeInt(due) && due > this.at),
      `non-progress:${taskKey}:at=${this.at}:due=${String(due)}`
    );
    const task: ScheduledTask = {
      ...copy(meta),
      key: taskKey,
      due,
      watch: [...new Set(watch)].sort(),
    };
    this.write(taskKey, task);
    return task;
  }

  unschedule(key: string): void {
    const taskKey = key.startsWith('p:') ? key : `p:${key}`;
    this.write(taskKey, null);
  }

  invalidate(): void {
    const changed = new Set<string>();
    for (const [key, before, after] of this.changes()) {
      changed.add(key);
      const beforeGroups = before !== null && before !== undefined ? members(key, before) : [];
      const afterGroups = after !== null && after !== undefined ? members(key, after) : [];

      if (key.startsWith('e:')) {
        const bEnt = before as EntityState | null;
        const aEnt = after as EntityState | null;
        const bV = bEnt?.v ?? {};
        const aV = aEnt?.v ?? {};
        const entityId = key.slice(2);
        for (const field of new Set([...Object.keys(bV), ...Object.keys(aV)])) {
          if (!equal(bV[field], aV[field])) {
            changed.add(`v:${entityId}:${field}`);
          }
        }
        // Notify capability and lifecycle group transitions (both additions and removals)
        const bSet = new Set(beforeGroups);
        const aSet = new Set(afterGroups);
        for (const g of bSet) {
          if (!aSet.has(g)) changed.add(g);
        }
        for (const g of aSet) {
          if (!bSet.has(g)) changed.add(g);
        }
        if (bEnt?.lifecycle !== aEnt?.lifecycle) {
          if (bEnt?.lifecycle) changed.add(`lifecycle:${bEnt.lifecycle}`);
          if (aEnt?.lifecycle) changed.add(`lifecycle:${aEnt.lifecycle}`);
        }
      } else {
        for (const g of beforeGroups) changed.add(g);
        for (const g of afterGroups) changed.add(g);
      }
    }

    for (const dep of changed) {
      for (const taskKey of this.tables.watches.get(dep) ?? []) {
        if (this.pending.has(taskKey)) continue;
        const task = this.read<ScheduledTask>(taskKey);
        if (task && task.due === null) {
          const nextDue = Math.max(this.at + 1, task.earliest ?? 0);
          this.schedule(taskKey, nextDue, task.watch, {
            kind: task.kind,
            subject: task.subject,
            ...(task.earliest !== undefined ? { earliest: task.earliest } : {}),
            ...(task.params ? { params: task.params } : {}),
          });
        }
      }
    }
  }

  hasChanges(): boolean {
    return this.pending.size > 0;
  }

  changes(): JournalChange[] {
    return [...this.pending.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]): JournalChange => [k, this.tables.records.get(k) ?? null, copy(v)]);
  }

  readsList(): JournalRead[] {
    return [...this.reads.entries()].sort(([a], [b]) => a.localeCompare(b));
  }

  toJournalRow(
    seq: number,
    domain: string,
    actor: string | null = null,
    summary?: string,
    meta?: Record<string, unknown>
  ): JournalRow {
    return {
      seq,
      id: this.id,
      at: this.at,
      domain,
      actor,
      ...(summary ? { summary } : {}),
      reads: this.readsList(),
      changes: this.changes(),
      ...(meta ? { meta: copy(meta) } : {}),
    };
  }
}
