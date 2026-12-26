import type {
  AffordanceVerb,
  CapabilityName,
  ConsequenceTier,
  EntityId,
  M1SpeechActOutput,
  M2DecisionOutput,
  M3NeutralLayoutOutput,
  M4PublicOpportunityOutput,
  M5SpeechOutput,
  M6NarrationOutput,
  M6ShotCandidate,
  ModelUsageReceipt,
  ObservationRecord,
} from '../types.ts';
import type {
  DecisionViewSlice,
  NeutralLayoutViewSlice,
  PublicWindowViewSlice,
} from '../epistemic/index.ts';
import { projectObservationWindow, sliceForShot } from '../epistemic/index.ts';
import { copy, demand, isPrivateVKey } from '../kernel/index.ts';
import { ModelCallError, ModelGateway } from './providers.ts';
import {
  getRestraintSystemRules,
  type M5GuardResult,
  MotifCooldownLedger,
  stripMoralizingCliches,
  validateM5Speech,
} from './guards.ts';
import {
  type M1TaskInput,
  type M2TaskInput,
  type M5TaskInput,
  type M6TaskInput,
  solveM1Offline,
  solveM2Offline,
  solveM3Offline,
  solveM4Offline,
  solveM5Offline,
  solveM6Offline,
} from './offline-brain.ts';
import {
  bindUpstreamSpeechCitations,
  computePromptEchoRatio,
  detectStageDirectionCliches,
  groundOpenIntentToAffordance,
  projectInboundPerception,
  selectMomentsTwoStepLens,
  stripStageDirectionParentheticals,
} from '../living/index.ts';

export type TaskPromptMode = 'living_v2' | 'legacy_v1';

export interface TaskRunOptions {
  confirmedByUser?: boolean;
  signal?: AbortSignal;
  ceiling?: ConsequenceTier;
  fallbackToOffline?: boolean;
  maxOutputTokens?: number;
  actorId?: string;
  bucket?: 'work' | 'autonomous';
  purpose?: string;
  promptMode?: TaskPromptMode;
  worldSeed?: string | number;
  shellBreakPartialKnot?: string | null;
}

const RETHROW_GATEWAY_CODES = new Set([
  'unconfirmed_paid_call',
  'budget_requests_exceeded',
  'budget_tokens_exceeded',
  'cancelled',
  'timeout',
  'network',
  'configuration',
  'delegate_missing',
  'invalid_api_key',
  'authentication_error',
  'permission_error',
  'rate_limit_exceeded',
  'rate_limit_error',
  'insufficient_quota',
  'RESOURCE_EXHAUSTED',
  'UNAUTHENTICATED',
  'PERMISSION_DENIED',
  'UNAVAILABLE',
]);

const ROUTINE_MOVEMENT_TOPICS = new Set(['arrive', 'depart', 'scene_presence']);

