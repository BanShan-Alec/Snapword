/**
 * 模型服务商池协议与预设模板契约（ADR-0013）
 *
 * 协议适配器（ModelProtocol）与服务商预设模板解耦：
 * - 协议能力表声明每个协议可承担的场景能力（translate / judge）；
 * - 预设模板供设置页「快速添加服务商」点选带入 Base URL 与推荐模型，填 Key 即可用。
 * 本文件是跨端唯一事实源：shared Schema、主进程协议分发与渲染层下拉过滤均由此派生。
 */

export const MODEL_PROTOCOLS = ['openai-compatible', 'typesafe-systemone', 'local-llama'] as const;
export type ModelProtocol = (typeof MODEL_PROTOCOLS)[number];

export const MODEL_CAPABILITIES = ['translate', 'judge'] as const;
export type ModelCapability = (typeof MODEL_CAPABILITIES)[number];

/**
 * 协议能力表：
 * - `openai-compatible` 覆盖主翻译 + 语境决策（OpenAI / OpenRouter / Gemini 兼容端点 / DeepSeek / Ollama / 中转站）；
 * - `typesafe-systemone` 仅具备语境决策能力，在主翻译与重译下拉中必须被过滤；
 * - `local-llama` 覆盖主翻译 + 语境决策（内置端侧推理子进程 `@app/local-llm-service`，免 Base URL 与 API Key）。
 */
export const MODEL_PROTOCOL_CAPABILITIES: Readonly<
  Record<ModelProtocol, readonly ModelCapability[]>
> = {
  'openai-compatible': ['translate', 'judge'],
  'typesafe-systemone': ['judge'],
  'local-llama': ['translate', 'judge'],
};

/** 系统内置端侧模型服务商固定标识（不可删除、不可篡改协议/地址/凭据） */
export const LOCAL_LLM_PROVIDER_ID = 'snapword-local' as const;
/** 系统内置端侧模型服务商展示名称 */
export const LOCAL_LLM_PROVIDER_NAME = 'Snapword 端侧引擎' as const;
/** 系统内置端侧模型服务商协议 */
export const LOCAL_LLM_PROTOCOL = 'local-llama' as const;

/** 系统内置端侧模型服务商固定元信息（models 由主进程按本机已安装权重动态解析） */
export const BUILTIN_LOCAL_PROVIDER_BASE = {
  id: LOCAL_LLM_PROVIDER_ID,
  name: LOCAL_LLM_PROVIDER_NAME,
  protocol: LOCAL_LLM_PROTOCOL,
  baseUrl: '',
} as const;

/**
 * 服务商预设模板（点选即带入默认 Base URL 与推荐模型）。
 * `apiKeyRequired` 为 false 表示本地端点允许免密钥直连（如 Ollama）。
 */
export interface ModelProviderPreset {
  /** 预设模板标识（用于设置页点选比对，非服务商持久化 id） */
  readonly id: string;
  /** 展示名称（品牌名，无需 i18n） */
  readonly name: string;
  readonly protocol: ModelProtocol;
  readonly baseUrl: string;
  readonly models: readonly string[];
  readonly apiKeyRequired: boolean;
}

/** 内置模型服务商预设模板（仅保留专用语境决策模型；其余统一走自定义 OpenAI 兼容入口） */
export const MODEL_PROVIDER_PRESETS: readonly ModelProviderPreset[] = [
  {
    id: 'typesafe-systemone',
    name: 'TypeSafe AI (System One)',
    protocol: 'typesafe-systemone',
    baseUrl: 'https://api.typesafe.ai',
    models: ['jev-latest'],
    apiKeyRequired: true,
  },
];

/** 自定义（OpenAI 兼容）模板：覆盖 DeepSeek / OpenAI / OpenRouter / Gemini / Ollama / 任意中转站 */
export const CUSTOM_PROVIDER_PRESET: ModelProviderPreset = {
  id: 'custom',
  name: '自定义（OpenAI 兼容）',
  protocol: 'openai-compatible',
  baseUrl: '',
  models: [],
  apiKeyRequired: true,
};
