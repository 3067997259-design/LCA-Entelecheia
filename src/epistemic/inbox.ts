import type {
  BookId,
  BranchId,
  CitedRef,
  CrossWallState,
  DeliveryStage,
  EntityId,
  EntityState,
  MessageChannel,
  MessageRecord,
  ObservationRecord,
  PromiseRecord,
  PromiseStage,
  RetirementStamp,
  ScheduleInstanceRecord,
  ScheduleInstanceStatus,
  StructuredCitedRef,
  Tick,
  TimeGranularity,
} from '../types.ts';
import {
  copy,
  demand,
  Draft,
  isNonNegativeInt,
  isValidEntityId,
  scheduleReactiveInterruptTask,
  Tables,
} from '../kernel/index.ts';

export interface SeatValidationContext {
  from: EntityId;
  to: EntityId;
  recipients?: EntityId[];
  channel: MessageChannel;
  seatActorId?: EntityId;
  borrowSessionId?: string;
}

export type SeatValidator = (ctx: SeatValidationContext) => boolean;

export interface SaveDraftMessageInput {
  id?: string;
  book?: BookId;
  branch?: BranchId;
  channel: MessageChannel;
  from: EntityId;
  to: EntityId;
  recipients?: EntityId[];
  body: string;
  citedRefs?: CitedRef[];
  addressVersion?: number;
  sourceId?: string;
  seatActorId?: EntityId;
  borrowSessionId?: string;
  seatValidator?: SeatValidator;
}

export interface SubmitMessageInput extends SaveDraftMessageInput {
  draftId?: string;
}

