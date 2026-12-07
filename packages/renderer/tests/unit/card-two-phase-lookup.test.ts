import type { WordTranslationResult } from '@app/shared/schemas/translate';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CardWordResult } from '@/features/card/components/CardWordResult';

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

const baseLocalWord: WordTranslationResult = {
  word: 'thread',
  phonetic_us: 'θred',
  phonetic_uk: null,
  context_sense: null,
  context_snippet: 'Worker thread executes background tasks.',
  senses: [
    { pos: 'n.', def: '线；细丝' },
    { pos: '[计]', def: '线程；线索' },
    { pos: 'v.', def: '穿线；穿过' },
  ],
  matched_index: null,
  source: 'local_dict',
};

describe('CardWordResult - 两阶段渐进式状态机接缝测试', () => {
  it('local_ready 阶段：瞬间展示词头与编号释义列表，顶部为静态语境占位（禁 shimmer），不渲染音标与朗读', () => {
    const html = renderToStaticMarkup(
      createElement(CardWordResult, { data: baseLocalWord, phase: 'local_ready' }),
    );

    expect(html).toContain('data-lookup-phase="local_ready"');
    expect(html).toContain('thread');
    // v1.0 范围裁减：不渲染 IPA 音标与 TTS 朗读按钮
    expect(html).not.toContain('/θred/');
    expect(html).not.toContain('美式发音');
    expect(html).not.toContain('英式发音');
    expect(html).toContain('线；细丝');
    expect(html).toContain('线程；线索');
    expect(html).toContain('本地词典');
    expect(html).toContain('本句含义');
    expect(html).toContain('border-l-2');
    expect(html).toContain('border-l-primary');
    expect(html).toContain('rounded-control');
    expect(html).toContain('text-primary-text');
    expect(html).not.toContain('▎');
    expect(html).not.toContain('opacity-80');
    expect(html).not.toContain('rounded-r-lg');
    expect(html).toContain('data-testid="context-sense-placeholder"');
    expect(html).toContain('正在结合语境分析…');
    expect(html).not.toContain('animate-pulse');
  });

  it('decided 阶段（命中索引）：顶部展示本句含义与高亮原句，对应义项获得中性高亮并前置到首位', () => {
    const decidedData: WordTranslationResult = {
      ...baseLocalWord,
      context_sense: '线程；线索',
      matched_index: 1,
    };

    const html = renderToStaticMarkup(
      createElement(CardWordResult, { data: decidedData, phase: 'decided' }),
    );

    expect(html).toContain('data-lookup-phase="decided"');
    expect(html).toContain('本地词典 · AI 语境');
    expect(html).toContain('语境命中');
    expect(html).toContain('matched-sense');
    expect(html).toContain('<mark');
    expect(html).toContain('bg-mark');
    expect(html).toContain('data-sense-index="1" data-matched="true"');
    // 命中义项前置：index 1 在 DOM 中应早于 index 0 出现
    expect(html.indexOf('data-sense-index="1"')).toBeLessThan(html.indexOf('data-sense-index="0"'));
  });

  it('decided 阶段（matched_index 为 null）：不强行高亮任何错误义项', () => {
    const noMatchData: WordTranslationResult = {
      ...baseLocalWord,
      context_sense: '讨论串',
      matched_index: null,
    };

    const html = renderToStaticMarkup(
      createElement(CardWordResult, { data: noMatchData, phase: 'decided' }),
    );

    expect(html).toContain('讨论串');
    expect(html).not.toContain('data-matched="true"');
    expect(html).not.toContain('语境命中');
  });

  it('离线 / 决策模型报错降级态：保留本地释义列表并标注离线词典，不白屏', () => {
    const offlineData: WordTranslationResult = {
      ...baseLocalWord,
      offline_context: true,
      context_sense: null,
      matched_index: null,
    };

    const html = renderToStaticMarkup(
      createElement(CardWordResult, { data: offlineData, phase: 'decided' }),
    );

    expect(html).toContain('离线词典');
    expect(html).toContain('离线词典 · 语境理解暂不可用');
    expect(html).toContain('线；细丝');
    expect(html).toContain('线程；线索');
  });

  it('fallback / 旧链路（source=llm）：展示 AI 生成标签与英文例句', () => {
    const llmData: WordTranslationResult = {
      word: 'turbopack',
      phonetic_us: 'ˈtɜːrboʊpæk',
      phonetic_uk: null,
      context_sense: 'Rust 编写的前端打包器',
      context_snippet: 'migrated to turbopack',
      senses: [{ pos: 'n.', def: '前端打包器', example: 'We migrated to turbopack.' }],
      source: 'llm',
    };

    const html = renderToStaticMarkup(
      createElement(CardWordResult, { data: llmData, phase: 'fallback' }),
    );

    expect(html).toContain('AI 生成');
    expect(html).toContain('We migrated to turbopack.');
    expect(html).not.toContain('/ˈtɜːrboʊpæk/');
  });
});
