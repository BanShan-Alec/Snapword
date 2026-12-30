import { LOCAL_LLM_PROVIDER_ID } from '@app/shared/constants/model-presets';
import type { ModelRef } from '@app/shared/schemas/model-providers';
import type { LocalLlmRuntimeState } from '@app/shared/types/local-model';

export interface RequestLocalModelCheckInput {
  mode: 'word' | 'sentence';
  primaryModel: ModelRef | null;
  judgeModel: ModelRef | null;
  modelOverride?: ModelRef;
}

/**
 * 判定当前翻译请求是否会命中内置端侧引擎（`snapword-local`）：
 * - 句子模式只看有效主翻译模型（重译覆写优先于全局主模型）；
 * - 单词模式看有效主翻译模型（兜底/纯大模型）或语境决策模型（跟随主模型或独立指派）。
 */
export function doesRequestUseLocalModel(input: RequestLocalModelCheckInput): boolean {
  const effectivePrimary = input.modelOverride ?? input.primaryModel;
  if (effectivePrimary?.providerId === LOCAL_LLM_PROVIDER_ID) {
    return true;
  }
  if (input.mode === 'word') {
    const effectiveJudge = input.judgeModel ?? effectivePrimary;
    return effectiveJudge?.providerId === LOCAL_LLM_PROVIDER_ID;
  }
  return false;
}

export interface LocalWakeupHintInput {
  isLoading: boolean;
  usesLocalModel: boolean;
  runtimeState: LocalLlmRuntimeState | null;
  hasStreamingText: boolean;
  hasWordResult: boolean;
  hasError: boolean;
  isStopped: boolean;
}

/**
 * 判定翻译卡片结果区是否展示「正在唤醒本地模型…」轻提示：
 * 仅在端侧翻译进行中、引擎处于唤醒/切换阶段、且尚未收到首个流式片段或词典结果时展示；
 * 一旦收到首包流式片段或词典/语境结果，立刻返回 false 无缝切回正常结果展示。
 */
export function shouldShowLocalModelWakeupHint(input: LocalWakeupHintInput): boolean {
  if (!input.isLoading || !input.usesLocalModel) return false;
  if (input.hasError || input.isStopped) return false;
  if (input.hasStreamingText || input.hasWordResult) return false;
  return input.runtimeState === 'starting' || input.runtimeState === 'switching';
}
