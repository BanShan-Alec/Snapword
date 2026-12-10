import { readFileSync } from 'node:fs';
import type { TranslationHistoryItem } from '@app/shared/schemas/history';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@lingui/core/macro', () => {
  const t = (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce(
      (acc, chunk, index) => acc + chunk + (index < values.length ? String(values[index]) : ''),
      '',
    );
  return { t };
});

import { abortReasonLabel, historyAbortText } from '@/lib/history-abort-copy';
import { formatHistoryPreview } from '@/lib/history-preview';

/**
 * 终止原因文案的唯一产出点（spec #93 §3）。
 *
 * 历史上「因发起新翻译已终止 / 用户手动停止」在结果区、侧栏最近翻译与命令面板历史里
 * 各写一遍；归一逻辑也在 `history-preview` 与 `translation-lifecycle` 各一份。
 */

function abortedItem(abortReason: TranslationHistoryItem['abortReason']): TranslationHistoryItem {
  return {
    id: 'hist-aborted',
    timestamp: 1_700_000_000_000,
    source: 'home',
    mode: 'sentence',
    text: 'An interrupted sentence.',
    result: { mode: 'sentence', data: { text: '' } },
    status: 'aborted',
    abortReason,
  };
}

describe('abortReasonLabel 终止原因文案', () => {
  it('superseded → 因发起新翻译已终止', () => {
    expect(abortReasonLabel('superseded')).toBe('因发起新翻译已终止');
  });

  it('user_stopped 与旧记录缺省（null / undefined）→ 用户手动停止', () => {
    expect(abortReasonLabel('user_stopped')).toBe('用户手动停止');
    expect(abortReasonLabel(null)).toBe('用户手动停止');
    expect(abortReasonLabel(undefined)).toBe('用户手动停止');
  });
});

describe('historyAbortText 与 formatHistoryPreview 同源', () => {
  it.each(['superseded', 'user_stopped', null] as const)(
    'aborted 且无部分译文时列表摘要 = 结果区原因文案（%s）',
    (reason) => {
      const item = abortedItem(reason);

      expect(formatHistoryPreview(item, historyAbortText())).toBe(abortReasonLabel(reason));
    },
  );
});

describe('三处终止文案不再各写一遍', () => {
  const sources = {
    结果区: 'packages/renderer/src/features/translation/components/TranslationResult/index.tsx',
    最近翻译: 'packages/renderer/src/features/translation/components/RecentTranslations/index.tsx',
    命令面板:
      'packages/renderer/src/components/layout/CommandPalette/components/HistoryScopeList/index.tsx',
  } as const;

  it.each(Object.entries(sources))('%s 复用共享导出，不再内联文案', (_name, path) => {
    const source = readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8');

    expect(source).toContain('@/lib/history-abort-copy');
    expect(source).not.toContain('因发起新翻译已终止');
    expect(source).not.toContain('用户手动停止');
  });

  it('结果区按 abortReason 走 abortReasonLabel，两个列表走 historyAbortText', () => {
    const result = readFileSync(
      new URL(
        '../../../../packages/renderer/src/features/translation/components/TranslationResult/index.tsx',
        import.meta.url,
      ),
      'utf8',
    );
    const recent = readFileSync(
      new URL(
        '../../../../packages/renderer/src/features/translation/components/RecentTranslations/index.tsx',
        import.meta.url,
      ),
      'utf8',
    );
    const palette = readFileSync(
      new URL(
        '../../../../packages/renderer/src/components/layout/CommandPalette/components/HistoryScopeList/index.tsx',
        import.meta.url,
      ),
      'utf8',
    );

    expect(result).toContain('abortReasonLabel(');
    expect(recent).toContain('historyAbortText()');
    expect(palette).toContain('historyAbortText()');
  });

  it('终止原因归一只有一份实现（translation-lifecycle 复用 normalizeHistoryAbortReason）', () => {
    const source = readFileSync(
      new URL(
        '../../../../packages/renderer/src/features/translation/lib/translation-lifecycle.ts',
        import.meta.url,
      ),
      'utf8',
    );

    expect(source).toContain('normalizeHistoryAbortReason');
    expect(source).not.toContain("item.abortReason ?? 'user_stopped'");
  });
});
