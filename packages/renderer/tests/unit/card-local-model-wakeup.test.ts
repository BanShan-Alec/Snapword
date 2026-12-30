import { readFileSync } from 'node:fs';
import { LOCAL_LLM_PROVIDER_ID } from '@app/shared/constants/model-presets';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@lingui/core/macro', () => {
  const t = (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce(
      (acc, chunk, index) => acc + chunk + (index < values.length ? String(values[index]) : ''),
      '',
    );
  return { t };
});

vi.mock('@lingui/react', () => ({
  useLingui: () => ({}),
}));

import { CardSentenceResult } from '@/features/card/components/CardSentenceResult';
import { CardSkeleton } from '@/features/card/components/CardSkeleton';
import {
  doesRequestUseLocalModel,
  shouldShowLocalModelWakeupHint,
} from '@/features/card/lib/local-wakeup';

const hookSource = readFileSync(
  'packages/renderer/src/features/card/hooks/useCardTranslation.ts',
  'utf-8',
);
const cardFeatureSource = readFileSync('packages/renderer/src/features/card/index.tsx', 'utf-8');

describe('翻译卡片端侧唤醒轻提示与首包无缝切换（#110）', () => {
  it('纯判据：按模型指派与覆写准确识别当前翻译是否命中端侧模型', () => {
    const localRef = { providerId: LOCAL_LLM_PROVIDER_ID, modelId: 'qwen3.5-2b' };
    const cloudRef = { providerId: 'prov-openai', modelId: 'gpt-4.1-mini' };

    // 句子模式只看主翻译模型（或重译覆写）
    expect(
      doesRequestUseLocalModel({
        mode: 'sentence',
        primaryModel: localRef,
        judgeModel: null,
      }),
    ).toBe(true);
    expect(
      doesRequestUseLocalModel({
        mode: 'sentence',
        primaryModel: localRef,
        judgeModel: null,
        modelOverride: cloudRef,
      }),
    ).toBe(false);
    expect(
      doesRequestUseLocalModel({
        mode: 'sentence',
        primaryModel: cloudRef,
        judgeModel: localRef,
      }),
    ).toBe(false);

    // 单词模式：主模型或语境决策模型任一指向端侧均算命中端侧
    expect(
      doesRequestUseLocalModel({
        mode: 'word',
        primaryModel: cloudRef,
        judgeModel: localRef,
      }),
    ).toBe(true);
    expect(
      doesRequestUseLocalModel({
        mode: 'word',
        primaryModel: localRef,
        judgeModel: null,
      }),
    ).toBe(true);
    expect(
      doesRequestUseLocalModel({
        mode: 'word',
        primaryModel: cloudRef,
        judgeModel: null,
      }),
    ).toBe(false);
  });

  it('纯判据：仅在端侧唤醒中（starting / switching）且未收到首包流式片段或词典结果时展示轻提示', () => {
    const base = {
      isLoading: true,
      usesLocalModel: true,
      runtimeState: 'starting' as const,
      hasStreamingText: false,
      hasWordResult: false,
      hasError: false,
      isStopped: false,
    };

    expect(shouldShowLocalModelWakeupHint(base)).toBe(true);
    expect(shouldShowLocalModelWakeupHint({ ...base, runtimeState: 'switching' })).toBe(true);
    expect(shouldShowLocalModelWakeupHint({ ...base, runtimeState: 'ready' })).toBe(false);
    expect(shouldShowLocalModelWakeupHint({ ...base, runtimeState: 'stopped' })).toBe(false);
    expect(shouldShowLocalModelWakeupHint({ ...base, usesLocalModel: false })).toBe(false);

    // 收到首个流式片段或词典结果后立即切走提示
    expect(shouldShowLocalModelWakeupHint({ ...base, hasStreamingText: true })).toBe(false);
    expect(shouldShowLocalModelWakeupHint({ ...base, hasWordResult: true })).toBe(false);
    expect(shouldShowLocalModelWakeupHint({ ...base, isLoading: false })).toBe(false);
    expect(shouldShowLocalModelWakeupHint({ ...base, hasError: true })).toBe(false);
    expect(shouldShowLocalModelWakeupHint({ ...base, isStopped: true })).toBe(false);
  });

  it('CardSkeleton 命中唤醒态时展示「正在唤醒本地模型…」，收到首包后无缝切换为译文结果展示', () => {
    const wakingHtml = renderToStaticMarkup(
      createElement(CardSkeleton, {
        mode: 'sentence',
        isSlow: false,
        isWakingLocalModel: true,
      }),
    );
    expect(wakingHtml).toContain('正在唤醒本地模型…');
    expect(wakingHtml).toContain('data-testid="card-local-model-waking"');

    // 未唤醒时不渲染该提示
    const normalSkeletonHtml = renderToStaticMarkup(
      createElement(CardSkeleton, {
        mode: 'sentence',
        isSlow: false,
        isWakingLocalModel: false,
      }),
    );
    expect(normalSkeletonHtml).not.toContain('正在唤醒本地模型…');

    // 收到首包流式片段后渲染 CardSentenceResult，无缝切换且不再残留唤醒提示
    const streamingHtml = renderToStaticMarkup(
      createElement(CardSentenceResult, {
        streamingText: '你好，世界',
        result: null,
        isLoading: true,
        isStopped: false,
      }),
    );
    expect(streamingHtml).toContain('你好，世界');
    expect(streamingHtml).not.toContain('正在唤醒本地模型…');
  });

  it('useCardTranslation 订阅 LOCAL_MODEL_EVENT_RUNTIME_STATUS 并在 cleanup 成对释放，CardFeature 透传 isWakingLocalModel', () => {
    expect(hookSource).toContain('IPC_CHANNELS.LOCAL_MODEL_EVENT_RUNTIME_STATUS');
    expect(hookSource).toContain('IPC_CHANNELS.LOCAL_MODEL_GET_RUNTIME_STATUS');
    expect(hookSource).toContain('shouldShowLocalModelWakeupHint');
    expect(hookSource).toContain('unbindLocalRuntime()');
    expect(cardFeatureSource).toContain('isWakingLocalModel={isWakingLocalModel}');
  });
});
