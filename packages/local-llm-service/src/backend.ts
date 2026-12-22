import type {
  LocalLlmAccelerator,
  LocalLlmErrorCode,
  LocalLlmFinishReason,
  LocalLlmGpuPreference,
} from './protocol.ts';

export interface LocalLlmLoadModelInput {
  modelId: string;
  modelPath: string;
  gpuPreference?: LocalLlmGpuPreference;
  contextSize?: number;
}

export interface LocalLlmLoadModelResult {
  modelId: string;
  accelerator: LocalLlmAccelerator;
  loadTimeMs: number;
}

export interface LocalLlmGenerateInput {
  systemPrompt?: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  disableThinking?: boolean;
  jsonSchema?: Record<string, unknown>;
  stream?: boolean;
  signal?: AbortSignal;
  onChunk?: (delta: string) => void;
}

export interface LocalLlmGenerateResult {
  text: string;
  accelerator: LocalLlmAccelerator;
  elapsedMs: number;
  finishReason: LocalLlmFinishReason;
}

export interface LocalLlmBackendInfo {
  isMock: boolean;
  accelerator: LocalLlmAccelerator | null;
  activeModelId: string | null;
}

export interface ILocalLlmBackend {
  readonly isMock: boolean;
  getInfo(): LocalLlmBackendInfo;
  loadModel(input: LocalLlmLoadModelInput): Promise<LocalLlmLoadModelResult>;
  unloadModel(): Promise<string | null>;
  generate(input: LocalLlmGenerateInput): Promise<LocalLlmGenerateResult>;
  dispose(): Promise<void>;
}

export class LocalLlmBackendError extends Error {
  public readonly code: LocalLlmErrorCode;
  public readonly retryable: boolean;
  public readonly fallbackToCpuSuggested: boolean;

  constructor(
    code: LocalLlmErrorCode,
    message: string,
    options?: {
      retryable?: boolean;
      fallbackToCpuSuggested?: boolean;
      cause?: unknown;
    },
  ) {
    super(message, options?.cause ? { cause: options.cause } : undefined);
    this.name = 'LocalLlmBackendError';
    this.code = code;
    this.retryable = options?.retryable ?? false;
    this.fallbackToCpuSuggested = options?.fallbackToCpuSuggested ?? false;
  }
}

export interface MockLocalLlmBackendOptions {
  chunkSize?: number;
  chunkDelayMs?: number;
  /** 生成前延迟毫秒数（支持 AbortSignal 立即中断，用于单测模拟超时与取消） */
  responseDelayMs?: number;
  responder?: (input: LocalLlmGenerateInput) => string | Promise<string>;
}

function extractDelimitedBlock(prompt: string, kind: 'TEXT' | 'CONTEXT'): string {
  const patterns: Array<[string, string]> = [
    [`<<<${kind}>>>`, '<<<END>>>'],
    [`<<<SNAPWORD_${kind}_2>>>`, '<<<SNAPWORD_END_2>>>'],
    [`<<<SNAPWORD_${kind}_3>>>`, '<<<SNAPWORD_END_3>>>'],
  ];
  for (const [startTag, endTag] of patterns) {
    const startIdx = prompt.indexOf(startTag);
    if (startIdx === -1) continue;
    const contentStart = startIdx + startTag.length;
    const endIdx = prompt.indexOf(endTag, contentStart);
    if (endIdx !== -1) {
      return prompt.slice(contentStart, endIdx).trim();
    }
  }
  return '';
}

function stripLeadingPosTag(candidateText: string): string {
  const cleaned = candidateText
    .trim()
    .replace(/^(?:\[[^\]]+\]|[a-zA-Z]+\.)\s+/, '')
    .trim();
  return cleaned || candidateText.trim();
}

function buildMockWordJudgePayload(userPrompt: string): Record<string, unknown> {
  const candidates: Array<{ index: number; raw: string }> = [];
  const lineRegex = /^(\d+):[ \t]*(\S.*)$/gm;
  for (const match of userPrompt.matchAll(lineRegex)) {
    const index = Number.parseInt(match[1], 10);
    const raw = match[2]?.trim() ?? '';
    if (Number.isInteger(index) && raw) {
      candidates.push({ index, raw });
    }
  }
  if (candidates.length === 0) {
    return { context_sense: '语境义', matched_index: null };
  }
  const picked = candidates[0];
  return {
    context_sense: stripLeadingPosTag(picked.raw),
    matched_index: picked.index,
  };
}

