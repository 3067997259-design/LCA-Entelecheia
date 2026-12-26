import http from 'node:http';
import https from 'node:https';
import type {
  ModelBudgetPolicy,
  ModelEndpointConfig,
  ModelUsageReceipt,
  ProviderProtocol,
} from '../types.ts';

export type ModelTaskName = ModelUsageReceipt['task'];

interface GatewayJsonRequest {
  task: ModelTaskName;
  systemPrompt: string;
  userPayload: unknown;
  confirmedByUser?: boolean;
  signal?: AbortSignal;
  maxJsonChars?: number;
  maxOutputTokens?: number;
  actorId?: string;
  bucket?: 'work' | 'autonomous';
  purpose?: string;
}

export const HTTP_PROTOCOLS: readonly ProviderProtocol[] = [
  'chat',
  'chat-completion',
  'responses',
  'gemini',
  'messages',
];

export const ALL_PROTOCOLS: readonly ProviderProtocol[] = [
  ...HTTP_PROTOCOLS,
  'delegate',
  'offline',
];

export interface DelegateResponseEnvelope {
  __entelecheiaDelegateEnvelope: true;
  data: Record<string, unknown>;
  usage?: {
    inputTokens?: number | null;
    outputTokens?: number | null;
    totalTokens?: number | null;
    reasoningTokens?: number | null;
  };
  requestId?: string;
}

export type DelegateHandler = (request: {
  task: ModelTaskName;
  systemPrompt: string;
  userPayload: unknown;
  model: string;
  signal?: AbortSignal;
  maxOutputTokens?: number;
  actorId?: string;
  bucket?: 'work' | 'autonomous';
  purpose?: string;
}) =>
  | Promise<DelegateResponseEnvelope | Record<string, unknown>>
  | DelegateResponseEnvelope
  | Record<string, unknown>;

const ALLOWED_ERROR_CODES = new Set([
  'unsupported_parameter',
  'unsupported_value',
  'invalid_parameter',
  'invalid_value',
  'invalid_request_error',
  'invalid_api_key',
  'model_not_found',
  'context_length_exceeded',
  'insufficient_quota',
  'rate_limit_exceeded',
  'invalid_model',
  'INVALID_ARGUMENT',
  'PERMISSION_DENIED',
  'RESOURCE_EXHAUSTED',
  'NOT_FOUND',
  'UNAUTHENTICATED',
  'UNAVAILABLE',
  'authentication_error',
  'permission_error',
  'rate_limit_error',
  'unconfirmed_paid_call',
  'budget_requests_exceeded',
  'budget_tokens_exceeded',
  'endpoint',
  'model',
  'key',
  'timeout',
  'cancelled',
  'network',
  'large',
  'response',
  'incomplete',
  'format',
  'configuration',
  'offline_mode',
  'delegate_missing',
  'paused',
]);

const ALLOWED_ERROR_PARAMS = new Set([
  'max_tokens',
  'max_completion_tokens',
  'max_output_tokens',
  'reasoning_effort',
  'reasoning.effort',
  'model',
  'messages',
  'input',
  'instructions',
  'store',
  'temperature',
  'response_format',
  'generationConfig.thinkingConfig.thinkingLevel',
  'generationConfig.maxOutputTokens',
]);

function allowlisted(val: unknown, set: Set<string>): string | null {
  return typeof val === 'string' && set.has(val) ? val : null;
}

function sanitizeRequestId(raw: unknown, secretKey?: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^[a-zA-Z0-9._:-]{1,128}$/.test(trimmed)) return null;
  if (/^(sk-|AIza|Bearer)/i.test(trimmed)) return null;
  if (secretKey && secretKey.length > 0 && trimmed.includes(secretKey)) return null;
  return trimmed;
}

function humanReasonForCode(code: string, status: number | null): string {
  switch (code) {
    case 'unconfirmed_paid_call':
      return '⚠ 真实模型调用需先完成用户显式确认授权';
    case 'budget_requests_exceeded':
      return '⚠ 模型调用次数已达预算上限';
    case 'budget_tokens_exceeded':
      return '⚠ 模型累计 Token 用量已达预算上限';
    case 'invalid_api_key':
    case 'authentication_error':
    case 'permission_error':
    case 'UNAUTHENTICATED':
    case 'PERMISSION_DENIED':
    case 'key':
      return '⚠ 模型接口密钥校验未通过';
    case 'rate_limit_exceeded':
    case 'rate_limit_error':
    case 'RESOURCE_EXHAUSTED':
      return '⚠ 上游模型接口触发速率限制';
    case 'insufficient_quota':
      return '⚠ 上游模型账户额度不足';
    case 'model_not_found':
    case 'NOT_FOUND':
    case 'invalid_model':
    case 'model':
      return '⚠ 请求的模型标识不可用或未找到';
    case 'context_length_exceeded':
      return '⚠ 输入上下文超出模型窗口上限';
    case 'endpoint':
      return '⚠ 模型服务地址无效或缺少 HTTPS 传输保护';
    case 'timeout':
      return '⚠ 模型服务响应超时';
    case 'cancelled':
      return '⚠ 模型调用已取消';
    case 'network':
    case 'UNAVAILABLE':
      return '⚠ 模型服务网络连接中断';
    case 'incomplete':
      return '⚠ 模型输出因长度或安全过滤提前截断';
    case 'format':
    case 'response':
      return '⚠ 模型输出格式不符合受限 JSON 契约';
    case 'offline_mode':
      return '⚠ 离线启发式模式不发起外部模型请求';
    case 'delegate_missing':
      return '⚠ 托管调用模式缺少已注入的执行函数';
    case 'paused':
      return '⚠ 模型安全阀已暂停外发请求';
    default:
      if (status === 401 || status === 403) {
        return '⚠ 模型接口鉴权被拒绝';
      }
      if (status === 429) {
        return '⚠ 上游模型接口限流或额度耗尽';
      }
      if (status !== null) {
        return `⚠ 上游模型接口返回异常状态 (HTTP ${status})`;
      }
      return '⚠ 模型请求参数或配置异常';
  }
}

