import { ErrorCode } from '@app/shared/constants/error-codes';
import {
  MODEL_PROTOCOL_CAPABILITIES,
  type ModelCapability,
  type ModelProtocol,
} from '@app/shared/constants/model-presets';
import type { TestConnectionResult } from '@app/shared/schemas/config';
import type { DictSense } from '@app/shared/schemas/translate';
import { AppError } from '../errors/app-error';
import {
  getLocalLlmSupervisorModule,
  LocalLlmSupervisorError,
  type LocalLlmSupervisorGenerateInput,
  type LocalLlmSupervisorGenerateResult,
} from '../modules/local-llm-supervisor.module';
import type { ModelRuntimeEndpoint } from './config.service';

/**
 * 模型协议适配器层（ADR-0013 §2 / 工单 #64）：
 * 协议与预设解耦 —— 每种协议一个无状态适配器对象，统一经
 * `getProtocolAdapter(protocol)` 按能力表分发；Service 层严禁再散写协议分支
 * （URL 拼装 / Bearer 头 / 请求体 / SSE 解析）。
 * 新增协议 = 实现适配器对象 + 注册表扩项 + shared 能力表扩项。
 */

export type FetchLike = (input: string | Request | URL, init?: RequestInit) => Promise<Response>;

export type ChatMessage = { role: string; content: string };

/** 端点维度的 400 参数兼容记忆 key（baseUrl.trim()） */
export type EndpointQuirk = 'thinking' | 'jsonSchema';

/** 端点维度 400 兼容记忆：仅本次运行内有效（不落盘、不跨请求复用） */
export type EndpointQuirks = Map<string, Set<EndpointQuirk>>;

/** 零调参超时锁定（ADR-0013 / prompt-contract v1.3） */
export const TRANSLATE_TIMEOUT_MS = 30_000;
export const JUDGE_TIMEOUT_MS = 10_000;
export const CONNECTIVITY_TIMEOUT_MS = 10_000;

/** 上游 400 错误文本中「不支持该参数」的特征（thinking / response_format 降级判定） */
const UNSUPPORTED_PARAM_PATTERN =
  /unsupported|unknown (parameter|field)|not supported|unrecognized/i;

export interface LocalLlmAdapterRuntime {
  generate(input: LocalLlmSupervisorGenerateInput): Promise<LocalLlmSupervisorGenerateResult>;
  testConnection(modelId?: string, timeoutMs?: number): Promise<TestConnectionResult>;
  listInstalledModels?(): string[];
}

export interface AdapterCallContext {
  fetchFn: FetchLike;
  /** 端点维度 400 兼容记忆（每次翻译/测试运行新建） */
  quirks: EndpointQuirks;
  /** 外部取消信号（用户中止翻译）；连通测试/拉模型可不传 */
  signal?: AbortSignal;
  /** 端侧推理运行时接缝（缺省使用 LocalLlmSupervisorModule 单例；单测可注入隔离实例） */
  localLlm?: LocalLlmAdapterRuntime;
}

export interface JsonSchemaConstraint {
  name: string;
  strict?: boolean;
  schema: Record<string, unknown>;
}

export interface TranslateStreamArgs {
  endpoint: ModelRuntimeEndpoint;
  messages: ChatMessage[];
  jsonSchema?: JsonSchemaConstraint;
  onDelta?: (delta: string) => void;
}

export interface CompletionArgs {
  endpoint: ModelRuntimeEndpoint;
  messages: ChatMessage[];
  jsonSchema?: JsonSchemaConstraint;
}

export interface SystemOneChoiceArgs {
  endpoint: ModelRuntimeEndpoint;
  word: string;
  context: string;
  senses: DictSense[];
  persona: string;
}

export interface SystemOneChoiceResult {
  contextSense: string | null;
  matchedIndex: number | null;
  confidence?: number;
}

export interface ProviderTargetArgs {
  /** modelId 随端点传递（连通测试需要；拉模型留空） */
  endpoint: ModelRuntimeEndpoint;
}

