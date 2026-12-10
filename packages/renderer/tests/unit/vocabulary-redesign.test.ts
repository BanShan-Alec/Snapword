import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { VocabularyRecordDto } from '@app/shared/schemas/vocabulary';
import { describe, expect, it } from 'vitest';
import { resolveMatchedSenseIndex } from '@/features/vocabulary/lib/vocabularyHelpers';

function readSource(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(`../../src/${relativePath}`, import.meta.url)), 'utf8');
}

const vocabIndexSource = readSource('features/vocabulary/index.tsx');
const vocabListSource = readSource('features/vocabulary/components/VocabularyList/index.tsx');
const vocabDetailSource = readSource('features/vocabulary/components/VocabularyDetail/index.tsx');
const vocabUndoBarSource = readSource('features/vocabulary/components/VocabularyUndoBar/index.tsx');
const useVocabularySource = readSource('features/vocabulary/hooks/useVocabulary.ts');
const sidebarContextSource = readSource(
  'features/vocabulary/components/VocabularySidebarContext/index.tsx',
);

function makeWord(overrides: Partial<VocabularyRecordDto> = {}): VocabularyRecordDto {
  return {
    id: 1,
    word: 'reconcile',
    wordNorm: 'reconcile',
    phoneticUs: null,
    phoneticUk: null,
    contextSense: '协调',
    contextSnippet: 'React must reconcile the fiber tree.',
    senses: [
      { pos: 'v.', def: '使一致', example: 'Reconcile the two lists.' },
      { pos: 'v.', def: '协调', example: 'Reconcile the data.' },
    ],
    sourceTitle: null,
    sourceDomain: null,
    tags: [],
    createdAt: '2026-12-06T10:00:00.000Z',
    updatedAt: '2026-12-06T10:00:00.000Z',
    rev: 1,
    deletedAt: null,
    deletedBatch: null,
    originDevice: 'local',
    ...overrides,
  };
}

describe('生词本义项「语境命中」定位纯逻辑 (Issue #79 / spec #74 §4)', () => {
  it('按语境义文本（忽略大小写与首尾空白）定位命中的词典义项', () => {
    expect(resolveMatchedSenseIndex(makeWord())).toBe(1);

    const normalized = makeWord({
      contextSense: '  HOOK ',
      senses: [
        { pos: 'n.', def: '钩子函数' },
        { pos: 'n.', def: 'hook' },
      ],
    });
    expect(resolveMatchedSenseIndex(normalized)).toBe(1);
  });

  it('同一释义重复出现时取首个命中项，保证高亮稳定不抖动', () => {
    const duplicated = makeWord({
      contextSense: '协调',
      senses: [
        { pos: 'v.', def: '协调' },
        { pos: 'v.', def: '协调' },
      ],
    });
    expect(resolveMatchedSenseIndex(duplicated)).toBe(0);
  });

  it('无语境义、无语境命中或义项为空时返回 null（不虚假高亮）', () => {
    expect(resolveMatchedSenseIndex(makeWord({ contextSense: null }))).toBeNull();
    expect(resolveMatchedSenseIndex(makeWord({ contextSense: '逐帧重算' }))).toBeNull();
    expect(resolveMatchedSenseIndex(makeWord({ senses: [] }))).toBeNull();
  });
});