function scrubSecretText(text: string, secretToScrub?: string): string {
  let out = text;
  if (secretToScrub && secretToScrub.length > 0) {
    out = out.split(secretToScrub).join('[REDACTED]');
  }
  return out.replace(
    /sk-[a-zA-Z0-9_-]{12,}|AIza[0-9A-Za-z_-]{16,}|Bearer\s+[A-Za-z0-9._-]+/g,
    '[REDACTED]'
  );
}

function sanitizeCandidateValue(
  val: unknown,
  secretToScrub: string | undefined,
  depth: number
): unknown {
  if (val === null || val === undefined) return val;
  if (typeof val === 'boolean' || typeof val === 'number') return val;
  if (typeof val === 'string') {
    const scrubbed = scrubSecretText(val, secretToScrub);
    return scrubbed.length > 240 ? `${scrubbed.slice(0, 240)}…` : scrubbed;
  }
  if (depth >= 2) return '[truncated]';
  if (Array.isArray(val)) {
    return val.slice(0, 8).map((item) => sanitizeCandidateValue(item, secretToScrub, depth + 1));
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (count >= 10) break;
      out[k] = sanitizeCandidateValue(v, secretToScrub, depth + 1);
      count += 1;
    }
    return out;
  }
  return String(val);
}

function sanitizeRejectedCandidate(
  raw: unknown,
  secretToScrub?: string
): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const sanitized = sanitizeCandidateValue(raw, secretToScrub, 0);
  return sanitized && typeof sanitized === 'object' && !Array.isArray(sanitized)
    ? (sanitized as Record<string, unknown>)
    : null;
}

/**
 * Cherry Studio style structured model error:
 * Human-readable `⚠` concise Chinese `reason`, HTTP `status`, allowlisted `code`,
 * sanitized `requestId`, optional `receipt` / `validationErrors` / scrubbed `rejectedCandidate`,
 * and strictly ZERO API key / raw secret leakage.
 */
export class ModelCallError extends Error {
  readonly reason: string;
  readonly status: number | null;
  readonly code: string;
  readonly requestId: string | null;
  readonly param: string | null;
  readonly receipt: ModelUsageReceipt | null;
  readonly validationErrors: readonly string[];
  readonly rejectedCandidate: Record<string, unknown> | null;

  constructor(init: {
    code: string;
    status?: number | null;
    requestId?: string | null;
    param?: string | null;
    reason?: string;
    secretToScrub?: string;
    receipt?: ModelUsageReceipt | null;
    validationErrors?: readonly string[];
    rejectedCandidate?: unknown;
  }) {
    const safeCode = allowlisted(init.code, ALLOWED_ERROR_CODES) ?? 'configuration';
    const status = typeof init.status === 'number' ? init.status : null;
    const rawReason = init.reason ?? humanReasonForCode(safeCode, status);
    const scrubbedReason = scrubSecretText(rawReason, init.secretToScrub);
    const finalReason = scrubbedReason.startsWith('⚠')
      ? scrubbedReason
      : `⚠ ${scrubbedReason}`;

    super(`${safeCode}${status !== null ? `:http-${status}` : ''}`);
    this.name = 'ModelCallError';
    this.code = safeCode;
    this.status = status;
    this.reason = finalReason;
    this.requestId = sanitizeRequestId(init.requestId, init.secretToScrub);
    this.param = allowlisted(init.param, ALLOWED_ERROR_PARAMS);
    this.receipt = init.receipt ? { ...init.receipt } : null;
    this.validationErrors = Array.isArray(init.validationErrors)
      ? init.validationErrors.map((v) => scrubSecretText(String(v), init.secretToScrub))
      : [];
    this.rejectedCandidate = sanitizeRejectedCandidate(
      init.rejectedCandidate,
      init.secretToScrub
    );
  }