function compactObservationDetailForPrompt(
  topic: string,
  detail: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  if (!detail) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(detail)) {
    if (v === undefined || v === null || isPrivateVKey(k)) continue;
    if (k === 'presentEntityIds' && ROUTINE_MOVEMENT_TOPICS.has(topic)) {
      continue;
    }
    if (k === 'v' && topic === 'scene_presence') {
      continue;
    }
    if (k === 'v' && typeof v === 'object' && !Array.isArray(v)) {
      const compactV: Record<string, string | number | boolean> = {};
      let count = 0;
      for (const [vk, vv] of Object.entries(v as Record<string, unknown>)) {
        if (isPrivateVKey(vk)) continue;
        if (typeof vv === 'string' || typeof vv === 'number' || typeof vv === 'boolean') {
          compactV[vk] = vv;
          count += 1;
          if (count >= 5) break;
        }
      }
      if (count > 0) out[k] = compactV;
      continue;
    }
    if (Array.isArray(v)) {
      out[k] = v.length > 6 ? v.slice(0, 6) : v;
    } else {
      out[k] = v;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Wire-only compaction for M2/M5 prompt serialization.
 * Preserves epistemic provenance (`ref`, `at`, `placeId`, `mode`, `topic`, `subject`,
 * `aspect`, `viaActor`, `salience`, compact `detail`) while omitting redundant metadata
 * and routine `presentEntityIds` lists. Never mutates `Tables`, SQLite, or validator inputs.
 */
export function compactObservationForPrompt(
  obs: ObservationRecord,
  currentPlaceId?: EntityId | null
): Record<string, unknown> {
  const compactDetail = compactObservationDetailForPrompt(obs.topic, obs.detail);
  const crossPlace = Boolean(currentPlaceId && obs.placeId && obs.placeId !== currentPlaceId);
  return {
    ref: obs.ref,
    at: obs.at,
    ...(obs.placeId ? { placeId: obs.placeId } : {}),
    ...(crossPlace ? { inCurrentPlace: false } : {}),
    mode: obs.mode,
    topic: obs.topic,
    subject: obs.subject,
    ...(obs.aspect ? { aspect: obs.aspect } : {}),
    ...(obs.viaActor ? { viaActor: obs.viaActor } : {}),
    salience: obs.salience,
    ...(compactDetail ? { detail: compactDetail } : {}),
  };
}

export function compactDecisionSliceForPrompt(slice: DecisionViewSlice): Record<string, unknown> {
  const { entityToLocalCode: _omitted, observations, ...rest } = slice;
  return {
    ...rest,
    // Keep the view's recency/salience policy when tightening the wire budget.
    observations: projectObservationWindow(observations, 8).map((obs) =>
      compactObservationForPrompt(obs, slice.placeId)
    ),
  };
}

function shouldRethrowGatewayError(err: unknown, gateway?: ModelGateway): boolean {
  if (err instanceof Error && err.name === 'AbortError') {
    return true;
  }
  if (err instanceof ModelCallError) {
    return RETHROW_GATEWAY_CODES.has(err.code);
  }
  if (gateway?.mode === 'delegate') {
    // Never swallow host delegate errors (budget, auth, cancellation, quota) into offline fallback
    return true;
  }
  if (
    err &&
    typeof err === 'object' &&
    ('code' in err || 'status' in err)
  ) {
    return true;
  }
  return false;
}

function offlineReceipt(
  task: ModelUsageReceipt['task'],
  fallbackUsed = false
): ModelUsageReceipt {
  return {
    task,
    mode: 'offline',
    model: 'offline-heuristic',
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    reasoningTokens: null,
    latencyMs: 0,
    fallbackUsed,
  };
}

function buildSystemPrompt(baseInstruction: string, ceiling?: ConsequenceTier): string {
  const restraint = ceiling ? getRestraintSystemRules(ceiling) : [];
  if (restraint.length === 0) return baseInstruction;
  return `${baseInstruction}\n【高烈度克制硬约束】\n${restraint.join('\n')}`;
}

// --- M1: Speech Act Decomposition ---

const M1_VALID_INTENTS = new Set<M1SpeechActOutput['intent']>([
  'inform',
  'ask',
  'propose_promise',
  'request_borrow',
  'greet',
  'chat',
]);

export function validateM1Output(
  candidate: unknown,
  input: M1TaskInput
): M1SpeechActOutput | null {
  if (!candidate || typeof candidate !== 'object') return null;
  const c = candidate as Record<string, unknown>;
  if (typeof c.intent !== 'string' || !M1_VALID_INTENTS.has(c.intent as M1SpeechActOutput['intent'])) {
    return null;
  }
  if (!Array.isArray(c.topics) || !c.topics.every((t) => typeof t === 'string')) {
    return null;
  }
  if (!Array.isArray(c.claims)) return null;

  if (input.allowedTopics && input.allowedTopics.length > 0) {
    const allow = new Set(input.allowedTopics);
    if (c.topics.some((t) => !allow.has(t as string))) return null;
  }

  return {
    intent: c.intent as M1SpeechActOutput['intent'],
    topics: [...(c.topics as string[])],
    claims: (c.claims as Array<Record<string, unknown>>)
      .filter((cl) => cl && typeof cl.subject === 'string' && typeof cl.predicate === 'string')
      .map((cl) => ({
        subject: cl.subject as string,
        predicate: cl.predicate as string,
        ...(cl.value !== undefined ? { value: cl.value as M1SpeechActOutput['claims'][0]['value'] } : {}),
      })),
    questionTarget: typeof c.questionTarget === 'string' ? c.questionTarget : null,
    proposedDueOffsetTicks:
      typeof c.proposedDueOffsetTicks === 'number' && Number.isFinite(c.proposedDueOffsetTicks)
        ? c.proposedDueOffsetTicks
        : null,
  };
}

export async function runM1SpeechAct(
  input: M1TaskInput,
  gateway?: ModelGateway,
  options: TaskRunOptions = {}
): Promise<{ output: M1SpeechActOutput; receipt: ModelUsageReceipt }> {
  if (!gateway || gateway.mode === 'offline') {
    return { output: solveM1Offline(input), receipt: offlineReceipt('M1', false) };
  }

  try {
    const { data, receipt } = await gateway.callJson<M1SpeechActOutput>({
      task: 'M1',
      systemPrompt: buildSystemPrompt(
        [
          '你是 M1 话语意图拆解器。只输出合法 JSON 对象，不得包含解释或 Markdown 代码块：',
          '{ "intent": "inform"|"ask"|"propose_promise"|"request_borrow"|"greet"|"chat", "topics": ["string"], "claims": [{ "subject": "string", "predicate": "string", "value"?: string|number|boolean|null }], "questionTarget": string|null, "proposedDueOffsetTicks": number|null }。',
          '若输入包含 allowedTopics，topics 每项都必须严格取自 allowedTopics。严禁把听说升级为亲见事实。',
        ].join('\n'),
        options.ceiling
      ),
      userPayload: input,
      confirmedByUser: options.confirmedByUser,
      signal: options.signal,
      maxOutputTokens: options.maxOutputTokens,
      actorId: options.actorId,
      bucket: options.bucket ?? 'autonomous',
      purpose: options.purpose ?? 'world',
    });
    const validated = validateM1Output(data, input);
    if (validated) {
      return { output: validated, receipt };
    }
    if (options.fallbackToOffline === false) {
      throw new ModelCallError({
        code: 'format',
        reason: '⚠ M1 输出未通过意图与主题白名单校验',
        receipt,
        validationErrors: ['invalid-m1-output'],
        rejectedCandidate: data,
      });
    }
    return {
      output: solveM1Offline(input),
      receipt: { ...receipt, fallbackUsed: true },
    };
  } catch (err) {
    if (shouldRethrowGatewayError(err, gateway) || options.fallbackToOffline === false) {
      throw err;
    }
    return { output: solveM1Offline(input), receipt: offlineReceipt('M1', true) };
  }
}

// --- M2: Resident Action & Conditional Plan Decision ---

function resolveLocalCodeArg(val: unknown, slice: DecisionViewSlice): unknown {
  if (typeof val === 'string' && Object.hasOwn(slice.localCodeMap, val)) {
    return slice.localCodeMap[val];
  }
  if (Array.isArray(val)) {
    return val.map((item) => resolveLocalCodeArg(item, slice));
  }
  return val;
}

export interface M2ValidationReport {
  valid: boolean;
  output: M2DecisionOutput | null;
  violations: string[];
}

const M2_TOP_LEVEL_META_KEYS = new Set(['op', 'args', 'reason', 'conditionalPlan']);

const M2_REQUIRED_FIELD_ALIASES: Record<string, readonly string[]> = {
  toPlaceId: ['placeId', 'targetId', 'to'],
  targetActorId: ['targetId', 'to', 'actorId'],
  stationId: ['targetId', 'placeId'],
  counterparty: ['targetActorId', 'targetId', 'to'],
  studentId: ['targetActorId', 'targetId', 'to'],
  itemId: ['targetId'],
  sourceId: ['targetId', 'itemId'],
  requestId: ['targetId'],
  promiseId: ['targetId'],
  targetId: ['itemId', 'entityId', 'placeId'],
};

function applyDeterministicM2ArgAliases(
  verb: AffordanceVerb,
  resolvedArgs: Record<string, unknown>
): void {
  const declaredFields = new Set<string>([
    ...verb.requiredFields,
    ...(verb.optionalFields ?? []),
  ]);
  for (const reqField of verb.requiredFields) {
    if (Object.hasOwn(resolvedArgs, reqField) && resolvedArgs[reqField] !== undefined) {
      continue;
    }
    const aliases = M2_REQUIRED_FIELD_ALIASES[reqField];
    if (!aliases) continue;
    for (const aliasKey of aliases) {
      if (declaredFields.has(aliasKey)) continue;
      if (Object.hasOwn(resolvedArgs, aliasKey) && resolvedArgs[aliasKey] !== undefined) {
        resolvedArgs[reqField] = resolvedArgs[aliasKey];
        delete resolvedArgs[aliasKey];
        break;
      }
    }
  }
}

function getVerbTargetFields(op: string): readonly string[] {
  switch (op) {
    case 'move':
    case 'detour':
      return ['toPlaceId'];
    case 'inspect':
    case 'observe':
    case 'open':
    case 'close':
    case 'disperse':
    case 'wrapProtect':
    case 'repair':
      return ['targetId'];
    case 'exploreFrontier':
      return ['frontierId', 'targetId'];
    case 'take':
    case 'borrow':
    case 'giveBack':
      return ['itemId'];
    case 'place':
      return ['baseId', 'baseIds'];
    case 'putInside':
      return ['containerId'];
    case 'collectSample':
      return ['sourceId'];
    case 'answerBorrow':
      return ['requestId'];
    case 'visitStation':
      return ['stationId'];
    case 'chat':
      return ['targetActorId'];
    case 'proposePromise':
      return ['counterparty'];
    case 'teach':
      return ['studentId'];
    case 'respondPromise':
    case 'fulfillPromise':
      return ['promiseId'];
    case 'sendMessage':
    case 'saveDraft':
      return ['to'];
    default:
      return [];
  }
}

export function explainM2Validation(
  candidate: unknown,
  slice: DecisionViewSlice,
  availableVerbs: AffordanceVerb[]
): M2ValidationReport {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return { valid: false, output: null, violations: ['invalid-m2-object'] };
  }
  const c = candidate as Record<string, unknown>;
  if (typeof c.op !== 'string' || !c.op.trim()) {
    return { valid: false, output: null, violations: ['missing-or-invalid-op'] };
  }

  const verb = availableVerbs.find((v) => v.op === c.op);
  if (!verb) {
    return { valid: false, output: null, violations: [`unknown-op:${c.op}`] };
  }

  let rawArgs: Record<string, unknown> =
    c.args && typeof c.args === 'object' && !Array.isArray(c.args)
      ? { ...(c.args as Record<string, unknown>) }
      : {};

  // Deterministic lift when model flattened args onto top-level JSON object
  if (Object.keys(rawArgs).length === 0) {
    for (const [k, v] of Object.entries(c)) {
      if (!M2_TOP_LEVEL_META_KEYS.has(k) && v !== undefined) {
        rawArgs[k] = v;
      }
    }
  }

  const resolvedArgs: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawArgs)) {
    resolvedArgs[k] = resolveLocalCodeArg(v, slice);
  }
  applyDeterministicM2ArgAliases(verb, resolvedArgs);

  const violations: string[] = [];

  for (const reqField of verb.requiredFields) {
    if (!Object.hasOwn(resolvedArgs, reqField) || resolvedArgs[reqField] === undefined) {
      violations.push(`missing-required-field:${verb.op}.${reqField}`);
    }
  }

  const describeOutOfScope = (id: string): string => {
    const crossPlaceMatch = slice.observations.some(
      (o) =>
        (o.subject === id || o.detail?.formerOwnerId === id) &&
        Boolean(o.placeId) &&
        Boolean(slice.placeId) &&
        o.placeId !== slice.placeId
    );
    if (crossPlaceMatch) return '(at_other_place)';
    if (id === 'room') return '(restricted_place)';
    return '';
  };

  // Exact verb.targets whitelist enforcement when verb declares explicit targets
  if (Array.isArray(verb.targets)) {
    const verbTargetSet = new Set<string>(verb.targets);
    const targetFields = getVerbTargetFields(verb.op);
    for (const tf of targetFields) {
      const val = resolvedArgs[tf];
      if (val === undefined) continue;
      if (tf === 'baseIds') {
        if (
          !Array.isArray(val) ||
          val.length === 0 ||
          !val.every((id) => typeof id === 'string' && verbTargetSet.has(id))
        ) {
          violations.push(
            `target-not-in-verb-targets:${verb.op}.baseIds=${JSON.stringify(val)}`
          );
        }
      } else if (typeof val === 'string') {
        if (!verbTargetSet.has(val)) {
          violations.push(
            `target-not-in-verb-targets:${verb.op}.${tf}=${val}${describeOutOfScope(val)}`
          );
        }
      }
    }
  }

  // Build entity reference whitelist accessible to this actor
  const allowedEntityIds = new Set<string>([
    slice.actorId,
    ...(slice.placeId ? [slice.placeId] : []),
    ...slice.visibleEntities.map((e) => e.id),
    ...slice.heldItems.map((e) => e.id),
    ...slice.accessiblePouchContents.map((e) => e.id),
    ...slice.activeLoans.flatMap((l) => [l.itemId, l.lenderId, l.borrowerId]),
    ...slice.bondedPeers,
    ...slice.acquaintedPeers,
    ...slice.activePromises.flatMap((p) => [
      p.id,
      p.proposer,
      p.counterparty,
      ...(p.placeId ? [p.placeId] : []),
    ]),
    ...(verb.targets ?? []),
  ]);

  const entityRefFields = [
    'targetId',
    'itemId',
    'baseId',
    'containerId',
    'sourceId',
    'fromId',
    'toId',
    'to',
    'targetActorId',
    'stationId',
    'counterparty',
    'studentId',
    'frontierId',
  ];
  for (const f of entityRefFields) {
    const refVal = resolvedArgs[f];
    if (typeof refVal === 'string' && !allowedEntityIds.has(refVal)) {
      violations.push(
        `ref-not-accessible:${verb.op}.${f}=${refVal}${describeOutOfScope(refVal)}`
      );
    }
  }
  if (Array.isArray(resolvedArgs.baseIds)) {
    if (
      resolvedArgs.baseIds.length === 0 ||
      !resolvedArgs.baseIds.every(
        (id) => typeof id === 'string' && allowedEntityIds.has(id)
      )
    ) {
      violations.push(`ref-not-accessible:${verb.op}.baseIds`);
    }
  }
  if (typeof resolvedArgs.promiseId === 'string') {
    if (!slice.activePromises.some((p) => p.id === resolvedArgs.promiseId)) {
      violations.push(`unknown-promise:${verb.op}.promiseId=${resolvedArgs.promiseId}`);
    }
  }

  if (violations.length > 0) {
    return { valid: false, output: null, violations: [...new Set(violations)] };
  }

  return {
    valid: true,
    violations: [],
    output: {
      op: verb.op,
      args: resolvedArgs,
      ...(typeof c.reason === 'string' ? { reason: c.reason } : {}),
      ...(c.conditionalPlan && typeof c.conditionalPlan === 'object'
        ? { conditionalPlan: copy(c.conditionalPlan as M2DecisionOutput['conditionalPlan']) }
        : {}),
    },
  };
}