export interface ModelProtocolAdapter {
  readonly protocol: ModelProtocol;
  readonly capabilities: readonly ModelCapability[];
  /**
   * 主翻译流式补全（word-v1 / sentence-v1）：POST {baseUrl}/chat/completions，
   * 30s 超时、temperature 恒 0、默认关闭思考链、JSON Schema 输出约束。
   * 协议能力表无 translate 能力时由调用方拒绝；适配器内抛防御性校验错误兜底。
   */
  translateStream(args: TranslateStreamArgs, ctx: AdapterCallContext): Promise<string>;
  /**
   * 非流式补全（word-judge-v1 语境决策）：POST {baseUrl}/chat/completions，
   * 10s 超时、temperature 恒 0、返回 assistant 原始内容。
   */
  completion(args: CompletionArgs, ctx: AdapterCallContext): Promise<string>;
  /**
   * TypeSafe System One choice 决策：POST {baseUrl}/v1/systemone，10s 超时。
   * 仅 typesafe-systemone 协议实现。
   */
  systemOneChoice(
    args: SystemOneChoiceArgs,
    ctx: AdapterCallContext,
  ): Promise<SystemOneChoiceResult>;
  /** 连通性测试（10s）：openai ping / typesafe GET /v1/models */
  testConnection(args: ProviderTargetArgs, ctx: AdapterCallContext): Promise<TestConnectionResult>;
  /** 拉取上游模型列表（10s） */
  fetchModels(args: ProviderTargetArgs, ctx: AdapterCallContext): Promise<string[]>;
}

// ---------- 共享工具 ----------

function endpointQuirkKey(endpoint: ModelRuntimeEndpoint): string {
  return endpoint.baseUrl.trim();
}

function rememberQuirk(quirks: EndpointQuirks, key: string, quirk: EndpointQuirk): void {
  const set = quirks.get(key) ?? new Set<EndpointQuirk>();
  set.add(quirk);
  quirks.set(key, set);
}

function isLoopbackBaseUrl(baseUrl: string): boolean {
  // 结尾必须限定端口后紧跟路径/查询/fragment/结束，避免 http://localhost.evil.com 误判为回环
  return /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(baseUrl.trim());
}

function buildHeaders(apiKey: string): Record<string, string> {
  // 本地回环端点（Ollama 等）无 Key 时免鉴权：不发 Authorization 头
  return {
    'Content-Type': 'application/json',
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  };
}

export function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new AppError('主翻译模型 Base URL 未配置', ErrorCode.MODEL_NOT_CONFIGURED);
  }
  if (trimmed.endsWith('/chat/completions')) {
    return trimmed;
  }
  return `${trimmed}/chat/completions`;
}

export function normalizeTypeSafeUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new AppError('语境决策模型 Base URL 未配置', ErrorCode.MODEL_NOT_CONFIGURED);
  }
  if (trimmed.endsWith('/v1/systemone')) {
    return trimmed;
  }
  if (trimmed.endsWith('/v1')) {
    return `${trimmed}/systemone`;
  }
  return `${trimmed}/v1/systemone`;
}

function openAiModelsUrl(baseUrl: string): string {
  const trimmed = baseUrl
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/, '');
  return `${trimmed}/models`;
}

function typeSafeRootUrl(baseUrl: string): string {
  return baseUrl
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/v1\/systemone$/, '')
    .replace(/\/v1$/, '');
}

function describeNetworkError(
  err: unknown,
  controller: AbortController,
  timeoutMs: number,
): string {
  if (controller.signal.aborted && controller.signal.reason?.message === 'TIMEOUT') {
    return `请求超时（${Math.round(timeoutMs / 1000)}s）· 接口未响应`;
  }
  return `无法连接接口 · ${(err instanceof Error ? err.message : String(err)).slice(0, 80)}`;
}