  toDisplayDetails(): {
    reason: string;
    status: number | null;
    code: string;
    requestId: string | null;
    param: string | null;
    validationErrors?: string[];
  } {
    return {
      reason: this.reason,
      status: this.status,
      code: this.code,
      requestId: this.requestId,
      param: this.param,
      ...(this.validationErrors.length > 0
        ? { validationErrors: [...this.validationErrors] }
        : {}),
    };
  }
}

function checkConfig(ok: unknown, code: string, secretToScrub?: string): asserts ok {
  if (!ok) {
    throw new ModelCallError({ code, secretToScrub });
  }
}

export function routeEndpoint(config: {
  mode: ProviderProtocol;
  url?: string;
  model?: string;
  apiKey?: string;
}): { target: string; local: boolean; model: string } {
  const { mode, url, model, apiKey } = config;
  checkConfig(HTTP_PROTOCOLS.includes(mode), 'configuration', apiKey);
  checkConfig(
    typeof model === 'string' &&
      /^[a-z0-9][a-z0-9._:@/-]{0,127}$/i.test(model) &&
      !model.includes('..') &&
      !/^(sk-|AIza|Bearer)/i.test(model),
    'model',
    apiKey
  );
  checkConfig(
    typeof url === 'string' &&
      /^https?:\/\//i.test(url) &&
      url.length <= 480 &&
      !/[\\\s#?@]/.test(url),
    'endpoint',
    apiKey
  );

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ModelCallError({ code: 'endpoint', secretToScrub: apiKey });
  }

  const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  checkConfig(
    (local || parsed.protocol === 'https:') && !parsed.username && !parsed.password,
    'endpoint',
    apiKey
  );

  let pathname = parsed.pathname.replace(/\/+$/, '');
  if (mode === 'gemini') {
    const cleanId = model.replace(/^models\//, '');
    checkConfig(/^[a-z0-9][a-z0-9._-]*$/i.test(cleanId), 'model', apiKey);
    const suffix = `/models/${cleanId}:generateContent`;
    if (pathname.includes('/models/')) {
      checkConfig(pathname.endsWith(suffix), 'endpoint', apiKey);
    } else {
      pathname = (pathname || '/v1beta') + suffix;
    }
  } else {
    const suffix =
      mode === 'messages'
        ? '/messages'
        : mode === 'responses'
          ? '/responses'
          : '/chat/completions';
    checkConfig(
      !pathname.includes(':generateContent') &&
        (!/\/(messages|responses|chat\/completions)$/.test(pathname) ||
          pathname.endsWith(suffix)),
      'endpoint',
      apiKey
    );
    if (!pathname.endsWith(suffix)) {
      pathname = (pathname || '/v1') + suffix;
    }
  }

  parsed.pathname = pathname;
  return { target: parsed.href, local, model };
}

export function validateApiKey(
  routed: { target: string; local: boolean; model: string },
  key = ''
): void {
  checkConfig(
    typeof key === 'string' &&
      /^[\x21-\x7e]{0,2048}$/.test(key) &&
      (routed.local || key.length > 0) &&
      (!key || (!routed.target.includes(key) && !routed.model.includes(key))),
    'key',
    key
  );
}

function generationLimitField(mode: ProviderProtocol): string {
  switch (mode) {
    case 'gemini':
      return 'maxOutputTokens';
    case 'responses':
      return 'max_output_tokens';
    case 'chat-completion':
      return 'max_completion_tokens';
    default:
      return 'max_tokens';
  }
}

export function buildProviderRequestBody(
  config: {
    mode: ProviderProtocol;
    model: string;
    maxOutputTokens: number;
    effort?: 'low' | 'medium' | 'high' | 'default';
  },
  systemPrompt: string,
  userPayload: unknown
): Record<string, unknown> {
  const text = JSON.stringify(userPayload);
  const limit = config.maxOutputTokens;

  if (config.mode === 'gemini') {
    return {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: {
        maxOutputTokens: limit,
        responseMimeType: 'application/json',
        ...(config.effort && config.effort !== 'default'
          ? { thinkingConfig: { thinkingLevel: config.effort.toUpperCase() } }
          : {}),
      },
    };
  }

  if (config.mode === 'responses') {
    return {
      model: config.model,
      instructions: systemPrompt,
      input: text,
      max_output_tokens: limit,
      store: false,
      ...(config.effort && config.effort !== 'default'
        ? { reasoning: { effort: config.effort } }
        : {}),
    };
  }

  const req: Record<string, unknown> = {
    model: config.model,
    messages: [{ role: 'user', content: text }],
  };
  if (config.mode === 'messages') {
    req.system = systemPrompt;
  } else {
    (req.messages as Array<Record<string, string>>).unshift({
      role: 'system',
      content: systemPrompt,
    });
  }
  if (config.mode === 'chat-completion' && config.effort && config.effort !== 'default') {
    req.reasoning_effort = config.effort;
  }
  req[generationLimitField(config.mode)] = limit;
  return req;
}

function buildHeaders(mode: ProviderProtocol, key: string): Record<string, string> {
  const h: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (mode === 'messages') {
    h['anthropic-version'] = '2023-06-01';
  }
  if (!key) return h;
  if (mode === 'gemini') h['x-goog-api-key'] = key;
  else if (mode === 'messages') h['x-api-key'] = key;
  else h.Authorization = `Bearer ${key}`;
  return h;
}

export function extractProviderUsage(raw: Record<string, unknown>): {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  reasoningTokens: number | null;
} {
  const u = ((raw?.usage ?? raw?.usageMetadata) ?? {}) as Record<string, unknown>;
  const safeInt = (n: unknown): number | null =>
    typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null;

  const inputTokens = safeInt(
    u.input_tokens ?? u.prompt_tokens ?? u.promptTokenCount
  );
  const outputTokens = safeInt(
    u.output_tokens ?? u.completion_tokens ?? u.candidatesTokenCount
  );
  let totalTokens = safeInt(u.total_tokens ?? u.totalTokenCount);
  if (
    totalTokens === null &&
    inputTokens !== null &&
    outputTokens !== null &&
    !raw?.usageMetadata
  ) {
    totalTokens =
      inputTokens +
      outputTokens +
      (safeInt(u.cache_read_input_tokens) ?? 0) +
      (safeInt(u.cache_creation_input_tokens) ?? 0);
  }
  const outDetails = (u.output_tokens_details ?? u.completion_tokens_details ?? {}) as Record<
    string,
    unknown
  >;
  const reasoningTokens = safeInt(
    u.thoughtsTokenCount ?? outDetails.reasoning_tokens
  );

  return { inputTokens, outputTokens, totalTokens, reasoningTokens };
}

export function parseProviderJsonOutput(
  mode: ProviderProtocol,
  raw: unknown,
  maxJsonChars = 16384,
  secretKey?: string
): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') {
    throw new ModelCallError({ code: 'response', secretToScrub: secretKey });
  }
  const r = raw as Record<string, unknown>;
  let text: unknown;

  if (mode === 'gemini') {
    const candidates = r.candidates as Array<Record<string, unknown>> | undefined;
    checkConfig(
      Array.isArray(candidates) &&
        candidates.length === 1 &&
        candidates[0].finishReason === 'STOP',
      'incomplete',
      secretKey
    );
    const content = candidates[0].content as Record<string, unknown> | undefined;
    const parts = content?.parts as Array<Record<string, unknown>> | undefined;
    checkConfig(
      Array.isArray(parts) &&
        parts.every((p) => p && typeof p.text === 'string' && !p.functionCall),
      'response',
      secretKey
    );
    text = parts
      .filter((p) => !p.thought)
      .map((p) => p.text as string)
      .join('');
  } else if (mode === 'messages') {
    checkConfig(
      ['end_turn', 'stop_sequence'].includes(String(r.stop_reason)),
      'incomplete',
      secretKey
    );
    const content = r.content as Array<Record<string, unknown>> | undefined;
    checkConfig(
      Array.isArray(content) &&
        content.every(
          (p) =>
            p &&
            ['text', 'thinking', 'redacted_thinking'].includes(String(p.type))
        ),
      'response',
      secretKey
    );
    text = content
      .filter((p) => p.type === 'text')
      .map((p) => String(p.text ?? ''))
      .join('');
  } else if (mode === 'responses') {
    checkConfig(r.status === 'completed', 'incomplete', secretKey);
    const output = r.output as Array<Record<string, unknown>> | undefined;
    checkConfig(
      Array.isArray(output) &&
        output.every((p) => p && ['message', 'reasoning'].includes(String(p.type))),
      'response',
      secretKey
    );
    const messages = output.filter((p) => p.type === 'message');
    checkConfig(
      messages.length === 1 && messages[0].role === 'assistant',
      'response',
      secretKey
    );
    const parts = messages[0].content as Array<Record<string, unknown>> | undefined;
    checkConfig(
      Array.isArray(parts) && parts.every((p) => p && p.type === 'output_text'),
      'response',
      secretKey
    );
    text = parts.map((p) => String(p.text ?? '')).join('');
  } else {
    const choices = r.choices as Array<Record<string, unknown>> | undefined;
    checkConfig(
      Array.isArray(choices) &&
        choices.length === 1 &&
        choices[0].finish_reason === 'stop',
      'incomplete',
      secretKey
    );
    const msg = choices[0].message as Record<string, unknown> | undefined;
    const toolCalls = msg?.tool_calls as unknown[] | undefined;
    checkConfig(
      Boolean(msg && !toolCalls?.length && !msg.function_call && !msg.refusal),
      'response',
      secretKey
    );
    text = msg?.content;
  }

  if (typeof text !== 'string' || !text.trim()) {
    throw new ModelCallError({ code: 'format', secretToScrub: secretKey });
  }
  const trimmed = text.trim();
  if (trimmed.length > maxJsonChars) {
    throw new ModelCallError({ code: 'format', secretToScrub: secretKey });
  }

  // Unwrap single clean ```json ... ``` fence if present, otherwise parse strictly
  const unwrapped =
    trimmed.startsWith('```') && trimmed.endsWith('```')
      ? trimmed
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/, '')
          .trim()
      : trimmed;

  let parsed: unknown;
  try {
    parsed = JSON.parse(unwrapped);
  } catch {
    throw new ModelCallError({ code: 'format', secretToScrub: secretKey });
  }
  if (!parsed || Object.getPrototypeOf(parsed) !== Object.prototype) {
    throw new ModelCallError({ code: 'format', secretToScrub: secretKey });
  }
  return parsed as Record<string, unknown>;
}