export function validateM2Output(
  candidate: unknown,
  slice: DecisionViewSlice,
  availableVerbs: AffordanceVerb[]
): M2DecisionOutput | null {
  return explainM2Validation(candidate, slice, availableVerbs).output;
}

export async function runM2Decision(
  input: M2TaskInput,
  gateway?: ModelGateway,
  options: TaskRunOptions = {}
): Promise<{ output: M2DecisionOutput; receipt: ModelUsageReceipt }> {
  if (!gateway || gateway.mode === 'offline') {
    return { output: solveM2Offline(input), receipt: offlineReceipt('M2', false) };
  }

  try {
    const { data, receipt } = await gateway.callJson<M2DecisionOutput>({
      task: 'M2',
      systemPrompt: buildSystemPrompt(
        [
          '你是 M2 居民行动决策器。只输出一个合法 JSON 对象 { "op": "string", "args": {}, "reason"?: "string", "conditionalPlan"?: {} }。',
          '1. op 必须严格取自 availableVerbs[].op；args 必须按该动词 requiredFields / optionalFields 声明的精确字段名（如 targetId / itemId / toPlaceId / targetActorId / stationId）填写实体 id 或 localCode，严禁填写中文 label。',
          '2. 本地动作目标必须取自所选动词的 targets 列表（或所在地点 visibleEntities / heldItems）；observations 中标有 inCurrentPlace: false 的异地历史物件不在眼前，严禁作为本地动作目标。',
          ...(input.slice.actorPersona
            ? [
                `角色行为指纹：社交温度=${input.slice.actorPersona.socialTemperature}，行事节奏=${input.slice.actorPersona.actionTempo}，风格=${input.slice.actorPersona.speechCadence}。决策与理由须贴合其脾气与节奏，避免同质化客套。`,
              ]
            : []),
        ].join('\n'),
        options.ceiling
      ),
      userPayload: {
        slice: compactDecisionSliceForPrompt(input.slice),
        availableVerbs: input.availableVerbs,
        season: input.season ?? null,
      },
      confirmedByUser: options.confirmedByUser,
      signal: options.signal,
      maxOutputTokens: options.maxOutputTokens,
      actorId: options.actorId ?? input.slice.actorId,
      bucket: options.bucket ?? 'autonomous',
      purpose: options.purpose ?? 'world',
    });

    const report = explainM2Validation(data, input.slice, input.availableVerbs);
    if (report.valid && report.output) {
      return { output: report.output, receipt };
    }
    if (options.fallbackToOffline === false) {
      throw new ModelCallError({
        code: 'format',
        reason: `⚠ M2 动作提案超出可用动词或可见引用白名单 (${report.violations[0] ?? 'guard'})`,
        receipt,
        validationErrors: report.violations,
        rejectedCandidate: data,
      });
    }
    if ((options.promptMode ?? 'living_v2') === 'living_v2') {
      // Open-intent -> deterministic affordance grounding (Doc 32 §3.2) before falling back to generic heuristic
      const grounded = groundOpenIntentToAffordance(data, input.slice, input.availableVerbs);
      const recheck = explainM2Validation(grounded.grounded, input.slice, input.availableVerbs);
      if (recheck.valid && recheck.output) {
        return { output: recheck.output, receipt };
      }
    }
    return {
      output: solveM2Offline(input),
      receipt: { ...receipt, fallbackUsed: true },
    };
  } catch (err) {
    if (shouldRethrowGatewayError(err, gateway) || options.fallbackToOffline === false) {
      throw err;
    }
    return { output: solveM2Offline(input), receipt: offlineReceipt('M2', true) };
  }
}