/** SSE 流式读取：逐行解析 data: 增量并聚合 content */
async function readSseContent(
  response: Response,
  onDelta?: (delta: string) => void,
): Promise<string> {
  if (!response.body) {
    throw new AppError('接口响应流为空', ErrorCode.TRANSLATION_UPSTREAM_ERROR);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let accumulatedContent = '';

  const consumeDataLine = (dataStr: string) => {
    if (!dataStr || dataStr === '[DONE]') return;
    try {
      const json = JSON.parse(dataStr);
      const delta = json.choices?.[0]?.delta?.content;
      if (delta) {
        accumulatedContent += delta;
        onDelta?.(delta);
      }
    } catch {
      // 忽略非 JSON 数据行
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith(':')) continue;
      if (trimmed.startsWith('data:')) {
        consumeDataLine(trimmed.slice(5).trim());
      }
    }
  }

  // 处理最后未完成的一行可能包含的数据
  const tail = buffer.trim();
  if (tail.startsWith('data:')) {
    consumeDataLine(tail.slice(5).trim());
  }

  return accumulatedContent;
}

// ---------- openai-compatible 协议 ----------

interface OpenAiChatArgs {
  endpoint: ModelRuntimeEndpoint;
  ctx: AdapterCallContext;
  messages: ChatMessage[];
  stream: boolean;
  timeoutMs: number;
  jsonSchema?: JsonSchemaConstraint;
  onDelta?: (delta: string) => void;
}

/**
 * openai-compatible chat/completions 核心（流式/非流式共用）：
 * - 零调参：temperature 恒 0；
 * - 默认携带思考链关闭参数（压缩首包延迟）；
 * - HTTP 400 且错误文本命中不支持参数特征时，按端点维度在本次运行内记住
 *   并自动去掉该字段静默重试（thinking / response_format 各最多降级一次）。
 */
async function openAiChatRequest(args: OpenAiChatArgs): Promise<string> {
  const { endpoint, ctx, messages, stream, timeoutMs } = args;
  const quirkKey = endpointQuirkKey(endpoint);
  const remembered = ctx.quirks.get(quirkKey);
  const omitThinking = remembered?.has('thinking') ?? false;
  const omitSchema = remembered?.has('jsonSchema') ?? false;

  const payload: Record<string, unknown> = {
    model: endpoint.modelId,
    messages,
    temperature: 0,
    stream,
  };
  if (!omitThinking) {
    payload.thinking = { type: 'disabled' };
  }
  if (args.jsonSchema && !omitSchema) {
    payload.response_format = {
      type: 'json_schema',
      json_schema: {
        name: args.jsonSchema.name,
        strict: args.jsonSchema.strict ?? true,
        schema: args.jsonSchema.schema,
      },
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error('TIMEOUT'));
  }, timeoutMs);

  const externalSignal = ctx.signal;
  let onAbort: (() => void) | undefined;
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      throw new AppError('翻译已取消', ErrorCode.TRANSLATION_ABORTED);
    }
    onAbort = () => {
      controller.abort(new Error('ABORTED'));
    };
    externalSignal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const response = await ctx.fetchFn(normalizeBaseUrl(endpoint.baseUrl), {
      method: 'POST',
      headers: buildHeaders(endpoint.apiKey),
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');

      // 400 且不支持 thinking / json_schema：按端点维度记忆并静默降级重试一次
      if (response.status === 400 && UNSUPPORTED_PARAM_PATTERN.test(errorText)) {
        if (!omitThinking && payload.thinking && /thinking/i.test(errorText)) {
          rememberQuirk(ctx.quirks, quirkKey, 'thinking');
          return openAiChatRequest(args);
        }
        if (
          !omitSchema &&
          args.jsonSchema &&
          /response_format|json_schema|json schema/i.test(errorText)
        ) {
          rememberQuirk(ctx.quirks, quirkKey, 'jsonSchema');
          return openAiChatRequest(args);
        }
      }

      if (response.status === 401 || response.status === 403) {
        throw new AppError('认证失败 · Key 可能已失效', ErrorCode.TRANSLATION_AUTH_FAILED);
      }
      if (response.status === 429) {
        throw new AppError('接口额度不足或被限流', ErrorCode.TRANSLATION_RATE_LIMITED);
      }
      if (response.status >= 500) {
        throw new AppError('接口返回错误 · 稍后重试', ErrorCode.TRANSLATION_UPSTREAM_ERROR);
      }
      throw new AppError(
        `接口返回错误 HTTP ${response.status}`,
        ErrorCode.TRANSLATION_UPSTREAM_ERROR,
      );
    }

    if (stream) {
      return await readSseContent(response, args.onDelta);
    }

    const data = (await response.json().catch(() => null)) as {
      choices?: Array<{ message?: { content?: unknown } }>;
    } | null;
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') {
      throw new AppError('接口响应格式异常（缺少 choices）', ErrorCode.TRANSLATION_UPSTREAM_ERROR);
    }
    return content;
  } catch (err: unknown) {
    if (err instanceof AppError) {
      throw err;
    }
    if (controller.signal.aborted && controller.signal.reason?.message === 'TIMEOUT') {
      throw new AppError(
        `请求超时（${Math.round(timeoutMs / 1000)}s）· 接口未响应`,
        ErrorCode.TRANSLATION_TIMEOUT,
      );
    }
    if (
      externalSignal?.aborted ||
      (controller.signal.aborted && controller.signal.reason?.message === 'ABORTED')
    ) {
      throw new AppError('翻译已取消', ErrorCode.TRANSLATION_ABORTED);
    }
    throw new AppError('无法连接接口 · 检查网络或 Base URL', ErrorCode.TRANSLATION_NETWORK_ERROR);
  } finally {
    clearTimeout(timer);
    // 显式移除 abort 监听器：递归降级重试会为同一 signal 叠加监听器，
    // once:true 仅在触发后自动移除，成功路径必须手动清理避免累积
    if (onAbort && externalSignal) {
      externalSignal.removeEventListener('abort', onAbort);
    }
  }
}