function buildMockWordV1Payload(userPrompt: string): Record<string, unknown> {
  const word = extractDelimitedBlock(userPrompt, 'TEXT') || 'mock';
  const context = extractDelimitedBlock(userPrompt, 'CONTEXT');
  const hasContext = context.length > 0;
  return {
    word,
    phonetic_us: word,
    phonetic_uk: null,
    context_sense: hasContext ? `${word} 在当前语境中的含义` : null,
    context_snippet: hasContext ? context.slice(0, 50) : null,
    senses: [
      {
        pos: 'n.',
        def: `${word}（端侧模拟释义）`,
        example: `This example demonstrates ${word} in context.`,
      },
    ],
  };
}

function isWordJudgeSchema(schema: Record<string, unknown>): boolean {
  const props = schema.properties;
  if (!props || typeof props !== 'object' || Array.isArray(props)) return false;
  const record = props as Record<string, unknown>;
  return 'context_sense' in record && 'matched_index' in record;
}

function isWordV1Schema(schema: Record<string, unknown>): boolean {
  const props = schema.properties;
  if (!props || typeof props !== 'object' || Array.isArray(props)) return false;
  const record = props as Record<string, unknown>;
  return 'word' in record && 'phonetic_us' in record && 'senses' in record;
}

function buildDeterministicJsonFromSchema(
  schema: Record<string, unknown>,
  userPrompt = '',
): unknown {
  if (schema.type === 'object') {
    if (isWordJudgeSchema(schema)) {
      return buildMockWordJudgePayload(userPrompt);
    }
    if (isWordV1Schema(schema)) {
      return buildMockWordV1Payload(userPrompt);
    }
  }

  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return schema.enum[0];
  }
  if ('const' in schema) {
    return schema.const;
  }
  const unionBranches = Array.isArray(schema.oneOf)
    ? schema.oneOf
    : Array.isArray(schema.anyOf)
      ? schema.anyOf
      : null;
  if (unionBranches && unionBranches.length > 0) {
    const first = unionBranches[0];
    if (first && typeof first === 'object') {
      return buildDeterministicJsonFromSchema(first as Record<string, unknown>, userPrompt);
    }
  }

  const rawType = schema.type;
  const type = Array.isArray(rawType) ? rawType[0] : rawType;

  switch (type) {
    case 'object': {
      const properties =
        schema.properties && typeof schema.properties === 'object'
          ? (schema.properties as Record<string, unknown>)
          : {};
      const result: Record<string, unknown> = {};
      for (const [key, propSchema] of Object.entries(properties)) {
        if (propSchema && typeof propSchema === 'object') {
          result[key] = buildDeterministicJsonFromSchema(
            propSchema as Record<string, unknown>,
            userPrompt,
          );
        } else {
          result[key] = null;
        }
      }
      return result;
    }
    case 'array': {
      const items = schema.items;
      const count =
        typeof schema.minItems === 'number' && schema.minItems > 1 ? schema.minItems : 1;
      if (items && typeof items === 'object') {
        return Array.from({ length: count }, () =>
          buildDeterministicJsonFromSchema(items as Record<string, unknown>, userPrompt),
        );
      }
      return [];
    }
    case 'integer':
      return 0;
    case 'number':
      return 0.5;
    case 'boolean':
      return true;
    case 'null':
      return null;
    default:
      return 'mock';
  }
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    if (signal?.aborted) {
      return Promise.reject(
        new LocalLlmBackendError('ABORTED', 'Generation aborted', {
          cause: signal.reason,
        }),
      );
    }
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(
        new LocalLlmBackendError('ABORTED', 'Generation aborted', {
          cause: signal.reason,
        }),
      );
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(
        new LocalLlmBackendError('ABORTED', 'Generation aborted', {
          cause: signal?.reason,
        }),
      );
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class MockLocalLlmBackend implements ILocalLlmBackend {
  public readonly isMock = true;

  private readonly chunkSize: number;
  private readonly chunkDelayMs: number;
  private readonly responseDelayMs: number;
  private readonly responder?: (input: LocalLlmGenerateInput) => string | Promise<string>;

  private activeModelId: string | null = null;

  constructor(options?: MockLocalLlmBackendOptions) {
    this.chunkSize = Math.max(1, options?.chunkSize ?? 6);
    this.chunkDelayMs = Math.max(0, options?.chunkDelayMs ?? 0);
    this.responseDelayMs = Math.max(0, options?.responseDelayMs ?? 0);
    this.responder = options?.responder;
  }

  public getInfo(): LocalLlmBackendInfo {
    return {
      isMock: true,
      accelerator: 'mock',
      activeModelId: this.activeModelId,
    };
  }

  public async loadModel(input: LocalLlmLoadModelInput): Promise<LocalLlmLoadModelResult> {
    const start = performance.now();
    this.activeModelId = input.modelId;
    return {
      modelId: input.modelId,
      accelerator: 'mock',
      loadTimeMs: Math.max(0, Math.round(performance.now() - start)),
    };
  }

  public async unloadModel(): Promise<string | null> {
    const previous = this.activeModelId;
    this.activeModelId = null;
    return previous;
  }

  public async generate(input: LocalLlmGenerateInput): Promise<LocalLlmGenerateResult> {
    if (!this.activeModelId) {
      throw new LocalLlmBackendError('MODEL_NOT_LOADED', 'No local model is currently loaded');
    }

    if (input.signal?.aborted) {
      throw new LocalLlmBackendError('ABORTED', 'Generation aborted before start', {
        cause: input.signal.reason,
      });
    }

    const start = performance.now();
    if (this.responseDelayMs > 0) {
      await sleepWithAbort(this.responseDelayMs, input.signal);
    }

    const fullText = await this.buildOutputText(input);
    if (input.signal?.aborted) {
      throw new LocalLlmBackendError('ABORTED', 'Generation aborted before streaming', {
        cause: input.signal.reason,
      });
    }

    if (input.stream !== false && input.onChunk) {
      for (let offset = 0; offset < fullText.length; offset += this.chunkSize) {
        if (input.signal?.aborted) {
          throw new LocalLlmBackendError('ABORTED', 'Generation aborted during streaming', {
            cause: input.signal.reason,
          });
        }
        if (this.chunkDelayMs > 0) {
          await sleepWithAbort(this.chunkDelayMs, input.signal);
        }
        const delta = fullText.slice(offset, offset + this.chunkSize);
        input.onChunk(delta);
      }
    } else if (this.chunkDelayMs > 0) {
      await sleepWithAbort(this.chunkDelayMs, input.signal);
    }

    return {
      text: fullText,
      accelerator: 'mock',
      elapsedMs: Math.max(0, Math.round(performance.now() - start)),
      finishReason: 'stop',
    };
  }

  public async dispose(): Promise<void> {
    this.activeModelId = null;
  }

  private async buildOutputText(input: LocalLlmGenerateInput): Promise<string> {
    if (this.responder) {
      return await this.responder(input);
    }
    if (input.jsonSchema) {
      return JSON.stringify(buildDeterministicJsonFromSchema(input.jsonSchema, input.userPrompt));
    }
    const trimmed = input.userPrompt.trim();
    return `[mock:${this.activeModelId ?? 'none'}] ${trimmed}`;
  }
}