// --- M3: Neutral Local Spatial Layout (`F34`) ---

const FORBIDDEN_M3_CAPS = new Set<CapabilityName>(['person', 'place', 'routine']);

export function validateM3Output(
  candidate: unknown,
  slice: NeutralLayoutViewSlice
): M3NeutralLayoutOutput | null {
  if (!candidate || typeof candidate !== 'object') return null;
  const c = candidate as Record<string, unknown>;
  if (!Array.isArray(c.items) || c.items.length > 16) return null;

  const knownTargets = new Set<string>([
    slice.placeId,
    ...slice.fixtures.map((f) => f.id),
  ]);
  const seenKeys = new Set<string>();
  const validItems: M3NeutralLayoutOutput['items'] = [];

  for (const raw of c.items) {
    if (!raw || typeof raw !== 'object') return null;
    const item = raw as Record<string, unknown>;
    if (
      typeof item.localKey !== 'string' ||
      !item.localKey ||
      seenKeys.has(item.localKey) ||
      typeof item.label !== 'string' ||
      !item.label ||
      typeof item.kind !== 'string' ||
      !Array.isArray(item.caps) ||
      item.caps.length === 0
    ) {
      return null;
    }
    // M3 cannot inject people, places, or autonomous routines!
    if (item.caps.some((cap) => typeof cap !== 'string' || FORBIDDEN_M3_CAPS.has(cap))) {
      return null;
    }
    if (
      item.onOrInside !== undefined &&
      (typeof item.onOrInside !== 'string' ||
        (!knownTargets.has(item.onOrInside) && !seenKeys.has(item.onOrInside)))
    ) {
      return null;
    }
    seenKeys.add(item.localKey);
    validItems.push(copy(item as unknown as M3NeutralLayoutOutput['items'][0]));
  }

  return { items: validItems };
}

export async function runM3NeutralLayout(
  slice: NeutralLayoutViewSlice,
  gateway?: ModelGateway,
  options: TaskRunOptions = {}
): Promise<{ output: M3NeutralLayoutOutput; receipt: ModelUsageReceipt }> {
  // Enforce F34 neutrality: input slice must never carry protagonist/wish fields
  const rawSlice = slice as unknown as Record<string, unknown>;
  for (const badKey of ['protagonistId', 'searchTarget', 'userWish', 'actorId']) {
    demand(!Object.hasOwn(rawSlice, badKey), `f34-neutrality-violation:${badKey}`);
  }

  if (!gateway || gateway.mode === 'offline') {
    return { output: solveM3Offline(slice), receipt: offlineReceipt('M3', false) };
  }

  try {
    const { data, receipt } = await gateway.callJson<M3NeutralLayoutOutput>({
      task: 'M3',
      systemPrompt: [
        '你是 M3 中性空间布局器（F34）。只根据客观空间属性输出合法 JSON 对象，不得包含解释或 Markdown 代码块：',
        '{ "items": [{ "localKey": "string", "label": "string", "kind": "string", "caps": ["portable"|"surface"|"rigid"|"anchor"|"flora"|"vessel"|"closable"|"material"], "onOrInside"?: "placeId|fixtureId|localKey", "v"?: {} }] }（items 不超过 16 项）。',
        '严禁在 caps 中出现 "person"、"place" 或 "routine"；严禁生成人物、秘密、事件或迎合任何搜索目标。',
      ].join('\n'),
      userPayload: slice,
      confirmedByUser: options.confirmedByUser,
      signal: options.signal,
      maxOutputTokens: options.maxOutputTokens,
      actorId: options.actorId,
      bucket: options.bucket ?? 'autonomous',
      purpose: options.purpose ?? 'world',
    });
    const validated = validateM3Output(data, slice);
    if (validated) return { output: validated, receipt };
    if (options.fallbackToOffline === false) {
      throw new ModelCallError({
        code: 'format',
        reason: '⚠ M3 空间布局提案未通过中性结构校验',
        receipt,
        validationErrors: ['invalid-m3-output'],
        rejectedCandidate: data,
      });
    }
    return {
      output: solveM3Offline(slice),
      receipt: { ...receipt, fallbackUsed: true },
    };
  } catch (err) {
    if (shouldRethrowGatewayError(err, gateway) || options.fallbackToOffline === false) {
      throw err;
    }
    return { output: solveM3Offline(slice), receipt: offlineReceipt('M3', true) };
  }
}

// --- M4: Untargeted Public Opportunity ---

export function validateM4Output(
  candidate: unknown,
  slice: PublicWindowViewSlice
): { ok: true; value: M4PublicOpportunityOutput | null } | { ok: false } {
  if (candidate === null) return { ok: true, value: null };
  if (!candidate || typeof candidate !== 'object') return { ok: false };
  const c = candidate as Record<string, unknown>;
  if (c.proposal === null) return { ok: true, value: null };

  if (
    typeof c.kind !== 'string' ||
    !c.kind ||
    typeof c.title !== 'string' ||
    !c.title ||
    c.placeId !== slice.placeId ||
    typeof c.durationTicks !== 'number' ||
    c.durationTicks <= 0 ||
    !Array.isArray(c.services)
  ) {
    return { ok: false };
  }

  if (c.requiresHostEntityId !== undefined) {
    if (
      typeof c.requiresHostEntityId !== 'string' ||
      !slice.publicVenues.some((v) => v.id === c.requiresHostEntityId)
    ) {
      return { ok: false };
    }
  }

  return {
    ok: true,
    value: {
      kind: c.kind,
      title: c.title,
      placeId: slice.placeId,
      durationTicks: c.durationTicks,
      services: c.services.map(String),
      ...(typeof c.requiresHostEntityId === 'string'
        ? { requiresHostEntityId: c.requiresHostEntityId }
        : {}),
    },
  };
}

