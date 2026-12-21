import type {
  EntityId,
  HostGrantV2,
  HostOperationName,
  HostRequestV2,
  HostResultV2,
  MessageChannel,
  Tick,
  TimeGranularity,
  WorldScope,
} from '../types.ts';
import {
  Draft,
  equal,
  InMemoryCheckpointStore,
  isNonNegativeInt,
  Tables,
} from '../kernel/index.ts';
import { LcaHostBridge } from './lca-host.ts';

export interface HostScopeV1 {
  book: string;
  branch: string;
  epoch: number;
  rules: string;
  policy: string;
}

export interface HostGrantV1 {
  scope: HostScopeV1;
  actor: string;
  channel: 'clock' | 'dm' | 'say' | 'self' | 'local' | 'page';
  audience: string[];
  purpose: 'settle' | 'say' | 'decide' | 'act' | 'verify' | 'display';
  materials: string[];
  display: boolean;
}

export interface HostResultV1 {
  version: '1.0.0';
  op: HostOperationName | null;
  status: 'ok' | 'blocked' | 'pending' | 'unavailable' | 'rejected';
  code: string;
  data: Record<string, unknown> | null;
}

export interface V1SyntheticInitial {
  scope: HostScopeV1;
  now: Tick;
  next: Tick | null;
  indexed: boolean;
  address: number;
  sources: Array<{
    ref: string;
    revision: number;
    from: EntityId;
    to: EntityId;
    channel: MessageChannel;
    topic: string;
  }>;
  items: Array<{
    ref: EntityId;
    revision: number;
    owner: EntityId;
    reply: 'lend' | 'refuse';
    licensedTo: EntityId | null;
  }>;
  windows: Array<{
    ref: string;
    actor: EntityId;
    from: Tick;
    until: Tick;
    objects: EntityId[];
  }>;
  observations: Array<{
    observer: EntityId;
    at: Tick;
    phase: string;
    mode: 'seen' | 'heard';
    topic: string;
    ref: string;
    precision: TimeGranularity | 'step';
  }>;
}

const KNOWN_V1_OPS = new Set<HostOperationName>([
  'advance',
  'input',
  'context',
  'attempt',
  'delivery',
  'page',
]);

function parsePolicyVersion(policyTag: string): number {
  const match = /(\d+)$/.exec(policyTag);
  return match ? Math.max(1, Number(match[1])) : 1;
}

export function mapV1ScopeToV2(scope: HostScopeV1): WorldScope {
  return {
    world: scope.book,
    branch: scope.branch,
    epoch: scope.epoch,
    rulesVersion: scope.rules,
    policyVersion: parsePolicyVersion(scope.policy),
  };
}