export interface NodeLlamaCppGrammarLike {
  [key: string]: unknown;
}

export interface NodeLlamaCppSequenceLike {
  dispose?(): Promise<void> | void;
}

export interface NodeLlamaCppContextLike {
  readonly sequencesLeft?: number;
  getSequence(): NodeLlamaCppSequenceLike;
  dispose(): Promise<void> | void;
}

export interface NodeLlamaCppModelLike {
  createContext(options?: {
    contextSize?: number;
    sequences?: number;
  }): Promise<NodeLlamaCppContextLike>;
  dispose(): Promise<void> | void;
}

export interface NodeLlamaCppInstanceLike {
  readonly gpu: 'vulkan' | 'metal' | 'cuda' | false;
  loadModel(options: { modelPath: string }): Promise<NodeLlamaCppModelLike>;
  createGrammarForJsonSchema(schema: Record<string, unknown>): Promise<NodeLlamaCppGrammarLike>;
  dispose(): Promise<void> | void;
}

export interface NodeLlamaCppChatSessionLike {
  getChatHistory(): unknown[];
  setChatHistory(history: unknown[]): void;
  prompt(
    prompt: string,
    options?: {
      temperature?: number;
      maxTokens?: number;
      grammar?: NodeLlamaCppGrammarLike;
      signal?: AbortSignal;
      onTextChunk?: (chunk: string) => void;
      budgets?: { thoughtTokens?: number };
    },
  ): Promise<string>;
  dispose?(): void;
}

export interface NodeLlamaCppModule {
  getLlama(options?: {
    gpu?:
      | 'auto'
      | 'metal'
      | 'cuda'
      | 'vulkan'
      | false
      | { type: 'auto'; exclude?: Array<'metal' | 'cuda' | 'vulkan'> };
    build?: 'auto' | 'never' | 'forceRebuild' | 'try' | 'autoAttempt';
    skipDownload?: boolean;
  }): Promise<NodeLlamaCppInstanceLike>;
  LlamaChatSession: new (options: {
    contextSequence: NodeLlamaCppSequenceLike;
    systemPrompt?: string;
  }) => NodeLlamaCppChatSessionLike;
}

export interface NodeLlamaCppBackendOptions {
  moduleLoader?: () => Promise<NodeLlamaCppModule>;
  /** 同时保留的固定 systemPrompt KV 前缀槽位上限（默认 3，覆盖 sentence-v1 / word-judge-v1 / word-v1） */
  maxSystemPromptSlots?: number;
}

