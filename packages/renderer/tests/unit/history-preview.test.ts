import type { TranslationHistoryItem } from '@app/shared/schemas/history';
import { describe, expect, it } from 'vitest';
import { formatHistoryPreview, type HistoryAbortPreviewText } from '@/lib/history-preview';

/**
 * spec #93（工单 #99）：已终止历史记录的速览摘要。
 *
 * 侧栏「最近翻译」与 Ctrl+P「历史」共用 `formatHistoryPreview`；被终止的记录可能只落库了
 * 原文与空结果（`senses: []` / 空串译文），此时必须回退展示终止原因摘要，不能留空白行。
 * 终止原因是 i18n 文案，由调用方（`.tsx`）以 `t` 宏注入，`lib/` 内不引入 lingui。
 */

const ABORT_TEXT: HistoryAbortPreviewText = {
  superseded: '因发起新翻译已终止',
  userStopped: '用户手动停止',
};

function makeItem(overrides: Partial<TranslationHistoryItem>): TranslationHistoryItem {
  return {
    id: 'hist-1',
    timestamp: 1_700_000_000_000,
    source: 'home',
    mode: 'sentence',
    text: 'A stopped sentence.',
    result: { mode: 'sentence', data: { text: '' } },
    ...overrides,
  };
}

describe('formatHistoryPreview：已终止记录回退终止原因', () => {
  it('aborted 句子记录无部分译文时展示「因发起新翻译已终止」', () => {
    const item = makeItem({
      status: 'aborted',
      abortReason: 'superseded',
      result: { mode: 'sentence', data: { text: '' } },
    });

    expect(formatHistoryPreview(item, ABORT_TEXT)).toBe('因发起新翻译已终止');
  });

  it('aborted 句子记录仅含空白译文时同样回退终止原因', () => {
    const item = makeItem({
      status: 'aborted',
      abortReason: 'user_stopped',
      result: { mode: 'sentence', data: { text: '   \n ' } },
    });

    expect(formatHistoryPreview(item, ABORT_TEXT)).toBe('用户手动停止');
  });

  it('aborted 记录带部分译文时优先展示译文，不覆盖真实内容', () => {
    const item = makeItem({
      status: 'aborted',
      abortReason: 'user_stopped',
      result: { mode: 'sentence', data: { text: '这是一段被中断的译文' } },
    });

    expect(formatHistoryPreview(item, ABORT_TEXT)).toBe('这是一段被中断的译文');
  });

  it('aborted 词条记录 senses 为空且无语境义时回退终止原因', () => {
    const item = makeItem({
      mode: 'word',
      text: 'idempotent',
      status: 'aborted',
      abortReason: 'superseded',
      result: {
        mode: 'word',
        data: {
          word: 'idempotent',
          phonetic_us: '',
          phonetic_uk: null,
          context_sense: null,
          context_snippet: null,
          senses: [],
        },
      },
    });

    expect(formatHistoryPreview(item, ABORT_TEXT)).toBe('因发起新翻译已终止');
  });

  it('aborted 词条记录无 abortReason（旧记录）时按用户手动停止解释', () => {
    const item = makeItem({
      mode: 'word',
      text: 'idempotent',
      status: 'aborted',
      result: {
        mode: 'word',
        data: {
          word: 'idempotent',
          phonetic_us: '',
          phonetic_uk: null,
          context_sense: null,
          context_snippet: null,
          senses: [],
        },
      },
    });

    expect(formatHistoryPreview(item, ABORT_TEXT)).toBe('用户手动停止');
  });

  it('完成态记录仍按既有口径取译文 / 词典义，不受终止文案影响', () => {
    const sentence = makeItem({
      status: 'completed',
      result: { mode: 'sentence', data: { text: '正常译文' } },
    });
    expect(formatHistoryPreview(sentence, ABORT_TEXT)).toBe('正常译文');

    const word = makeItem({
      mode: 'word',
      text: 'idempotent',
      status: 'completed',
      result: {
        mode: 'word',
        data: {
          word: 'idempotent',
          phonetic_us: '',
          phonetic_uk: null,
          context_sense: '幂等的',
          context_snippet: null,
          senses: [{ pos: 'adj.', def: '幂等的' }],
        },
      },
    });
    expect(formatHistoryPreview(word, ABORT_TEXT)).toBe('幂等的');
  });

  it('完成态且结果为空时返回空串（不留占位文案）', () => {
    const item = makeItem({
      status: 'completed',
      result: { mode: 'sentence', data: { text: '' } },
    });

    expect(formatHistoryPreview(item, ABORT_TEXT)).toBe('');
  });

  it('未注入终止文案时不猜中文（向后兼容旧调用口径）', () => {
    const item = makeItem({
      status: 'aborted',
      abortReason: 'user_stopped',
      result: { mode: 'sentence', data: { text: '' } },
    });

    expect(formatHistoryPreview(item)).toBe('');
  });
});
