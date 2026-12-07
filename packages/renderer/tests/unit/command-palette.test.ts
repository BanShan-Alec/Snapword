import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { TranslationHistoryItem } from '@app/shared/schemas/history';
import type { VocabularyRecordDto } from '@app/shared/schemas/vocabulary';
import { describe, expect, it } from 'vitest';
import {
  buildQueryForScope,
  clampActiveIndex,
  cyclePaletteScope,
  detectCommandPaletteTrigger,
  extractHistoryPreview,
  filterHistoryItems,
  filterPaletteEntries,
  filterVocabularyItems,
  formatHistoryTime,
  groupHistoryByDay,
  moveActiveIndex,
  PALETTE_HEIGHT,
  PALETTE_SCOPE_ORDER,
  PALETTE_WIDTH,
  type PaletteEntry,
  parsePaletteQuery,
  SETTINGS_SECTION_EVENT,
  SETTINGS_SECTION_IDS,
  SETTINGS_SECTION_STORAGE_KEY,
  VOCAB_FOCUS_EVENT,
  VOCAB_FOCUS_STORAGE_KEY,
} from '@/components/layout/CommandPalette/lib/palette';

const paletteSource = readFileSync(
  fileURLToPath(new URL('../../src/components/layout/CommandPalette/index.tsx', import.meta.url)),
  'utf8',
);
const historyScopeSource = readFileSync(
  fileURLToPath(
    new URL(
      '../../src/components/layout/CommandPalette/components/HistoryScopeList/index.tsx',
      import.meta.url,
    ),
  ),
  'utf8',
);
const commandScopeSource = readFileSync(
  fileURLToPath(
    new URL(
      '../../src/components/layout/CommandPalette/components/CommandScopeList/index.tsx',
      import.meta.url,
    ),
  ),
  'utf8',
);
const vocabScopeSource = readFileSync(
  fileURLToPath(
    new URL(
      '../../src/components/layout/CommandPalette/components/VocabScopeList/index.tsx',
      import.meta.url,
    ),
  ),
  'utf8',
);
const hookSource = readFileSync(
  fileURLToPath(
    new URL(
      '../../src/components/layout/CommandPalette/hooks/useCommandPalette.ts',
      import.meta.url,
    ),
  ),
  'utf8',
);

const entries: PaletteEntry[] = [
  { key: 'nav-translation', label: '翻译', group: '页面', keywords: 'translation', run: () => {} },
  {
    key: 'nav-settings',
    label: '设置',
    group: '页面',
    keywords: 'settings preference',
    run: () => {},
  },
  {
    key: 'word-ephemeral',
    label: 'ephemeral',
    group: '生词',
    keywords: 'vocabulary word',
    run: () => {},
  },
];

describe('命令面板过滤（Issue #25 / #32）', () => {
  it('空查询返回全部条目', () => {
    expect(filterPaletteEntries(entries, '')).toHaveLength(3);
    expect(filterPaletteEntries(entries, '   ')).toHaveLength(3);
  });

  it('按中文标签过滤页面', () => {
    const result = filterPaletteEntries(entries, '设');
    expect(result.map((e) => e.key)).toEqual(['nav-settings']);
  });

  it('按英文关键词过滤且不区分大小写', () => {
    expect(filterPaletteEntries(entries, 'TRANS').map((e) => e.key)).toEqual(['nav-translation']);
    expect(filterPaletteEntries(entries, 'EPHE').map((e) => e.key)).toEqual(['word-ephemeral']);
  });

  it('无匹配返回空数组', () => {
    expect(filterPaletteEntries(entries, 'zzz-不存在')).toEqual([]);
  });
});

function createWordHistory(
  id: string,
  text: string,
  source: 'card' | 'home',
  timestamp: number,
  extra?: Partial<TranslationHistoryItem>,
): TranslationHistoryItem {
  return {
    id,
    timestamp,
    source,
    mode: 'word',
    text,
    context: `The ${text} behavior is expected in distributed systems.`,
    personaName: '通用技术',
    result: {
      mode: 'word',
      data: {
        word: text,
        phonetic_us: '/ɪˈfem.ər.əl/',
        phonetic_uk: null,
        context_sense: `${text} 在该语境下的瞬态含义`,
        senses: [
          { pos: 'adj.', def: '短暂的；瞬息的', example: 'Ephemeral containers exit fast.' },
        ],
        source: 'local_dict',
      },
    },
    ...extra,
  };
}

function createSentenceHistory(
  id: string,
  text: string,
  translated: string,
  source: 'card' | 'home',
  timestamp: number,
): TranslationHistoryItem {
  return {
    id,
    timestamp,
    source,
    mode: 'sentence',
    text,
    personaName: '学术论文',
    result: {
      mode: 'sentence',
      data: {
        text: translated,
      },
    },
  };
}