const openAiCompatibleAdapter: ModelProtocolAdapter = {
  protocol: 'openai-compatible',
  capabilities: MODEL_PROTOCOL_CAPABILITIES['openai-compatible'],

  async translateStream(args, ctx) {
    return openAiChatRequest({
      endpoint: args.endpoint,
      ctx,
      messages: args.messages,
      stream: true,
      timeoutMs: TRANSLATE_TIMEOUT_MS,
      jsonSchema: args.jsonSchema,
      onDelta: args.onDelta,
    });
  },

  async completion(args, ctx) {
    return openAiChatRequest({
      endpoint: args.endpoint,
      ctx,
      messages: args.messages,
      stream: false,
      timeoutMs: JUDGE_TIMEOUT_MS,
      jsonSchema: args.jsonSchema,
    });
  },

  async systemOneChoice() {
    throw new AppError('openai-compatible 协议不支持 System One 决策', ErrorCode.INVALID_ARGUMENT);
  },

  async testConnection(args, ctx) {
    const endpoint = args.endpoint;
    if (!endpoint.baseUrl.trim()) {
      return { ok: false, latencyMs: 0, message: '还没有配置 Base URL' };
    }
    if (!endpoint.apiKey && !isLoopbackBaseUrl(endpoint.baseUrl)) {
      return { ok: false, latencyMs: 0, message: '还没有配置 API Key' };
    }
    if (!endpoint.modelId.trim()) {
      return { ok: false, latencyMs: 0, message: '还没有选择模型' };
    }
    const t0 = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new Error('TIMEOUT'));
    }, CONNECTIVITY_TIMEOUT_MS);
    try {
      const res = await ctx.fetchFn(normalizeBaseUrl(endpoint.baseUrl), {
        method: 'POST',
        headers: buildHeaders(endpoint.apiKey),
        body: JSON.stringify({
          model: endpoint.modelId,
          messages: [{ role: 'user', content: 'ping' }],
          temperature: 0,
          max_tokens: 1,
          stream: false,
        }),
        signal: controller.signal,
      });
      const latencyMs = Math.round(performance.now() - t0);
      if (res.status === 401 || res.status === 403) {
        return { ok: false, latencyMs, message: '认证失败 · Key 可能已失效' };
      }
      if (res.status === 429) {
        return { ok: false, latencyMs, message: '接口额度不足或被限流' };
      }
      if (res.status >= 500) {
        return { ok: false, latencyMs, message: '接口返回错误 · 稍后重试' };
      }
      if (!res.ok) {
        return { ok: false, latencyMs, message: `接口返回 HTTP ${res.status}` };
      }
      const data = (await res.json().catch(() => null)) as {
        choices?: unknown[];
        model?: string;
      } | null;
      if (!data || !Array.isArray(data.choices) || data.choices.length === 0) {
        return { ok: false, latencyMs, message: '接口响应格式异常（缺少 choices）' };
      }
      return {
        ok: true,
        latencyMs,
        message: `连接成功（${latencyMs}ms）`,
        resolvedModel: data.model || endpoint.modelId,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - t0),
        message: describeNetworkError(err, controller, CONNECTIVITY_TIMEOUT_MS),
      };
    } finally {
      clearTimeout(timer);
    }
  },

  async fetchModels(args, ctx) {
    const endpoint = args.endpoint;
    if (!endpoint.baseUrl.trim()) {
      throw new AppError('还没有配置 Base URL', ErrorCode.INVALID_ARGUMENT);
    }
    if (!endpoint.apiKey && !isLoopbackBaseUrl(endpoint.baseUrl)) {
      throw new AppError('还没有配置 API Key', ErrorCode.INVALID_ARGUMENT);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new Error('TIMEOUT'));
    }, CONNECTIVITY_TIMEOUT_MS);
    try {
      const res = await ctx.fetchFn(openAiModelsUrl(endpoint.baseUrl), {
        method: 'GET',
        headers: endpoint.apiKey ? { Authorization: `Bearer ${endpoint.apiKey}` } : {},
        signal: controller.signal,
      });
      return parseModelsPayload(res);
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(
        describeNetworkError(err, controller, CONNECTIVITY_TIMEOUT_MS),
        ErrorCode.INTERNAL_ERROR,
      );
    } finally {
      clearTimeout(timer);
    }
  },
};