function buildHttpError(
  status: number,
  body: unknown,
  headerReqId: string | null,
  secretKey?: string
): ModelCallError {
  const errObj =
    body && typeof body === 'object'
      ? ((body as Record<string, unknown>).error as Record<string, unknown> | undefined)
      : undefined;

  const code =
    allowlisted(errObj?.code, ALLOWED_ERROR_CODES) ??
    allowlisted(errObj?.status, ALLOWED_ERROR_CODES) ??
    allowlisted(errObj?.type, ALLOWED_ERROR_CODES) ??
    (status === 401 || status === 403
      ? 'invalid_api_key'
      : status === 429
        ? 'rate_limit_exceeded'
        : 'invalid_request_error');

  const param = allowlisted(errObj?.param, ALLOWED_ERROR_PARAMS);
  const bodyReqId =
    body && typeof body === 'object'
      ? sanitizeRequestId((body as Record<string, unknown>).id, secretKey)
      : null;

  return new ModelCallError({
    code,
    status,
    param,
    requestId: headerReqId ?? bodyReqId,
    secretToScrub: secretKey,
  });
}

function exchangeHttp(params: {
  target: string;
  mode: ProviderProtocol;
  model: string;
  maxOutputTokens: number;
  effort?: 'low' | 'medium' | 'high' | 'default';
  apiKey: string;
  systemPrompt: string;
  userPayload: unknown;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<{ body: Record<string, unknown>; requestId: string | null }> {
  const reqBody = buildProviderRequestBody(
    {
      mode: params.mode,
      model: params.model,
      maxOutputTokens: params.maxOutputTokens,
      effort: params.effort,
    },
    params.systemPrompt,
    params.userPayload
  );
  const payloadBuf = Buffer.from(JSON.stringify(reqBody), 'utf8');
  const reqHeaders: Record<string, string | number> = {
    ...buildHeaders(params.mode, params.apiKey),
    'Content-Length': payloadBuf.length,
  };

  return new Promise((resolve, reject) => {
    let req: http.ClientRequest | undefined;
    let done = false;

    const finish = (
      err: ModelCallError | null,
      result?: { body: Record<string, unknown>; requestId: string | null }
    ): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      params.signal?.removeEventListener('abort', onAbort);
      if (err) {
        req?.destroy();
        reject(err);
      } else if (result) {
        resolve(result);
      }
    };

    const onAbort = (): void =>
      finish(new ModelCallError({ code: 'cancelled', secretToScrub: params.apiKey }));
    if (params.signal?.aborted) {
      onAbort();
      return;
    }
    params.signal?.addEventListener('abort', onAbort, { once: true });

    const timer = setTimeout(
      () => finish(new ModelCallError({ code: 'timeout', secretToScrub: params.apiKey })),
      params.timeoutMs
    );

    const dest = new URL(params.target);
    const transport = dest.protocol === 'https:' ? https : http;

    try {
      req = transport.request(
        dest,
        {
          method: 'POST',
          agent: false,
          headers: reqHeaders,
          ...(dest.protocol === 'https:' ? { rejectUnauthorized: true } : {}),
        },
        (res) => {
          const status = res.statusCode ?? 500;
          const bad = status !== 200;
          const rawReqId =
            res.headers['x-request-id'] ??
            res.headers['request-id'] ??
            res.headers['anthropic-request-id'];
          const headerReqId = sanitizeRequestId(
            Array.isArray(rawReqId) ? rawReqId[0] : rawReqId,
            params.apiKey
          );

          res.on('error', () =>
            finish(new ModelCallError({ code: 'network', secretToScrub: params.apiKey }))
          );
          res.on('aborted', () =>
            finish(new ModelCallError({ code: 'network', secretToScrub: params.apiKey }))
          );

          const chunks: Buffer[] = [];
          let bytes = 0;
          const maxBytes = bad ? 65536 : 1024 * 1024;

          res.on('data', (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > maxBytes) {
              finish(
                bad
                  ? buildHttpError(status, null, headerReqId, params.apiKey)
                  : new ModelCallError({ code: 'large', secretToScrub: params.apiKey })
              );
              return;
            }
            chunks.push(chunk);
          });

          res.on('end', () => {
            if (done) return;
            let parsedBody: unknown = null;
            try {
              parsedBody = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            } catch {
              if (!bad) {
                finish(
                  new ModelCallError({
                    code: 'response',
                    requestId: headerReqId,
                    secretToScrub: params.apiKey,
                  })
                );
                return;
              }
            }
            if (bad) {
              finish(buildHttpError(status, parsedBody, headerReqId, params.apiKey));
            } else {
              const obj = parsedBody as Record<string, unknown>;
              const bodyId = sanitizeRequestId(obj?.id, params.apiKey);
              finish(null, {
                body: obj,
                requestId: headerReqId ?? bodyId,
              });
            }
          });
        }
      );

      req.on('error', () =>
        finish(new ModelCallError({ code: 'network', secretToScrub: params.apiKey }))
      );
      req.end(payloadBuf);
    } catch {
      finish(new ModelCallError({ code: 'network', secretToScrub: params.apiKey }));
    }
  });
}