async function defaultLoadNodeLlamaCppModule(): Promise<NodeLlamaCppModule> {
  // 动态 ESM 导入外部依赖 node-llama-cpp，不内联打包以保留预编译二进制目录结构（ADR-0017）
  const mod = await import('node-llama-cpp');
  return mod as unknown as NodeLlamaCppModule;
}

function mapLlamaGpuToAccelerator(gpu: 'vulkan' | 'metal' | 'cuda' | false): LocalLlmAccelerator {
  if (gpu === false) {
    return 'cpu';
  }
  return gpu;
}

function isAbortLikeError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) {
    return true;
  }
  if (err instanceof Error && err.name === 'AbortError') {
    return true;
  }
  return false;
}

const PRIMITIVE_JSON_SCHEMA_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'null']);
const ALL_JSON_SCHEMA_TYPES = new Set([
  'string',
  'number',
  'integer',
  'boolean',
  'null',
  'object',
  'array',
]);
const SUPPORTED_STRING_FORMATS = new Set(['date', 'time', 'date-time']);
const MAX_SCHEMA_DEPTH = 64;
const MAX_GRAMMAR_CACHE_ENTRIES = 16;

function normalizeSchemaNode(
  raw: unknown,
  seen: Set<object>,
  depth: number,
): Record<string, unknown> {
  if (depth > MAX_SCHEMA_DEPTH) {
    throw new LocalLlmBackendError('INVALID_SCHEMA', 'JSON schema exceeds maximum nesting depth');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new LocalLlmBackendError('INVALID_SCHEMA', 'JSON schema node must be a plain object');
  }
  if (seen.has(raw)) {
    throw new LocalLlmBackendError('INVALID_SCHEMA', 'Circular reference in JSON schema');
  }

  seen.add(raw);
  try {
    const src = raw as Record<string, unknown>;
    const nullable = src.nullable === true;
    const description = typeof src.description === 'string' ? src.description : undefined;
    const rawDefs =
      src.$defs && typeof src.$defs === 'object' && !Array.isArray(src.$defs)
        ? (src.$defs as Record<string, unknown>)
        : undefined;
    const normalizedDefs = rawDefs
      ? Object.fromEntries(
          Object.entries(rawDefs).map(([k, v]) => [k, normalizeSchemaNode(v, seen, depth + 1)]),
        )
      : undefined;

    const wrapNullable = (node: Record<string, unknown>): Record<string, unknown> => {
      if (!nullable) return node;
      if (typeof node.type === 'string' && PRIMITIVE_JSON_SCHEMA_TYPES.has(node.type)) {
        return node.type === 'null' ? node : { ...node, type: [node.type, 'null'] };
      }
      if (
        Array.isArray(node.type) &&
        node.type.every((t) => typeof t === 'string' && PRIMITIVE_JSON_SCHEMA_TYPES.has(t))
      ) {
        return node.type.includes('null') ? node : { ...node, type: [...node.type, 'null'] };
      }
      if (Array.isArray(node.oneOf)) {
        const hasNull = node.oneOf.some(
          (item) =>
            item && typeof item === 'object' && (item as Record<string, unknown>).type === 'null',
        );
        return hasNull ? node : { ...node, oneOf: [...node.oneOf, { type: 'null' }] };
      }
      return { oneOf: [node, { type: 'null' }] };
    };

    // 1. $ref
    if (typeof src.$ref === 'string') {
      const out: Record<string, unknown> = { $ref: src.$ref };
      if (description !== undefined) out.description = description;
      if (normalizedDefs !== undefined) out.$defs = normalizedDefs;
      return wrapNullable(out);
    }

    // 2. oneOf / anyOf -> oneOf
    const unionSource = Array.isArray(src.oneOf)
      ? src.oneOf
      : Array.isArray(src.anyOf)
        ? src.anyOf
        : null;
    if (unionSource !== null) {
      if (unionSource.length === 0) {
        throw new LocalLlmBackendError(
          'INVALID_SCHEMA',
          'JSON schema oneOf/anyOf must not be empty',
        );
      }
      const out: Record<string, unknown> = {
        oneOf: unionSource.map((branch) => normalizeSchemaNode(branch, seen, depth + 1)),
      };
      if (description !== undefined) out.description = description;
      if (normalizedDefs !== undefined) out.$defs = normalizedDefs;
      return wrapNullable(out);
    }

    // 3. const
    if ('const' in src && src.const !== undefined) {
      const out: Record<string, unknown> = { const: src.const };
      if (description !== undefined) out.description = description;
      return wrapNullable(out);
    }

    // 4. enum
    if (Array.isArray(src.enum)) {
      if (src.enum.length === 0) {
        throw new LocalLlmBackendError('INVALID_SCHEMA', 'JSON schema enum must not be empty');
      }
      const out: Record<string, unknown> = { enum: [...src.enum] };
      if (description !== undefined) out.description = description;
      return wrapNullable(out);
    }

    // 5. type array (e.g. ['integer', 'null'], ['string', 'null'], ['object', 'null'])
    if (Array.isArray(src.type)) {
      if (src.type.length === 0) {
        throw new LocalLlmBackendError(
          'INVALID_SCHEMA',
          'JSON schema type array must not be empty',
        );
      }
      const uniqueTypes: string[] = [];
      for (const entry of src.type) {
        if (typeof entry !== 'string' || !ALL_JSON_SCHEMA_TYPES.has(entry)) {
          throw new LocalLlmBackendError(
            'INVALID_SCHEMA',
            `Unsupported JSON schema type: ${String(entry)}`,
          );
        }
        if (!uniqueTypes.includes(entry)) {
          uniqueTypes.push(entry);
        }
      }

      const hasComposite = uniqueTypes.some((t) => t === 'object' || t === 'array');
      if (!hasComposite) {
        const finalTypes =
          nullable && !uniqueTypes.includes('null') ? [...uniqueTypes, 'null'] : uniqueTypes;
        const out: Record<string, unknown> = {
          type: finalTypes.length === 1 ? finalTypes[0] : finalTypes,
        };
        if (description !== undefined) out.description = description;
        return out;
      }

      // node-llama-cpp 不支持把 object/array 放进 type 数组，需转为 oneOf 分支
      const branches = uniqueTypes.map((branchType) => {
        if (branchType === 'object' || branchType === 'array') {
          const branchCopy: Record<string, unknown> = {
            ...src,
            type: branchType,
          };
          delete branchCopy.nullable;
          return normalizeSchemaNode(branchCopy, new Set(seen), depth + 1);
        }
        return { type: branchType };
      });
      const out: Record<string, unknown> = { oneOf: branches };
      if (description !== undefined) out.description = description;
      if (normalizedDefs !== undefined) out.$defs = normalizedDefs;
      return wrapNullable(out);
    }

    // 6. single type string
    if (typeof src.type !== 'string' || !ALL_JSON_SCHEMA_TYPES.has(src.type)) {
      throw new LocalLlmBackendError(
        'INVALID_SCHEMA',
        `Invalid or missing JSON schema type: ${String(src.type)}`,
      );
    }

    if (src.type === 'object') {
      const out: Record<string, unknown> = { type: 'object' };
      if (src.additionalProperties !== undefined) {
        if (typeof src.additionalProperties === 'boolean') {
          out.additionalProperties = src.additionalProperties;
        } else {
          out.additionalProperties = normalizeSchemaNode(src.additionalProperties, seen, depth + 1);
        }
      }
      if (Array.isArray(src.required)) {
        out.required = src.required.filter((item): item is string => typeof item === 'string');
      }
      if (src.properties && typeof src.properties === 'object' && !Array.isArray(src.properties)) {
        const normalizedProps: Record<string, unknown> = {};
        for (const [key, propSchema] of Object.entries(src.properties as Record<string, unknown>)) {
          normalizedProps[key] = normalizeSchemaNode(propSchema, seen, depth + 1);
        }
        out.properties = normalizedProps;
      }
      if (typeof src.minProperties === 'number') out.minProperties = src.minProperties;
      if (typeof src.maxProperties === 'number') out.maxProperties = src.maxProperties;
      if (description !== undefined) out.description = description;
      if (normalizedDefs !== undefined) out.$defs = normalizedDefs;
      return wrapNullable(out);
    }

    if (src.type === 'array') {
      const out: Record<string, unknown> = { type: 'array' };
      if (typeof src.minItems === 'number') out.minItems = src.minItems;
      if (typeof src.maxItems === 'number') out.maxItems = src.maxItems;
      if (src.items !== undefined) {
        out.items = normalizeSchemaNode(src.items, seen, depth + 1);
      }
      if (Array.isArray(src.prefixItems)) {
        out.prefixItems = src.prefixItems.map((item) => normalizeSchemaNode(item, seen, depth + 1));
      }
      if (description !== undefined) out.description = description;
      if (normalizedDefs !== undefined) out.$defs = normalizedDefs;
      return wrapNullable(out);
    }

    if (src.type === 'string') {
      const out: Record<string, unknown> = { type: 'string' };
      if (typeof src.minLength === 'number') out.minLength = src.minLength;
      if (typeof src.maxLength === 'number') out.maxLength = src.maxLength;
      if (typeof src.format === 'string' && SUPPORTED_STRING_FORMATS.has(src.format)) {
        out.format = src.format;
      }
      if (description !== undefined) out.description = description;
      return wrapNullable(out);
    }

    const out: Record<string, unknown> = { type: src.type };
    if (description !== undefined) out.description = description;
    return wrapNullable(out);
  } finally {
    seen.delete(raw);
  }
}