/** 解析 OpenAI 风格 /models 响应：data[].id 去重保序，最多 100 条（对齐 schema 上限） */
async function parseModelsPayload(res: Response): Promise<string[]> {
  if (res.status === 401 || res.status === 403) {
    throw new AppError('认证失败 · Key 可能已失效', ErrorCode.INVALID_ARGUMENT);
  }
  if (!res.ok) {
    throw new AppError(`接口返回 HTTP ${res.status}，未提供模型列表`, ErrorCode.INTERNAL_ERROR);
  }
  const data = (await res.json().catch(() => null)) as {
    data?: Array<{ id?: unknown }>;
  } | null;
  if (!data || !Array.isArray(data.data)) {
    throw new AppError('接口响应格式异常（缺少 data 数组）', ErrorCode.INTERNAL_ERROR);
  }
  const seen = new Set<string>();
  const models: string[] = [];
  for (const item of data.data) {
    const id = typeof item?.id === 'string' ? item.id.trim() : '';
    if (id && !seen.has(id) && models.length < 100) {
      seen.add(id);
      models.push(id);
    }
  }
  return models;
}

// ---------- typesafe-systemone 协议 ----------

const typeSafeSystemOneAdapter: ModelProtocolAdapter = {
  protocol: 'typesafe-systemone',
  capabilities: MODEL_PROTOCOL_CAPABILITIES['typesafe-systemone'],

  async translateStream() {
    throw new AppError(
      'TypeSafe System One 仅支持语境决策，不能作为主翻译模型',
      ErrorCode.INVALID_ARGUMENT,
    );
  },

  async completion() {
    throw new AppError(
      'TypeSafe System One 仅支持语境决策，不支持补全接口',
      ErrorCode.INVALID_ARGUMENT,
    );
  },

  async systemOneChoice(args, ctx) {
    const endpoint = args.endpoint;
    // 调用方已保证 typesafe-systemone + 有 Key；此处防御性回退
    if (!endpoint.apiKey) {
      return { contextSense: null, matchedIndex: null };
    }
    const url = normalizeTypeSafeUrl(endpoint.baseUrl);
    const criteria: Record<string, string> = {};
    args.senses.forEach((sense, idx) => {
      criteria[String(idx)] = `${sense.pos} ${sense.def}`;
    });
    criteria.none =
      'None of the candidate dictionary senses match the word meaning in this specific context.';

    const payload = {
      model: endpoint.modelId,
      state: {
        word: args.word,
        context: args.context || '(No sentence context provided; infer based on reader persona.)',
        persona: args.persona,
      },
      questions: {
        matched_sense: {
          type: 'choice',
          instructions:
            "Given the selected English word, sentence context, and reader persona, select the candidate dictionary sense that best matches the word's meaning here. Pick 'none' only if none of the candidate senses fit.",
          criteria,
        },
      },
    };

    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new Error('TIMEOUT'));
    }, JUDGE_TIMEOUT_MS);

    const externalSignal = ctx.signal;
    let onAbort: (() => void) | undefined;
    if (externalSignal) {
      if (externalSignal.aborted) {
        clearTimeout(timer);
        throw new AppError('翻译已取消', ErrorCode.TRANSLATION_ABORTED);
      }
      onAbort = () => {
        controller.abort(new Error('ABORTED'));
      };
      externalSignal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      const response = await ctx.fetchFn(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${endpoint.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok) {
        // 与 openAiChatRequest 错误码口径一致：鉴权失败 / 限流 / 上游错误分类呈现
        if (response.status === 401 || response.status === 403) {
          throw new AppError('认证失败 · Key 可能已失效', ErrorCode.TRANSLATION_AUTH_FAILED);
        }
        if (response.status === 429) {
          throw new AppError('接口额度不足或被限流', ErrorCode.TRANSLATION_RATE_LIMITED);
        }
        if (response.status >= 500) {
          throw new AppError('接口返回错误 · 稍后重试', ErrorCode.TRANSLATION_UPSTREAM_ERROR);
        }
        throw new AppError(
          `决策模型返回 HTTP ${response.status}`,
          ErrorCode.TRANSLATION_UPSTREAM_ERROR,
        );
      }

      const data = (await response.json()) as {
        answers?: {
          matched_sense?: {
            choice?: string;
            confidence?: number;
          };
        };
      };

      const answer = data.answers?.matched_sense;
      const confidence = typeof answer?.confidence === 'number' ? answer.confidence : undefined;
      const choice = answer?.choice;

      if (!choice || choice === 'none') {
        return { contextSense: null, matchedIndex: null, confidence };
      }

      const idx = Number.parseInt(choice, 10);
      if (!Number.isInteger(idx) || idx < 0 || idx >= args.senses.length) {
        return { contextSense: null, matchedIndex: null, confidence };
      }

      const matched = args.senses[idx];
      return {
        contextSense: matched.def,
        matchedIndex: idx,
        confidence,
      };
    } catch (err: unknown) {
      if (err instanceof AppError) {
        throw err;
      }
      if (controller.signal.aborted && controller.signal.reason?.message === 'TIMEOUT') {
        throw new AppError('决策模型超时（10s）· 接口未响应', ErrorCode.TRANSLATION_TIMEOUT);
      }
      if (
        externalSignal?.aborted ||
        (controller.signal.aborted && controller.signal.reason?.message === 'ABORTED')
      ) {
        throw new AppError('翻译已取消', ErrorCode.TRANSLATION_ABORTED);
      }
      throw new AppError('决策模型请求失败', ErrorCode.TRANSLATION_NETWORK_ERROR);
    } finally {
      clearTimeout(timer);
      // 与 openAiChatRequest 一致：显式移除监听器，避免长期存活的 signal 上累积泄漏
      if (externalSignal && onAbort) {
        externalSignal.removeEventListener('abort', onAbort);
      }
    }
  },

  async testConnection(args, ctx) {
    const endpoint = args.endpoint;
    if (!endpoint.baseUrl.trim()) {
      return { ok: false, latencyMs: 0, message: '还没有配置 Base URL' };
    }
    if (!endpoint.apiKey && !isLoopbackBaseUrl(endpoint.baseUrl)) {
      return { ok: false, latencyMs: 0, message: '还没有配置 API Key' };
    }
    if (!endpoint.modelId.trim()) {
      return { ok: false, latencyMs: 0, message: '还没有选择决策模型' };
    }
    const t0 = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new Error('TIMEOUT'));
    }, CONNECTIVITY_TIMEOUT_MS);
    try {
      const res = await ctx.fetchFn(`${typeSafeRootUrl(endpoint.baseUrl)}/v1/models`, {
        method: 'GET',
        headers: endpoint.apiKey ? { Authorization: `Bearer ${endpoint.apiKey}` } : {},
        signal: controller.signal,
      });
      const latencyMs = Math.round(performance.now() - t0);
      if (res.status === 401 || res.status === 403) {
        return { ok: false, latencyMs, message: '认证失败 · Key 可能已失效' };
      }
      if (res.status === 429) {
        return { ok: false, latencyMs, message: '接口额度不足或被限流' };
      }
      if (res.status >= 500) {
        return { ok: false, latencyMs, message: '接口返回错误 · 稍后重试' };
      }
      if (!res.ok) {
        return { ok: false, latencyMs, message: `接口返回 HTTP ${res.status}` };
      }
      return {
        ok: true,
        latencyMs,
        message: `连接成功（${latencyMs}ms）`,
        resolvedModel: endpoint.modelId,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - t0),
        message: describeNetworkError(err, controller, CONNECTIVITY_TIMEOUT_MS),
      };
    } finally {
      clearTimeout(timer);
    }
  },

  async fetchModels(args, ctx) {
    const endpoint = args.endpoint;
    if (!endpoint.baseUrl.trim()) {
      throw new AppError('还没有配置 Base URL', ErrorCode.INVALID_ARGUMENT);
    }
    if (!endpoint.apiKey && !isLoopbackBaseUrl(endpoint.baseUrl)) {
      throw new AppError('还没有配置 API Key', ErrorCode.INVALID_ARGUMENT);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new Error('TIMEOUT'));
    }, CONNECTIVITY_TIMEOUT_MS);
    try {
      const res = await ctx.fetchFn(`${typeSafeRootUrl(endpoint.baseUrl)}/v1/models`, {
        method: 'GET',
        headers: endpoint.apiKey ? { Authorization: `Bearer ${endpoint.apiKey}` } : {},
        signal: controller.signal,
      });
      return parseModelsPayload(res);
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(
        describeNetworkError(err, controller, CONNECTIVITY_TIMEOUT_MS),
        ErrorCode.INTERNAL_ERROR,
      );
    } finally {
      clearTimeout(timer);
    }
  },
};