export async function runM4PublicOpportunity(
  slice: PublicWindowViewSlice,
  gateway?: ModelGateway,
  options: TaskRunOptions = {}
): Promise<{ output: M4PublicOpportunityOutput | null; receipt: ModelUsageReceipt }> {
  if (!gateway || gateway.mode === 'offline') {
    return { output: solveM4Offline(slice), receipt: offlineReceipt('M4', false) };
  }

  try {
    const { data, receipt } = await gateway.callJson<Record<string, unknown>>({
      task: 'M4',
      systemPrompt:
        '你是 M4 公共机会提案器。只根据公开场地与时令输出合法 JSON 对象 {kind, title, placeId, durationTicks, services, requiresHostEntityId?} 或 {"proposal": null}。不指定任何角色必须到场。',
      userPayload: slice,
      confirmedByUser: options.confirmedByUser,
      signal: options.signal,
      maxOutputTokens: options.maxOutputTokens,
      actorId: options.actorId,
      bucket: options.bucket ?? 'autonomous',
      purpose: options.purpose ?? 'world',
    });
    const checked = validateM4Output(data, slice);
    if (checked.ok) {
      return { output: checked.value, receipt };
    }
    if (options.fallbackToOffline === false) {
      throw new ModelCallError({
        code: 'format',
        reason: '⚠ M4 公共机会提案超出场地白名单',
        receipt,
        validationErrors: ['invalid-m4-output'],
        rejectedCandidate: data,
      });
    }
    return {
      output: solveM4Offline(slice),
      receipt: { ...receipt, fallbackUsed: true },
    };
  } catch (err) {
    if (shouldRethrowGatewayError(err, gateway) || options.fallbackToOffline === false) {
      throw err;
    }
    return { output: solveM4Offline(slice), receipt: offlineReceipt('M4', true) };
  }
}

// --- M5: Grounded Character Speech (seen vs heard + anti-cliché + privacy guard) ---

function resolveSpokenPersonRef(
  entityId: EntityId,
  labels: Record<EntityId, string>,
  addressPlan?: M5TaskInput['speechSlice']['addressPlan']
): string {
  const bridged = addressPlan?.thirdPartyReferences[entityId]?.spokenRef;
  if (bridged) return bridged;
  return labels[entityId] ?? entityId;
}

function formatObservationAsHumanMemory(
  obs: ObservationRecord,
  labels: Record<EntityId, string>,
  addressPlan?: M5TaskInput['speechSlice']['addressPlan']
): string {
  const subj = resolveSpokenPersonRef(obs.subject, labels, addressPlan);
  const place = obs.placeId ? (labels[obs.placeId] ?? obs.placeId) : '';
  const via = obs.viaActor
    ? resolveSpokenPersonRef(obs.viaActor, labels, addressPlan)
    : '熟人';
  const detail = obs.detail ?? {};

  if (obs.aspect === 'window_sound_only' && typeof detail.partialSnippet === 'string') {
    return `刚才路过窗外没进屋，只隔窗听见里头${via}说了半句：「${detail.partialSnippet}」`;
  }
  if (obs.topic === 'assist_requested' && typeof detail.reason === 'string') {
    return `${obs.mode === 'seen' ? '在现场撞见' : `听${via}捎话`}：${detail.reason}`;
  }
  if (obs.topic === 'collab_salvage_completed' || obs.topic === 'collab_assist_joined') {
    return `刚在${place || '现场'}和旁人一起搭手忙过「${String(detail.title ?? subj)}」`;
  }
  if (obs.topic === 'intent_landed_premise_changed') {
    return `刚收到了对方特意准备的「${String(detail.giftLabel ?? subj)}」，但原本配套的那件旧物已经不在手边了`;
  }
  if (obs.topic === 'weather_shift') {
    return `刚在${place || '户外'}遇上天气突变成${String(detail.to ?? '阵雨')}`;
  }

  if (obs.mode === 'heard') {
    if (obs.topic === 'petal_raft' || /raft|花筏/.test(obs.subject)) {
      return `只是听${via}发消息提起${place || '回水弯'}聚起了花筏（你自己当时不在场、没亲眼撞见盛景）`;
    }
    const body = typeof detail.body === 'string' ? `（原话大意：${detail.body.slice(0, 48)}）` : '';
    return `听${via}提起过${place ? `${place}的` : ''}${subj}${body}（你自己没亲眼见到）`;
  }

  if (obs.mode === 'seen') {
    if (detail.dispersed === true) {
      return `你赶到${place || '水边'}时，亲眼看见${subj}已经散开了`;
    }
    if (typeof detail.label === 'string') {
      return `在${place || '眼前'}留意到${detail.label}`;
    }
    return `你在${place || '现场'}亲眼见过${subj}（${obs.topic}）`;
  }

  return `你刚才自己经手过${place ? `${place}的` : ''}${subj}`;
}

function describeSentenceLengthRule(
  bias: NonNullable<M5TaskInput['speechSlice']['speakerVoiceTexture']>['sentenceLengthBias'] | undefined
): string {
  switch (bias) {
    case 'short_clipped':
      return '多用利落短句（通常一两句话、15~38字说完，绝不拖泥带水铺排长复句）';
    case 'hesitant_fragmented':
      return '说话略慢半拍、带一点顺口停顿或后补半句的生活口语感，不写工整书面排比';
    case 'measured_precise':
      return '咬字清爽有条理，有一说一，不夸张也不煽情';
    default:
      return '自然松弛的日常交谈句长（一两句家常话，留出呼吸感，绝不写成长段说明文）';
  }
}