/**
 * 将标准 JSON Schema 规范化为 `node-llama-cpp` `createGrammarForJsonSchema` 稳定兼容的结构：
 * - 完整保留 `word-judge-v1` / `word-v1` 的 `type: ['integer', 'null']`、`type: ['string', 'null']`、
 *   `additionalProperties: false`、`required`、`minItems`/`maxItems`；
 * - 自动兼容 `anyOf` → `oneOf`、`nullable: true` 与 `['object'|'array', 'null']` 联合类型；
 * - 剥离 `$schema`/`$id`/`title`/`default`/`examples` 等非 GBNF 元数据；
 * - 对空 Schema 或未知类型提前抛出 `LocalLlmBackendError('INVALID_SCHEMA')`。
 */
export function normalizeJsonSchemaForLlama(
  schema: Record<string, unknown>,
): Record<string, unknown> {
  return normalizeSchemaNode(schema, new Set(), 0);
}

const DEFAULT_MAX_SYSTEM_PROMPT_SLOTS = 3;

interface PromptSessionSlot {
  sequence: NodeLlamaCppSequenceLike;
  session: NodeLlamaCppChatSessionLike;
  initialHistory: unknown[];
}

function toSystemPromptCacheKey(systemPrompt: string | undefined): string {
  return systemPrompt === undefined ? '__NO_SYSTEM_PROMPT__' : `P:${systemPrompt}`;
}

