import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildWorkbenchStateView,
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
  sessionFactory?: () => WorkbenchSession;
}

export interface RunningWorkbenchServer {
  readonly server: Server;
  readonly port: number;
  readonly host: string;
  readonly url: string;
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
  const makeSession = options.sessionFactory ?? createRiverBendSession;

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

      if (method === 'POST' && pathname === '/api/reset') {
        session = makeSession();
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
    getSession: () => session,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      }),
  };
}
