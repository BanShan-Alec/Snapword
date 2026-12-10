import type { TermAction, TermDto, TermMatchType } from '@app/shared/schemas/terms';
import { MAX_TERM_LENGTH, MAX_TERM_TRANSLATION_LENGTH } from '@app/shared/schemas/terms';

/**
 * 术语表领域纯逻辑（Issue #81：术语表从生词本迁入设置第 5 组）。
 *
 * 位置在跨域层 `src/lib/`：术语规则同时被**设置域的编辑界面**与**生词本语境的
 * 规则计数/筛选**消费，按「真实出现第 2 个独立消费者才上提」的所有权原则收敛于此，
 * 两个 feature 各自 import 本文件，避免 feature 之间互相 import。
 *
 * ⚠️ 长度上限不在本文件定义：`MAX_TERM_LENGTH` / `MAX_TERM_TRANSLATION_LENGTH` 直接引用
 * `@app/shared/schemas/terms` 的导出值（数据契约真源），这里不再复刻第二份字面量。
 */

/** 术语规则筛选维度：全部 / 保持不译 / 固定译法 */
export type GlossaryActionFilter = 'all' | TermAction;

export interface TermDraft {
  term: string;
  matchType: TermMatchType;
  action: TermAction;
  translation: string;
}

export type TermValidationErrorCode =
  | 'term_empty'
  | 'term_too_long'
  | 'invalid_regex'
  | 'translation_empty'
  | 'translation_too_long'
  | 'duplicate_rule';

export interface TermValidationResult {
  valid: boolean;
  termError?: TermValidationErrorCode;
  translationError?: TermValidationErrorCode;
}

export function normalizeTermKey(value: string): string {
  return value.trim().normalize('NFC').toLowerCase();
}

export function validateTermDraft(
  draft: TermDraft,
  existingTerms: readonly TermDto[],
  editingId?: number,
): TermValidationResult {
  const trimmedTerm = draft.term.trim();
  let termError: TermValidationErrorCode | undefined;
  let translationError: TermValidationErrorCode | undefined;

  if (trimmedTerm.length === 0) {
    termError = 'term_empty';
  } else if (trimmedTerm.length > MAX_TERM_LENGTH) {
    termError = 'term_too_long';
  } else if (draft.matchType === 'regex') {
    try {
      new RegExp(trimmedTerm);
    } catch {
      termError = 'invalid_regex';
    }
  }

  if (!termError) {
    const norm = normalizeTermKey(trimmedTerm);
    const duplicate = existingTerms.some(
      (item) =>
        item.id !== editingId &&
        item.deletedAt === null &&
        item.termNorm === norm &&
        item.matchType === draft.matchType,
    );
    if (duplicate) {
      termError = 'duplicate_rule';
    }
  }

  if (draft.action === 'translate') {
    const trimmedTranslation = draft.translation.trim();
    if (trimmedTranslation.length === 0) {
      translationError = 'translation_empty';
    } else if (trimmedTranslation.length > MAX_TERM_TRANSLATION_LENGTH) {
      translationError = 'translation_too_long';
    }
  }

  return {
    valid: !termError && !translationError,
    termError,
    translationError,
  };
}

export function filterGlossaryTerms(
  terms: readonly TermDto[],
  options: {
    actionFilter: GlossaryActionFilter;
    search: string;
  },
): TermDto[] {
  const q = options.search.trim().toLowerCase();
  return terms.filter((item) => {
    if (options.actionFilter !== 'all' && item.action !== options.actionFilter) {
      return false;
    }
    if (q) {
      const inTerm = item.term.toLowerCase().includes(q) || item.termNorm.includes(q);
      const inTrans = item.translation?.toLowerCase().includes(q) ?? false;
      if (!inTerm && !inTrans) return false;
    }
    return true;
  });
}