export class NodeLlamaCppBackend implements ILocalLlmBackend {
  public readonly isMock = false;

  private readonly moduleLoader: () => Promise<NodeLlamaCppModule>;
  private readonly maxSystemPromptSlots: number;

  private loadedModule: NodeLlamaCppModule | null = null;
  private llama: NodeLlamaCppInstanceLike | null = null;
  private currentGpuPreference: LocalLlmGpuPreference | null = null;
  private model: NodeLlamaCppModelLike | null = null;
  private context: NodeLlamaCppContextLike | null = null;
  private readonly allocatedSequences = new Set<NodeLlamaCppSequenceLike>();
  private readonly promptSessions = new Map<string, PromptSessionSlot>();
  private activeModelId: string | null = null;
  private accelerator: LocalLlmAccelerator | null = null;
  private readonly grammarCache = new Map<string, NodeLlamaCppGrammarLike>();

  constructor(options?: NodeLlamaCppBackendOptions) {
    this.moduleLoader = options?.moduleLoader ?? defaultLoadNodeLlamaCppModule;
    this.maxSystemPromptSlots = Math.max(
      1,
      Math.floor(options?.maxSystemPromptSlots ?? DEFAULT_MAX_SYSTEM_PROMPT_SLOTS),
    );
  }

  public getInfo(): LocalLlmBackendInfo {
    return {
      isMock: false,
      accelerator: this.accelerator,
      activeModelId: this.activeModelId,
    };
  }

  public async loadModel(input: LocalLlmLoadModelInput): Promise<LocalLlmLoadModelResult> {
    const start = performance.now();
    const gpuPreference: LocalLlmGpuPreference = input.gpuPreference ?? 'auto';

    await this.unloadModel();

    if (!this.loadedModule) {
      try {
        this.loadedModule = await this.moduleLoader();
      } catch (err) {
        throw new LocalLlmBackendError(
          'BACKEND_UNAVAILABLE',
          err instanceof Error ? err.message : 'Failed to dynamically import node-llama-cpp',
          { cause: err },
        );
      }
    }

    if (!this.llama || this.currentGpuPreference !== gpuPreference) {
      if (this.llama) {
        this.grammarCache.clear();
        await this.llama.dispose();
        this.llama = null;
      }
      try {
        // 打包裁剪排除 *-cuda-ext，自动探测时显式排除 cuda（Windows 走 Vulkan、macOS 走 Metal）
        const gpuOption: false | { type: 'auto'; exclude: Array<'metal' | 'cuda' | 'vulkan'> } =
          gpuPreference === 'cpu' ? false : { type: 'auto', exclude: ['cuda'] };
        this.llama = await this.loadedModule.getLlama({
          gpu: gpuOption,
          build: 'never',
          skipDownload: true,
        });
        this.currentGpuPreference = gpuPreference;
        this.accelerator = mapLlamaGpuToAccelerator(this.llama.gpu);
      } catch (err) {
        throw new LocalLlmBackendError(
          gpuPreference === 'cpu' ? 'BACKEND_UNAVAILABLE' : 'GPU_INIT_FAILED',
          err instanceof Error ? err.message : 'Failed to initialize llama backend',
          {
            cause: err,
            retryable: gpuPreference !== 'cpu',
            fallbackToCpuSuggested: gpuPreference !== 'cpu',
          },
        );
      }
    }

    try {
      this.model = await this.llama.loadModel({ modelPath: input.modelPath });
      this.context = await this.model.createContext({
        ...(input.contextSize ? { contextSize: input.contextSize } : {}),
        sequences: this.maxSystemPromptSlots,
      });
      this.activeModelId = input.modelId;
    } catch (err) {
      await this.unloadModel();
      // 模型或上下文加载失败时释放 llama 实例，避免残留失效 GPU 上下文占用显存/句柄
      if (this.llama) {
        this.grammarCache.clear();
        try {
          await this.llama.dispose();
        } catch {
          // ignore llama disposal errors on failed load
        }
        this.llama = null;
        this.currentGpuPreference = null;
        this.accelerator = null;
      }
      throw new LocalLlmBackendError(
        'MODEL_LOAD_FAILED',
        err instanceof Error ? err.message : `Failed to load local model: ${input.modelId}`,
        {
          cause: err,
          retryable: gpuPreference !== 'cpu',
          fallbackToCpuSuggested: gpuPreference !== 'cpu',
        },
      );
    }

    return {
      modelId: input.modelId,
      accelerator: this.accelerator ?? 'cpu',
      loadTimeMs: Math.max(0, Math.round(performance.now() - start)),
    };
  }