// ---------- local-llama 协议（内置端侧引擎，ADR-0019 / 工单 #107）----------

function splitChatMessagesForLocalLlm(messages: ChatMessage[]): {
  systemPrompt?: string;
  userPrompt: string;
} {
  const systemParts: string[] = [];
  const userParts: string[] = [];
  for (const msg of messages) {
    if (msg.role === 'system') {
      if (msg.content) {
        systemParts.push(msg.content);
      }
    } else if (msg.content) {
      userParts.push(msg.content);
    }
  }
  return {
    ...(systemParts.length > 0 ? { systemPrompt: systemParts.join('\n\n') } : {}),
    userPrompt: userParts.join('\n\n'),
  };
}

function mapLocalLlmError(err: unknown, timeoutMs: number): AppError {
  if (err instanceof AppError) {
    return err;
  }
  if (err instanceof LocalLlmSupervisorError) {
    if (err.code === 'ABORTED') {
      return new AppError('翻译已取消', ErrorCode.TRANSLATION_ABORTED);
    }
    if (err.code === 'TIMEOUT') {
      return new AppError(
        `请求超时（${Math.round(timeoutMs / 1000)}s）· 端侧模型未响应`,
        ErrorCode.TRANSLATION_TIMEOUT,
      );
    }
    if (err.code === 'MODEL_NOT_INSTALLED') {
      return new AppError(
        '尚未安装可用的端侧模型，请先在设置页下载 Qwen3.5 端侧模型',
        ErrorCode.MODEL_NOT_CONFIGURED,
      );
    }
    return new AppError(`端侧推理失败 · ${err.message}`, ErrorCode.TRANSLATION_UPSTREAM_ERROR);
  }
  return new AppError(
    `端侧推理失败 · ${err instanceof Error ? err.message : String(err)}`,
    ErrorCode.TRANSLATION_UPSTREAM_ERROR,
  );
}