function createVocabRecord(
  id: number,
  word: string,
  tags: string[],
  contextSense: string | null,
): VocabularyRecordDto {
  return {
    id,
    word,
    wordNorm: word.toLowerCase(),
    phoneticUs: '/tɛst/',
    phoneticUk: null,
    contextSense,
    contextSnippet: `Sample context for ${word}.`,
    senses: [{ pos: 'n.', def: `${word} 的核心释义` }],
    sourceTitle: null,
    sourceDomain: null,
    tags,
    createdAt: '2026-12-07T08:00:00.000Z',
    updatedAt: '2026-12-07T08:00:00.000Z',
    rev: 1,
    deletedAt: null,
    deletedBatch: null,
    originDevice: 'win-dev',
  };
}

describe('Ctrl+P 统一历史检索与命令面板（Issue #52 / ADR-0010）', () => {
  it('面板几何尺寸与作用域、深链常量严格对齐规范', () => {
    expect(PALETTE_WIDTH).toBe(600);
    expect(PALETTE_HEIGHT).toBe(540);
    expect(PALETTE_SCOPE_ORDER).toEqual(['history', 'commands', 'vocabulary']);
    expect(SETTINGS_SECTION_IDS).toEqual([
      'general',
      'capture',
      'models',
      'personas',
      'glossary',
      'backup',
      'diagnostics',
    ]);
    expect(SETTINGS_SECTION_STORAGE_KEY).toBe('snapword:settings-section');
    expect(SETTINGS_SECTION_EVENT).toBe('snapword:navigate-settings-section');
    expect(VOCAB_FOCUS_STORAGE_KEY).toBe('snapword:vocab-focus');
    expect(VOCAB_FOCUS_EVENT).toBe('snapword:navigate-vocab-focus');
  });

  it('前缀解析与作用域切换：默认历史、> 命令与设置、# 生词本、Tab 循环', () => {
    expect(parsePaletteQuery('')).toEqual({ scope: 'history', prefix: '', keyword: '' });
    expect(parsePaletteQuery('ephemeral')).toEqual({
      scope: 'history',
      prefix: '',
      keyword: 'ephemeral',
    });
    expect(parsePaletteQuery('>')).toEqual({ scope: 'commands', prefix: '>', keyword: '' });
    expect(parsePaletteQuery('> 圆点')).toEqual({
      scope: 'commands',
      prefix: '>',
      keyword: '圆点',
    });
    expect(parsePaletteQuery('  >logo ')).toEqual({
      scope: 'commands',
      prefix: '>',
      keyword: 'logo',
    });
    expect(parsePaletteQuery('#')).toEqual({ scope: 'vocabulary', prefix: '#', keyword: '' });
    expect(parsePaletteQuery('# idempotent')).toEqual({
      scope: 'vocabulary',
      prefix: '#',
      keyword: 'idempotent',
    });

    expect(buildQueryForScope('history', 'abc')).toBe('abc');
    expect(buildQueryForScope('commands', '')).toBe('>');
    expect(buildQueryForScope('commands', 'logo')).toBe('> logo');
    expect(buildQueryForScope('vocabulary', '')).toBe('#');
    expect(buildQueryForScope('vocabulary', 'word')).toBe('# word');

    expect(cyclePaletteScope('history')).toBe('commands');
    expect(cyclePaletteScope('commands')).toBe('vocabulary');
    expect(cyclePaletteScope('vocabulary')).toBe('history');
    expect(cyclePaletteScope('history', -1)).toBe('vocabulary');
    expect(cyclePaletteScope('vocabulary', -1)).toBe('commands');
  });

  it('快捷键识别：Ctrl+P 进历史、Ctrl+Shift+P 进命令，忽略 Ctrl+K / Ctrl+H', () => {
    const base = { ctrlKey: true, metaKey: false, altKey: false, shiftKey: false };
    expect(detectCommandPaletteTrigger({ ...base, key: 'p' })).toBe('history');
    expect(detectCommandPaletteTrigger({ ...base, key: 'P', shiftKey: true })).toBe('commands');
    expect(detectCommandPaletteTrigger({ ...base, ctrlKey: false, metaKey: true, key: 'p' })).toBe(
      'history',
    );
    expect(detectCommandPaletteTrigger({ ...base, key: 'k' })).toBeNull();
    expect(detectCommandPaletteTrigger({ ...base, key: 'h' })).toBeNull();
    expect(detectCommandPaletteTrigger({ ...base, key: 'p', altKey: true })).toBeNull();
    expect(detectCommandPaletteTrigger({ ...base, key: 'p', isComposing: true })).toBeNull();
  });

  it('历史记录支持关键词、词/句类型与划词/手动来源组合筛选，并提取摘要预览', () => {
    const t1 = new Date(2026, 11, 7, 10, 5).getTime();
    const t2 = new Date(2026, 11, 7, 9, 30).getTime();
    const t3 = new Date(2026, 11, 6, 18, 0).getTime();

    const items: TranslationHistoryItem[] = [
      createWordHistory('h1', 'ephemeral', 'card', t1),
      createSentenceHistory(
        'h2',
        'Retry with exponential backoff.',
        '使用指数退避策略重试。',
        'home',
        t2,
      ),
      createWordHistory('h3', 'idempotent', 'home', t3),
    ];

    expect(extractHistoryPreview(items[0])).toContain('瞬态含义');
    expect(extractHistoryPreview(items[1])).toBe('使用指数退避策略重试。');
    expect(formatHistoryTime(t1)).toBe('10:05');

    // 仅单词
    expect(
      filterHistoryItems(items, { keyword: '', mode: 'word', source: 'all' }).map((i) => i.id),
    ).toEqual(['h1', 'h3']);

    // 仅划词来源
    expect(
      filterHistoryItems(items, { keyword: '', mode: 'all', source: 'card' }).map((i) => i.id),
    ).toEqual(['h1']);

    // 组合：手动 + 句子
    expect(
      filterHistoryItems(items, { keyword: '', mode: 'sentence', source: 'home' }).map((i) => i.id),
    ).toEqual(['h2']);

    // 关键词匹配中文译文与英文原文
    expect(
      filterHistoryItems(items, { keyword: '指数退避', mode: 'all', source: 'all' }).map(
        (i) => i.id,
      ),
    ).toEqual(['h2']);
    expect(
      filterHistoryItems(items, { keyword: '短暂的', mode: 'all', source: 'all' }).map((i) => i.id),
    ).toEqual(['h1', 'h3']);
  });

  it('历史记录按自然日分组（今天 / 昨天 / YYYY-MM-DD）', () => {
    const now = new Date(2026, 11, 7, 15, 0).getTime();
    const items: TranslationHistoryItem[] = [
      createWordHistory('today-1', 'ephemeral', 'card', new Date(2026, 11, 7, 14, 20).getTime()),
      createWordHistory('today-2', 'latency', 'home', new Date(2026, 11, 7, 9, 10).getTime()),
      createWordHistory('yest-1', 'backoff', 'card', new Date(2026, 11, 6, 21, 5).getTime()),
      createWordHistory('old-1', 'quorum', 'home', new Date(2026, 11, 2, 11, 0).getTime()),
    ];

    const groups = groupHistoryByDay(items, now, { today: '今天', yesterday: '昨天' });
    expect(groups.map((g) => ({ label: g.label, ids: g.items.map((i) => i.id) }))).toEqual([
      { label: '今天', ids: ['today-1', 'today-2'] },
      { label: '昨天', ids: ['yest-1'] },
      { label: '2026-12-02', ids: ['old-1'] },
    ]);
  });

  it('生词本 # 作用域过滤支持单词、语境义与标签匹配', () => {
    const records = [
      createVocabRecord(1, 'ephemeral', ['k8s', 'infra'], '瞬态容器'),
      createVocabRecord(2, 'idempotent', ['api'], '幂等操作'),
    ];

    expect(filterVocabularyItems(records, '').map((r) => r.word)).toEqual([
      'ephemeral',
      'idempotent',
    ]);
    expect(filterVocabularyItems(records, 'k8s').map((r) => r.word)).toEqual(['ephemeral']);
    expect(filterVocabularyItems(records, '幂等').map((r) => r.word)).toEqual(['idempotent']);
  });

  it('键盘上下导航循环边界与下标夹紧安全处理', () => {
    expect(moveActiveIndex(0, 1, 3)).toBe(1);
    expect(moveActiveIndex(2, 1, 3)).toBe(0);
    expect(moveActiveIndex(0, -1, 3)).toBe(2);
    expect(moveActiveIndex(0, 1, 0)).toBe(-1);

    expect(clampActiveIndex(5, 3)).toBe(2);
    expect(clampActiveIndex(-1, 3)).toBe(0);
    expect(clampActiveIndex(0, 0)).toBe(-1);
  });

  it('命令面板源码契约：.no-drag 覆盖、经 callIpc/subscribeIpc 通信、无主题切换与 IPA/TTS 残留', () => {
    const combinedUi = `${paletteSource}\n${historyScopeSource}\n${commandScopeSource}\n${vocabScopeSource}`;

    // 无边框浮层与遮罩、弹窗、输入框、开关必须挂 .no-drag
    expect(paletteSource).toContain('no-drag');
    expect(paletteSource).toContain('role="dialog"');
    expect(paletteSource).toContain('aria-modal="true"');
    expect(historyScopeSource).toContain('no-drag');
    expect(commandScopeSource).toContain('no-drag');
    expect(vocabScopeSource).toContain('no-drag');

    // Hook 必须走 callIpc / subscribeIpc，严禁裸 window.api
    expect(hookSource).toContain('callIpc');
    expect(hookSource).toContain('subscribeIpc');
    expect(hookSource).not.toContain('window.api');

    // 静态骨架屏禁 shimmer
    expect(combinedUi).not.toContain('animate-pulse');

    // 本期单浅色主题无暗色/主题切换，无 IPA/TTS/CSV 残留
    expect(combinedUi).not.toContain('data-theme');
    expect(combinedUi).not.toContain('phoneticUs');
    expect(combinedUi).not.toContain('phoneticUk');
    expect(combinedUi).not.toContain('exportCsv');
  });
});