describe('生词本回归纯粹双栏 + 详情辞书纸感 (Issue #79 / spec #74 §4)', () => {
  it('页面只挂载左列表 + 右详情，术语表二级入口与阻断式删除确认不再出现', () => {
    expect(vocabIndexSource).toContain('data-testid="vocabulary-view"');
    expect(vocabIndexSource).toContain('<VocabularyList');
    expect(vocabIndexSource).toContain('<VocabularyDetail');

    // 术语表 UI 迁到设置域（#81），生词本不再挂载二级入口
    expect(vocabIndexSource).not.toContain('GlossaryPanel');
    // 单条删除直进软删除 + 5 秒撤销条，不再经阻断弹窗
    expect(vocabIndexSource).not.toContain('DeleteConfirmModal');
    expect(vocabIndexSource).not.toContain('确认删除该生词');
    expect(vocabIndexSource).toContain('onRequestDelete={vocab.handleDeleteWord}');

    // 「清空生词本」的二次确认必须保留
    expect(vocabIndexSource).toContain('<ClearVocabularyModal');

    // 术语表 UI 与状态 hook 均已迁出本 feature（#81）：跨域层共用实现 + 设置第 5 组承载编辑界面
    expect(vocabIndexSource).not.toContain('@/hooks/useGlossary');
    expect(readSource('hooks/useGlossary.ts').length).toBeGreaterThan(0);
    expect(
      readSource('features/settings/components/GlossarySettingsCard/index.tsx').length,
    ).toBeGreaterThan(0);
    expect(
      readSource('features/vocabulary/components/DeleteConfirmModal/index.tsx').length,
    ).toBeGreaterThan(0);
  });

  it('撤销条相对生词本画布底部居中浮出，而非相对整窗 fixed 定位', () => {
    expect(vocabUndoBarSource).toContain('absolute');
    expect(vocabUndoBarSource).toContain('bottom-[18px]');
    expect(vocabUndoBarSource).toContain('left-1/2');
    expect(vocabUndoBarSource).toContain('-translate-x-1/2');
    expect(vocabUndoBarSource).toContain('z-40');
    expect(vocabUndoBarSource).not.toContain('fixed');
    expect(vocabUndoBarSource).not.toContain('bottom-10');
    expect(vocabUndoBarSource).not.toContain('z-[40]');

    // 撤销条挂在画布根节点内，才能以画布为定位锚
    const viewRootIndex = vocabIndexSource.indexOf('data-testid="vocabulary-view"');
    expect(viewRootIndex).toBeGreaterThan(-1);
    expect(vocabIndexSource).toContain(
      'relative h-full w-full min-h-0 min-w-0 flex overflow-hidden',
    );
    expect(vocabIndexSource.indexOf('<VocabularyUndoBar')).toBeGreaterThan(viewRootIndex);
  });

  it('列表去批量多选工具条，选中词条走纯白纸面抬升态、标签无边框', () => {
    expect(vocabListSource).not.toContain('vocab-batch-toggle-btn');
    expect(vocabListSource).not.toContain('vocab-batch-delete-btn');
    expect(vocabListSource).not.toContain('Checkbox');
    expect(vocabListSource).not.toContain('batchMode');

    expect(vocabListSource).toContain('bg-paper');
    expect(vocabListSource).toContain('<EmptyState');
    // 空态不再复用 antd <Empty> 灰盒插画
    expect(vocabListSource).not.toContain('PRESENTED_IMAGE_SIMPLE');

    // 列表项标签胶囊无边框
    expect(vocabListSource).not.toContain('border border-split px-1.5 py-0.5');
  });

  it('详情区收敛 600px 辞书内宽、3px→2px 左刻线、非斜体例句与纸面义项卡', () => {
    expect(vocabDetailSource).toContain('max-w-[600px]');
    expect(vocabDetailSource).toContain('border border-border-accent border-l-2 border-l-primary');
    expect(vocabDetailSource).not.toContain('italic');
    expect(vocabDetailSource).toContain('<PaperCard');
    expect(vocabDetailSource).toContain('<HairlineRow');
    expect(vocabDetailSource).toContain('语境命中');
    // 空态同样收敛为安静文字空态
    expect(vocabDetailSource).toContain('<EmptyState');
    expect(vocabDetailSource).not.toContain('PRESENTED_IMAGE_SIMPLE');
  });

  it('语境侧栏只剩生词列表：无术语表二级切换标签、无二级视图状态与术语计数 props', () => {
    // 二级切换按钮与「词汇与术语」分区标题已整体移除（术语表归设置第 5 组）
    expect(sidebarContextSource).not.toContain('vocab-tab-words');
    expect(sidebarContextSource).not.toContain('vocab-tab-glossary');
    expect(sidebarContextSource).not.toContain('activeSubView');
    expect(sidebarContextSource).not.toContain('onChangeSubView');
    expect(sidebarContextSource).not.toContain('glossaryActionFilter');
    expect(sidebarContextSource).not.toContain('glossaryKeepCount');
    expect(sidebarContextSource).not.toContain('glossaryTranslateCount');

    // 生词列表自身的控制仍完整：标签筛选、排序、清空
    expect(sidebarContextSource).toContain('data-testid="vocab-tag-filter-all"');
    expect(sidebarContextSource).toContain('data-testid="vocab-sort-time"');
    expect(sidebarContextSource).toContain('data-testid="sidebar-clear-vocab-btn"');

    // 画布侧不再下发二级视图状态，也不再有 tab 事件监听
    expect(vocabIndexSource).not.toContain('activeSubView');
    expect(vocabIndexSource).not.toContain('onChangeSubView');
    expect(vocabIndexSource).not.toContain('VOCAB_TAB_EVENT');
    expect(vocabIndexSource).not.toContain('snapword:vocab-tab');

    // 死类型与死协议一并清理：二级视图类型 / 存储键 / 事件名不再存在于 helpers
    const helpersSource = readSource('features/vocabulary/lib/vocabularyHelpers.ts');
    expect(helpersSource).not.toContain('VocabSubView');
    expect(helpersSource).not.toContain('readAndClearVocabTab');
    expect(helpersSource).not.toContain('parseVocabSubView');
    expect(helpersSource).not.toContain('snapword:vocab-tab');
  });

  it('保留既有 data-testid 与复制「完整释义」行为契约', () => {
    const allSources = [
      vocabIndexSource,
      vocabListSource,
      vocabDetailSource,
      vocabUndoBarSource,
      sidebarContextSource,
    ].join('\n');

    for (const testId of [
      'vocabulary-view',
      'vocabulary-undo-bar',
      'vocabulary-undo-btn',
      'vocab-list-col',
      'vocab-search-input',
      'vocab-list-count',
      'vocab-detail-pane',
      'vocab-detail-word',
      'vocab-copy-btn',
      'vocab-delete-btn',
      'sidebar-clear-vocab-btn',
    ]) {
      expect(allSources, `缺少 data-testid=${testId}`).toContain(`data-testid="${testId}"`);
    }

    expect(vocabListSource).toContain('vocab-row-');
    expect(vocabDetailSource).toContain('formatVocabularyCopyText(word)');
    expect(vocabDetailSource).toContain('完整释义');
  });

  it('useVocabulary 摘除批量多选状态机，仅保留软删除 + 清空 + 撤销所需能力', () => {
    expect(useVocabularySource).not.toContain('batchMode');
    expect(useVocabularySource).not.toContain('toggleBatchSelect');
    expect(useVocabularySource).not.toContain('handleBatchDelete');
    expect(useVocabularySource).toContain('handleDeleteWord');
    expect(useVocabularySource).toContain('handleClearAll');
    expect(useVocabularySource).toContain('onUndoStarted');
  });
});