function resolveLocalLlmRuntime(ctx: AdapterCallContext): LocalLlmAdapterRuntime {
  return ctx.localLlm ?? getLocalLlmSupervisorModule();
}

const localLlamaAdapter: ModelProtocolAdapter = {
  protocol: 'local-llama',
  capabilities: MODEL_PROTOCOL_CAPABILITIES['local-llama'],

  async translateStream(args, ctx) {
    const { systemPrompt, userPrompt } = splitChatMessagesForLocalLlm(args.messages);
    try {
      const result = await resolveLocalLlmRuntime(ctx).generate({
        modelId: args.endpoint.modelId,
        systemPrompt,
        userPrompt,
        temperature: 0,
        disableThinking: true,
        ...(args.jsonSchema ? { jsonSchema: args.jsonSchema.schema } : {}),
        stream: true,
        timeoutMs: TRANSLATE_TIMEOUT_MS,
        signal: ctx.signal,
        onChunk: args.onDelta,
      });
      return result.text;
    } catch (err) {
      throw mapLocalLlmError(err, TRANSLATE_TIMEOUT_MS);
    }
  },

  async completion(args, ctx) {
    const { systemPrompt, userPrompt } = splitChatMessagesForLocalLlm(args.messages);
    try {
      const result = await resolveLocalLlmRuntime(ctx).generate({
        modelId: args.endpoint.modelId,
        systemPrompt,
        userPrompt,
        temperature: 0,
        disableThinking: true,
        ...(args.jsonSchema ? { jsonSchema: args.jsonSchema.schema } : {}),
        stream: false,
        timeoutMs: JUDGE_TIMEOUT_MS,
        signal: ctx.signal,
      });
      return result.text;
    } catch (err) {
      throw mapLocalLlmError(err, JUDGE_TIMEOUT_MS);
    }
  },

  async systemOneChoice() {
    throw new AppError('local-llama 协议不支持 System One 决策', ErrorCode.INVALID_ARGUMENT);
  },

  async testConnection(args, ctx) {
    return resolveLocalLlmRuntime(ctx).testConnection(
      args.endpoint.modelId,
      CONNECTIVITY_TIMEOUT_MS,
    );
  },

  async fetchModels(_args, ctx) {
    return resolveLocalLlmRuntime(ctx).listInstalledModels?.() ?? [];
  },
};