export async function runM5GroundedSpeech(
  input: M5TaskInput,
  gateway?: ModelGateway,
  options: TaskRunOptions & { stripClichesBeforeReject?: boolean } = {}
): Promise<{
  output: M5SpeechOutput;
  receipt: ModelUsageReceipt;
  guard: M5GuardResult;
}> {
  const runOffline = (fallbackUsed: boolean): {
    output: M5SpeechOutput;
    receipt: ModelUsageReceipt;
    guard: M5GuardResult;
  } => {
    const out = solveM5Offline(input);
    const guard = validateM5Speech(out, input.speechSlice);
    return {
      output: guard.sanitizedOutput,
      receipt: offlineReceipt('M5', fallbackUsed),
      guard,
    };
  };

  if (!gateway || gateway.mode === 'offline') {
    return runOffline(false);
  }

  const promptMode: TaskPromptMode = options.promptMode ?? 'living_v2';

  try {
    if (promptMode === 'legacy_v1') {
      // Exact pre-upgrade Core v1 foreign-key + 5-clause prompt kept for fair Arm A A/B evaluation
      const { data, receipt } = await gateway.callJson<M5SpeechOutput>({
        task: 'M5',
        systemPrompt: buildSystemPrompt(
          [
            '你是 M5 角色有据台词生成器。只输出一个合法 JSON 对象，不得包含解释或 Markdown 代码块：',
            '{ "text": "string", "citations": [{ "ref": "string(必须原样取自 shareableWithAudience 某项的 ref 或 id)", "mode": "seen"|"heard"|"inferred"|"self", "claim"?: "string" }], "suppressedTopics"?: ["string"] }。',
            '1. 严格区分亲见（mode: "seen"）与听说（mode: "heard"），仅有 heard 时严禁自称“我亲眼看见”，且对应 citation.mode 必须为 "heard"。',
            '2. 每条 citation.ref 必须原样来自 shareableWithAudience（无可用证据时输出 citations: []），严禁泄露任何未授权私密信息或纸袋/私人物品内容。',
            '3. 若对方陈述与已知 seen/heard 记录矛盾，应自然指出并纠正，严禁顺从迎合错误前提。',
            '4. 严禁追加“总而言之”“这大概就是青春吧”“让人不禁感叹”“我们要珍惜当下”等点题升华套话。',
            ...(input.speechSlice.speakerPersona
              ? [
                  `5. 角色说话指纹：社交温度=${input.speechSlice.speakerPersona.socialTemperature}，节奏=${input.speechSlice.speakerPersona.actionTempo}，腔调=${input.speechSlice.speakerPersona.speechCadence}；严禁使用该角色禁词：${input.speechSlice.speakerPersona.bannedPhrases.join('、')}。`,
                ]
              : []),
          ].join('\n'),
          options.ceiling
        ),
        userPayload: {
          speakerId: input.speechSlice.speakerId,
          speakerLabel: input.speechSlice.speakerLabel,
          ...(input.speechSlice.speakerPersona
            ? { speakerPersona: input.speechSlice.speakerPersona }
            : {}),
          audienceIds: input.speechSlice.audienceIds,
          channel: input.speechSlice.channel,
          at: input.speechSlice.at,
          shareableWithAudience: input.speechSlice.shareableWithAudience.map((obs) =>
            compactObservationForPrompt(obs)
          ),
          entityLabels: input.speechSlice.entityLabels,
          promptOrQuestion: input.promptOrQuestion ?? null,
          incomingClaims: input.incomingClaims ?? null,
        },
        confirmedByUser: options.confirmedByUser,
        signal: options.signal,
        maxOutputTokens: options.maxOutputTokens,
        actorId: options.actorId ?? input.speechSlice.speakerId,
        bucket: options.bucket ?? 'autonomous',
        purpose: options.purpose ?? 'world',
      });

      const strictGuard = validateM5Speech(data, input.speechSlice, {
        allowStripCliches: Boolean(options.stripClichesBeforeReject),
      });
      if (strictGuard.valid) {
        return { output: strictGuard.sanitizedOutput, receipt, guard: strictGuard };
      }
      if (options.fallbackToOffline === false) {
        throw new ModelCallError({
          code: 'format',
          reason: `⚠ M5 台词未通过认知边界与反俗套校验 (${strictGuard.violations[0] ?? 'guard'})`,
          receipt,
          validationErrors: strictGuard.violations,
          rejectedCandidate: data,
        });
      }
      return runOffline(true);
    }

    // --- Living v2 Outbound Subtext & Zero-Foreign-Key Speech Pipeline (Doc 32 §3.3) ---
    const slice = input.speechSlice;
    const voice = slice.speakerVoiceTexture;
    const persona = slice.speakerPersona;
    const scarcities = slice.speakerScarcities ?? {
      timeSlack: 65,
      money: 80,
      stamina: 75,
      mentalEnergy: 75,
    };
    const bondTier = slice.audienceBondTier ?? 'R1';
    const isFamiliar = bondTier === 'R2' || bondTier === 'R3';

    const hasBottleneckObs = slice.shareableWithAudience.some((o) =>
      /assist_requested|collab_salvage|weather_shift/.test(o.topic)
    );
    const perception = projectInboundPerception({
      actor: null,
      visibleEntities: [],
      scarcities,
      context: {
        isBottleneckOrTroubleshooting: hasBottleneckObs,
        bucket: options.bucket,
      },
      triggerText: input.promptOrQuestion ?? '',
    });

    const humanMemories = slice.shareableWithAudience.map((obs) =>
      formatObservationAsHumanMemory(obs, slice.entityLabels, slice.addressPlan)
    );

    const iceberg = slice.speakerSealedIceberg;
    const triggerHit =
      iceberg &&
      input.promptOrQuestion &&
      iceberg.triggerKeywords.some((kw) => kw.length >= 2 && input.promptOrQuestion!.includes(kw));
    const somaticNote =
      triggerHit && iceberg ? iceberg.somaticProjection : null;
    const partialShellBreak = options.shellBreakPartialKnot ?? null;

    const audienceNames = slice.audienceIds
      .map((id) => slice.entityLabels[id] ?? (id === 'w' ? '熟悉的同行者' : id))
      .join('、');

    const livingSystemPrompt = buildSystemPrompt(
      [
        '你正在一部现代沿海大学城日常番里，以角色本人的第一人称开口说话。只输出一个合法 JSON 对象，不含任何解释或 Markdown 代码块：',
        '{ "internalThought": "心里真实的半个念头（仅后台留存，绝不外显给听众）", "text": "实际说出口的台词", "microAction": "说话时落在手头具体物件上的半截小动作（无括号舞台腔，可为空字符串）" }。',
        '【写好真人日常对话的四条创作铁律】',
        '1. 零复读与零笔录腔：绝不要把对方的问话倒装复述一遍，绝不要像证人做笔录那样逐句自证“关于你问的A我不知道、关于B我是听说的”。真人接话只抓当下最在意的一处具体细节顺口接过去；没亲眼见过的事就平淡带过是听谁提了一嘴，或者说自己到的时候已经散了。',
        '2. 内外分离与借物留白：当心里有事藏着、不好意思直说、看破对方窘迫不想点破、或累得不想多解释时，让 internalThought 和 text 不必一致——嘴上把话落到眼前的热饮、伞骨、袋口、天色或手头小活计上，话留半截，让听的人自己品出余味。',
        '3. 禁绝网文舞台腔与AI套话：text 里只准出现真人口中说出的字句，严禁夹杂任何括号动作神态（如“（眼神闪躲）”“（轻咳一声）”），严禁出现“嘴角勾起弧度”“语气故作冷淡”等傲娇模板，严禁在结尾点题升华。',
        '4. 忠于既有过往，不顺竿迎合：若对方带着错误前提或诱导猜测试探你（如乱猜你的习惯动机或断言你亲眼见过没见过的事），按你自己的脾气自然纠正或岔开，绝不顺着对方的暗示现编迎合。',
        ...(persona?.bannedPhrases && persona.bannedPhrases.length > 0
          ? [`禁用词红线：${persona.bannedPhrases.join('、')}。`]
          : []),
      ].join('\n'),
      options.ceiling
    );

    const livingUserPayload = {
      你是谁: `${slice.speakerLabel ?? slice.speakerId}${slice.speakerLivelihoodLabel ? `（平日身份：${slice.speakerLivelihoodLabel}）` : ''}`,
      你此刻所在与状态: `${slice.speakerPlaceLabel ?? '街边'}；${perception.bodyAndMoodFeel}；${
        voice
          ? hasBottleneckObs
            ? '眼下正赶上具体状况要处理，可以拿出平时的干活经验'
            : `此刻是日常闲处/下班状态（别端职业架子报技术数字，你平时的小习惯是：${voice.offDutyQuirks.join('、')}）`
          : perception.offDutyFocus
      }`,
      与面前听众的关系温差与称呼分寸: {
        面前听众熟稔度: `${audienceNames || '同伴'}（${bondTier}）——${
          voice
            ? isFamiliar
              ? voice.familiarityShift.familiarR2R3
              : voice.familiarityShift.strangerR0R1
            : isFamiliar
              ? '熟人之间省掉客套寒暄'
              : '初交保持礼貌简短分寸'
        }`,
        当面称呼对方的方式:
          slice.addressPlan?.directVocativeToAudience ?? '自然交谈，不必强加生硬头衔',
        ...(slice.addressPlan && Object.keys(slice.addressPlan.thirdPartyReferences).length > 0
          ? {
              提到不在场旁人时的自然叫法: Object.values(
                slice.addressPlan.thirdPartyReferences
              ).map((r) => r.spokenRef),
            }
          : {}),
      },
      你的说话质地与习惯: {
        句长节奏: describeSentenceLengthRule(voice?.sentenceLengthBias),
        用词底色: voice?.lexicalRegister ?? persona?.speechCadence ?? '平实自然的现代日常口语',
        起头方式: voice?.openingHabit ?? '直接顺着眼前具体小事开口，不复述问句',
        藏话或不好意思时的借物动作习惯:
          voice?.deflectionHabit ?? '顺手整理一下手边物件，把话留半截',
      },
      你脑海里真正记得的相关经历:
        humanMemories.length > 0
          ? humanMemories
          : ['关于对方问的事，你既没亲眼撞见，也没听谁提起过'],
      ...(iceberg?.cherishedPropSpec
        ? {
            你随身旧物的固定真实来历: `${iceberg.cherishedPropSpec.label}（${iceberg.cherishedPropSpec.originAnchor ?? iceberg.cherishedPropSpec.wearDetail}；被问起时来历口径必须前后一致，平淡带过即可，严禁现编其他人名或来历）`,
          }
        : {}),
      ...(somaticNote ? { 当下莫名涌上的一点体感冲动: somaticNote } : {}),
      ...(partialShellBreak ? { 此刻面对熟人且心力见底可松口的一角: partialShellBreak } : {}),
      对方刚对你说的话: input.promptOrQuestion ?? '（日常碰面搭话）',
    };

    const { data, receipt } = await gateway.callJson<
      Partial<M5SpeechOutput> & { internalThought?: string; microAction?: string }
    >({
      task: 'M5',
      systemPrompt: livingSystemPrompt,
      userPayload: livingUserPayload,
      confirmedByUser: options.confirmedByUser,
      signal: options.signal,
      maxOutputTokens: options.maxOutputTokens,
      actorId: options.actorId ?? slice.speakerId,
      bucket: options.bucket ?? 'autonomous',
      purpose: options.purpose ?? 'world',
    });

    const rawText = typeof data?.text === 'string' ? data.text.trim() : '';
    const cleanedStageText = stripStageDirectionParentheticals(rawText);
    const stageHits = detectStageDirectionCliches(cleanedStageText);
    const echoRatio = computePromptEchoRatio(input.promptOrQuestion, cleanedStageText);

    // Respect explicit citations ONLY if supplied by a deterministic unit-test mock delegate;
    // otherwise bind verified citations deterministically from `shareableWithAudience`!
    const boundCitations = Array.isArray(data?.citations)
      ? data.citations
      : bindUpstreamSpeechCitations(slice, input.promptOrQuestion, cleanedStageText);

    const internalThought =
      typeof data?.internalThought === 'string' && data.internalThought.trim()
        ? data.internalThought.trim()
        : undefined;
    const microAction =
      typeof data?.microAction === 'string' && data.microAction.trim()
        ? stripStageDirectionParentheticals(data.microAction.trim())
        : undefined;

    const assembled: M5SpeechOutput = {
      text: cleanedStageText,
      citations: boundCitations,
      ...(Array.isArray(data?.suppressedTopics) ? { suppressedTopics: data.suppressedTopics } : {}),
      ...(internalThought ? { internalThought } : {}),
      ...(microAction ? { microAction } : {}),
      subtextMode: partialShellBreak
        ? 'shell_break_partial'
        : internalThought && internalThought !== cleanedStageText
          ? 'object_displacement'
          : 'direct',
      shellBreakUnlocked: Boolean(partialShellBreak),
    };

    const strictGuard = validateM5Speech(assembled, slice, {
      allowStripCliches: Boolean(options.stripClichesBeforeReject),
    });

    if (stageHits.length > 0 && !options.stripClichesBeforeReject) {
      strictGuard.valid = false;
      strictGuard.violations.push(`rp-stage-direction-cliche:${stageHits[0]}`);
    }
    if (echoRatio > 0.68 && (input.promptOrQuestion?.length ?? 0) >= 14) {
      strictGuard.valid = false;
      strictGuard.violations.push(`verbatim-prompt-echo:${echoRatio.toFixed(2)}`);
    }

    if (strictGuard.valid) {
      return {
        output: strictGuard.sanitizedOutput,
        receipt,
        guard: strictGuard,
      };
    }

    if (options.fallbackToOffline === false) {
      throw new ModelCallError({
        code: 'format',
        reason: `⚠ M5 台词未通过认知边界与反棒读校验 (${strictGuard.violations[0] ?? 'guard'})`,
        receipt,
        validationErrors: strictGuard.violations,
        rejectedCandidate: data,
      });
    }

    const offlineOut = solveM5Offline(input);
    const offlineGuard = validateM5Speech(offlineOut, slice);
    return {
      output: offlineGuard.sanitizedOutput,
      receipt: { ...receipt, fallbackUsed: true },
      guard: offlineGuard,
    };
  } catch (err) {
    if (shouldRethrowGatewayError(err, gateway) || options.fallbackToOffline === false) {
      throw err;
    }
    return runOffline(true);
  }
}

