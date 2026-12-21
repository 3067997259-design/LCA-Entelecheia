import type {
  BookId,
  BranchId,
  DeliveryStage,
  EntityId,
  MessageChannel,
  MessageRecord,
  ObservationRecord,
  PromiseRecord,
  PromiseStage,
  RetirementStamp,
  Tick,
  TimeGranularity,
} from '../types.ts';
import {
  copy,
  demand,
  Draft,
  isNonNegativeInt,
  isValidEntityId,
  Tables,
} from '../kernel/index.ts';

export interface SaveDraftMessageInput {
  id?: string;
  book?: BookId;
  branch?: BranchId;
  channel: MessageChannel;
  from: EntityId;
  to: EntityId;
  body: string;
  citedRefs?: string[];
  addressVersion?: number;
  sourceId?: string;
}

export interface SubmitMessageInput extends SaveDraftMessageInput {
  draftId?: string;
}

export interface AdvanceMessageOptions {
  topic?: string;
  subject?: string;
  aspect?: string;
  detail?: Record<string, unknown>;
  rootSourceId?: string;
  precision?: TimeGranularity;
  salience?: number;
  shareable?: boolean;
  authorizedAudience?: EntityId[];
}

export interface ProposePromiseInput {
  id?: string;
  proposer: EntityId;
  counterparty: EntityId;
  content: string;
  placeId?: EntityId;
  dueAt?: Tick | null;
  sourceRef?: string;
  note?: string;
}

export interface CheckDuePromisesOptions {
  graceTicks?: number;
}

const VALID_CHANNELS = new Set<MessageChannel>(['dm', 'say', 'letter', 'board']);

const ALLOWED_DELIVERY_TRANSITIONS: Record<DeliveryStage, readonly DeliveryStage[]> = {
  draft: ['accepted', 'withdrawn'],
  accepted: ['sent', 'unknown', 'withdrawn'],
  sent: ['delivered', 'unknown', 'withdrawn'],
  unknown: ['sent', 'delivered', 'withdrawn'],
  delivered: ['read', 'withdrawn'],
  read: ['withdrawn'],
  withdrawn: [],
};

function normalizeMsgId(rawId: string): string {
  return rawId.startsWith('m:') ? rawId.slice(2) : rawId;
}

function normalizePromiseId(rawId: string): string {
  return rawId.startsWith('prom:') ? rawId.slice(5) : rawId;
}

function allocateMsgSeq(draft: Draft): number {
  const cur = draft.read<number>('meta:messageSeq') ?? 0;
  const next = cur + 1;
  draft.write('meta:messageSeq', next);
  return next;
}

