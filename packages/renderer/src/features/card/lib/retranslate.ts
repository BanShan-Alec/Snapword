import type { ModelProviderDto, ModelRef } from '@shared/schemas/model-providers';
import type { TranslationInput } from '@shared/schemas/translate';
import { filterModelsByCapability } from '@/lib/model-capability';

/**
 * 重译气泡的模型下拉与 modelOverride 临时重译纯逻辑（ADR-0013 / 工单 #70）：
 * - 下拉只列出具备 translate 能力的模型（typesafe-systemone 仅 judge 能力，被过滤）；
 * - 重译请求在既有翻译入参里追加 modelOverride，仅本次生效，不写回全局指派。
 */

export interface ModelChoice {
  providerId: string;
  modelId: string;
  /** 服务商展示名（气泡触发器不展示，仅作下拉内次要信息） */
  providerName: string;
}

/**
 * 展平服务商池为模型下拉候选：仅保留 translate 能力协议下的模型，
 * 顺序沿用服务商池与各服务商 models 的既有顺序。能力过滤收敛在
 * `@/lib/model-capability`，与命令面板 / 设置页指派下拉共用同一判据。
 */
export function buildModelChoices(providers: readonly ModelProviderDto[]): ModelChoice[] {
  return filterModelsByCapability(providers, 'translate').map(({ provider, modelId }) => ({
    providerId: provider.id,
    modelId,
    providerName: provider.name,
  }));
}

/**
 * 解析气泡初始模型：初始指派仍存在于候选（且具备 translate 能力）时保留，
 * 否则回退首个可用模型；无候选时返回 undefined（气泡以「暂无可用模型」兜底）。
 */
export function resolveInitialModelRef(
  choices: readonly ModelChoice[],
  initialModelRef?: ModelRef | null,
): ModelRef | undefined {
  if (initialModelRef) {
    const matched = choices.find(
      (choice) =>
        choice.providerId === initialModelRef?.providerId &&
        choice.modelId === initialModelRef?.modelId,
    );
    if (matched) {
      return { providerId: matched.providerId, modelId: matched.modelId };
    }
  }
  const first = choices[0];
  return first ? { providerId: first.providerId, modelId: first.modelId } : undefined;
}

export interface BuildTranslationPayloadInput {
  text: string;
  context: string;
  mode: 'word' | 'sentence';
  personaId: string;
  personaName: string;
  persona: string;
  /** 仅本次请求生效的模型覆写（ADR-0013）；缺省走全局场景指派 */
  modelOverride?: ModelRef;
  /** 显式重译/重试：强制绕过在途合并与 LRU 缓存（spec #93 §4）；缺省 false */
  bypassCache?: boolean;
}

/**
 * 组装 IPC_CHANNELS.TRANSLATION_TRANSLATE 业务入参：persona 元数据 + 可选 modelOverride。
 * 全局场景指派（primaryModel / judgeModel）永不出现在请求入参中——
 * 临时重译不写回持久化指派。
 */
export function buildTranslationPayload(input: BuildTranslationPayloadInput): TranslationInput {
  const { text, context, mode, personaId, personaName, persona, modelOverride, bypassCache } =
    input;
  return {
    text,
    context: context || undefined,
    mode,
    source: 'card',
    personaId,
    personaName,
    persona,
    ...(modelOverride ? { modelOverride } : {}),
    // 只在 true 时出现：保持「缺省无键」形状，不改变既有断言与缓存指纹输入
    ...(bypassCache ? { bypassCache: true } : {}),
  };
}

/**
 * 重译气泡内联呈现的错误码（ADR-0013 / 工单 #70）：指派无效 / 主模型未配置。
 * 这类失败只该出现在气泡内联区，绝不替换整卡错误态、也不清掉已有结果。
 */
const RETRANSLATE_INLINE_ERROR_CODES: ReadonlySet<string> = new Set([
  'INVALID_ARGUMENT',
  'MODEL_NOT_CONFIGURED',
]);

/**
 * 该错误码是否走「气泡内联」路由。
 *
 * 主进程有两条失败通道：`IPC_CHANNELS.TRANSLATION_TRANSLATE` 的同步失败（`Result` error → 渲染层
 * `IpcError.code`，例如 modelOverride 指向不存在的服务商）与在途请求的异步
 * `IPC_CHANNELS.TRANSLATION_EVENT_ERROR` 事件。两条通道共用这一份判据，避免口径分叉导致同一错误在
 * 气泡发起时一条进内联区、另一条变成整卡错误。
 */
export function isRetranslateInlineErrorCode(code: string | undefined): boolean {
  return code !== undefined && RETRANSLATE_INLINE_ERROR_CODES.has(code);
}
