import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ProviderProtocol, WorldBiomeSeedId } from '../types.ts';
import { setPhysicsOperatorPolicy } from '../registry/index.ts';
import { isWorldBiomeSeedId } from '../living/index.ts';
import {
  EntelecheiaProviderVault,
  slotKeyToName,
  taskToSlotKey,
  type ModelSlotKey,
  type UpdateRoutingInput,
  type UpsertConnectionInput,
} from '../models/index.ts';
import {
  advanceMinimalEcologyIfDue,
  advanceWorkbenchWithOptionalLiveModel,
  buildWorkbenchStateView,
  createBiomeWorkbenchSession,
  createMinimalWorkbenchSession,
  createRiverBendSession,
  defaultDrawElement,
  defaultExportSnapshots,
  defaultSendDm,
  defaultSetPolicy,
  scrubSecrets,
  WorkbenchApiError,
} from './presets.ts';
import type {
  WorkbenchAdvanceInput,
  WorkbenchCartridge,
  WorkbenchDmInput,
  WorkbenchDrawInput,
  WorkbenchErrorDetail,
  WorkbenchHooks,
  WorkbenchPolicyInput,
  WorkbenchRuntimeModelRequest,
  WorkbenchSession,
  WorkbenchSnapshotInput,
} from './presets.ts';

function resolveWorkbenchDir(): string {
  const prevPrepare = Error.prepareStackTrace;
  try {
    Error.prepareStackTrace = (_err, stack) => stack;
    const err = new Error();
    const stack = err.stack as unknown as Array<{ getFileName?: () => string | null }>;
    const file = Array.isArray(stack) ? stack[0]?.getFileName?.() : null;
    if (file) {
      return dirname(file.startsWith('file://') ? fileURLToPath(file) : file);
    }
  } finally {
    Error.prepareStackTrace = prevPrepare;
  }
  return join(process.cwd(), 'src', 'workbench');
}

const UI_DIR = resolveWorkbenchDir();
const publicFiles = new Map<string, [string, string]>([
  ['/', ['observatory.html', 'text/html']],
  ['/index.html', ['observatory.html', 'text/html']],
  ['/observatory.css', ['observatory.css', 'text/css']],
  ['/observatory.js', ['observatory.js', 'text/javascript']],
  ['/atlas.js', ['atlas.js', 'text/javascript']],
  ['/advanced', ['ui.html', 'text/html']],
]);

function deny(httpStatus: number, errorCode: string, summary: string): never {
  throw new WorkbenchApiError({
    summary, httpStatus, errorCode, requestId: `req_${randomUUID().slice(0, 8)}`, timestampIso: new Date().toISOString(),
  });
}

export interface StartWorkbenchServerOptions {
  port?: number;
  host?: string;
  hooks?: WorkbenchHooks;
  cartridge?: WorkbenchCartridge;
  sessionFactory?: () => WorkbenchSession;
  vault?: EntelecheiaProviderVault;
  vaultDir?: string;
}

export interface RunningWorkbenchServer {
  readonly server: Server;
  readonly port: number;
  readonly host: string;
  readonly url: string;
  readonly vault: EntelecheiaProviderVault;
  getSession(): WorkbenchSession;
  close(): Promise<void>;
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: Record<string, unknown>
): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(payload);
}

async function readJsonBody(req: IncomingMessage, maxBytes = 65_536): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buf.length;
    if (total > maxBytes) {
      throw new WorkbenchApiError({
        summary: '请求体超出大小上限（64KB）',
        httpStatus: 413,
        errorCode: 'PAYLOAD_TOO_LARGE',
        requestId: `req_${randomUUID().slice(0, 8)}`,
        timestampIso: new Date().toISOString(),
      });
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('not-object');
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new WorkbenchApiError({
      summary: '请求 JSON 格式解析失败',
      httpStatus: 400,
      errorCode: 'INVALID_JSON_BODY',
      requestId: `req_${randomUUID().slice(0, 8)}`,
      timestampIso: new Date().toISOString(),
    });
  }
}