function allocatePromiseSeq(draft: Draft): number {
  const cur = draft.read<number>('meta:promiseSeq') ?? 0;
  const next = cur + 1;
  draft.write('meta:promiseSeq', next);
  return next;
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

function listGroupFrom<T>(store: Tables | Draft, group: string): T[] {
  return store instanceof Draft ? store.entries<T>(group) : store.listGroup<T>(group);
}

export function canTransitionDeliveryStage(
  fromStage: DeliveryStage,
  toStage: DeliveryStage
): boolean {
  return ALLOWED_DELIVERY_TRANSITIONS[fromStage]?.includes(toStage) ?? false;
}

function assertValidMessageParticipants(
  from: EntityId,
  to: EntityId,
  channel: MessageChannel
): void {
  // Bodiless writer 'w' and any resident ID are valid without requiring physical coordinates
  demand(isValidEntityId(from), `invalid-sender:${String(from)}`);
  demand(isValidEntityId(to), `invalid-recipient:${String(to)}`);
  demand(from !== to, 'self-message');
  demand(VALID_CHANNELS.has(channel), `invalid-channel:${String(channel)}`);
}

function assertCitedRefsActive(draft: Draft, citedRefs: string[]): void {
  for (const ref of citedRefs) {
    demand(typeof ref === 'string' && ref.length > 0, 'invalid-cited-ref');
    demand(!draft.isRetired(ref, draft.at), `retired-cited-ref:${ref}`);
  }
}

/**
 * Channel & Recipient Draft Isolation (`H05`):
 * Stores `stage: 'draft'` indexed under `drafts:<from>:<to>:<channel>`.
 * Never enters `to`'s readable inbox and never creates any `heard` observation.
 */
export function saveDraftMessage(
  draft: Draft,
  input: SaveDraftMessageInput
): MessageRecord {
  assertValidMessageParticipants(input.from, input.to, input.channel);
  demand(typeof input.body === 'string', 'invalid-body');
  const citedRefs = [...new Set(input.citedRefs ?? [])];
  assertCitedRefsActive(draft, citedRefs);

  const book = input.book ?? 'book-default';
  const branch = input.branch ?? 'main';

  if (input.id) {
    const cleanId = normalizeMsgId(input.id);
    demand(isValidEntityId(cleanId), `invalid-message-id:${cleanId}`);
    const existing = draft.read<MessageRecord>(`m:${cleanId}`);
    if (existing) {
      demand(!draft.isRetired(`m:${cleanId}`, draft.at), `retired-message:${cleanId}`);
      demand(existing.stage === 'draft', `not-a-draft:${cleanId}`);
      demand(
        existing.from === input.from &&
          existing.to === input.to &&
          existing.channel === input.channel &&
          existing.book === book &&
          existing.branch === branch,
        'draft-scope-mismatch'
      );
      const updated: MessageRecord = {
        ...existing,
        body: input.body,
        citedRefs,
        updatedAt: draft.at,
        revision: existing.revision + 1,
        ...(input.sourceId !== undefined ? { sourceId: input.sourceId } : {}),
      };
      draft.write(`m:${cleanId}`, updated);
      return updated;
    }
  }

  const seq = allocateMsgSeq(draft);
  const id = input.id ? normalizeMsgId(input.id) : `msg_${seq}`;
  demand(isValidEntityId(id), `invalid-message-id:${id}`);

  const record: MessageRecord = {
    id,
    book,
    branch,
    channel: input.channel,
    from: input.from,
    to: input.to,
    body: input.body,
    citedRefs,
    createdAt: draft.at,
    updatedAt: draft.at,
    stage: 'draft',
    deliveredAt: null,
    readAt: null,
    withdrawnAt: null,
    revision: 1,
    addressVersion: input.addressVersion ?? 1,
    ...(input.sourceId !== undefined ? { sourceId: input.sourceId } : {}),
  };
  draft.write(`m:${id}`, record);
  return record;
}

/**
 * Promotes an isolated draft to `'accepted'`, or submits a new message directly at `'accepted'`.
 */
export function submitMessage(
  draft: Draft,
  messageIdOrInput: string | SubmitMessageInput
): MessageRecord {
  if (typeof messageIdOrInput === 'string' || messageIdOrInput.draftId) {
    const rawId =
      typeof messageIdOrInput === 'string'
        ? messageIdOrInput
        : (messageIdOrInput.draftId as string);
    const id = normalizeMsgId(rawId);
    const existing = draft.read<MessageRecord>(`m:${id}`);
    demand(existing !== null, `missing-message:${id}`);
    demand(!draft.isRetired(`m:${id}`, draft.at), `retired-message:${id}`);
    demand(
      canTransitionDeliveryStage(existing.stage, 'accepted'),
      `invalid-delivery-transition:${existing.stage}->accepted`
    );
    demand(draft.at >= existing.updatedAt, 'message-time-order');
    assertCitedRefsActive(draft, existing.citedRefs);

    const updated: MessageRecord = {
      ...existing,
      ...(typeof messageIdOrInput === 'object' && messageIdOrInput.body !== undefined
        ? { body: messageIdOrInput.body }
        : {}),
      stage: 'accepted',
      updatedAt: draft.at,
      revision: existing.revision + 1,
    };
    draft.write(`m:${id}`, updated);
    return updated;
  }

  // Create directly at 'accepted' (or promote matching draft ID)
  if (messageIdOrInput.id) {
    const cleanId = normalizeMsgId(messageIdOrInput.id);
    const existing = draft.read<MessageRecord>(`m:${cleanId}`);
    if (existing && existing.stage === 'draft') {
      saveDraftMessage(draft, messageIdOrInput);
      return submitMessage(draft, cleanId);
    }
    demand(existing === null, `duplicate-message:${cleanId}`);
  }

  const createdDraft = saveDraftMessage(draft, messageIdOrInput);
  return submitMessage(draft, createdDraft.id);
}

function resolveMessageRootSourceId(
  draft: Draft,
  msg: MessageRecord,
  options?: AdvanceMessageOptions
): string {
  if (options?.rootSourceId) return options.rootSourceId;
  if (msg.sourceId) return msg.sourceId;
  if (msg.citedRefs.length === 1) {
    const ref = msg.citedRefs[0];
    const obsKey = ref.startsWith('o:') ? ref : `o:${ref}`;
    const citedObs = draft.read<ObservationRecord>(obsKey);
    if (citedObs && citedObs.rootSourceId) {
      return citedObs.rootSourceId;
    }
  }
  return `m:${msg.id}`;
}

/**
 * Advances delivery state across valid transitions:
 * - `accepted -> sent -> delivered -> read`
 * - `accepted|sent -> unknown -> sent|delivered`
 * - any stage `-> withdrawn`
 *
 * Strict `read` -> `heard` rule:
 * ONLY transitioning to `'read'` creates a `mode: 'heard'` observation for `msg.to` at `readAt`.
 * `'delivered'` unread (`H02`) creates ZERO observations!
 */
export function advanceMessageDelivery(
  draft: Draft,
  messageId: string,
  nextStage: DeliveryStage,
  options?: AdvanceMessageOptions
): MessageRecord {
  if (nextStage === 'withdrawn') {
    return withdrawMessage(draft, messageId);
  }

  const id = normalizeMsgId(messageId);
  const msg = draft.read<MessageRecord>(`m:${id}`);
  demand(msg !== null, `missing-message:${id}`);
  demand(!draft.isRetired(`m:${id}`, draft.at), `retired-message:${id}`);
  demand(draft.at >= msg.updatedAt, 'message-time-order');

  // Idempotent replay at identical stage & timestamp
  if (msg.stage === nextStage && msg.updatedAt === draft.at) {
    return msg;
  }

  demand(
    canTransitionDeliveryStage(msg.stage, nextStage),
    `invalid-delivery-transition:${msg.stage}->${nextStage}`
  );
  assertCitedRefsActive(draft, msg.citedRefs);

  const updated: MessageRecord = {
    ...msg,
    stage: nextStage,
    updatedAt: draft.at,
    revision: msg.revision + 1,
    ...(nextStage === 'delivered' ? { deliveredAt: draft.at } : {}),
    ...(nextStage === 'read' ? { readAt: draft.at } : {}),
  };
  draft.write(`m:${id}`, updated);

  if (nextStage === 'read') {
    const rootSourceId = resolveMessageRootSourceId(draft, updated, options);
    let inferredTopic = options?.topic;
    let inferredSubject = options?.subject;
    let inferredAspect = options?.aspect;

    if ((!inferredTopic || !inferredSubject) && updated.citedRefs.length === 1) {
      const ref = updated.citedRefs[0];
      const obsKey = ref.startsWith('o:') ? ref : `o:${ref}`;
      const citedObs = draft.read<ObservationRecord>(obsKey);
      if (citedObs) {
        inferredTopic = inferredTopic ?? citedObs.topic;
        inferredSubject = inferredSubject ?? citedObs.subject;
        inferredAspect = inferredAspect ?? citedObs.aspect;
      }
    }

    draft.notice({
      id: `${updated.to}:m:${updated.id}:heard`,
      who: updated.to,
      at: draft.at,
      mode: 'heard',
      topic: inferredTopic ?? 'message',
      subject: inferredSubject ?? updated.id,
      ...(inferredAspect ? { aspect: inferredAspect } : {}),
      detail: {
        messageId: updated.id,
        from: updated.from,
        to: updated.to,
        channel: updated.channel,
        body: updated.body,
        citedRefs: [...updated.citedRefs],
        ...(options?.shareable !== undefined ? { shareable: options.shareable } : {}),
        ...(options?.authorizedAudience
          ? { authorizedAudience: [...options.authorizedAudience] }
          : {}),
        ...(options?.detail ? copy(options.detail) : {}),
      },
      ref: `m:${updated.id}`,
      rootSourceId,
      viaActor: updated.from,
      precision: options?.precision ?? 'minute',
      salience: options?.salience ?? 1,
    });
  }

  return updated;
}

/**
 * Withdraws a message from any active stage:
 * Stamps `withdrawnAt = draft.at` and retires `'m:' + msg.id` so post-withdrawal reads/citations
 * are blocked while pre-withdrawal historical queries (`at < withdrawnAt`) remain intact.
 */
export function withdrawMessage(
  draft: Draft,
  messageId: string,
  reason = 'withdrawn'
): MessageRecord {
  const id = normalizeMsgId(messageId);
  const msg = draft.read<MessageRecord>(`m:${id}`);
  demand(msg !== null, `missing-message:${id}`);
  demand(
    msg.stage !== 'withdrawn' && !draft.isRetired(`m:${id}`, draft.at),
    `already-withdrawn:${id}`
  );
  demand(draft.at >= msg.updatedAt, 'message-time-order');

  const updated: MessageRecord = {
    ...msg,
    stage: 'withdrawn',
    withdrawnAt: draft.at,
    updatedAt: draft.at,
    revision: msg.revision + 1,
  };
  draft.write(`m:${id}`, updated);
  draft.retireRecord(`m:${id}`, reason);
  return updated;
}

export function listDraftMessages(
  tablesOrDraft: Tables | Draft,
  from: EntityId,
  to: EntityId,
  channel: MessageChannel,
  at?: Tick
): MessageRecord[] {
  const group = listGroupFrom<MessageRecord>(
    tablesOrDraft,
    `drafts:${from}:${to}:${channel}`
  );
  return group
    .filter((m) => {
      if (at !== undefined) {
        if (m.createdAt > at) return false;
        if (isKeyRetiredAt(tablesOrDraft, `m:${m.id}`, at)) return false;
        if (m.withdrawnAt != null && m.withdrawnAt <= at) return false;
        // Was still a draft at `at` only if still currently draft
        return m.stage === 'draft';
      }
      return m.stage === 'draft';
    })
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

function projectMessageAtTick(
  msg: MessageRecord,
  store: Tables | Draft,
  at: Tick
): MessageRecord | null {
  if (msg.createdAt > at) return null;
  if (isKeyRetiredAt(store, `m:${msg.id}`, at)) return null;
  if (msg.withdrawnAt !== null && msg.withdrawnAt !== undefined && msg.withdrawnAt <= at) {
    return null;
  }

  // Reconstruct stage as of `at` for delivered/read messages
  if (msg.readAt !== null && msg.readAt !== undefined && msg.readAt <= at) {
    return {
      ...copy(msg),
      stage: 'read',
      withdrawnAt: null,
    };
  }
  if (msg.deliveredAt !== null && msg.deliveredAt !== undefined && msg.deliveredAt <= at) {
    return {
      ...copy(msg),
      stage: 'delivered',
      readAt: null,
      withdrawnAt: null,
    };
  }
  return null;
}

/**
 * Returns messages that have actually arrived (`'delivered'` or `'read'`) in `recipientId`'s
 * inbox at tick `at`. Strictly excludes `'draft'`, `'accepted'`, `'sent'`, `'unknown'`,
 * and messages withdrawn at or before `at`.
 */
export function listReadableInbox(
  tablesOrDraft: Tables | Draft,
  recipientId: EntityId,
  at: Tick,
  options?: { channel?: MessageChannel; from?: EntityId; onlyRead?: boolean }
): MessageRecord[] {
  demand(isNonNegativeInt(at), `invalid-tick:${String(at)}`);
  const raw = listGroupFrom<MessageRecord>(tablesOrDraft, `inbox:${recipientId}`);
  const out: MessageRecord[] = [];

  for (const m of raw) {
    if (options?.channel && m.channel !== options.channel) continue;
    if (options?.from && m.from !== options.from) continue;
    const projected = projectMessageAtTick(m, tablesOrDraft, at);
    if (!projected) continue;
    if (options?.onlyRead && projected.stage !== 'read') continue;
    out.push(projected);
  }

  return out.sort(
    (a, b) =>
      (a.deliveredAt ?? a.createdAt) - (b.deliveredAt ?? b.createdAt) ||
      a.id.localeCompare(b.id)
  );
}

// --- Promise & Appointment State Machine ---

function schedulePromiseTimer(draft: Draft, prom: PromiseRecord): void {
  const taskKey = `p:promise:${prom.id}`;
  if (
    prom.dueAt !== null &&
    prom.dueAt > draft.at &&
    ['proposed', 'acknowledged', 'agreed', 'rescheduled', 'due'].includes(prom.stage)
  ) {
    draft.schedule(taskKey, prom.dueAt, [`prom:${prom.id}`], {
      kind: 'promise_due',
      subject: prom.id,
      params: {
        promiseId: prom.id,
        proposer: prom.proposer,
        counterparty: prom.counterparty,
      },
    });
  } else {
    draft.unschedule(taskKey);
  }
}

export function proposePromise(
  draft: Draft,
  input: ProposePromiseInput
): PromiseRecord {
  demand(isValidEntityId(input.proposer), `invalid-proposer:${input.proposer}`);
  demand(
    isValidEntityId(input.counterparty),
    `invalid-counterparty:${input.counterparty}`
  );
  demand(input.proposer !== input.counterparty, 'self-promise');
  demand(
    typeof input.content === 'string' && input.content.trim().length > 0,
    'invalid-promise-content'
  );

  const dueAt = input.dueAt ?? null;
  if (dueAt !== null) {
    demand(isNonNegativeInt(dueAt) && dueAt > draft.at, `invalid-dueAt:${String(dueAt)}`);
  }

  const seq = allocatePromiseSeq(draft);
  const id = input.id ? normalizePromiseId(input.id) : `prom_${seq}`;
  demand(isValidEntityId(id), `invalid-promise-id:${id}`);
  demand(draft.read(`prom:${id}`) === null, `duplicate-promise:${id}`);

  const sourceRef = input.sourceRef ?? draft.id;
  demand(!draft.isRetired(sourceRef, draft.at), `retired-promise-source:${sourceRef}`);

  const record: PromiseRecord = {
    id,
    proposer: input.proposer,
    counterparty: input.counterparty,
    content: input.content,
    ...(input.placeId ? { placeId: input.placeId } : {}),
    createdAt: draft.at,
    dueAt,
    stage: 'proposed',
    updatedAt: draft.at,
    sourceRef,
    history: [
      {
        at: draft.at,
        stage: 'proposed',
        by: input.proposer,
        ...(input.note ? { note: input.note } : {}),
      },
    ],
  };

  draft.write(`prom:${id}`, record);
  schedulePromiseTimer(draft, record);
  return record;
}

function readEditablePromise(
  draft: Draft,
  promiseId: string,
  byActor: EntityId
): PromiseRecord {
  const id = normalizePromiseId(promiseId);
  const prom = draft.read<PromiseRecord>(`prom:${id}`);
  demand(prom !== null, `missing-promise:${id}`);
  demand(
    byActor === prom.proposer || byActor === prom.counterparty,
    `unauthorized-promise-actor:${byActor}`
  );
  demand(draft.at >= prom.updatedAt, 'promise-time-order');
  return prom;
}

export function acknowledgePromise(
  draft: Draft,
  promiseId: string,
  byActor: EntityId,
  note?: string
): PromiseRecord {
  const prom = readEditablePromise(draft, promiseId, byActor);
  demand(prom.stage === 'proposed', `invalid-promise-transition:${prom.stage}->acknowledged`);

  const updated: PromiseRecord = {
    ...prom,
    stage: 'acknowledged',
    updatedAt: draft.at,
    history: [
      ...prom.history,
      {
        at: draft.at,
        stage: 'acknowledged',
        by: byActor,
        ...(note ? { note } : {}),
      },
    ],
  };
  draft.write(`prom:${prom.id}`, updated);
  return updated;
}

export function agreePromise(
  draft: Draft,
  promiseId: string,
  byActor: EntityId,
  options?: { dueAt?: Tick | null; placeId?: EntityId; note?: string }
): PromiseRecord {
  const prom = readEditablePromise(draft, promiseId, byActor);
  demand(
    ['proposed', 'acknowledged', 'rescheduled'].includes(prom.stage),
    `invalid-promise-transition:${prom.stage}->agreed`
  );

  const dueAt = options?.dueAt !== undefined ? options.dueAt : prom.dueAt;
  if (dueAt !== null) {
    demand(isNonNegativeInt(dueAt) && dueAt > draft.at, `invalid-dueAt:${String(dueAt)}`);
  }

  const updated: PromiseRecord = {
    ...prom,
    ...(options?.placeId ? { placeId: options.placeId } : {}),
    dueAt,
    stage: 'agreed',
    updatedAt: draft.at,
    history: [
      ...prom.history,
      {
        at: draft.at,
        stage: 'agreed',
        by: byActor,
        ...(options?.note ? { note: options.note } : {}),
      },
    ],
  };
  draft.write(`prom:${prom.id}`, updated);
  schedulePromiseTimer(draft, updated);
  return updated;
}

export function reschedulePromise(
  draft: Draft,
  promiseId: string,
  byActor: EntityId,
  newDueAt: Tick,
  note?: string
): PromiseRecord {
  const prom = readEditablePromise(draft, promiseId, byActor);
  demand(
    ['proposed', 'acknowledged', 'agreed', 'due', 'missed', 'rescheduled'].includes(
      prom.stage
    ),
    `invalid-promise-transition:${prom.stage}->rescheduled`
  );
  demand(
    isNonNegativeInt(newDueAt) && newDueAt > draft.at,
    `invalid-reschedule-dueAt:${String(newDueAt)}`
  );

  const updated: PromiseRecord = {
    ...prom,
    dueAt: newDueAt,
    stage: 'rescheduled',
    updatedAt: draft.at,
    history: [
      ...prom.history,
      {
        at: draft.at,
        stage: 'rescheduled',
        by: byActor,
        ...(note ? { note } : {}),
      },
    ],
  };
  draft.write(`prom:${prom.id}`, updated);
  schedulePromiseTimer(draft, updated);
  return updated;
}

export function fulfillPromise(
  draft: Draft,
  promiseId: string,
  byActor: EntityId,
  note?: string
): PromiseRecord {
  const prom = readEditablePromise(draft, promiseId, byActor);
  demand(
    ['agreed', 'due', 'rescheduled'].includes(prom.stage),
    `invalid-promise-transition:${prom.stage}->fulfilled`
  );

  const updated: PromiseRecord = {
    ...prom,
    stage: 'fulfilled',
    updatedAt: draft.at,
    history: [
      ...prom.history,
      {
        at: draft.at,
        stage: 'fulfilled',
        by: byActor,
        ...(note ? { note } : {}),
      },
    ],
  };
  draft.write(`prom:${prom.id}`, updated);
  draft.unschedule(`p:promise:${prom.id}`);
  return updated;
}

export function cancelPromise(
  draft: Draft,
  promiseId: string,
  byActor: EntityId,
  note?: string
): PromiseRecord {
  const prom = readEditablePromise(draft, promiseId, byActor);
  demand(
    !['fulfilled', 'cancelled'].includes(prom.stage),
    `invalid-promise-transition:${prom.stage}->cancelled`
  );

  const updated: PromiseRecord = {
    ...prom,
    stage: 'cancelled',
    updatedAt: draft.at,
    history: [
      ...prom.history,
      {
        at: draft.at,
        stage: 'cancelled',
        by: byActor,
        ...(note ? { note } : {}),
      },
    ],
  };
  draft.write(`prom:${prom.id}`, updated);
  draft.unschedule(`p:promise:${prom.id}`);
  return updated;
}

/**
 * Settles due & overdue promises at `draft.at`:
 * - `agreed | rescheduled` with `dueAt === draft.at` (or within `graceTicks`) -> `'due'`
 *   (and schedules follow-up overdue check at `dueAt + graceTicks + 1`).
 * - `agreed | rescheduled | due` with `draft.at > dueAt + graceTicks` -> `'missed'`.
 */
export function checkDuePromises(
  draft: Draft,
  options: CheckDuePromisesOptions = {}
): PromiseRecord[] {
  const grace = Math.max(0, options.graceTicks ?? 0);
  const all = draft.entries<PromiseRecord>('promises:all');
  const changed: PromiseRecord[] = [];

  for (const prom of all) {
    if (prom.dueAt === null) continue;
    if (!['agreed', 'rescheduled', 'due'].includes(prom.stage)) continue;

    if (draft.at > prom.dueAt + grace) {
      const nextHistory = [...prom.history];
      if (prom.stage !== 'due') {
        nextHistory.push({
          at: prom.dueAt,
          stage: 'due',
          by: prom.proposer,
          note: 'reached-due-tick',
        });
      }
      nextHistory.push({
        at: draft.at,
        stage: 'missed',
        by: prom.proposer,
        note: 'deadline-elapsed',
      });
      const missed: PromiseRecord = {
        ...prom,
        stage: 'missed',
        updatedAt: draft.at,
        history: nextHistory,
      };
      draft.write(`prom:${prom.id}`, missed);
      draft.unschedule(`p:promise:${prom.id}`);
      changed.push(missed);
    } else if (draft.at >= prom.dueAt && prom.stage !== 'due') {
      const dueRec: PromiseRecord = {
        ...prom,
        stage: 'due',
        updatedAt: draft.at,
        history: [
          ...prom.history,
          {
            at: draft.at,
            stage: 'due',
            by: prom.proposer,
            note: 'due-now',
          },
        ],
      };
      draft.write(`prom:${prom.id}`, dueRec);
      draft.schedule(
        `p:promise:${prom.id}`,
        Math.max(draft.at + 1, prom.dueAt + grace + 1),
        [`prom:${prom.id}`],
        {
          kind: 'promise_overdue_check',
          subject: prom.id,
          params: { promiseId: prom.id },
        }
      );
      changed.push(dueRec);
    }
  }

  return changed;
}

export function listPromisesForActor(
  tablesOrDraft: Tables | Draft,
  actorId: EntityId,
  at: Tick,
  options?: { stages?: PromiseStage[] }
): PromiseRecord[] {
  const stageSet = options?.stages ? new Set(options.stages) : null;
  const raw = listGroupFrom<PromiseRecord>(tablesOrDraft, `promises:actor:${actorId}`);
  const out: PromiseRecord[] = [];

  for (const p of raw) {
    if (p.createdAt > at) continue;
    if (isKeyRetiredAt(tablesOrDraft, p.sourceRef, at)) continue;

    // Project historical stage at `at` from promise history
    let stageAt: PromiseStage = p.history[0]?.stage ?? p.stage;
    for (const h of p.history) {
      if (h.at <= at) stageAt = h.stage;
    }
    if (stageSet && !stageSet.has(stageAt)) continue;
    out.push({
      ...copy(p),
      stage: stageAt,
      history: p.history.filter((h) => h.at <= at).map((h) => copy(h)),
    });
  }

  return out.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}