function isDelegateEnvelope(val: unknown): val is DelegateResponseEnvelope {
  return Boolean(
    val &&
      typeof val === 'object' &&
      (val as DelegateResponseEnvelope).__entelecheiaDelegateEnvelope === true
  );
}

export function wrapDelegateResponse(
  data: Record<string, unknown>,
  usage?: DelegateResponseEnvelope['usage'],
  requestId?: string
): DelegateResponseEnvelope {
  return {
    __entelecheiaDelegateEnvelope: true,
    data,
    ...(usage ? { usage } : {}),
    ...(requestId ? { requestId } : {}),
  };
}

export type GatewaySlotName = 'compile' | 'mind' | 'narration';

export type GatewaySlotResolver = (task: ModelTaskName) => {
  slot: GatewaySlotName;
  config: ModelEndpointConfig;
} | null;

export interface PerSlotUsageBucket {
  requests: number;
  tokens: number;
}

/**
 * Multi-protocol TypeScript `ModelGateway` (`L5`):
 * Supports `'chat'`, `'chat-completion'`, `'responses'`, `'gemini'`, `'messages'`,
 * `'delegate'`, and `'offline'`, with hard `ModelBudgetPolicy` enforcement, optional
 * 3-slot task routing (`slotResolver`), `maxParallel` concurrency semaphore, `paused`
 * circuit breaker, and mandatory `confirmedByUser: true` gating on real HTTP calls.
 */