function formatSafeError(err: unknown, ephemeralKey?: string): WorkbenchErrorDetail {
  if (err instanceof WorkbenchApiError) {
    return {
      summary: scrubSecrets(err.detail.summary, ephemeralKey),
      httpStatus: err.detail.httpStatus,
      errorCode: scrubSecrets(err.detail.errorCode, ephemeralKey),
      requestId: scrubSecrets(err.detail.requestId, ephemeralKey),
      ...(err.detail.endpointHost
        ? { endpointHost: scrubSecrets(err.detail.endpointHost, ephemeralKey) }
        : {}),
      ...(err.detail.protocol
        ? { protocol: scrubSecrets(err.detail.protocol, ephemeralKey) }
        : {}),
      timestampIso: err.detail.timestampIso,
    };
  }
  return {
    summary: '工作台内部执行异常，请先刷新并查看记录。',
    httpStatus: 500,
    errorCode: 'INTERNAL_WORKBENCH_ERROR',
    requestId: `req_${randomUUID().slice(0, 8)}`,
    timestampIso: new Date().toISOString(),
  };
}

function isValidWorkbenchCartridge(value: unknown): value is WorkbenchCartridge {
  return (
    value === 'hanaikada' ||
    value === 'minimal' ||
    isWorldBiomeSeedId(value)
  );
}

function extractRuntimeModel(
  req: IncomingMessage,
  body: Record<string, unknown>
): { runtimeModel: WorkbenchRuntimeModelRequest; ephemeralKey: string } {
  const headerVal = req.headers['x-lca-ephemeral-key'];
  const headerKey =
    typeof headerVal === 'string'
      ? headerVal.trim()
      : Array.isArray(headerVal)
        ? (headerVal[0]?.trim() ?? '')
        : '';

  const rawModel =
    body.runtimeModel && typeof body.runtimeModel === 'object' && !Array.isArray(body.runtimeModel)
      ? (body.runtimeModel as Record<string, unknown>)
      : {};
  const bodyKey = typeof rawModel.ephemeralApiKey === 'string' ? rawModel.ephemeralApiKey.trim() : '';
  const ephemeralKey = headerKey || bodyKey;

  const runtimeModel: WorkbenchRuntimeModelRequest = {
    ...(typeof rawModel.useGateway === 'boolean' ? { useGateway: rawModel.useGateway } : {}),
    ...(rawModel.source === 'ephemeral' || rawModel.source === 'vault'
      ? { source: rawModel.source }
      : {}),
    ...(typeof rawModel.protocol === 'string'
      ? { protocol: rawModel.protocol as ProviderProtocol }
      : {}),
    ...(typeof rawModel.endpointUrl === 'string' ? { endpointUrl: rawModel.endpointUrl } : {}),
    ...(typeof rawModel.model === 'string' ? { model: rawModel.model } : {}),
    ...(typeof rawModel.allowEmptyLocalKey === 'boolean'
      ? { allowEmptyLocalKey: rawModel.allowEmptyLocalKey }
      : {}),
    ...(typeof rawModel.confirmedByUser === 'boolean'
      ? { confirmedByUser: rawModel.confirmedByUser }
      : {}),
    ...(ephemeralKey ? { ephemeralApiKey: ephemeralKey } : {}),
  };

  return { runtimeModel, ephemeralKey };
}

function drawOfflineRequest(req: IncomingMessage, body: Record<string, unknown>): WorkbenchRuntimeModelRequest {
  const model = body.runtimeModel as Record<string, unknown> | undefined;
  if (req.headers['x-lca-ephemeral-key'] || model?.useGateway || model?.ephemeralApiKey || model?.endpointUrl) {
    deny(403, 'OFFLINE_ONLY', '落笔编译在观察台使用本地确定性模板与物性校验。');
  }
  return { useGateway: false };
}

/**
 * Starts the zero-dependency `node:http` River-Bend Town workbench server.
 */
