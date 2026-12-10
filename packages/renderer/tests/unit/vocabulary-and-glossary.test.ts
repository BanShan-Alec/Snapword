import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { TermDto } from '@app/shared/schemas/terms';
import type { VocabularyRecordDto } from '@app/shared/schemas/vocabulary';
import { describe, expect, it } from 'vitest';
import {
  computeTagStats,
  filterVocabularyWords,
  formatVocabularyCopyText,
  readAndClearVocabFocus,
  readAndClearVocabTab,
  VOCAB_FOCUS_STORAGE_KEY,
  VOCAB_TAB_STORAGE_KEY,
} from '@/features/vocabulary/lib/vocabularyHelpers';
// 术语表纯逻辑已迁到跨域层（#81）：设置域内联编辑与生词本语境共用同一实现
import { filterGlossaryTerms, validateTermDraft } from '@/lib/glossary';
// 命中词高亮切分已收敛到跨域层单一实现（#74 复审）：翻译页与生词本共用
import { splitHighlightSegments } from '@/lib/highlight';

const vocabIndexSource = readFileSync(
  fileURLToPath(new URL('../../src/features/vocabulary/index.tsx', import.meta.url)),
  'utf8',
);
const vocabListSource = readFileSync(
  fileURLToPath(
    new URL('../../src/features/vocabulary/components/VocabularyList/index.tsx', import.meta.url),
  ),
  'utf8',
);
const vocabDetailSource = readFileSync(
  fileURLToPath(
    new URL('../../src/features/vocabulary/components/VocabularyDetail/index.tsx', import.meta.url),
  ),
  'utf8',
);
const vocabUndoBarSource = readFileSync(
  fileURLToPath(
    new URL(
      '../../src/features/vocabulary/components/VocabularyUndoBar/index.tsx',
      import.meta.url,
    ),
  ),
  'utf8',
);
const clearModalSource = readFileSync(
  fileURLToPath(
    new URL(
      '../../src/features/vocabulary/components/ClearVocabularyModal/index.tsx',
      import.meta.url,
    ),
  ),
  'utf8',
);
const deleteModalSource = readFileSync(
  fileURLToPath(
    new URL(
      '../../src/features/vocabulary/components/DeleteConfirmModal/index.tsx',
      import.meta.url,
    ),
  ),
  'utf8',
);
const glossarySettingsSource = readFileSync(
  fileURLToPath(
    new URL(
      '../../src/features/settings/components/GlossarySettingsCard/index.tsx',
      import.meta.url,
    ),
  ),
  'utf8',
);
const homeAppSource = readFileSync(
  fileURLToPath(new URL('../../src/entries/home/App.tsx', import.meta.url)),
  'utf8',
);

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    has: (key: string) => map.has(key),
  };
}

function makeWord(overrides: Partial<VocabularyRecordDto> = {}): VocabularyRecordDto {
  return {
    id: 1,
    word: 'reconcile',
    wordNorm: 'reconcile',
    phoneticUs: 'ˈrekənsaɪl',
    phoneticUk: null,
    contextSense: '协调（调和渲染树差异）',
    contextSnippet: 'React must reconcile the fiber tree before committing.',
    senses: [{ pos: 'v.', def: '协调；使一致', example: 'Reconcile the two lists.' }],
    sourceTitle: 'React Fiber Architecture',
    sourceDomain: 'react.dev',
    tags: ['React', '架构'],
    createdAt: '2026-12-06T10:00:00.000Z',
    updatedAt: '2026-12-06T10:00:00.000Z',
    rev: 1,
    deletedAt: null,
    deletedBatch: null,
    originDevice: 'local',
    ...overrides,
  };
}

function makeTerm(overrides: Partial<TermDto> = {}): TermDto {
  return {
    id: 1,
    term: 'Scheduler',
    termNorm: 'scheduler',
    matchType: 'exact',
    action: 'keep',
    translation: null,
    enabled: true,
    createdAt: '2026-12-06T10:00:00.000Z',
    updatedAt: '2026-12-06T10:00:00.000Z',
    rev: 1,
    deletedAt: null,
    deletedBatch: null,
    originDevice: 'local',
    ...overrides,
  };
}