export class ModelGateway {
  private config: ModelEndpointConfig;
  private budget: ModelBudgetPolicy;
  private delegateHandler?: DelegateHandler;
  private slotResolver?: GatewaySlotResolver;
  private isPausedCheck?: () => boolean;
  private maxParallel: number;
  private activeInFlight = 0;
  private waitQueue: Array<() => void> = [];
  private routeVersion = 0;
  private readonly nowMs: () => number;
  private requestsUsed = 0;
  private totalTokensUsed = 0;
  private receipts: ModelUsageReceipt[] = [];
  private readonly slotUsage: Record<GatewaySlotName, PerSlotUsageBucket> = {
    compile: { requests: 0, tokens: 0 },
    mind: { requests: 0, tokens: 0 },
    narration: { requests: 0, tokens: 0 },
  };

  constructor(
    config: ModelEndpointConfig = { mode: 'offline' },
    options?: {
      budget?: ModelBudgetPolicy;
      delegate?: DelegateHandler;
      nowMs?: () => number;
      slotResolver?: GatewaySlotResolver;
      maxParallel?: number;
      isPaused?: () => boolean;
    }
  ) {
    checkConfig(ALL_PROTOCOLS.includes(config.mode), 'configuration', config.apiKey);
    this.config = { ...config };
    this.budget = {
      maxRequests: options?.budget?.maxRequests ?? 64,
      maxTotalTokens: options?.budget?.maxTotalTokens ?? 100_000,
      requireExplicitConfirmation:
        options?.budget?.requireExplicitConfirmation ?? true,
      confirmedByUser: options?.budget?.confirmedByUser ?? false,
    };
    this.delegateHandler = options?.delegate;
    this.slotResolver = options?.slotResolver;
    this.isPausedCheck = options?.isPaused;
    this.maxParallel =
      typeof options?.maxParallel === 'number' && options.maxParallel >= 1
        ? Math.floor(options.maxParallel)
        : 0;
    this.nowMs = options?.nowMs ?? (() => Date.now());
  }

  get mode(): ProviderProtocol {
    if (this.slotResolver && this.config.mode !== 'delegate') {
      try {
        const probe = this.slotResolver('M2');
        if (probe) return probe.config.mode;
      } catch {
        return this.config.mode;
      }
    }
    return this.config.mode;
  }

  get modelName(): string {
    return this.config.model ?? (this.config.mode === 'offline' ? 'offline-heuristic' : 'delegate');
  }

  updateConfig(config: ModelEndpointConfig, delegate?: DelegateHandler): void {
    checkConfig(ALL_PROTOCOLS.includes(config.mode), 'configuration', config.apiKey);
    this.routeVersion += 1;
    this.config = { ...config };
    if (delegate !== undefined) {
      this.delegateHandler = delegate;
    }
  }

  setSlotResolver(resolver?: GatewaySlotResolver): void {
    this.routeVersion += 1;
    this.slotResolver = resolver;
  }

  setMaxParallel(limit: number): void {
    this.maxParallel = Number.isFinite(limit) && limit >= 1 ? Math.floor(limit) : 0;
    this.drainQueue();
  }