export interface AdvanceMessageOptions {
  readerId?: EntityId;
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

export interface ListDraftMessagesOptions {
  at?: Tick;
  book?: BookId;
  branch?: BranchId;
  seatActorId?: EntityId;
  borrowSessionId?: string;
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

export interface ReschedulePromiseOptions {
  note?: string;
  newPlaceId?: EntityId;
}

export interface FulfillPromiseOptions {
  note?: string;
  evidenceSeq?: number;
  observationId?: string;
  artifactRef?: string;
}

export interface CheckDuePromisesOptions {
  graceTicks?: number;
}

export interface RecordScheduleInstanceInput {
  id?: string;
  actorId: EntityId;
  title: string;
  placeId?: EntityId;
  plannedAt?: Tick;
  dueAt?: Tick | null;
  status?: ScheduleInstanceStatus;
  eventSeq?: number;
  observationId?: string;
  artifactRef?: string;
  note?: string;
}

const VALID_CHANNELS = new Set<MessageChannel>(['dm', 'say', 'letter', 'board', 'group']);
const VALID_SCHEDULE_STATUSES = new Set<ScheduleInstanceStatus>([
  'planned',
  'happened',
  'cut_short',
  'missed',
  'skipped',
]);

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
  return draft.allocateMessageSeq();
}

function allocatePromiseSeq(draft: Draft): number {
  return draft.allocatePromiseSeq();
}

export function extractCitedRefKey(ref: CitedRef): string {
  return typeof ref === 'string' ? ref : ref.ref;
}

function citedRefSignature(ref: CitedRef): string {
  if (typeof ref === 'string') return `s:${ref}`;
  return [
    'o',
    ref.ref,
    ref.entityId ?? '',
    ref.atTick ?? '',
    ref.stateRevision ?? '',
    ref.pageId ?? '',
    ref.artifactVariant ?? '',
  ].join('|');
}

export function normalizeCitedRefs(refs?: CitedRef[]): CitedRef[] {
  if (!refs || refs.length === 0) return [];
  const seen = new Set<string>();
  const out: CitedRef[] = [];
  for (const raw of refs) {
    if (typeof raw === 'string') {
      const sig = citedRefSignature(raw);
      if (!seen.has(sig)) {
        seen.add(sig);
        out.push(raw);
      }
    } else if (raw && typeof raw === 'object') {
      const cleaned: StructuredCitedRef = {
        ref: raw.ref,
        ...(raw.entityId !== undefined ? { entityId: raw.entityId } : {}),
        ...(raw.atTick !== undefined ? { atTick: raw.atTick } : {}),
        ...(raw.stateRevision !== undefined ? { stateRevision: raw.stateRevision } : {}),
        ...(raw.pageId !== undefined ? { pageId: raw.pageId } : {}),
        ...(raw.artifactVariant !== undefined ? { artifactVariant: raw.artifactVariant } : {}),
      };
      const sig = citedRefSignature(cleaned);
      if (!seen.has(sig)) {
        seen.add(sig);
        out.push(cleaned);
      }
    }
  }
  return out;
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
  channel: MessageChannel,
  recipients?: EntityId[]
): EntityId[] | undefined {
  // Bodiless writer 'w' and any resident ID are valid without requiring physical coordinates
  demand(isValidEntityId(from), `invalid-sender:${String(from)}`);
  demand(isValidEntityId(to), `invalid-recipient:${String(to)}`);
  demand(from !== to, 'self-message');
  demand(VALID_CHANNELS.has(channel), `invalid-channel:${String(channel)}`);
  if (recipients && recipients.length > 0) {
    const uniq: EntityId[] = [];
    const seen = new Set<EntityId>();
    for (const r of [to, ...recipients]) {
      demand(isValidEntityId(r), `invalid-recipient:${String(r)}`);
      demand(r !== from, 'self-message');
      if (!seen.has(r)) {
        seen.add(r);
        uniq.push(r);
      }
    }
    return uniq;
  }
  return undefined;
}

function assertCitedRefsActive(draft: Draft, citedRefs: CitedRef[]): void {
  for (const item of citedRefs) {
    const ref = extractCitedRefKey(item);
    demand(typeof ref === 'string' && ref.length > 0, 'invalid-cited-ref');
    demand(!draft.isRetired(ref, draft.at), `retired-cited-ref:${ref}`);
  }
}

function checkWriterSeatHook(
  input: SaveDraftMessageInput,
  normalizedRecipients?: EntityId[]
): void {
  if (!input.seatValidator) return;
  const involvesWriter =
    input.from === 'w' ||
    input.to === 'w' ||
    Boolean(normalizedRecipients?.includes('w'));
  if (involvesWriter) {
    const allowed = input.seatValidator({
      from: input.from,
      to: input.to,
      ...(normalizedRecipients ? { recipients: normalizedRecipients } : {}),
      channel: input.channel,
      ...(input.seatActorId ? { seatActorId: input.seatActorId } : {}),
      ...(input.borrowSessionId ? { borrowSessionId: input.borrowSessionId } : {}),
    });
    demand(allowed, 'seat-validation-failed');
  }
}

/**
 * Channel & Recipient Draft Isolation (`H05`, `P1-5`):
 * Stores `stage: 'draft'` indexed under `drafts:<from>:<to>:<channel>` and full scope key
 * `drafts:scope:<book>:<branch>:<from>:<to>:<channel>:<seatActorId>:<borrowSessionId>`.
 * Never enters recipients' readable inbox and never creates any `heard` observation.
 */
export function saveDraftMessage(
  draft: Draft,
  input: SaveDraftMessageInput
): MessageRecord {
  const normalizedRecipients = assertValidMessageParticipants(
    input.from,
    input.to,
    input.channel,
    input.recipients
  );
  checkWriterSeatHook(input, normalizedRecipients);
  demand(typeof input.body === 'string', 'invalid-body');
  const citedRefs = normalizeCitedRefs(input.citedRefs);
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
          existing.branch === branch &&
          (existing.seatActorId ?? undefined) === input.seatActorId &&
          (existing.borrowSessionId ?? undefined) === input.borrowSessionId,
        'draft-scope-mismatch'
      );
      const updated: MessageRecord = {
        ...existing,
        ...(normalizedRecipients ? { recipients: normalizedRecipients } : {}),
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
    ...(normalizedRecipients ? { recipients: normalizedRecipients } : {}),
    body: input.body,
    citedRefs,
    createdAt: draft.at,
    updatedAt: draft.at,
    stage: 'draft',
    submittedAt: null,
    deliveredAt: null,
    readAt: null,
    withdrawnAt: null,
    revision: 1,
    addressVersion: input.addressVersion ?? 1,
    ...(input.sourceId !== undefined ? { sourceId: input.sourceId } : {}),
    ...(input.seatActorId !== undefined ? { seatActorId: input.seatActorId } : {}),
    ...(input.borrowSessionId !== undefined ? { borrowSessionId: input.borrowSessionId } : {}),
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
    if (typeof messageIdOrInput === 'object' && messageIdOrInput.seatValidator) {
      checkWriterSeatHook(
        {
          ...messageIdOrInput,
          from: existing.from,
          to: existing.to,
          channel: existing.channel,
          seatActorId: messageIdOrInput.seatActorId ?? existing.seatActorId,
          borrowSessionId: messageIdOrInput.borrowSessionId ?? existing.borrowSessionId,
        },
        existing.recipients
      );
    }
    assertCitedRefsActive(draft, existing.citedRefs);

    const updated: MessageRecord = {
      ...existing,
      ...(typeof messageIdOrInput === 'object' && messageIdOrInput.body !== undefined
        ? { body: messageIdOrInput.body }
        : {}),
      stage: 'accepted',
      submittedAt: draft.at,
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
    const ref = extractCitedRefKey(msg.citedRefs[0]);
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

  // Idempotent replay at identical stage & timestamp, or secondary recipient read on multi-recipient message
  const allRecipients = [
    ...new Set([msg.to, ...(msg.recipients ?? [])].filter((r) => r !== msg.from)),
  ];
  const isAdditionalMultiRead =
    msg.stage === 'read' &&
    nextStage === 'read' &&
    Boolean(options?.readerId) &&
    allRecipients.includes(options!.readerId!);

  if (msg.stage === nextStage && msg.updatedAt === draft.at && !isAdditionalMultiRead) {
    return msg;
  }

  if (!isAdditionalMultiRead) {
    demand(
      canTransitionDeliveryStage(msg.stage, nextStage),
      `invalid-delivery-transition:${msg.stage}->${nextStage}`
    );
  }
  assertCitedRefsActive(draft, msg.citedRefs);

  const updated: MessageRecord = {
    ...msg,
    stage: nextStage,
    updatedAt: draft.at,
    revision: msg.revision + 1,
    ...(nextStage === 'delivered' ? { deliveredAt: draft.at } : {}),
    ...(nextStage === 'read' ? { readAt: msg.readAt ?? draft.at } : {}),
  };
  draft.write(`m:${id}`, updated);

  if (nextStage === 'read') {
    const rootSourceId = resolveMessageRootSourceId(draft, updated, options);
    let inferredTopic = options?.topic;
    let inferredSubject = options?.subject;
    let inferredAspect = options?.aspect;

    if ((!inferredTopic || !inferredSubject) && updated.citedRefs.length === 1) {
      const ref = extractCitedRefKey(updated.citedRefs[0]);
      const obsKey = ref.startsWith('o:') ? ref : `o:${ref}`;
      const citedObs = draft.read<ObservationRecord>(obsKey);
      if (citedObs) {
        inferredTopic = inferredTopic ?? citedObs.topic;
        inferredSubject = inferredSubject ?? citedObs.subject;
        inferredAspect = inferredAspect ?? citedObs.aspect;
      }
    }

    const readers = options?.readerId
      ? (demand(allRecipients.includes(options.readerId), `unauthorized-reader:${options.readerId}`),
        [options.readerId])
      : allRecipients;

    for (const reader of readers) {
      draft.notice({
        id: `${reader}:m:${updated.id}:heard`,
        who: reader,
        at: draft.at,
        mode: 'heard',
        topic: inferredTopic ?? 'message',
        subject: inferredSubject ?? updated.id,
        ...(inferredAspect ? { aspect: inferredAspect } : {}),
        detail: {
          messageId: updated.id,
          from: updated.from,
          to: updated.to,
          ...(updated.recipients ? { recipients: [...updated.recipients] } : {}),
          channel: updated.channel,
          body: updated.body,
          citedRefs: copy(updated.citedRefs),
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
  }

  if (nextStage === 'delivered' || nextStage === 'read') {
    const interruptTargets =
      nextStage === 'read' && options?.readerId ? [options.readerId] : allRecipients;
    for (const recipient of interruptTargets) {
      scheduleReactiveInterruptTask(
        draft,
        recipient,
        draft.at + 1,
        {
          source: 'message',
          ref: `m:${updated.id}`,
          topic: `message_${nextStage}`,
          salience: Math.max(2, options?.salience ?? 2),
          fromActorId: updated.from,
        },
        {
          dedupeKey: `message:${updated.id}`,
          windowId: `interrupt_msg_${recipient}_${updated.id}`,
        }
      );
    }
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
  atOrOptions?: Tick | ListDraftMessagesOptions
): MessageRecord[] {
  const opts: ListDraftMessagesOptions =
    typeof atOrOptions === 'number' ? { at: atOrOptions } : (atOrOptions ?? {});
  const at = opts.at;

  const group = listGroupFrom<MessageRecord>(
    tablesOrDraft,
    `drafts:${from}:${to}:${channel}`
  );
  const out: MessageRecord[] = [];
  for (const m of group) {
    if (opts.book !== undefined && m.book !== opts.book) continue;
    if (opts.branch !== undefined && m.branch !== opts.branch) continue;
    if (opts.seatActorId !== undefined && m.seatActorId !== opts.seatActorId) continue;
    if (opts.borrowSessionId !== undefined && m.borrowSessionId !== opts.borrowSessionId) continue;

    if (at !== undefined) {
      if (m.createdAt > at) continue;
      if (isKeyRetiredAt(tablesOrDraft, `m:${m.id}`, at)) continue;
      if (m.withdrawnAt != null && m.withdrawnAt <= at) continue;
      // Historical projection: was still a draft at `at` if not yet submitted by `at`
      const wasDraftAt =
        m.submittedAt !== undefined && m.submittedAt !== null
          ? m.submittedAt > at
          : m.stage === 'draft';
      if (!wasDraftAt) continue;
      out.push({
        ...copy(m),
        stage: 'draft',
        submittedAt: null,
        deliveredAt: null,
        readAt: null,
        withdrawnAt: null,
      });
    } else if (m.stage === 'draft') {
      out.push(copy(m));
    }
  }
  return out.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

function projectMessageAtTick(
  msg: MessageRecord,
  store: Tables | Draft,
  at: Tick,
  recipientId: EntityId
): MessageRecord | null {
  if (msg.createdAt > at) return null;
  if (isKeyRetiredAt(store, `m:${msg.id}`, at)) return null;
  if (msg.withdrawnAt !== null && msg.withdrawnAt !== undefined && msg.withdrawnAt <= at) {
    return null;
  }

  // Reconstruct stage as of `at` for delivered/read messages
  // The shared message timestamp records the first reader only. A multi-
  // recipient message becomes usable for each reader at their own receipt.
  const readKey = `o:${recipientId}:m:${msg.id}:heard`;
  const readAt = msg.recipients?.length
    ? (store instanceof Draft
      ? store.read<ObservationRecord>(readKey)
      : store.getRecord<ObservationRecord>(readKey))?.at
    : msg.readAt;
  if (readAt != null && readAt <= at) {
    return {
      ...copy(msg),
      stage: 'read',
      readAt,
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
    const projected = projectMessageAtTick(m, tablesOrDraft, at, recipientId);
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
        newDueAt: dueAt,
        ...(input.placeId ? { newPlaceId: input.placeId } : {}),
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
        ...(options?.dueAt !== undefined ? { oldDueAt: prom.dueAt, newDueAt: dueAt } : {}),
        ...(options?.placeId !== undefined
          ? { oldPlaceId: prom.placeId ?? null, newPlaceId: options.placeId }
          : {}),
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
  noteOrOptions?: string | ReschedulePromiseOptions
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

  const opts: ReschedulePromiseOptions =
    typeof noteOrOptions === 'string' ? { note: noteOrOptions } : (noteOrOptions ?? {});

  const updated: PromiseRecord = {
    ...prom,
    ...(opts.newPlaceId !== undefined ? { placeId: opts.newPlaceId } : {}),
    dueAt: newDueAt,
    stage: 'rescheduled',
    updatedAt: draft.at,
    history: [
      ...prom.history,
      {
        at: draft.at,
        stage: 'rescheduled',
        by: byActor,
        oldDueAt: prom.dueAt,
        newDueAt,
        ...(opts.newPlaceId !== undefined
          ? { oldPlaceId: prom.placeId ?? null, newPlaceId: opts.newPlaceId }
          : {}),
        ...(opts.note ? { note: opts.note } : {}),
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
  noteOrEvidence?: string | FulfillPromiseOptions
): PromiseRecord {
  const prom = readEditablePromise(draft, promiseId, byActor);
  demand(
    ['agreed', 'due', 'rescheduled'].includes(prom.stage),
    `invalid-promise-transition:${prom.stage}->fulfilled`
  );

  const opts: FulfillPromiseOptions =
    typeof noteOrEvidence === 'string' ? { note: noteOrEvidence } : (noteOrEvidence ?? {});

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
        ...(opts.note ? { note: opts.note } : {}),
        ...(opts.evidenceSeq !== undefined ? { evidenceSeq: opts.evidenceSeq } : {}),
        ...(opts.observationId !== undefined ? { observationId: opts.observationId } : {}),
        ...(opts.artifactRef !== undefined ? { artifactRef: opts.artifactRef } : {}),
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
          by: 'clock',
          note: 'reached-due-tick',
        });
      }
      nextHistory.push({
        at: draft.at,
        stage: 'missed',
        by: 'clock',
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
            by: 'clock',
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

    // Project exact historical stage, dueAt, and placeId at `at` without future leakage
    let dueAtAt: Tick | null = p.dueAt;
    let placeIdAt: EntityId | undefined = p.placeId;
    for (let i = p.history.length - 1; i >= 0; i--) {
      const h = p.history[i];
      if (h.at > at) {
        if (h.oldDueAt !== undefined) dueAtAt = h.oldDueAt;
        if (h.oldPlaceId !== undefined) placeIdAt = h.oldPlaceId ?? undefined;
      }
    }

    let stageAt: PromiseStage = p.history[0]?.stage ?? p.stage;
    for (const h of p.history) {
      if (h.at <= at) {
        stageAt = h.stage;
        if (h.newDueAt !== undefined) dueAtAt = h.newDueAt;
        if (h.newPlaceId !== undefined) placeIdAt = h.newPlaceId ?? undefined;
      }
    }
    if (stageSet && !stageSet.has(stageAt)) continue;
    const projected: PromiseRecord = {
      ...copy(p),
      dueAt: dueAtAt,
      stage: stageAt,
      history: p.history.filter((h) => h.at <= at).map((h) => copy(h)),
    };
    if (placeIdAt !== undefined) {
      projected.placeId = placeIdAt;
    } else {
      delete projected.placeId;
    }
    out.push(projected);
  }

  return out.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

// --- Single-Actor Schedule Instance Ledger (`P1-6`) ---

export function recordScheduleInstance(
  draft: Draft,
  input: RecordScheduleInstanceInput
): ScheduleInstanceRecord {
  demand(isValidEntityId(input.actorId), `invalid-actor:${String(input.actorId)}`);
  demand(typeof input.title === 'string' && input.title.trim().length > 0, 'invalid-schedule-title');
  const status: ScheduleInstanceStatus = input.status ?? 'planned';
  demand(VALID_SCHEDULE_STATUSES.has(status), `invalid-schedule-status:${String(status)}`);

  const seq = draft.allocateScheduleSeq();
  const id = input.id ? (input.id.startsWith('sched:') ? input.id.slice(6) : input.id) : `sched_${seq}`;
  demand(isValidEntityId(id), `invalid-schedule-id:${id}`);
  demand(draft.read(`sched:${id}`) === null, `duplicate-schedule:${id}`);

  const record: ScheduleInstanceRecord = {
    id,
    actorId: input.actorId,
    title: input.title.trim(),
    ...(input.placeId ? { placeId: input.placeId } : {}),
    plannedAt: input.plannedAt ?? draft.at,
    dueAt: input.dueAt ?? null,
    status,
    updatedAt: draft.at,
    ...(input.eventSeq !== undefined ? { eventSeq: input.eventSeq } : {}),
    ...(input.observationId !== undefined ? { observationId: input.observationId } : {}),
    ...(input.artifactRef !== undefined ? { artifactRef: input.artifactRef } : {}),
    ...(input.note !== undefined ? { note: input.note } : {}),
  };
  draft.write(`sched:${id}`, record);
  return record;
}

export function updateScheduleInstance(
  draft: Draft,
  scheduleId: string,
  patch: {
    status?: ScheduleInstanceStatus;
    eventSeq?: number;
    observationId?: string;
    artifactRef?: string;
    note?: string;
  }
): ScheduleInstanceRecord {
  const id = scheduleId.startsWith('sched:') ? scheduleId.slice(6) : scheduleId;
  const existing = draft.read<ScheduleInstanceRecord>(`sched:${id}`);
  demand(existing !== null, `missing-schedule:${id}`);
  if (patch.status !== undefined) {
    demand(VALID_SCHEDULE_STATUSES.has(patch.status), `invalid-schedule-status:${String(patch.status)}`);
  }
  const updated: ScheduleInstanceRecord = {
    ...existing,
    ...(patch.status !== undefined ? { status: patch.status } : {}),
    ...(patch.eventSeq !== undefined ? { eventSeq: patch.eventSeq } : {}),
    ...(patch.observationId !== undefined ? { observationId: patch.observationId } : {}),
    ...(patch.artifactRef !== undefined ? { artifactRef: patch.artifactRef } : {}),
    ...(patch.note !== undefined ? { note: patch.note } : {}),
    updatedAt: draft.at,
  };
  draft.write(`sched:${id}`, updated);
  return updated;
}

export function listScheduleInstancesForActor(
  tablesOrDraft: Tables | Draft,
  actorId: EntityId,
  at?: Tick,
  options?: { statuses?: ScheduleInstanceStatus[] }
): ScheduleInstanceRecord[] {
  const statusSet = options?.statuses ? new Set(options.statuses) : null;
  const raw = listGroupFrom<ScheduleInstanceRecord>(tablesOrDraft, `schedules:actor:${actorId}`);
  return raw
    .filter((s) => {
      if (at !== undefined && s.plannedAt > at) return false;
      if (statusSet && !statusSet.has(s.status)) return false;
      return true;
    })
    .map((s) => copy(s))
    .sort((a, b) => a.plannedAt - b.plannedAt || a.id.localeCompare(b.id));
}

// --- Cross-Wall Epistemic Flags (`P1-6`, Act 6) ---

export function setCrossWallState(
  draft: Draft,
  actorId: EntityId,
  patch: Partial<CrossWallState>
): EntityState {
  const ent = draft.entity(actorId);
  demand(ent !== null, `missing-entity:${actorId}`);
  const prev: CrossWallState = ent.crossWall ?? {
    knowsWriterExists: null,
    willingToTalkToWriter: false,
  };
  const next: CrossWallState = {
    knowsWriterExists:
      patch.knowsWriterExists !== undefined
        ? patch.knowsWriterExists
          ? { sinceAt: patch.knowsWriterExists.sinceAt, basis: patch.knowsWriterExists.basis }
          : null
        : prev.knowsWriterExists ?? null,
    willingToTalkToWriter: patch.willingToTalkToWriter ?? prev.willingToTalkToWriter ?? false,
  };
  return draft.alter(actorId, {}, { crossWall: next });
}

export function getCrossWallState(
  tablesOrDraft: Tables | Draft,
  actorId: EntityId
): CrossWallState {
  const ent =
    tablesOrDraft instanceof Draft
      ? tablesOrDraft.entity(actorId)
      : tablesOrDraft.getRecord<EntityState>(`e:${actorId}`);
  if (!ent?.crossWall) {
    return {
      knowsWriterExists: null,
      willingToTalkToWriter: false,
    };
  }
  return copy(ent.crossWall);
}
