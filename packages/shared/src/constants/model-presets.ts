/**
 * 模型服务商池协议与预设模板契约（ADR-0011）
 *
 * 协议适配器（ModelProtocol）与服务商预设模板解耦：
 * - 协议能力表声明每个协议可承担的场景能力（translate / judge）；
 * - 预设模板供设置页「快速添加服务商」点选带入 Base URL 与推荐模型，填 Key 即可用。
 * 本文件是跨端唯一事实源：shared Schema、主进程协议分发与渲染层下拉过滤均由此派生。
 */

export const MODEL_PROTOCOLS = ['openai-compatible', 'typesafe-systemone'] as const;
export type ModelProtocol = (typeof MODEL_PROTOCOLS)[number];

export const MODEL_CAPABILITIES = ['translate', 'judge'] as const;
export type ModelCapability = (typeof MODEL_CAPABILITIES)[number];

/**
 * 协议能力表：
 * - `openai-compatible` 覆盖主翻译 + 语境决策（OpenAI / OpenRouter / Gemini 兼容端点 / DeepSeek / Ollama / 中转站）；
 * - `typesafe-systemone` 仅具备语境决策能力，在主翻译与重译下拉中必须被过滤。
 */
export const MODEL_PROTOCOL_CAPABILITIES: Readonly<
  Record<ModelProtocol, readonly ModelCapability[]>
> = {
  'openai-compatible': ['translate', 'judge'],
  'typesafe-systemone': ['judge'],
};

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

/** 6 个主流预设模板（ADR-0011 §1） */
export const MODEL_PROVIDER_PRESETS: readonly ModelProviderPreset[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-4.1-mini', 'gpt-4.1'],
    apiKeyRequired: true,
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    protocol: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    models: ['openai/gpt-4.1-mini', 'google/gemini-2.5-flash'],
    apiKeyRequired: true,
  },
  {
    id: 'google-gemini',
    name: 'Google Gemini',
    protocol: 'openai-compatible',
    // 官方 OpenAI 兼容端点（ADR-0011 §2 协议表）
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    models: ['gemini-2.5-flash', 'gemini-2.5-flash-lite'],
    apiKeyRequired: true,
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat'],
    apiKeyRequired: true,
  },
  {
    id: 'ollama',
    name: 'Ollama',
    protocol: 'openai-compatible',
    baseUrl: 'http://localhost:11434/v1',
    models: ['qwen2.5:7b', 'qwen2.5:3b'],
    apiKeyRequired: false,
  },
  {
    id: 'typesafe-systemone',
    name: 'TypeSafe AI (System One)',
    protocol: 'typesafe-systemone',
    baseUrl: 'https://api.typesafe.ai',
    models: ['jev-latest'],
    apiKeyRequired: true,
  },
];

/** 自定义（OpenAI 兼容）空白模板：任意中转站 / 私有代理起点 */
export const CUSTOM_PROVIDER_PRESET: ModelProviderPreset = {
  id: 'custom',
  name: 'Custom (OpenAI Compatible)',
  protocol: 'openai-compatible',
  baseUrl: '',
  models: [],
  apiKeyRequired: true,
};