  public async unloadModel(): Promise<string | null> {
    const previous = this.activeModelId;
    this.activeModelId = null;

    for (const slot of this.promptSessions.values()) {
      try {
        slot.session.dispose?.();
      } catch {
        // ignore session disposal errors
      }
    }
    this.promptSessions.clear();

    for (const sequence of this.allocatedSequences) {
      try {
        await sequence.dispose?.();
      } catch {
        // ignore sequence disposal errors
      }
    }
    this.allocatedSequences.clear();

    if (this.context) {
      try {
        await this.context.dispose();
      } catch {
        // ignore context disposal errors
      }
      this.context = null;
    }
    if (this.model) {
      try {
        await this.model.dispose();
      } catch {
        // ignore model disposal errors
      }
      this.model = null;
    }
    return previous;
  }

  public async generate(input: LocalLlmGenerateInput): Promise<LocalLlmGenerateResult> {
    if (!this.activeModelId || !this.llama || !this.context || !this.loadedModule) {
      throw new LocalLlmBackendError('MODEL_NOT_LOADED', 'No local model is currently loaded');
    }

    if (input.signal?.aborted) {
      throw new LocalLlmBackendError('ABORTED', 'Generation aborted before start', {
        cause: input.signal.reason,
      });
    }

    const start = performance.now();

    let grammar: NodeLlamaCppGrammarLike | undefined;
    if (input.jsonSchema) {
      grammar = await this.resolveGrammarForSchema(input.jsonSchema);
    }

    const session = this.acquireSessionForSystemPrompt(input.systemPrompt);

    const disableThinking = input.disableThinking !== false;
    const stream = input.stream !== false;

    try {
      const text = await session.prompt(input.userPrompt, {
        temperature: input.temperature ?? 0,
        ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
        ...(grammar ? { grammar } : {}),
        ...(input.signal ? { signal: input.signal } : {}),
        ...(stream && input.onChunk ? { onTextChunk: input.onChunk } : {}),
        ...(disableThinking ? { budgets: { thoughtTokens: 0 } } : {}),
      });

      return {
        text,
        accelerator: this.accelerator ?? 'cpu',
        elapsedMs: Math.max(0, Math.round(performance.now() - start)),
        finishReason: 'stop',
      };
    } catch (err) {
      if (isAbortLikeError(err, input.signal)) {
        throw new LocalLlmBackendError('ABORTED', 'Generation aborted', {
          cause: err,
        });
      }
      throw new LocalLlmBackendError(
        'GENERATION_FAILED',
        err instanceof Error ? err.message : 'Local LLM generation failed',
        { cause: err },
      );
    }
  }

  public async dispose(): Promise<void> {
    await this.unloadModel();
    this.grammarCache.clear();
    if (this.llama) {
      try {
        await this.llama.dispose();
      } catch {
        // ignore llama disposal errors
      }
      this.llama = null;
    }
    this.currentGpuPreference = null;
    this.accelerator = null;
  }