// ---------- 分发注册表（协议扩展位） ----------

const PROTOCOL_ADAPTERS: Readonly<Record<ModelProtocol, ModelProtocolAdapter>> = {
  'openai-compatible': openAiCompatibleAdapter,
  'typesafe-systemone': typeSafeSystemOneAdapter,
  'local-llama': localLlamaAdapter,
};

/** 按协议取适配器；未知协议抛校验错误 */
export function getProtocolAdapter(protocol: ModelProtocol): ModelProtocolAdapter {
  const adapter = PROTOCOL_ADAPTERS[protocol];
  if (!adapter) {
    throw new AppError(`未知模型协议：${protocol}`, ErrorCode.INVALID_ARGUMENT);
  }
  return adapter;
}

/** 协议能力判定（shared 能力表单一事实源） */
export function protocolSupportsCapability(
  protocol: ModelProtocol,
  capability: ModelCapability,
): boolean {
  return MODEL_PROTOCOL_CAPABILITIES[protocol]?.includes(capability) ?? false;
}

/**
 * 协议能力断言：如 typesafe-systemone 被误指派为主翻译 / modelOverride 时
 * 主进程拒绝并抛校验错误（工单 #64）。
 */
export function assertProtocolCapability(
  protocol: ModelProtocol,
  capability: ModelCapability,
  label: string,
): void {
  if (!protocolSupportsCapability(protocol, capability)) {
    const capabilityLabel = capability === 'translate' ? '主翻译' : '语境决策';
    throw new AppError(
      `${label}指派无效：协议 ${protocol} 不支持「${capabilityLabel}」能力`,
      ErrorCode.INVALID_ARGUMENT,
    );
  }
}