export async function startWorkbenchServer(
  options: StartWorkbenchServerOptions = {}
): Promise<RunningWorkbenchServer> {
  const host = options.host ?? '127.0.0.1';
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) throw new Error('WORKBENCH_LOOPBACK_ONLY');
  const requestedPort = options.port ?? 0;
  const hooks = options.hooks ?? {};
  let ephemeralTempVaultDir: string | null = null;
  const vault =
    options.vault ??
    (() => {
      if (options.vaultDir) {
        return new EntelecheiaProviderVault({ vaultDir: options.vaultDir });
      }
      if (requestedPort === 0) {
        ephemeralTempVaultDir = mkdtempSync(join(tmpdir(), 'entelecheia-wb-vault-'));
        return new EntelecheiaProviderVault({ vaultDir: ephemeralTempVaultDir });
      }
      return new EntelecheiaProviderVault({
        vaultDir: join(process.cwd(), '.local', 'entelecheia-workbench', 'vault'),
      });
    })();

  const syncVaultIntoSession = (targetSession: WorkbenchSession): void => {
    const pub = vault.getPublicView();
    targetSession.modelMode = pub.safetyValve.mode === 'live' ? 'gateway' : 'offline';
    targetSession.budget = {
      maxRequests: pub.safetyValve.maxRequests,
      maxTotalTokens: pub.safetyValve.maxTotalTokens,
      requireExplicitConfirmation: true,
      confirmedByUser: pub.safetyValve.confirmedByUser,
    };
    targetSession.gateway.updateBudget(targetSession.budget);
    targetSession.gateway.setMaxParallel(pub.safetyValve.maxParallel);
    targetSession.gateway.setPausedCheck(() => vault.getPublicView().safetyValve.paused);
    targetSession.gateway.setSlotResolver((task) => {
      const latest = vault.getPublicView();
      if (latest.safetyValve.mode === 'offline') {
        return { slot: slotKeyToName(taskToSlotKey(task)), config: { mode: 'offline' } };
      }
      return vault.resolveTaskEndpoint(task);
    });
    targetSession.resolveLiveSlot = (task) => {
      const resolved = vault.resolveTaskEndpoint(task);
      return resolved && resolved.config.mode !== 'offline' ? resolved.config : null;
    };
    targetSession.world.mutate(
      'policy-physics',
      (d) => {
        setPhysicsOperatorPolicy(d, {
          allowCustomPhysicsAst: pub.allowCustomPhysicsAst,
        });
      },
      { actor: 'host', summary: `扩展物理算子 AST 开关：${pub.allowCustomPhysicsAst ? '开' : '关'}` }
    );
  };

  const makeSession = (cartridge?: WorkbenchCartridge): WorkbenchSession => {
    const requested = cartridge ?? options.cartridge;
    const created =
      requested === 'minimal'
        ? createMinimalWorkbenchSession()
        : isWorldBiomeSeedId(requested)
          ? createBiomeWorkbenchSession(requested as WorldBiomeSeedId)
          : requested === 'hanaikada'
            ? createRiverBendSession()
            : options.sessionFactory
              ? options.sessionFactory()
              : createRiverBendSession();
    syncVaultIntoSession(created);
    return created;
  };

  let session = makeSession();
  const worlds = new Map<WorkbenchCartridge, WorkbenchSession>([[session.cartridge ?? 'hanaikada', session]]);
  // A switch preserves this identity. A reset or server restart must retire old local drafts.
  const sessionIds = new WeakMap<WorkbenchSession, string>();
  let generation = randomUUID();
  let writing = false;
  const version = () => [generation, session.store.getCursor(), session.store.getLatestSeq(), vault.getPublicView().rev].join('.');
  const stateView = () => {
    const safety = vault.getPublicView().safetyValve;
    if (!sessionIds.has(session)) sessionIds.set(session, randomUUID());
    return {
      ...buildWorkbenchStateView(session, hooks),
      sandboxId: sessionIds.get(session),
      viewVersion: version(),
      automaticAllowed: session.modelMode === 'offline' && safety.mode === 'offline' && !safety.paused,
    };
  };
  const syncAll = () => { for (const sandbox of worlds.values()) syncVaultIntoSession(sandbox); };

  const server = createServer(async (req, res) => {
    let ephemeralKey = '';
    let lock = false;
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('x-frame-options', 'DENY');
    try {
      const origin = `http://${host === '::1' ? '[::1]' : host}:${req.socket.localPort}`;
      const reqUrl = new URL(req.url ?? '/', origin);
      const pathname = reqUrl.pathname;
      const method = (req.method ?? 'GET').toUpperCase();
      if (req.headers.host !== new URL(origin).host || reqUrl.origin !== origin ||
          (req.headers.origin && req.headers.origin !== origin)) {
        deny(403, 'LOCAL_ONLY', '请从工作台本机地址访问。');
      }

      const file = publicFiles.get(pathname);
      if (method === 'GET' && file) {
        const [name, type] = file;
        const payload = readFileSync(join(UI_DIR, name));
        const scripts = name === 'ui.html' ? "'self' 'unsafe-inline'" : "'self'";
        res.writeHead(200, {
          'content-type': type + '; charset=utf-8',
          'content-security-policy': `default-src 'none'; script-src ${scripts}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`,
          'cache-control': 'no-store',
        });
        res.end(payload);
        return;
      }

      if (method === 'POST') {
        if (req.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
          deny(415, 'JSON_REQUIRED', '操作需要 JSON 请求。');
        }
        if (writing) deny(409, 'WORKBENCH_BUSY', '上一次操作还在进行，请稍后刷新。');
        const expected = req.headers['x-workbench-version'];
        if (expected !== undefined && expected !== version()) deny(409, 'VIEW_CHANGED', '世界已有变化，请先刷新再操作。');
        writing = lock = true;
      }

      if (method === 'GET' && pathname === '/api/state') {
        sendJson(res, 200, {
          ok: true,
          state: stateView(),
        });
        return;
      }

      if (pathname === '/api/snapshot' && (method === 'GET' || method === 'POST')) {
        const body = method === 'POST' ? await readJsonBody(req) : {};
        const placeId =
          typeof body.placeId === 'string'
            ? body.placeId
            : (reqUrl.searchParams.get('placeId') ?? undefined);
        const atParam =
          typeof body.at === 'number'
            ? body.at
            : (reqUrl.searchParams.get('at') ? Number(reqUrl.searchParams.get('at')) : undefined);
        if (atParam !== undefined && !Number.isSafeInteger(atParam)) deny(400, 'INVALID_TICK', '时刻无效。');
        const snapInput: WorkbenchSnapshotInput = {
          ...(placeId ? { placeId } : {}),
          ...(typeof atParam === 'number' && Number.isFinite(atParam) ? { at: atParam } : {}),
          ...(typeof body.workflow === 'string' ? { workflow: body.workflow } : {}),
        };
        const exporter = hooks.exportSnapshots ?? defaultExportSnapshots;
        const snapshots = await exporter(session, snapInput);
        sendJson(res, 200, {
          ok: true,
          snapshots,
          state: { ...stateView(), snapshots },
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/advance') {
        const body = await readJsonBody(req);
        const extracted = extractRuntimeModel(req, body);
        ephemeralKey = extracted.ephemeralKey;
        if (body.automatic) {
          const safety = vault.getPublicView().safetyValve;
          if (!req.headers['x-workbench-version'] || session.modelMode !== 'offline' ||
              safety.mode !== 'offline' || safety.paused || body.toSeason || body.weather || body.moveActor ||
              extracted.runtimeModel.useGateway || extracted.ephemeralKey ||
              ![5, 15, 30, 60].includes(Number(body.minutes))) {
            deny(409, 'AUTOMATIC_PAUSED', '连续推进已暂停，仅允许在离线状态按固定步长推进。');
          }
        }
        if ((body.minutes !== undefined && (typeof body.minutes !== 'number' || !Number.isSafeInteger(body.minutes) || body.minutes < 1 || body.minutes > 43_200)) ||
            (body.weather !== undefined && !['clear', 'breeze', 'rain', 'frost', 'overcast'].includes(String(body.weather))) ||
            (body.toSeason !== undefined && !['spring', 'summer', 'autumn', 'winter'].includes(String(body.toSeason)))) {
          deny(400, 'INVALID_ADVANCE', '请检查步长、季节和天气。');
        }
        const input: WorkbenchAdvanceInput = {
          ...(typeof body.minutes === 'number' ? { minutes: body.minutes } : {}),
          ...(typeof body.toSeason === 'string'
            ? { toSeason: body.toSeason as WorkbenchAdvanceInput['toSeason'] }
            : {}),
          ...(typeof body.weather === 'string'
            ? { weather: body.weather as WorkbenchAdvanceInput['weather'] }
            : {}),
          ...(body.moveActor &&
          typeof body.moveActor === 'object' &&
          !Array.isArray(body.moveActor)
            ? {
                moveActor: body.moveActor as { actorId: string; toPlaceId: string },
              }
            : {}),
          ...(typeof body.debugActorId === 'string' ? { debugActorId: body.debugActorId } : {}),
          runtimeModel: extracted.runtimeModel,
        };
        if (hooks.advanceTime) {
          const rows = await hooks.advanceTime(session, input);
          await advanceMinimalEcologyIfDue(session);
          sendJson(res, 200, {
            ok: true,
            rowsCount: rows.length,
            state: stateView(),
          });
          return;
        }
        const stepped = await advanceWorkbenchWithOptionalLiveModel(session, input);
        sendJson(res, 200, {
          ok: true,
          rowsCount: stepped.rows.length,
          ...(stepped.liveStepSummary ? { liveStepSummary: stepped.liveStepSummary } : {}),
          state: stateView(),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/draw') {
        const body = await readJsonBody(req);
        const input: WorkbenchDrawInput = {
          ...(typeof body.presetKey === 'string' ? { presetKey: body.presetKey } : {}),
          ...(typeof body.description === 'string' ? { description: body.description } : {}),
          placeId: typeof body.placeId === 'string' ? body.placeId : 'west-bank',
          runtimeModel: drawOfflineRequest(req, body),
        };
        const drawer = hooks.drawElement ?? defaultDrawElement;
        const outcome = await drawer(session, input);
        sendJson(res, 200, {
          ok: true,
          spawnedIds: outcome.spawnedIds,
          summary: outcome.summary,
          state: stateView(),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/dm') {
        const body = await readJsonBody(req);
        const extracted = extractRuntimeModel(req, body);
        ephemeralKey = extracted.ephemeralKey;
        if (body.deliveryMode !== undefined && body.deliveryMode !== 'draft_only' && body.deliveryMode !== 'deliver_and_read') {
          deny(400, 'INVALID_DELIVERY', '投递方式无效。');
        }
        const input: WorkbenchDmInput = {
          to: typeof body.to === 'string' ? body.to : 't',
          text: typeof body.text === 'string' ? body.text : '',
          deliveryMode:
            body.deliveryMode === 'draft_only' ? 'draft_only' : 'deliver_and_read',
          allowCrossWallWriter: body.allowCrossWallWriter === true,
          runtimeModel: extracted.runtimeModel,
        };
        const sender = hooks.sendDm ?? defaultSendDm;
        const entry = await sender(session, input);
        sendJson(res, 200, {
          ok: true,
          entry,
          state: stateView(),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/policy') {
        const body = await readJsonBody(req);
        const input: WorkbenchPolicyInput = {
          ...(typeof body.ceiling === 'string'
            ? { ceiling: body.ceiling as WorkbenchPolicyInput['ceiling'] }
            : {}),
          ...(typeof body.l4Confirmed === 'boolean' ? { l4Confirmed: body.l4Confirmed } : {}),
          ...(body.modelMode === 'offline' || body.modelMode === 'gateway'
            ? { modelMode: body.modelMode }
            : {}),
          ...(typeof body.protocol === 'string'
            ? { protocol: body.protocol as WorkbenchPolicyInput['protocol'] }
            : {}),
          ...(typeof body.endpointUrl === 'string' ? { endpointUrl: body.endpointUrl } : {}),
          ...(typeof body.model === 'string' ? { model: body.model } : {}),
          ...(typeof body.maxRequests === 'number' ? { maxRequests: body.maxRequests } : {}),
          ...(typeof body.maxTotalTokens === 'number'
            ? { maxTotalTokens: body.maxTotalTokens }
            : {}),
          ...(typeof body.confirmedByUser === 'boolean'
            ? { confirmedByUser: body.confirmedByUser }
            : {}),
        };
        const updater = hooks.setPolicy ?? defaultSetPolicy;
        const policy = await updater(session, input);
        sendJson(res, 200, {
          ok: true,
          policy,
          state: stateView(),
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/providers') {
        sendJson(res, 200, {
          ok: true,
          vault: vault.getPublicView(),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/providers') {
        const body = await readJsonBody(req);
        if (typeof body.apiKey === 'string' && body.apiKey.trim()) {
          ephemeralKey = body.apiKey.trim();
        }
        const action = typeof body.action === 'string' ? body.action : 'upsert';
        try {
          if (action === 'forget') {
            const id = typeof body.id === 'string' ? body.id.trim() : '';
            if (!id) {
              throw new WorkbenchApiError({
                summary: '缺少待忘却的连接 ID',
                httpStatus: 400,
                errorCode: 'MISSING_CONNECTION_ID',
                requestId: `req_${randomUUID().slice(0, 8)}`,
                timestampIso: new Date().toISOString(),
              });
            }
            const view = vault.forgetConnection(
              id,
              typeof body.expectedRev === 'number' ? body.expectedRev : undefined
            );
            syncAll();
            sendJson(res, 200, { ok: true, vault: view });
            return;
          }

          if (action === 'sync_models') {
            const id = typeof body.id === 'string' ? body.id.trim() : '';
            if (!id) {
              throw new WorkbenchApiError({
                summary: '缺少待拉取模型列表的连接 ID',
                httpStatus: 400,
                errorCode: 'MISSING_CONNECTION_ID',
                requestId: `req_${randomUUID().slice(0, 8)}`,
                timestampIso: new Date().toISOString(),
              });
            }
            const synced = await vault.syncModels(id);
            sendJson(res, 200, {
              ok: true,
              models: synced.models,
              vault: synced.view,
            });
            return;
          }

          const input: UpsertConnectionInput = {
            ...(typeof body.id === 'string' && body.id.trim() ? { id: body.id.trim() } : {}),
            name: typeof body.name === 'string' ? body.name : '',
            protocol: (typeof body.protocol === 'string'
              ? body.protocol
              : 'chat-completion') as ProviderProtocol,
            baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : '',
            ...(typeof body.localEndpoint === 'boolean'
              ? { localEndpoint: body.localEndpoint }
              : {}),
            ...(typeof body.apiKey === 'string' && body.apiKey.trim()
              ? { apiKey: body.apiKey.trim() }
              : {}),
            ...(typeof body.defaultModel === 'string'
              ? { defaultModel: body.defaultModel }
              : {}),
            ...(typeof body.expectedRev === 'number' ? { expectedRev: body.expectedRev } : {}),
          };
          const view = vault.upsertConnection(input);
          syncAll();
          sendJson(res, 200, { ok: true, vault: view });
          return;
        } catch (vaultErr) {
          if (vaultErr instanceof WorkbenchApiError) throw vaultErr;
          const msg = vaultErr instanceof Error ? vaultErr.message : String(vaultErr);
          const [codePart, ...rest] = msg.split(':');
          const httpStatus = codePart === 'VAULT_REV_CONFLICT' ? 409 : 400;
          throw new WorkbenchApiError({
            summary: scrubSecrets(rest.join(':') || msg, ephemeralKey),
            httpStatus,
            errorCode: scrubSecrets(codePart || 'VAULT_ERROR', ephemeralKey),
            requestId: `req_${randomUUID().slice(0, 8)}`,
            timestampIso: new Date().toISOString(),
          });
        }
      }

      if (method === 'GET' && pathname === '/api/routing') {
        sendJson(res, 200, {
          ok: true,
          vault: vault.getPublicView(),
          slotUsage: session.gateway.getPerSlotUsage(),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/routing') {
        const body = await readJsonBody(req);
        try {
          const slotsPatch: UpdateRoutingInput['slots'] = {};
          if (body.slots && typeof body.slots === 'object' && !Array.isArray(body.slots)) {
            const rawSlots = body.slots as Record<string, unknown>;
            for (const slotKey of ['compileSlot', 'mindSlot', 'narrationSlot'] as ModelSlotKey[]) {
              const s = rawSlots[slotKey];
              if (s && typeof s === 'object' && !Array.isArray(s)) {
                const so = s as Record<string, unknown>;
                slotsPatch[slotKey] = {
                  ...(so.connectionId === null || typeof so.connectionId === 'string'
                    ? { connectionId: so.connectionId }
                    : {}),
                  ...(typeof so.model === 'string' ? { model: so.model } : {}),
                  ...(typeof so.effort === 'string'
                    ? { effort: so.effort as 'low' | 'medium' | 'high' | 'default' }
                    : {}),
                };
              }
            }
          }

          const svPatch: UpdateRoutingInput['safetyValve'] = {};
          if (
            body.safetyValve &&
            typeof body.safetyValve === 'object' &&
            !Array.isArray(body.safetyValve)
          ) {
            const rawSv = body.safetyValve as Record<string, unknown>;
            if (rawSv.mode === 'offline' || rawSv.mode === 'live') svPatch.mode = rawSv.mode;
            if (typeof rawSv.paused === 'boolean') svPatch.paused = rawSv.paused;
            if (typeof rawSv.maxRequests === 'number') svPatch.maxRequests = rawSv.maxRequests;
            if (typeof rawSv.maxTotalTokens === 'number') {
              svPatch.maxTotalTokens = rawSv.maxTotalTokens;
            }
            if (typeof rawSv.maxParallel === 'number') svPatch.maxParallel = rawSv.maxParallel;
            if (typeof rawSv.confirmedByUser === 'boolean') {
              svPatch.confirmedByUser = rawSv.confirmedByUser;
            }
          }

          const view = vault.updateRouting({
            ...(Object.keys(slotsPatch).length > 0 ? { slots: slotsPatch } : {}),
            ...(Object.keys(svPatch).length > 0 ? { safetyValve: svPatch } : {}),
            ...(typeof body.allowCustomPhysicsAst === 'boolean'
              ? { allowCustomPhysicsAst: body.allowCustomPhysicsAst }
              : {}),
            ...(typeof body.expectedRev === 'number' ? { expectedRev: body.expectedRev } : {}),
          });
          syncAll();
          sendJson(res, 200, {
            ok: true,
            vault: view,
            slotUsage: session.gateway.getPerSlotUsage(),
            state: stateView(),
          });
          return;
        } catch (vaultErr) {
          if (vaultErr instanceof WorkbenchApiError) throw vaultErr;
          const msg = vaultErr instanceof Error ? vaultErr.message : String(vaultErr);
          const [codePart, ...rest] = msg.split(':');
          const httpStatus = codePart === 'VAULT_REV_CONFLICT' ? 409 : 400;
          throw new WorkbenchApiError({
            summary: scrubSecrets(rest.join(':') || msg, ephemeralKey),
            httpStatus,
            errorCode: scrubSecrets(codePart || 'ROUTING_ERROR', ephemeralKey),
            requestId: `req_${randomUUID().slice(0, 8)}`,
            timestampIso: new Date().toISOString(),
          });
        }
      }

      if (method === 'POST' && pathname === '/api/world') {
        const { cartridge } = await readJsonBody(req);
        if (!isValidWorkbenchCartridge(cartridge)) deny(400, 'INVALID_WORLD', '没有这份世界。');
        session = worlds.get(cartridge) ?? makeSession(cartridge);
        worlds.set(cartridge, session);
        generation = randomUUID();
        sendJson(res, 200, { ok: true, state: stateView() });
        return;
      }

      if (method === 'POST' && pathname === '/api/reset') {
        const body = await readJsonBody(req);
        const requestedCartridge = isValidWorkbenchCartridge(body.cartridge)
          ? body.cartridge
          : undefined;
        if (body.cartridge !== undefined && !requestedCartridge) deny(400, 'INVALID_WORLD', '没有这份世界。');
        session = makeSession(requestedCartridge ?? session.cartridge);
        worlds.set(session.cartridge ?? 'hanaikada', session);
        generation = randomUUID();
        sendJson(res, 200, {
          ok: true,
          state: stateView(),
        });
        return;
      }

      sendJson(res, 404, {
        ok: false,
        error: {
          summary: `未注册接口路径：${method} ${pathname}`,
          httpStatus: 404,
          errorCode: 'ROUTE_NOT_FOUND',
          requestId: `req_${randomUUID().slice(0, 8)}`,
          timestampIso: new Date().toISOString(),
        },
      });
    } catch (err) {
      const safeErr = formatSafeError(err, ephemeralKey);
      sendJson(res, safeErr.httpStatus, {
        ok: false,
        error: safeErr,
      });
    } finally {
      if (lock) writing = false;
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort =
    addr && typeof addr === 'object' ? addr.port : requestedPort;
  const url = `http://${host === '::1' ? '[::1]' : host}:${actualPort}`;

  return {
    server,
    port: actualPort,
    host,
    url,
    vault,
    getSession: () => session,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (ephemeralTempVaultDir) {
            try {
              rmSync(ephemeralTempVaultDir, { recursive: true, force: true });
            } catch {
              // ignore cleanup errors on Windows handle delay
            }
          }
          if (err) reject(err);
          else resolve();
        });
      }),
  };
}