// --- M6: Chapter Narration & Shot Candidate Selection ---

export function validateM6Output(
  candidate: unknown,
  input: M6TaskInput
): M6NarrationOutput | null {
  if (!candidate || typeof candidate !== 'object') return null;
  const c = candidate as Record<string, unknown>;
  if (
    typeof c.chapterTitle !== 'string' ||
    !Array.isArray(c.summaryLines) ||
    !Array.isArray(c.shotCandidates)
  ) {
    return null;
  }

  const drawableMoments = input.moments.filter((m) => m.drawable !== false);
  const sanitizedShots: M6ShotCandidate[] = [];

  for (const rawShot of c.shotCandidates) {
    if (!rawShot || typeof rawShot !== 'object') return null;
    const s = rawShot as Record<string, unknown>;
    if (
      typeof s.momentAt !== 'number' ||
      typeof s.placeId !== 'string' ||
      (s.viewMode !== 'first_person' && s.viewMode !== 'third_person') ||
      typeof s.motifKey !== 'string' ||
      typeof s.requestSummary !== 'string'
    ) {
      return null;
    }

    const observerId =
      typeof s.observerId === 'string' ? (s.observerId as EntityId) : null;
    if (s.viewMode === 'first_person' && !observerId) return null;
    const matchingMoment = drawableMoments.some((m) => {
      const mode = m.viewMode ?? (m.observerId ? 'first_person' : 'third_person');
      const observer = mode === 'first_person' ? m.observerId : null;
      return m.at === s.momentAt && m.placeId === s.placeId &&
        mode === s.viewMode && observer === observerId;
    });
    if (!matchingMoment) return null;

    // Enforce POV visibility & first-person exclusion via `sliceForShot`!
    const povSlice = sliceForShot(input.tables, {
      observerId,
      viewMode: s.viewMode,
      placeId: s.placeId,
      at: s.momentAt,
    });
    const visibleSet = new Set(povSlice.mustShow);

    const requestedMustShow = Array.isArray(s.mustShow)
      ? (s.mustShow as string[])
      : povSlice.mustShow;

    // Reject if candidate attempts to show observer in first_person or invisible/private items!
    if (s.viewMode === 'first_person' && observerId && requestedMustShow.includes(observerId)) {
      return null;
    }
    if (requestedMustShow.some((id) => !visibleSet.has(id))) {
      return null;
    }

    sanitizedShots.push({
      momentAt: s.momentAt,
      placeId: s.placeId,
      observerId,
      viewMode: s.viewMode,
      motifKey: s.motifKey,
      requestSummary: stripMoralizingCliches(s.requestSummary).cleanedText,
      mustShow: [...requestedMustShow],
      mustNotShow: [...new Set([...povSlice.mustNotShow, ...(Array.isArray(s.mustNotShow) ? s.mustNotShow.map(String) : [])])],
      performanceNotes: Array.isArray(s.performanceNotes)
        ? s.performanceNotes.map(String)
        : ['克制自然姿态'],
    });
  }

  const filteredShots = input.motifLedger
    ? input.motifLedger.filterShotCandidates(sanitizedShots, input.at, {
        cooldownTicks: input.cooldownTicks,
        recordAccepted: true,
      }).accepted
    : sanitizedShots;

  return {
    chapterTitle: stripMoralizingCliches(c.chapterTitle).cleanedText || '日常记事',
    summaryLines: c.summaryLines
      .map((line) => stripMoralizingCliches(String(line)).cleanedText)
      .filter((l) => l.length > 0),
    shotCandidates: filteredShots,
  };
}