  setPausedCheck(check?: () => boolean): void {
    this.isPausedCheck = check;
  }

  getPerSlotUsage(): Record<GatewaySlotName, PerSlotUsageBucket> {
    return {
      compile: { ...this.slotUsage.compile },
      mind: { ...this.slotUsage.mind },
      narration: { ...this.slotUsage.narration },
    };
  }

  private async acquireSlot(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw new ModelCallError({ code: 'cancelled' });
    if (this.maxParallel <= 0 || this.activeInFlight < this.maxParallel) {
      this.activeInFlight += 1;
      return;
    }
    await new Promise<void>((resolveWait, rejectWait) => {
      const cancel = () => {
        const index = this.waitQueue.indexOf(grant);
        if (index >= 0) this.waitQueue.splice(index, 1);
        rejectWait(new ModelCallError({ code: 'cancelled' }));
      };
      const grant = () => {
        signal?.removeEventListener('abort', cancel);
        this.activeInFlight += 1;
        resolveWait();
      };
      this.waitQueue.push(grant);
      signal?.addEventListener('abort', cancel, { once: true });
    });
  }

  private drainQueue(): void {
    while (this.waitQueue.length && (this.maxParallel <= 0 || this.activeInFlight < this.maxParallel)) {
      this.waitQueue.shift()!();
    }
  }

  private releaseSlot(): void {
    this.activeInFlight = Math.max(0, this.activeInFlight - 1);
    this.drainQueue();
  }

  private static inferSlotForTask(task: ModelTaskName): GatewaySlotName {
    if (task === 'COMPILE' || task === 'M3') return 'compile';
    if (task === 'M6') return 'narration';
    return 'mind';
  }

  updateBudget(patch: Partial<ModelBudgetPolicy>): void {
    this.budget = { ...this.budget, ...patch };
  }

  getBudgetStatus(): {
    requestsUsed: number;
    maxRequests: number;
    totalTokensUsed: number;
    maxTotalTokens: number;
    requireExplicitConfirmation: boolean;
    confirmedByUser: boolean;
  } {
    return {
      requestsUsed: this.requestsUsed,
      maxRequests: this.budget.maxRequests,
      totalTokensUsed: this.totalTokensUsed,
      maxTotalTokens: this.budget.maxTotalTokens,
      requireExplicitConfirmation: this.budget.requireExplicitConfirmation !== false,
      confirmedByUser: this.budget.confirmedByUser === true,
    };
  }

  getReceipts(): ModelUsageReceipt[] {
    return this.receipts.map((r) => ({ ...r }));
  }

  private assertWithinBudget(
    isRealHttp: boolean,
    callConfirmed?: boolean,
    activeConfig: ModelEndpointConfig = this.config
  ): void {
    if (isRealHttp && activeConfig.disallowNativeNetwork) {
      throw new ModelCallError({
        code: 'configuration',
        reason: '⚠ 原生网络调用已被宿主禁用，请改走 delegate 通道',
        secretToScrub: activeConfig.apiKey,
      });
    }

    if (isRealHttp && this.budget.requireExplicitConfirmation !== false) {
      const confirmed =
        callConfirmed === true ||
        (callConfirmed === undefined && this.budget.confirmedByUser === true);
      if (!confirmed) {
        throw new ModelCallError({
          code: 'unconfirmed_paid_call',
          secretToScrub: activeConfig.apiKey,
        });
      }
    }

    if (activeConfig.disableBuiltinBudget === true) {
      return;
    }

    if (this.requestsUsed >= this.budget.maxRequests) {
      throw new ModelCallError({
        code: 'budget_requests_exceeded',
        secretToScrub: activeConfig.apiKey,
      });
    }
    if (this.totalTokensUsed >= this.budget.maxTotalTokens) {
      throw new ModelCallError({
        code: 'budget_tokens_exceeded',
        secretToScrub: activeConfig.apiKey,
      });
    }
  }

  async callJson<T = Record<string, unknown>>(
    request: GatewayJsonRequest
  ): Promise<{ data: T; receipt: ModelUsageReceipt }> {
    if (this.isPausedCheck?.()) throw new ModelCallError({ code: 'paused' });
    const routeVersion = this.routeVersion;
    await this.acquireSlot(request.signal);
    try {
      // Routing, consent, pause and budget must still be valid on dispatch.
      // Never send a queued payload to a replacement endpoint.
      if (request.signal?.aborted || routeVersion !== this.routeVersion) {
        throw new ModelCallError({ code: 'cancelled' });
      }
      return await this.callAdmitted<T>(request);
    } finally {
      this.releaseSlot();
    }
  }

