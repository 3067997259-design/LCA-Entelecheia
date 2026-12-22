import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import type {
  ModelBudgetPolicy,
  ModelEndpointConfig,
  ProviderProtocol,
} from '../types.ts';
import {
  HTTP_PROTOCOLS,
  ModelCallError,
  ModelGateway,
  type ModelTaskName,
} from './providers.ts';

export type ModelSlotKey = 'compileSlot' | 'mindSlot' | 'narrationSlot';
export type ModelSlotName = 'compile' | 'mind' | 'narration';

export interface DpapiAdapter {
  readonly backendName: 'windows-dpapi' | 'custom-adapter';
  protect(plain: Buffer): Buffer;
  unprotect(cipher: Buffer): Buffer;
}

export interface VaultConnectionRecord {
  id: string;
  name: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  localEndpoint: boolean;
  hasSavedKey: boolean;
  keyRef: string | null;
  discoveredModels: string[];
  defaultModel: string;
  updatedAtIso: string;
}

export interface VaultSlotAssignment {
  connectionId: string | null;
  model: string;
  effort?: 'low' | 'medium' | 'high' | 'default';
}

export interface VaultSafetyValve {
  mode: 'offline' | 'live';
  paused: boolean;
  maxRequests: number;
  maxTotalTokens: number;
  maxParallel: number;
  confirmedByUser: boolean;
}

export interface VaultStoredConfig {
  schemaVersion: 1;
  vaultId: string;
  rev: number;
  connections: VaultConnectionRecord[];
  slots: Record<ModelSlotKey, VaultSlotAssignment>;
  safetyValve: VaultSafetyValve;
  allowCustomPhysicsAst: boolean;
}

export interface VaultPublicView {
  rev: number;
  vaultId: string;
  storageBackend: 'windows-dpapi' | 'custom-adapter';
  connections: VaultConnectionRecord[];
  slots: Record<ModelSlotKey, VaultSlotAssignment>;
  safetyValve: VaultSafetyValve;
  allowCustomPhysicsAst: boolean;
}

export interface UpsertConnectionInput {
  id?: string;
  name: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  localEndpoint?: boolean;
  apiKey?: string;
  defaultModel?: string;
  expectedRev?: number;
}

export interface UpdateRoutingInput {
  slots?: Partial<Record<ModelSlotKey, Partial<VaultSlotAssignment>>>;
  safetyValve?: Partial<VaultSafetyValve>;
  allowCustomPhysicsAst?: boolean;
  expectedRev?: number;
}

interface EncryptedKeyEnvelope {
  v: 1;
  generation: string;
  vaultId: string;
  id: string;
  baseUrl: string;
  protocol: ProviderProtocol;
  apiKey: string;
}

const DPAPI_ENTROPY = 'lca-entelecheia-dpapi-v1';

const PS_PROTECT_SCRIPT = [
  'Add-Type -AssemblyName System.Security',
  '$b64 = [Console]::In.ReadToEnd().Trim()',
  '$raw = [Convert]::FromBase64String($b64)',
  `$ent = [Text.Encoding]::UTF8.GetBytes('${DPAPI_ENTROPY}')`,
  '$enc = [System.Security.Cryptography.ProtectedData]::Protect($raw, $ent, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
  '[Console]::Out.Write([Convert]::ToBase64String($enc))',
].join('; ');

const PS_UNPROTECT_SCRIPT = [
  'Add-Type -AssemblyName System.Security',
  '$b64 = [Console]::In.ReadToEnd().Trim()',
  '$enc = [Convert]::FromBase64String($b64)',
  `$ent = [Text.Encoding]::UTF8.GetBytes('${DPAPI_ENTROPY}')`,
  '$raw = [System.Security.Cryptography.ProtectedData]::Unprotect($enc, $ent, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
  '[Console]::Out.Write([Convert]::ToBase64String($raw))',
].join('; ');