  /**
   * 为固定 `systemPrompt` 分配或复用独立 `LlamaContextSequence` 会话：
   * - 命中缓存时仅按初始系统历史复位，保留该提示词对应的 KV 前缀缓存并杜绝上下文串话；
   * - 多组固定系统提示词（如 sentence-v1 / word-judge-v1 / word-v1）交替调用时各自保有独立 sequence；
   * - 超出槽位上限或底层仅剩单 sequence 时，按 LRU 驱逐最久未用会话并复用其 sequence。
   */
  private acquireSessionForSystemPrompt(
    systemPrompt: string | undefined,
  ): NodeLlamaCppChatSessionLike {
    if (!this.context || !this.loadedModule) {
      throw new LocalLlmBackendError('MODEL_NOT_LOADED', 'No local model is currently loaded');
    }
    const key = toSystemPromptCacheKey(systemPrompt);
    const existing = this.promptSessions.get(key);
    if (existing) {
      // 更新 LRU 顺序并清空上轮 user/assistant 历史，仅保留系统提示词前缀
      this.promptSessions.delete(key);
      this.promptSessions.set(key, existing);
      existing.session.setChatHistory([...existing.initialHistory]);
      return existing.session;
    }

    let sequence: NodeLlamaCppSequenceLike | null = null;
    const canAllocateFresh =
      this.promptSessions.size < this.maxSystemPromptSlots &&
      (this.context.sequencesLeft === undefined || this.context.sequencesLeft > 0);

    if (canAllocateFresh) {
      try {
        const candidate = this.context.getSequence();
        // 若测试桩或底层复用了同一 sequence 引用，先释放原绑定会话避免串话
        for (const [ownerKey, ownerSlot] of this.promptSessions.entries()) {
          if (ownerSlot.sequence === candidate) {
            try {
              ownerSlot.session.dispose?.();
            } catch {
              // ignore session disposal errors
            }
            this.promptSessions.delete(ownerKey);
            break;
          }
        }
        this.allocatedSequences.add(candidate);
        sequence = candidate;
      } catch {
        sequence = null;
      }
    }

    if (!sequence) {
      const oldestEntry = this.promptSessions.entries().next().value as
        | [string, PromptSessionSlot]
        | undefined;
      if (!oldestEntry) {
        throw new LocalLlmBackendError(
          'GENERATION_FAILED',
          'No available context sequence for local LLM generation',
        );
      }
      const [oldestKey, oldestSlot] = oldestEntry;
      try {
        oldestSlot.session.dispose?.();
      } catch {
        // ignore session disposal errors
      }
      this.promptSessions.delete(oldestKey);
      sequence = oldestSlot.sequence;
    }

    const session = new this.loadedModule.LlamaChatSession({
      contextSequence: sequence,
      systemPrompt,
    });
    const initialHistory = [...session.getChatHistory()];
    this.promptSessions.set(key, { sequence, session, initialHistory });
    return session;
  }

  private async resolveGrammarForSchema(
    rawSchema: Record<string, unknown>,
  ): Promise<NodeLlamaCppGrammarLike> {
    if (!this.llama) {
      throw new LocalLlmBackendError('MODEL_NOT_LOADED', 'No local model is currently loaded');
    }
    const normalized = normalizeJsonSchemaForLlama(rawSchema);
    const cacheKey = JSON.stringify(normalized);
    const cached = this.grammarCache.get(cacheKey);
    if (cached) {
      return cached;
    }
    try {
      const compiled = await this.llama.createGrammarForJsonSchema(normalized);
      if (this.grammarCache.size >= MAX_GRAMMAR_CACHE_ENTRIES) {
        const oldestKey = this.grammarCache.keys().next().value;
        if (oldestKey !== undefined) {
          this.grammarCache.delete(oldestKey);
        }
      }
      this.grammarCache.set(cacheKey, compiled);
      return compiled;
    } catch (err) {
      throw new LocalLlmBackendError(
        'INVALID_SCHEMA',
        err instanceof Error ? err.message : 'Invalid JSON schema for grammar generation',
        { cause: err },
      );
    }
  }
}

export interface CreateLocalLlmBackendOptions {
  forceMock?: boolean;
  mockOptions?: MockLocalLlmBackendOptions;
  nodeLlamaCppLoader?: () => Promise<NodeLlamaCppModule>;
}

export function shouldUseMockLocalLlm(
  options?: Pick<CreateLocalLlmBackendOptions, 'forceMock'>,
): boolean {
  if (options?.forceMock) {
    return true;
  }
  if (process.env.SNAPWORD_LOCAL_LLM_MOCK === '1') {
    return true;
  }
  if (process.env.VITEST || process.env.NODE_ENV === 'test') {
    return true;
  }
  return false;
}

export function createLocalLlmBackend(options?: CreateLocalLlmBackendOptions): ILocalLlmBackend {
  if (shouldUseMockLocalLlm(options)) {
    return new MockLocalLlmBackend(options?.mockOptions);
  }
  return new NodeLlamaCppBackend({
    moduleLoader: options?.nodeLlamaCppLoader,
  });
}