  private async callAdmitted<T>(
    request: GatewayJsonRequest
  ): Promise<{ data: T; receipt: ModelUsageReceipt }> {
    if (this.isPausedCheck?.()) {
      throw new ModelCallError({ code: 'paused' });
    }

    let activeConfig = this.config;
    let slotName: GatewaySlotName = ModelGateway.inferSlotForTask(request.task);
    if (this.config.mode !== 'delegate' && this.slotResolver) {
      const resolved = this.slotResolver(request.task);
      if (resolved) {
        slotName = resolved.slot;
        activeConfig = resolved.config;
      }
    }

    const mode = activeConfig.mode;
    if (mode === 'offline') {
      throw new ModelCallError({ code: 'offline_mode' });
    }

    if (mode === 'delegate') {
      if (!this.delegateHandler) {
        throw new ModelCallError({ code: 'delegate_missing' });
      }
      if (request.signal?.aborted) {
        throw new ModelCallError({
          code: 'cancelled',
          reason: '⚠ 请求在发起前已取消',
        });
      }
      this.assertWithinBudget(false, request.confirmedByUser, activeConfig);
      const started = this.nowMs();
      this.requestsUsed += 1;
      const model = activeConfig.model ?? 'delegate-mock';

      let rawResult: unknown;
      try {
        rawResult = await this.delegateHandler({
          task: request.task,
          systemPrompt: request.systemPrompt,
          userPayload: request.userPayload,
          model,
          ...(request.signal ? { signal: request.signal } : {}),
          ...(request.maxOutputTokens !== undefined || activeConfig.maxOutputTokens !== undefined
            ? { maxOutputTokens: request.maxOutputTokens ?? activeConfig.maxOutputTokens }
            : {}),
          ...(request.actorId ? { actorId: request.actorId } : {}),
          ...(request.bucket ? { bucket: request.bucket } : {}),
          ...(request.purpose ? { purpose: request.purpose } : {}),
        });
      } catch (err) {
        this.requestsUsed = Math.max(0, this.requestsUsed - 1);
        throw err;
      }

      if (request.signal?.aborted) {
        this.requestsUsed = Math.max(0, this.requestsUsed - 1);
        throw new ModelCallError({
          code: 'cancelled',
          reason: '⚠ 请求在返回前已取消',
        });
      }

      const latencyMs = Math.max(0, this.nowMs() - started);
      const dataObj = isDelegateEnvelope(rawResult) ? rawResult.data : rawResult;
      if (!dataObj || typeof dataObj !== 'object' || Array.isArray(dataObj)) {
        throw new ModelCallError({ code: 'format' });
      }

      const usage = isDelegateEnvelope(rawResult) ? rawResult.usage : undefined;
      const inputTokens = usage?.inputTokens ?? null;
      const outputTokens = usage?.outputTokens ?? null;
      const totalTokens =
        usage?.totalTokens ??
        (inputTokens !== null && outputTokens !== null
          ? inputTokens + outputTokens
          : null);
      const reasoningTokens = usage?.reasoningTokens ?? null;

      if (typeof totalTokens === 'number') {
        this.totalTokensUsed += totalTokens;
        this.slotUsage[slotName].tokens += totalTokens;
      }
      this.slotUsage[slotName].requests += 1;

      const receipt: ModelUsageReceipt = {
        task: request.task,
        mode: 'delegate',
        model,
        inputTokens,
        outputTokens,
        totalTokens,
        reasoningTokens,
        latencyMs,
        fallbackUsed: false,
        ...(isDelegateEnvelope(rawResult) && rawResult.requestId
          ? { requestId: rawResult.requestId }
          : {}),
      };
      this.receipts.push(receipt);
      return { data: dataObj as T, receipt };
    }

    // Real HTTP protocols (`chat` | `chat-completion` | `responses` | `gemini` | `messages`)
    this.assertWithinBudget(true, request.confirmedByUser, activeConfig);
    const routed = routeEndpoint(activeConfig);
    const apiKey = activeConfig.apiKey ?? '';
    validateApiKey(routed, apiKey);

    const started = this.nowMs();
    this.requestsUsed += 1;

    const { body, requestId } = await exchangeHttp({
      target: routed.target,
      mode,
      model: routed.model,
      maxOutputTokens: request.maxOutputTokens ?? activeConfig.maxOutputTokens ?? 512,
      effort: activeConfig.effort,
      apiKey,
      systemPrompt: request.systemPrompt,
      userPayload: request.userPayload,
      timeoutMs: activeConfig.timeoutMs ?? 120_000,
      signal: request.signal,
    });

    const latencyMs = Math.max(0, this.nowMs() - started);
    const usage = extractProviderUsage(body);
    if (typeof usage.totalTokens === 'number') {
      this.totalTokensUsed += usage.totalTokens;
      this.slotUsage[slotName].tokens += usage.totalTokens;
    }
    this.slotUsage[slotName].requests += 1;

    const parsed = parseProviderJsonOutput(
      mode,
      body,
      request.maxJsonChars ?? 49152,
      apiKey
    );

    const receipt: ModelUsageReceipt = {
      task: request.task,
      mode,
      model: routed.model,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      totalTokens: usage.totalTokens,
      reasoningTokens: usage.reasoningTokens,
      latencyMs,
      fallbackUsed: false,
      ...(requestId ? { requestId } : {}),
    };
    this.receipts.push(receipt);
    return { data: parsed as T, receipt };
  }
}