function runPowerShellDpapi(script: string, payload: Buffer): Buffer {
  const input = payload.toString('base64');
  const candidates = ['pwsh', 'powershell.exe'];
  let lastErr = 'DPAPI host unavailable';

  for (const bin of candidates) {
    const res = spawnSync(bin, ['-NoProfile', '-NonInteractive', '-Command', script], {
      input,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15_000,
    });
    if (res.error) {
      const code = (res.error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        lastErr = `${bin} not found`;
        continue;
      }
      throw new Error(`DPAPI invocation error (${bin}): ${res.error.message}`);
    }
    if (res.status !== 0) {
      const stderr = (res.stderr || '').trim().slice(0, 160);
      throw new Error(`DPAPI command failed (${bin}, exit ${res.status}): ${stderr}`);
    }
    const out = (res.stdout || '').trim();
    if (!out) {
      throw new Error(`DPAPI empty output (${bin})`);
    }
    return Buffer.from(out, 'base64');
  }

  throw new Error(lastErr);
}

/**
 * Windows CurrentUser DPAPI adapter via `.NET ProtectedData`.
 * Payloads travel strictly over stdin/stdout — never in CLI argv or env vars.
 */
export function createWindowsDpapiAdapter(): DpapiAdapter {
  return {
    backendName: 'windows-dpapi',
    protect(plain: Buffer): Buffer {
      return runPowerShellDpapi(PS_PROTECT_SCRIPT, plain);
    },
    unprotect(cipher: Buffer): Buffer {
      return runPowerShellDpapi(PS_UNPROTECT_SCRIPT, cipher);
    },
  };
}

/**
 * Heuristic secret guard preventing users from accidentally pasting raw API keys
 * into non-secret fields (`name`, `baseUrl`, `model`).
 */
export function looksLikeApiKey(raw: string): boolean {
  const s = (raw || '').trim();
  if (!s) return false;
  if (/^(sk-[a-zA-Z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|gsk_[a-zA-Z0-9]{16,}|xai-[a-zA-Z0-9_-]{16,}|Bearer\s+[a-zA-Z0-9._-]{12,})/i.test(s)) {
    return true;
  }
  if (/^https?:\/\//i.test(s)) return false;
  // Long opaque key-like single token without spaces or path separators
  if (
    s.length >= 36 &&
    !/[\s/\\]/.test(s) &&
    /[A-Za-z]/.test(s) &&
    /[0-9]/.test(s) &&
    /^[A-Za-z0-9._-]+$/.test(s)
  ) {
    return true;
  }
  return false;
}

export function taskToSlotKey(task: ModelTaskName): ModelSlotKey {
  if (task === 'COMPILE' || task === 'M3') return 'compileSlot';
  if (task === 'M6') return 'narrationSlot';
  return 'mindSlot';
}

export function slotKeyToName(slotKey: ModelSlotKey): ModelSlotName {
  if (slotKey === 'compileSlot') return 'compile';
  if (slotKey === 'narrationSlot') return 'narration';
  return 'mind';
}

function isLocalhostUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    return ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  } catch {
    return false;
  }
}

function validateBaseUrl(baseUrl: string, allowLocalHttp: boolean): string {
  const trimmed = (baseUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed || trimmed.length > 480 || /[\s\\#?@]/.test(trimmed)) {
    throw new Error('INVALID_BASE_URL:网关地址格式无效');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('INVALID_BASE_URL:网关地址不是合法 URL');
  }
  const local = isLocalhostUrl(trimmed);
  if (parsed.username || parsed.password) {
    throw new Error('INVALID_BASE_URL:网关地址禁止内嵌认证凭据');
  }
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && (local || allowLocalHttp))) {
    throw new Error('INVALID_BASE_URL:远端网关地址须使用 HTTPS，仅本机端点允许 HTTP');
  }
  return trimmed;
}