function isPlainObj(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function rejectV1(op: HostOperationName | null, code: string): HostResultV1 {
  return {
    version: '1.0.0',
    op,
    status: 'rejected',
    code,
    data: null,
  };
}

/**
 * Initializes an `LcaHostBridge` from a `contracts/v1` synthetic fixture (`initial`)
 * without touching `contracts/v1/**`.
 */
export function createBridgeFromV1Initial(initial: V1SyntheticInitial): {
  bridge: LcaHostBridge;
  policyTag: string;
} {
  const tables = new Tables();
  const draft = new Draft(tables, initial.now, 'v1-genesis');

  for (const obs of initial.observations) {
    draft.notice({
      id: `v1:${obs.observer}:${obs.ref}:${obs.at}:${obs.phase}`,
      who: obs.observer,
      at: obs.at,
      mode: obs.mode,
      topic: obs.topic,
      subject: obs.observer,
      ref: obs.ref,
      rootSourceId: obs.ref,
      precision: (obs.precision === 'step' ? 'minute' : obs.precision) as TimeGranularity,
      detail: { phase: obs.phase, rawPrecision: obs.precision },
    });
  }

  const genesisRow = draft.toJournalRow(1, 'genesis', 'host', 'v1-initial');
  if (draft.hasChanges()) {
    tables.apply(genesisRow);
  }

  const scope = mapV1ScopeToV2(initial.scope);
  const store = new InMemoryCheckpointStore({
    epoch: scope.epoch,
    initialAt: initial.now,
    initialTables: tables.toSnapshot(),
  });

  const bridge = new LcaHostBridge({
    scope,
    tables,
    store,
    indexed: initial.indexed,
    externalExportAllowed: false,
    nextBoundary: initial.next,
    addressVersion: initial.address,
  });

  for (const src of initial.sources) {
    bridge.registerSource(src);
  }
  for (const item of initial.items) {
    bridge.registerItem(item);
  }
  for (const win of initial.windows) {
    bridge.registerWindow(win);
  }

  return { bridge, policyTag: initial.scope.policy };
}

/**
 * Executes a `contracts/v1` (`1.0.0`) `{ grant, request }` pair against `LcaHostBridge`
 * and projects the result strictly to `contracts/v1/result.schema.json`.
 */
export function executeV1OnHostBridge(
  bridge: LcaHostBridge,
  grantV1: HostGrantV1,
  rawRequestV1: unknown,
  expectedPolicyTag?: string
): HostResultV1 {
  if (!isPlainObj(rawRequestV1)) {
    return rejectV1(null, 'shape');
  }

  const rawOp = rawRequestV1.op;
  if (typeof rawOp !== 'string' || !KNOWN_V1_OPS.has(rawOp as HostOperationName)) {
    return rejectV1(null, 'shape');
  }
  const op = rawOp as HostOperationName;

  if (rawRequestV1.version !== '1.0.0') {
    return rejectV1(op, 'version');
  }

  if (
    !isPlainObj(rawRequestV1.scope) ||
    !isNonNegativeInt(rawRequestV1.at) ||
    typeof rawRequestV1.actor !== 'string' ||
    !Array.isArray(rawRequestV1.audience) ||
    typeof rawRequestV1.channel !== 'string' ||
    typeof rawRequestV1.purpose !== 'string' ||
    !isPlainObj(rawRequestV1.body)
  ) {
    return rejectV1(op, 'shape');
  }

  // Verify exact v1 scope fields (including string policy tag if supplied)
  const reqScope = rawRequestV1.scope as unknown as HostScopeV1;
  if (
    !grantV1 ||
    !isPlainObj(grantV1.scope) ||
    reqScope.book !== grantV1.scope.book ||
    reqScope.branch !== grantV1.scope.branch ||
    reqScope.epoch !== grantV1.scope.epoch ||
    reqScope.rules !== grantV1.scope.rules ||
    reqScope.policy !== grantV1.scope.policy ||
    (expectedPolicyTag !== undefined && grantV1.scope.policy !== expectedPolicyTag)
  ) {
    return rejectV1(op, 'scope');
  }

  // Verify v1 request envelope matches trusted grant envelope (`actor`, `channel`, `purpose`, `audience`)
  if (
    rawRequestV1.actor !== grantV1.actor ||
    rawRequestV1.channel !== grantV1.channel ||
    rawRequestV1.purpose !== grantV1.purpose ||
    !equal(rawRequestV1.audience, grantV1.audience)
  ) {
    return rejectV1(op, 'binding');
  }

  const v1Actors = new Set(['t', 'q', 'k', 'host', 'clock']);
  if (!v1Actors.has(grantV1.actor)) {
    return rejectV1(op, 'binding');
  }

  const scopeV2 = mapV1ScopeToV2(grantV1.scope);
  const reqScopeV2 = mapV1ScopeToV2(reqScope);
  const body = rawRequestV1.body;

  const isReadOp = op === 'context' || op === 'page';
  const reqId = isReadOp
    ? `v1-read-${op}-${rawRequestV1.at}`
    : (typeof rawRequestV1.id === 'string' ? rawRequestV1.id : '');

  if (!isReadOp && (reqId.length === 0 || !isNonNegativeInt(rawRequestV1.until))) {
    return rejectV1(op, 'shape');
  }

  const payloadV2: Record<string, unknown> = {
    ...body,
    scope: reqScopeV2,
    ...(isNonNegativeInt(rawRequestV1.until) ? { until: rawRequestV1.until } : {}),
    ...(isPlainObj(rawRequestV1.expected) ? { expected: rawRequestV1.expected } : {}),
  };

  if (op === 'page') {
    payloadV2.format = 'slice';
  }

  const grantV2: HostGrantV2 = {
    scope: scopeV2,
    actor: grantV1.actor,
    channel: grantV1.channel,
    audience: [...grantV1.audience],
    purpose: grantV1.purpose,
    materials: [...grantV1.materials],
    display: grantV1.display,
    trustedClock: true,
    ...(isNonNegativeInt(rawRequestV1.until) ? { until: rawRequestV1.until as Tick } : {}),
  };

  const reqV2: HostRequestV2 = {
    version: '2.0.0',
    id: reqId,
    op,
    at: rawRequestV1.at as Tick,
    payload: payloadV2,
  };

  const resV2: HostResultV2 = bridge.execute(grantV2, reqV2);
  return mapV2ResultToV1(resV2);
}

export function mapV2ResultToV1(resV2: HostResultV2): HostResultV1 {
  if (resV2.op === null) {
    return {
      version: '1.0.0',
      op: null,
      status: 'rejected',
      code: 'shape',
      data: null,
    };
  }

  if (resV2.data === null || resV2.status === 'rejected' || resV2.status === 'unavailable') {
    return {
      version: '1.0.0',
      op: resV2.op,
      status: resV2.status,
      code: resV2.code,
      data: null,
    };
  }

  let dataV1: Record<string, unknown> = { ...resV2.data };

  if (resV2.op === 'advance') {
    dataV1 = {
      settled: resV2.data.settled,
      next: resV2.data.next ?? null,
      remaining: resV2.data.remaining ?? null,
    };
  } else if (resV2.op === 'attempt') {
    dataV1 = {
      object: resV2.data.object,
      licensedTo: resV2.data.licensedTo ?? null,
      revision: resV2.data.revision,
    };
  } else if (resV2.op === 'page') {
    dataV1 = {
      at: resV2.data.at,
      phase: resV2.data.phase,
      observer: resV2.data.observer,
      facts: resV2.data.facts ?? [],
      relations: resV2.data.relations ?? [],
      missing: resV2.data.missing ?? [],
    };
  } else if (resV2.op === 'context') {
    dataV1 = {
      subject: resV2.data.subject,
      observations: resV2.data.observations ?? [],
      options: resV2.data.options ?? [],
      rules: resV2.data.rules,
    };
  } else if (resV2.op === 'input' || resV2.op === 'delivery') {
    dataV1 = {
      delivery: resV2.data.delivery ?? null,
      stage: resV2.data.stage,
    };
  }

  return {
    version: '1.0.0',
    op: resV2.op,
    status: resV2.status,
    code: resV2.code,
    data: dataV1,
  };
}