describe('生词本与术语表纯逻辑单元测试 (Issue #54)', () => {
  it('深链读取：消费并清理 snapword:vocab-tab 与 snapword:vocab-focus', () => {
    const tabStore = createMemoryStorage({ [VOCAB_TAB_STORAGE_KEY]: 'glossary' });
    expect(readAndClearVocabTab(tabStore)).toBe('glossary');
    expect(tabStore.has(VOCAB_TAB_STORAGE_KEY)).toBe(false);
    expect(readAndClearVocabTab(tabStore)).toBe('words');

    const badTabStore = createMemoryStorage({ [VOCAB_TAB_STORAGE_KEY]: 'invalid' });
    expect(readAndClearVocabTab(badTabStore)).toBe('words');

    const focusStore = createMemoryStorage({
      [VOCAB_FOCUS_STORAGE_KEY]: JSON.stringify({ id: 7, word: 'reconcile' }),
    });
    expect(readAndClearVocabFocus(focusStore)).toEqual({ id: 7, word: 'reconcile' });
    expect(focusStore.has(VOCAB_FOCUS_STORAGE_KEY)).toBe(false);
    expect(readAndClearVocabFocus(focusStore)).toBeNull();
  });

  it('标签统计与筛选排序：支持全部、无标签、指定标签、搜索词及时间/字母排序', () => {
    const w1 = makeWord({
      id: 1,
      word: 'zeta',
      wordNorm: 'zeta',
      tags: ['React', '系统'],
      createdAt: '2026-12-05T10:00:00.000Z',
    });
    const w2 = makeWord({
      id: 2,
      word: 'alpha',
      wordNorm: 'alpha',
      tags: ['React'],
      contextSense: '首字母',
      senses: [{ pos: 'n.', def: '测试释义' }],
      createdAt: '2026-12-07T10:00:00.000Z',
    });
    const w3 = makeWord({
      id: 3,
      word: 'beta',
      wordNorm: 'beta',
      tags: [],
      contextSense: '无标签词',
      senses: [{ pos: 'n.', def: '第二' }],
      createdAt: '2026-12-06T10:00:00.000Z',
    });

    const stats = computeTagStats([w1, w2, w3]);
    expect(stats.totalCount).toBe(3);
    expect(stats.untaggedCount).toBe(1);
    expect(stats.tagCounts).toEqual([
      { tag: 'React', count: 2 },
      { tag: '系统', count: 1 },
    ]);

    expect(
      filterVocabularyWords([w1, w2, w3], { tagFilter: 'all', search: '', sort: 'time' }).map(
        (w) => w.id,
      ),
    ).toEqual([2, 3, 1]);

    expect(
      filterVocabularyWords([w1, w2, w3], { tagFilter: 'all', search: '', sort: 'alpha' }).map(
        (w) => w.id,
      ),
    ).toEqual([2, 3, 1]);

    expect(
      filterVocabularyWords([w1, w2, w3], { tagFilter: 'untagged', search: '', sort: 'time' }).map(
        (w) => w.id,
      ),
    ).toEqual([3]);

    expect(
      filterVocabularyWords([w1, w2, w3], { tagFilter: 'React', search: '系统', sort: 'time' }).map(
        (w) => w.id,
      ),
    ).toEqual([1]);
  });

  it('语境句子词高亮分段与复制文本（不含音标）', () => {
    const segments = splitHighlightSegments('We reconcile state during reconcile.', 'Reconcile');
    expect(segments.filter((s) => s.highlighted).map((s) => s.text)).toEqual([
      'reconcile',
      'reconcile',
    ]);

    const copied = formatVocabularyCopyText(makeWord());
    expect(copied).toContain('reconcile');
    expect(copied).toContain('语境义：协调（调和渲染树差异）');
    expect(copied).not.toContain('ˈrekənsaɪl');
  });

  it('术语表校验与筛选：覆盖空词条、无效正则、重复规则与固定译法必填', () => {
    const existing = [
      makeTerm({ id: 1, term: 'Scheduler', termNorm: 'scheduler', matchType: 'exact' }),
      makeTerm({
        id: 2,
        term: 'hook',
        termNorm: 'hook',
        matchType: 'exact',
        action: 'translate',
        translation: '钩子',
      }),
    ];

    expect(
      validateTermDraft(
        { term: '   ', matchType: 'exact', action: 'keep', translation: '' },
        existing,
      ).termError,
    ).toBe('term_empty');

    expect(
      validateTermDraft(
        { term: '[broken', matchType: 'regex', action: 'keep', translation: '' },
        existing,
      ).termError,
    ).toBe('invalid_regex');

    expect(
      validateTermDraft(
        { term: 'scheduler', matchType: 'exact', action: 'keep', translation: '' },
        existing,
      ).termError,
    ).toBe('duplicate_rule');

    // 编辑自身不触发重复告警
    expect(
      validateTermDraft(
        { term: 'scheduler', matchType: 'exact', action: 'keep', translation: '' },
        existing,
        1,
      ).valid,
    ).toBe(true);

    expect(
      validateTermDraft(
        { term: 'fiber', matchType: 'exact', action: 'translate', translation: '  ' },
        existing,
      ).translationError,
    ).toBe('translation_empty');

    expect(
      filterGlossaryTerms(existing, { actionFilter: 'translate', search: '钩子' }),
    ).toHaveLength(1);
  });
});

describe('生词本与术语表界面契约校验 (Issue #54)', () => {
  it('严格移除 Backlog 项（CSV/JSON 导出、音标、朗读）并对齐 300px 分栏与 .no-drag', () => {
    expect(vocabListSource).toContain('w-[300px]');
    expect(vocabListSource).not.toContain('phoneticUs');
    expect(vocabListSource).not.toContain('phoneticUk');

    expect(vocabDetailSource).toContain('border-l-2');
    expect(vocabDetailSource).toContain('border-l-primary');
    expect(vocabDetailSource).not.toContain('phoneticUs');
    expect(vocabDetailSource).not.toContain('phoneticUk');
    expect(vocabDetailSource).not.toContain('SoundOutlined');
    expect(vocabDetailSource).not.toContain('speechSynthesis');

    expect(vocabIndexSource).not.toContain('exportCsv');
    expect(vocabIndexSource).not.toContain('导出 CSV');

    expect(vocabUndoBarSource).toContain('no-drag');
    expect(vocabUndoBarSource).toContain('--color-undo-bg');
    expect(clearModalSource).toContain('rootClassName="no-drag"');
    expect(deleteModalSource).toContain('rootClassName="no-drag"');
    expect(glossarySettingsSource).toContain('SETTINGS_SELECT_POPUP_CLASS_NAMES');

    // App.tsx isSplitScrollRoute 容器已去除外层 p-5，让 300px 左栏贴合画布边缘
    expect(homeAppSource).not.toContain('overflow-hidden flex flex-col p-5');
  });
});