function defaultVaultConfig(): VaultStoredConfig {
  return {
    schemaVersion: 1,
    vaultId: `vault_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
    rev: 1,
    connections: [],
    slots: {
      compileSlot: { connectionId: null, model: '' },
      mindSlot: { connectionId: null, model: '' },
      narrationSlot: { connectionId: null, model: '' },
    },
    safetyValve: {
      mode: 'offline',
      paused: false,
      maxRequests: 24,
      maxTotalTokens: 32_000,
      maxParallel: 2,
      confirmedByUser: false,
    },
    allowCustomPhysicsAst: false,
  };
}

function scrubText(raw: string, secret?: string): string {
  let out = raw;
  if (secret && secret.length >= 4) {
    out = out.split(secret).join('[REDACTED]');
  }
  out = out.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]');
  out = out.replace(/sk-[A-Za-z0-9_-]{8,}/g, '[REDACTED_KEY]');
  return out;
}

function buildModelsListUrl(protocol: ProviderProtocol, baseUrl: string): string {
  const parsed = new URL(baseUrl);
  let pathname = parsed.pathname.replace(/\/+$/, '');
  pathname = pathname
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/responses$/i, '')
    .replace(/\/messages$/i, '')
    .replace(/\/models\/[^/]+:generateContent$/i, '');

  if (protocol === 'gemini') {
    pathname = (pathname || '/v1beta') + '/models';
  } else {
    pathname = (pathname || '/v1') + '/models';
  }
  parsed.pathname = pathname;
  return parsed.href;
}

function fetchModelsJson(
  urlStr: string,
  protocol: ProviderProtocol,
  apiKey: string,
  timeoutMs = 12_000
): Promise<Record<string, unknown>> {
  return new Promise((resolvePromise, rejectPromise) => {
    const dest = new URL(urlStr);
    const transport = dest.protocol === 'https:' ? https : http;
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (protocol === 'messages') {
      headers['anthropic-version'] = '2023-06-01';
    }
    if (apiKey) {
      if (protocol === 'gemini') headers['x-goog-api-key'] = apiKey;
      else if (protocol === 'messages') headers['x-api-key'] = apiKey;
      else headers.Authorization = `Bearer ${apiKey}`;
    }

    let settled = false;
    let req: http.ClientRequest | undefined;
    const finish = (err: Error | null, data?: Record<string, unknown>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        req?.destroy();
        rejectPromise(err);
      } else if (data) {
        resolvePromise(data);
      }
    };

    const timer = setTimeout(() => {
      finish(new Error('MODELS_SYNC_TIMEOUT:拉取模型列表超时'));
    }, timeoutMs);

    try {
      req = transport.request(
        dest,
        {
          method: 'GET',
          agent: false,
          headers,
          ...(dest.protocol === 'https:' ? { rejectUnauthorized: true } : {}),
        },
        (res) => {
          const status = res.statusCode ?? 500;
          const chunks: Buffer[] = [];
          let total = 0;
          res.on('data', (chunk: Buffer) => {
            total += chunk.length;
            if (total > 2 * 1024 * 1024) {
              finish(new Error('MODELS_SYNC_TOO_LARGE:模型列表响应超过 2MB 上限'));
              return;
            }
            chunks.push(chunk);
          });
          res.on('error', () => finish(new Error('MODELS_SYNC_NETWORK:网络连接中断')));
          res.on('end', () => {
            if (settled) return;
            const raw = Buffer.concat(chunks).toString('utf8');
            if (status < 200 || status >= 300) {
              finish(new Error(`MODELS_SYNC_HTTP_${status}:拉取模型列表失败 (HTTP ${status})`));
              return;
            }
            try {
              const parsed = JSON.parse(raw) as unknown;
              if (!parsed || typeof parsed !== 'object') {
                finish(new Error('MODELS_SYNC_FORMAT:模型列表响应不是合法 JSON 对象'));
                return;
              }
              finish(null, parsed as Record<string, unknown>);
            } catch {
              finish(new Error('MODELS_SYNC_FORMAT:模型列表响应 JSON 解析失败'));
            }
          });
        }
      );
      req.on('error', (err) => {
        finish(new Error(`MODELS_SYNC_NETWORK:${scrubText(err.message, apiKey)}`));
      });
      req.end();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      finish(new Error(`MODELS_SYNC_NETWORK:${scrubText(msg, apiKey)}`));
    }
  });
}

export interface EntelecheiaProviderVaultOptions {
  vaultDir: string;
  dpapiAdapter?: DpapiAdapter;
}

/**
 * Atelier-style Windows CurrentUser DPAPI Three-Slot Model Provider Vault (`Phase 0.4`).
 * - Stores non-secret routing & metadata in `providers.json`.
 * - Stores vault generation in `generation.dpapi` and per-connection keys in `<keyRef>.dpapi`
 *   bound to `(vaultId, id, baseUrl, protocol)` so tampered/copied blobs are rejected.
 * - Never echoes or serializes decrypted keys in public views, logs, or API responses.
 */
export class EntelecheiaProviderVault {
  readonly vaultDir: string;
  private readonly dpapi: DpapiAdapter;
  private readonly configPath: string;
  private readonly generationPath: string;
  private config: VaultStoredConfig;
  private generationCache: string | null = null;

  constructor(options: EntelecheiaProviderVaultOptions) {
    this.vaultDir = resolve(options.vaultDir);
    this.dpapi = options.dpapiAdapter ?? createWindowsDpapiAdapter();
    this.configPath = join(this.vaultDir, 'providers.json');
    this.generationPath = join(this.vaultDir, 'generation.dpapi');
    mkdirSync(this.vaultDir, { recursive: true });
    this.config = this.loadOrInitConfig();
  }

  private loadOrInitConfig(): VaultStoredConfig {
    if (existsSync(this.configPath)) {
      const raw = JSON.parse(readFileSync(this.configPath, 'utf8')) as Partial<VaultStoredConfig>;
      const base = defaultVaultConfig();
      return {
        schemaVersion: 1,
        vaultId: typeof raw.vaultId === 'string' && raw.vaultId ? raw.vaultId : base.vaultId,
        rev: typeof raw.rev === 'number' && raw.rev >= 1 ? raw.rev : 1,
        connections: Array.isArray(raw.connections) ? raw.connections : [],
        slots: {
          compileSlot: { ...base.slots.compileSlot, ...(raw.slots?.compileSlot ?? {}) },
          mindSlot: { ...base.slots.mindSlot, ...(raw.slots?.mindSlot ?? {}) },
          narrationSlot: { ...base.slots.narrationSlot, ...(raw.slots?.narrationSlot ?? {}) },
        },
        safetyValve: {
          ...base.safetyValve,
          ...(raw.safetyValve ?? {}),
        },
        allowCustomPhysicsAst: raw.allowCustomPhysicsAst === true,
      };
    }
    const init = defaultVaultConfig();
    this.persistConfig(init);
    return init;
  }

  private persistConfig(cfg: VaultStoredConfig): void {
    mkdirSync(this.vaultDir, { recursive: true });
    writeFileSync(this.configPath, JSON.stringify(cfg, null, 2), 'utf8');
  }

  private ensureGeneration(): string {
    if (this.generationCache) return this.generationCache;
    if (existsSync(this.generationPath)) {
      const cipher = readFileSync(this.generationPath);
      const plain = this.dpapi.unprotect(cipher).toString('utf8').trim();
      if (plain.length >= 16) {
        this.generationCache = plain;
        return plain;
      }
    }
    const fresh = randomBytes(24).toString('hex');
    const cipher = this.dpapi.protect(Buffer.from(fresh, 'utf8'));
    writeFileSync(this.generationPath, cipher);
    this.generationCache = fresh;
    return fresh;
  }

  private keyFilePath(keyRef: string): string {
    const clean = keyRef.replace(/[^a-zA-Z0-9._-]/g, '');
    if (!clean || clean.includes('..')) {
      throw new Error('INVALID_KEY_REF');
    }
    return join(this.vaultDir, `${clean}.dpapi`);
  }

  private assertRev(expectedRev?: number): void {
    if (expectedRev !== undefined && expectedRev !== this.config.rev) {
      throw new Error(`VAULT_REV_CONFLICT:配置版本冲突 (${expectedRev} !== ${this.config.rev})`);
    }
  }

  getPublicView(): VaultPublicView {
    return {
      rev: this.config.rev,
      vaultId: this.config.vaultId,
      storageBackend: this.dpapi.backendName,
      connections: this.config.connections.map((c) => ({
        ...c,
        discoveredModels: [...c.discoveredModels],
      })),
      slots: {
        compileSlot: { ...this.config.slots.compileSlot },
        mindSlot: { ...this.config.slots.mindSlot },
        narrationSlot: { ...this.config.slots.narrationSlot },
      },
      safetyValve: { ...this.config.safetyValve },
      allowCustomPhysicsAst: this.config.allowCustomPhysicsAst,
    };
  }

  upsertConnection(input: UpsertConnectionInput): VaultPublicView {
    this.assertRev(input.expectedRev);

    const name = (input.name || '').trim();
    if (!name || name.length > 80) {
      throw new Error('INVALID_CONNECTION_NAME:连接名称须在 1 至 80 字以内');
    }
    if (looksLikeApiKey(name)) {
      throw new Error('SECRET_IN_PUBLIC_FIELD:连接名称疑似包含 API Key，已拒绝写入');
    }
    if (!HTTP_PROTOCOLS.includes(input.protocol)) {
      throw new Error(`INVALID_PROTOCOL:不支持的协议类型 (${String(input.protocol)})`);
    }
    if (looksLikeApiKey(input.baseUrl)) {
      throw new Error('SECRET_IN_PUBLIC_FIELD:网关地址疑似包含 API Key，已拒绝写入');
    }
    const defaultModel = (input.defaultModel ?? '').trim();
    if (defaultModel && looksLikeApiKey(defaultModel)) {
      throw new Error('SECRET_IN_PUBLIC_FIELD:默认模型字段疑似包含 API Key，已拒绝写入');
    }

    const localEndpoint = input.localEndpoint === true || isLocalhostUrl(input.baseUrl);
    const baseUrl = validateBaseUrl(input.baseUrl, localEndpoint);
    const id = (input.id || `conn_${randomUUID().replace(/-/g, '').slice(0, 10)}`).trim();
    if (!/^[a-zA-Z0-9._-]{1,64}$/.test(id)) {
      throw new Error('INVALID_CONNECTION_ID:连接标识仅允许字母、数字与短横线');
    }

    const existingIdx = this.config.connections.findIndex((c) => c.id === id);
    const existing = existingIdx >= 0 ? this.config.connections[existingIdx] : null;
    const rawKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';

    let hasSavedKey = existing?.hasSavedKey ?? false;
    let keyRef = existing?.keyRef ?? null;

    if (rawKey.length > 0) {
      const generation = this.ensureGeneration();
      keyRef = keyRef ?? `key_${id}`;
      const envelope: EncryptedKeyEnvelope = {
        v: 1,
        generation,
        vaultId: this.config.vaultId,
        id,
        baseUrl,
        protocol: input.protocol,
        apiKey: rawKey,
      };
      const cipher = this.dpapi.protect(Buffer.from(JSON.stringify(envelope), 'utf8'));
      writeFileSync(this.keyFilePath(keyRef), cipher);
      hasSavedKey = true;
    } else if (existing && existing.hasSavedKey && existing.keyRef) {
      // If baseUrl or protocol changed while keeping an existing key, re-bind the encrypted envelope
      if (existing.baseUrl !== baseUrl || existing.protocol !== input.protocol) {
        const plainKey = this.decryptKeyForRecord(existing);
        const generation = this.ensureGeneration();
        const envelope: EncryptedKeyEnvelope = {
          v: 1,
          generation,
          vaultId: this.config.vaultId,
          id,
          baseUrl,
          protocol: input.protocol,
          apiKey: plainKey,
        };
        const cipher = this.dpapi.protect(Buffer.from(JSON.stringify(envelope), 'utf8'));
        writeFileSync(this.keyFilePath(existing.keyRef), cipher);
      }
    }

    const record: VaultConnectionRecord = {
      id,
      name,
      protocol: input.protocol,
      baseUrl,
      localEndpoint,
      hasSavedKey,
      keyRef,
      discoveredModels: existing ? [...existing.discoveredModels] : [],
      defaultModel: defaultModel || existing?.defaultModel || '',
      updatedAtIso: new Date().toISOString(),
    };

    if (existingIdx >= 0) {
      this.config.connections[existingIdx] = record;
    } else {
      this.config.connections.push(record);
    }
    this.config.rev += 1;
    this.persistConfig(this.config);
    return this.getPublicView();
  }

  forgetConnection(connectionId: string, expectedRev?: number): VaultPublicView {
    this.assertRev(expectedRev);
    const idx = this.config.connections.findIndex((c) => c.id === connectionId);
    if (idx < 0) {
      throw new Error(`CONNECTION_NOT_FOUND:${connectionId}`);
    }
    const target = this.config.connections[idx];
    if (target.keyRef) {
      const path = this.keyFilePath(target.keyRef);
      if (existsSync(path)) {
        rmSync(path, { force: true });
      }
    }
    this.config.connections.splice(idx, 1);

    // Detach any slot pointing to the forgotten connection
    for (const slotKey of ['compileSlot', 'mindSlot', 'narrationSlot'] as const) {
      if (this.config.slots[slotKey].connectionId === connectionId) {
        this.config.slots[slotKey] = { connectionId: null, model: '' };
      }
    }
    this.config.rev += 1;
    this.persistConfig(this.config);
    return this.getPublicView();
  }

  updateRouting(input: UpdateRoutingInput): VaultPublicView {
    this.assertRev(input.expectedRev);

    if (input.slots) {
      for (const slotKey of ['compileSlot', 'mindSlot', 'narrationSlot'] as const) {
        const patch = input.slots[slotKey];
        if (!patch) continue;
        if (patch.model !== undefined && looksLikeApiKey(patch.model)) {
          throw new Error(`SECRET_IN_PUBLIC_FIELD:${slotKey}.model 疑似包含 API Key`);
        }
        const nextConnId =
          patch.connectionId !== undefined
            ? patch.connectionId
            : this.config.slots[slotKey].connectionId;
        if (nextConnId !== null && !this.config.connections.some((c) => c.id === nextConnId)) {
          throw new Error(`UNKNOWN_SLOT_CONNECTION:${slotKey}:${nextConnId}`);
        }
        this.config.slots[slotKey] = {
          connectionId: nextConnId,
          model:
            patch.model !== undefined
              ? patch.model.trim()
              : this.config.slots[slotKey].model,
          ...(patch.effort !== undefined
            ? { effort: patch.effort }
            : this.config.slots[slotKey].effort
              ? { effort: this.config.slots[slotKey].effort }
              : {}),
        };
      }
    }

    if (input.safetyValve) {
      const sv = input.safetyValve;
      if (sv.mode === 'offline' || sv.mode === 'live') {
        this.config.safetyValve.mode = sv.mode;
      }
      if (typeof sv.paused === 'boolean') {
        this.config.safetyValve.paused = sv.paused;
      }
      if (typeof sv.maxRequests === 'number' && Number.isFinite(sv.maxRequests) && sv.maxRequests >= 0) {
        this.config.safetyValve.maxRequests = Math.floor(sv.maxRequests);
      }
      if (
        typeof sv.maxTotalTokens === 'number' &&
        Number.isFinite(sv.maxTotalTokens) &&
        sv.maxTotalTokens >= 0
      ) {
        this.config.safetyValve.maxTotalTokens = Math.floor(sv.maxTotalTokens);
      }
      if (typeof sv.maxParallel === 'number' && Number.isFinite(sv.maxParallel) && sv.maxParallel >= 1) {
        this.config.safetyValve.maxParallel = Math.max(1, Math.min(8, Math.floor(sv.maxParallel)));
      }
      if (typeof sv.confirmedByUser === 'boolean') {
        this.config.safetyValve.confirmedByUser = sv.confirmedByUser;
      }
    }

    if (typeof input.allowCustomPhysicsAst === 'boolean') {
      this.config.allowCustomPhysicsAst = input.allowCustomPhysicsAst;
    }

    this.config.rev += 1;
    this.persistConfig(this.config);
    return this.getPublicView();
  }

  private decryptKeyForRecord(conn: VaultConnectionRecord): string {
    if (!conn.hasSavedKey || !conn.keyRef) {
      if (conn.localEndpoint) return '';
      throw new Error(`MISSING_SAVED_KEY:${conn.id}`);
    }
    const path = this.keyFilePath(conn.keyRef);
    if (!existsSync(path)) {
      throw new Error(`MISSING_DPAPI_BLOB:${conn.id}`);
    }
    const generation = this.ensureGeneration();
    const cipher = readFileSync(path);
    const plainText = this.dpapi.unprotect(cipher).toString('utf8');
    let env: EncryptedKeyEnvelope;
    try {
      env = JSON.parse(plainText) as EncryptedKeyEnvelope;
    } catch {
      throw new Error(`CORRUPT_DPAPI_ENVELOPE:${conn.id}`);
    }
    if (
      env.v !== 1 ||
      env.generation !== generation ||
      env.vaultId !== this.config.vaultId ||
      env.id !== conn.id ||
      env.baseUrl !== conn.baseUrl ||
      env.protocol !== conn.protocol
    ) {
      throw new Error(`DPAPI_BINDING_MISMATCH:${conn.id}`);
    }
    return env.apiKey;
  }

  resolveSlotEndpoint(slotKey: ModelSlotKey): ModelEndpointConfig | null {
    if (this.config.safetyValve.mode === 'offline') {
      return { mode: 'offline' };
    }
    const assignment = this.config.slots[slotKey];
    if (!assignment.connectionId) {
      return null;
    }
    const conn = this.config.connections.find((c) => c.id === assignment.connectionId);
    if (!conn) return null;
    const apiKey = this.decryptKeyForRecord(conn);
    const model = assignment.model.trim() || conn.defaultModel.trim();
    return {
      mode: conn.protocol,
      url: conn.baseUrl,
      model,
      apiKey,
      ...(assignment.effort ? { effort: assignment.effort } : {}),
    };
  }

  resolveTaskEndpoint(task: ModelTaskName): {
    slot: ModelSlotName;
    config: ModelEndpointConfig;
  } | null {
    const slotKey = taskToSlotKey(task);
    const resolved = this.resolveSlotEndpoint(slotKey);
    if (!resolved) return null;
    return {
      slot: slotKeyToName(slotKey),
      config: resolved,
    };
  }

  async syncModels(
    connectionId: string,
    options?: { timeoutMs?: number }
  ): Promise<{ models: string[]; view: VaultPublicView }> {
    const conn = this.config.connections.find((c) => c.id === connectionId);
    if (!conn) {
      throw new Error(`CONNECTION_NOT_FOUND:${connectionId}`);
    }
    const apiKey = conn.hasSavedKey ? this.decryptKeyForRecord(conn) : '';
    const modelsUrl = buildModelsListUrl(conn.protocol, conn.baseUrl);
    const payload = await fetchModelsJson(modelsUrl, conn.protocol, apiKey, options?.timeoutMs);

    const extracted = new Set<string>();
    const rawList = Array.isArray(payload.data)
      ? payload.data
      : Array.isArray(payload.models)
        ? payload.models
        : [];
    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const candidate =
        typeof obj.id === 'string'
          ? obj.id
          : typeof obj.name === 'string'
            ? obj.name.replace(/^models\//, '')
            : '';
      if (candidate && /^[a-z0-9][a-z0-9._:@/-]{0,127}$/i.test(candidate)) {
        extracted.add(candidate);
      }
    }

    const models = [...extracted].sort();
    conn.discoveredModels = models;
    if (!conn.defaultModel && models.length > 0) {
      conn.defaultModel = models[0];
    }
    conn.updatedAtIso = new Date().toISOString();
    this.config.rev += 1;
    this.persistConfig(this.config);
    return { models, view: this.getPublicView() };
  }
}

/**
 * Constructs a `ModelGateway` dynamically backed by a 3-slot DPAPI `EntelecheiaProviderVault`,
 * enforcing `safetyValve.mode`, `paused` circuit breaker, `maxParallel` semaphore, and hard budget caps.
 */
export function createVaultModelGateway(
  vault: EntelecheiaProviderVault,
  overrides?: { budget?: Partial<ModelBudgetPolicy> }
): ModelGateway {
  const pub = vault.getPublicView();
  const budget: ModelBudgetPolicy = {
    maxRequests: overrides?.budget?.maxRequests ?? pub.safetyValve.maxRequests,
    maxTotalTokens: overrides?.budget?.maxTotalTokens ?? pub.safetyValve.maxTotalTokens,
    requireExplicitConfirmation: true,
    confirmedByUser: overrides?.budget?.confirmedByUser ?? pub.safetyValve.confirmedByUser,
  };

  return new ModelGateway(
    { mode: pub.safetyValve.mode === 'live' ? 'chat-completion' : 'offline' },
    {
      budget,
      maxParallel: pub.safetyValve.maxParallel,
      isPaused: () => vault.getPublicView().safetyValve.paused,
      slotResolver: (task) => {
        const cur = vault.getPublicView();
        if (cur.safetyValve.mode === 'offline') {
          return { slot: slotKeyToName(taskToSlotKey(task)), config: { mode: 'offline' } };
        }
        const resolved = vault.resolveTaskEndpoint(task);
        if (!resolved) {
          throw new ModelCallError({
            code: 'configuration',
            reason: `⚠ 任务 ${task} 对应的模型槽位尚未绑定有效连接`,
          });
        }
        return resolved;
      },
    }
  );
}
