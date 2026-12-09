import { MODEL_PROTOCOL_CAPABILITIES } from '@app/shared/constants/model-presets';
import type { ModelProviderDto, ModelRef } from '@app/shared/schemas/model-providers';
import type { TranslationInput } from '@app/shared/schemas/translate';

/**
 * 重译气泡的模型下拉与 modelOverride 临时重译纯逻辑（ADR-0011 / 工单 #70）：
 * - 下拉只列出具备 translate 能力的模型（typesafe-systemone 仅 judge 能力，被过滤）；
 * - 重译请求在既有翻译入参里追加 modelOverride，仅本次生效，不写回全局指派。
 */

export interface ModelChoice {
  providerId: string;
  modelId: string;
  /** 展示文案：服务商名 · 模型 ID */
  label: string;
}

/** 协议是否具备 translate 能力（重译下拉过滤唯一判据） */
export function protocolSupportsTranslate(protocol: ModelProviderDto['protocol']): boolean {
  return MODEL_PROTOCOL_CAPABILITIES[protocol]?.includes('translate') ?? false;
}

/**
 * 展平服务商池为模型下拉候选：仅保留 translate 能力协议下的模型，
 * 顺序沿用服务商池与各服务商 models 的既有顺序。
 */
export function buildModelChoices(providers: readonly ModelProviderDto[]): ModelChoice[] {
  const choices: ModelChoice[] = [];
  for (const provider of providers) {
    if (!protocolSupportsTranslate(provider.protocol)) continue;
    for (const modelId of provider.models) {
      choices.push({
        providerId: provider.id,
        modelId,
        label: `${provider.name} · ${modelId}`,
      });
    }
  }
  return choices;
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
  /** 仅本次请求生效的模型覆写（ADR-0011）；缺省走全局场景指派 */
  modelOverride?: ModelRef;
}

/**
 * 组装 translation.translate 业务入参：persona 元数据 + 可选 modelOverride。
 * 全局场景指派（primaryModel / judgeModel）永不出现在请求入参中——
 * 临时重译不写回持久化指派。
 */
export function buildTranslationPayload(input: BuildTranslationPayloadInput): TranslationInput {
  const { text, context, mode, personaId, personaName, persona, modelOverride } = input;
  return {
    text,
    context: context || undefined,
    mode,
    source: 'card',
    personaId,
    personaName,
    persona,
    ...(modelOverride ? { modelOverride } : {}),
  };
}
