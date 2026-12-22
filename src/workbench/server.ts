import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ProviderProtocol } from '../types.ts';
import { setPhysicsOperatorPolicy } from '../registry/index.ts';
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
  buildWorkbenchStateView,
  createMinimalWorkbenchSession,
  createRiverBendSession,
  defaultAdvanceTime,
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

const UI_HTML_PATH = join(resolveWorkbenchDir(), 'ui.html');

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
  const msg = err instanceof Error ? err.message : String(err);
  return {
    summary: '工作台内部执行异常',
    httpStatus: 500,
    errorCode: scrubSecrets(msg, ephemeralKey).slice(0, 120) || 'INTERNAL_WORKBENCH_ERROR',
    requestId: `req_${randomUUID().slice(0, 8)}`,
    timestampIso: new Date().toISOString(),
  };
}

function extractRuntimeModel(
  req: IncomingMessage,
  body: Record<string, unknown>
): { runtimeModel: WorkbenchRuntimeModelRequest; ephemeralKey: string } {
  const headerVal = req.headers['x-lca-ephemeral-key'];
  const ephemeralKey =
    typeof headerVal === 'string'
      ? headerVal.trim()
      : Array.isArray(headerVal)
        ? (headerVal[0]?.trim() ?? '')
        : '';

  const rawModel =
    body.runtimeModel && typeof body.runtimeModel === 'object' && !Array.isArray(body.runtimeModel)
      ? (body.runtimeModel as Record<string, unknown>)
      : {};

  const runtimeModel: WorkbenchRuntimeModelRequest = {
    ...(typeof rawModel.useGateway === 'boolean' ? { useGateway: rawModel.useGateway } : {}),
    ...(typeof rawModel.protocol === 'string'
      ? { protocol: rawModel.protocol as WorkbenchRuntimeModelRequest['protocol'] }
      : {}),
    ...(typeof rawModel.endpointUrl === 'string' ? { endpointUrl: rawModel.endpointUrl } : {}),
    ...(typeof rawModel.model === 'string' ? { model: rawModel.model } : {}),
    ...(typeof rawModel.confirmedByUser === 'boolean'
      ? { confirmedByUser: rawModel.confirmedByUser }
      : {}),
    ...(ephemeralKey ? { ephemeralApiKey: ephemeralKey } : {}),
  };

  return { runtimeModel, ephemeralKey };
}

/**
 * Starts the zero-dependency `node:http` River-Bend Town workbench server.
 */
export async function startWorkbenchServer(
  options: StartWorkbenchServerOptions = {}
): Promise<RunningWorkbenchServer> {
  const host = options.host ?? '127.0.0.1';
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
    const created =
      cartridge === 'minimal'
        ? createMinimalWorkbenchSession()
        : cartridge === 'hanaikada'
          ? createRiverBendSession()
          : options.sessionFactory
            ? options.sessionFactory()
            : options.cartridge === 'minimal'
              ? createMinimalWorkbenchSession()
              : createRiverBendSession();
    syncVaultIntoSession(created);
    return created;
  };

  let session = makeSession();

  const server = createServer(async (req, res) => {
    let ephemeralKey = '';
    try {
      const reqUrl = new URL(req.url ?? '/', `http://${host}`);
      const pathname = reqUrl.pathname;
      const method = (req.method ?? 'GET').toUpperCase();

      if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        const html = readFileSync(UI_HTML_PATH, 'utf8');
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
        });
        res.end(html);
        return;
      }

      if (method === 'GET' && pathname === '/api/state') {
        sendJson(res, 200, {
          ok: true,
          state: buildWorkbenchStateView(session, hooks),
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
          state: buildWorkbenchStateView(session, hooks),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/advance') {
        const body = await readJsonBody(req);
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
        };
        const advancer = hooks.advanceTime ?? defaultAdvanceTime;
        const rows = await advancer(session, input);
        await advanceMinimalEcologyIfDue(session);
        sendJson(res, 200, {
          ok: true,
          rowsCount: rows.length,
          state: buildWorkbenchStateView(session, hooks),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/draw') {
        const body = await readJsonBody(req);
        const extracted = extractRuntimeModel(req, body);
        ephemeralKey = extracted.ephemeralKey;
        const input: WorkbenchDrawInput = {
          ...(typeof body.presetKey === 'string' ? { presetKey: body.presetKey } : {}),
          ...(typeof body.description === 'string' ? { description: body.description } : {}),
          placeId: typeof body.placeId === 'string' ? body.placeId : 'west-bank',
          runtimeModel: extracted.runtimeModel,
        };
        const drawer = hooks.drawElement ?? defaultDrawElement;
        const outcome = await drawer(session, input);
        sendJson(res, 200, {
          ok: true,
          spawnedIds: outcome.spawnedIds,
          summary: outcome.summary,
          state: buildWorkbenchStateView(session, hooks),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/dm') {
        const body = await readJsonBody(req);
        const extracted = extractRuntimeModel(req, body);
        ephemeralKey = extracted.ephemeralKey;
        const input: WorkbenchDmInput = {
          to: typeof body.to === 'string' ? body.to : 't',
          text: typeof body.text === 'string' ? body.text : '',
          deliveryMode:
            body.deliveryMode === 'draft_only' ? 'draft_only' : 'deliver_and_read',
          runtimeModel: extracted.runtimeModel,
        };
        const sender = hooks.sendDm ?? defaultSendDm;
        const entry = await sender(session, input);
        sendJson(res, 200, {
          ok: true,
          entry,
          state: buildWorkbenchStateView(session, hooks),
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
          state: buildWorkbenchStateView(session, hooks),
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
            syncVaultIntoSession(session);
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
          syncVaultIntoSession(session);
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
          syncVaultIntoSession(session);
          sendJson(res, 200, {
            ok: true,
            vault: view,
            slotUsage: session.gateway.getPerSlotUsage(),
            state: buildWorkbenchStateView(session, hooks),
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

      if (method === 'POST' && pathname === '/api/reset') {
        const body = await readJsonBody(req);
        const requestedCartridge =
          body.cartridge === 'minimal' || body.cartridge === 'hanaikada'
            ? (body.cartridge as WorkbenchCartridge)
            : undefined;
        session = makeSession(requestedCartridge);
        sendJson(res, 200, {
          ok: true,
          state: buildWorkbenchStateView(session, hooks),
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
  const url = `http://${host}:${actualPort}`;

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