export async function runM6NarrationAndShots(
  input: M6TaskInput,
  gateway?: ModelGateway,
  options: TaskRunOptions = {}
): Promise<{ output: M6NarrationOutput; receipt: ModelUsageReceipt }> {
  const promptMode: TaskPromptMode = options.promptMode ?? 'living_v2';
  const lensResult =
    promptMode === 'living_v2'
      ? selectMomentsTwoStepLens({
          moments: input.moments,
          motifLedger: input.motifLedger,
          maxSelected: 6,
        })
      : null;

  const effectiveInput: M6TaskInput =
    lensResult && lensResult.selectedMoments.length > 0
      ? {
          ...input,
          moments: lensResult.selectedMoments as M6TaskInput['moments'],
        }
      : input;

  if (!gateway || gateway.mode === 'offline') {
    const out = solveM6Offline(effectiveInput);
    if (lensResult) out.selectionAudit = lensResult.audit;
    return { output: out, receipt: offlineReceipt('M6', false) };
  }

  // Resolve permissions before dispatch. An invalid place or first-person
  // observer cannot be repaired after a model has received the summary.
  for (const m of effectiveInput.moments) {
    sliceForShot(effectiveInput.tables, {
      observerId: m.observerId,
      viewMode: m.viewMode ?? (m.observerId ? 'first_person' : 'third_person'),
      placeId: m.placeId,
      at: m.at,
    });
  }
  try {
    const m6SystemPrompt =
      promptMode === 'legacy_v1'
        ? buildSystemPrompt(
            [
              '你是 M6 章节整理与画页初筛器。只从已发生且获准展示的 moments 中输出合法 JSON 对象，不得包含解释或 Markdown 代码块：',
              '{ "chapterTitle": "string", "summaryLines": ["string"], "shotCandidates": [{ "momentAt": number(必须等于输入 moments 中某条 drawable!==false 项的 at), "placeId": "string(等于该 moment 的 placeId)", "observerId": string|null, "viewMode": "first_person"|"third_person"(若为 "first_person" 则 observerId 必填非空字符串), "motifKey": "string", "requestSummary": "string", "performanceNotes"?: ["string"] }] }。',
              '可省略 mustShow（由内核按视角与私密边界自动裁剪可见集）；若填写 mustShow，则仅可包含该视角可见实体且 first_person 下严禁包含 observerId。禁止续写未发生事件，禁止点题升华。',
            ].join('\n'),
            options.ceiling ?? 'L2'
          )
        : buildSystemPrompt(
            [
              '你是日常番生活纪事书写者与分镜选景器（M6）。只根据输入已发生的 moments 输出合法 JSON 对象，不含解释或 Markdown 代码块：',
              '{ "chapterTitle": "string(简淡具体的日常小标题，如“阵雨后的旧街檐下”，禁抒情口号)", "summaryLines": ["string"], "shotCandidates": [{ "momentAt": number(必须严格等于输入某条 drawable!==false 的 moment.at), "placeId": "string(严格等于该 moment.placeId)", "observerId": string|null, "viewMode": "first_person"|"third_person"(first_person 时 observerId 必填), "motifKey": "string", "requestSummary": "string(落到具体光线、水痕、器物位置与人物手头半截动作的画面描述)", "performanceNotes": ["string"] }] }。',
              '【日常番笔法红线】',
              '1. 只写镜头看得见的表面物件、天气痕迹与人物动作，绝不直接读心替角色写心理总结，绝不复述系统字段名或报流水账时刻表。',
              '2. 有忙乱转折时写清大家手底下怎么搭手腾挪；有雨后或次日余波时留出一句安静松弛的日常留白。严禁任何“总而言之/温暖了时光/青春羁绊”式的结尾升华。',
              '3. 可省略 mustShow（由内核按视角可见集自动裁剪）；first_person 下严禁把 observerId 列入 mustShow。',
            ].join('\n'),
            options.ceiling ?? 'L2'
          );

    const { data, receipt } = await gateway.callJson<M6NarrationOutput>({
      task: 'M6',
      systemPrompt: m6SystemPrompt,
      userPayload: {
        at: effectiveInput.at,
        chapterTitle: effectiveInput.chapterTitle ?? null,
        moments: effectiveInput.moments,
      },
      confirmedByUser: options.confirmedByUser,
      signal: options.signal,
      maxOutputTokens: options.maxOutputTokens,
      actorId: options.actorId,
      bucket: options.bucket ?? 'autonomous',
      purpose: options.purpose ?? 'world',
    });
    const validated = validateM6Output(data, effectiveInput);
    if (validated) {
      if (lensResult) validated.selectionAudit = lensResult.audit;
      return { output: validated, receipt };
    }
    if (options.fallbackToOffline === false) {
      throw new ModelCallError({
        code: 'format',
        reason: '⚠ M6 画页候选未通过视角可见性校验',
        receipt,
        validationErrors: ['invalid-m6-output'],
        rejectedCandidate: data,
      });
    }
    const fallbackOut = solveM6Offline(effectiveInput);
    if (lensResult) fallbackOut.selectionAudit = lensResult.audit;
    return {
      output: fallbackOut,
      receipt: { ...receipt, fallbackUsed: true },
    };
  } catch (err) {
    if (shouldRethrowGatewayError(err, gateway) || options.fallbackToOffline === false) {
      throw err;
    }
    const fallbackOut = solveM6Offline(effectiveInput);
    if (lensResult) fallbackOut.selectionAudit = lensResult.audit;
    return { output: fallbackOut, receipt: offlineReceipt('M6', true) };
  }
}

export { MotifCooldownLedger };
