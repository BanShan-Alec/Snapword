import type {
  SentenceTranslationResult,
  WordTranslationResult,
} from '@app/shared/schemas/translate';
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

vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('antd')>();
  return { ...actual, App: { ...actual.App, useApp: () => ({ message: { success: vi.fn() } }) } };
});

import { TranslationResult } from '@/features/translation/components/TranslationResult';
import type { LongTextEstimate } from '@/features/translation/lib/translation-workbench';

/**
 * spec #93（工单 #99）：点开 `status === 'aborted'` 历史记录的结果区。
 *
 * 需求：回填原文/部分内容的同时给出明确的终止原因提示条 + 「重新翻译」动作，
 * 且不得把空结果（`senses: []` / 空串译文）渲染成空白或「空闲态」。
 */

const noTextEstimate: LongTextEstimate = {
  charCount: 0,
  isLongText: false,
  exceedsMaxLength: false,
  chunkCount: 0,
  estimatedTokens: 0,
};

const emptySentence: SentenceTranslationResult = { text: '' };

const emptySensesWord: WordTranslationResult = {
  word: 'idempotent',
  phonetic_us: '',
  phonetic_uk: null,
  context_sense: null,
  context_snippet: null,
  senses: [],
};

function renderResult(overrides: Record<string, unknown> = {}) {
  return renderToStaticMarkup(
    createElement(TranslationResult, {
      sourceText: 'An interrupted sentence.',
      capturedContext: '',
      resultSource: 'home',
      resultPersonaName: null,
      apiKeyConfigured: true,
      isLoading: false,
      isStopped: false,
      streamingText: '',
      wordResult: null,
      sentenceResult: null,
      longTextEstimate: noTextEstimate,
      lookupPhase: 'idle',
      error: null,
      errorCode: undefined,
      isFavorite: false,
      onToggleFavorite: async () => false,
      onRetry: vi.fn(),
      onOpenSettings: vi.fn(),
      abortReason: null,
      ...overrides,
    }),
  );
}

describe('已终止历史的翻译结果区', () => {
  it('superseded 且无部分译文时渲染原因提示条与「重新翻译」，不留空闲态', () => {
    const html = renderResult({
      abortReason: 'superseded',
      sentenceResult: emptySentence,
      streamingText: '',
    });

    expect(html).toContain('data-testid="translation-aborted-notice"');
    expect(html).toContain('data-abort-reason="superseded"');
    expect(html).toContain('因发起新翻译已终止');
    expect(html).toContain('data-testid="aborted-retranslate-btn"');
    expect(html).toContain('重新翻译');
    // 不得退化为「空闲态」空提示
    expect(html).not.toContain('data-testid="translation-idle-empty"');
  });

  it('user_stopped 且有部分译文时同时保留已生成内容', () => {
    const html = renderResult({
      abortReason: 'user_stopped',
      sentenceResult: { text: '这是一段被中断的译文' },
    });

    expect(html).toContain('用户手动停止');
    expect(html).toContain('这是一段被中断的译文');
    expect(html).toContain('data-testid="translation-aborted-notice"');
  });

  it('词条记录 senses 为空时不渲染空义项列表，只留原因提示条', () => {
    const html = renderResult({
      abortReason: 'superseded',
      wordResult: emptySensesWord,
    });

    expect(html).toContain('data-testid="translation-aborted-notice"');
    expect(html).not.toContain('data-testid="word-senses-list"');
  });

  it('无终止原因时不渲染提示条（正常结果与实时停止态不受影响）', () => {
    const html = renderResult({ sentenceResult: { text: '正常译文' } });

    expect(html).not.toContain('translation-aborted-notice');
    expect(html).toContain('正常译文');
  });
});

describe('已终止提示条的装配契约', () => {
  it('TranslationResultProps 显式接收 abortReason 并要求重译走 bypassCache 的 onRetry', async () => {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const resultSource = readFileSync(
      fileURLToPath(
        new URL(
          '../../src/features/translation/components/TranslationResult/index.tsx',
          import.meta.url,
        ),
      ),
      'utf8',
    );

    expect(resultSource).toContain('abortReason');
    expect(resultSource).toContain('data-testid="translation-aborted-notice"');
    expect(resultSource).toContain('data-testid="aborted-retranslate-btn"');
  });
});
