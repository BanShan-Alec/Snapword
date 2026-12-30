import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ErrorCode } from '@app/shared/constants/error-codes';
import { LOCAL_LLM_PROTOCOL, LOCAL_LLM_PROVIDER_ID } from '@app/shared/constants/model-presets';
import {
  DEFAULT_PERSONA_ID,
  DEFAULT_PERSONA_NAME,
  MAX_TRANSLATABLE_CHARS,
} from '@app/shared/constants/preferences';
import type { TranslationHistoryItem } from '@app/shared/schemas/history';
import type { PersonaDto } from '@app/shared/schemas/personas';
import type {
  SentenceTranslationResult,
  WordTranslationResult,
} from '@app/shared/schemas/translate';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { splitHighlightSegments } from '@/lib/highlight';
import { formatHistoryPreview } from '@/lib/history-preview';
import { isProviderCredentialReady } from '@/lib/model-capability';

vi.mock('@lingui/core/macro', () => {
  const t = (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce(
      (acc, chunk, index) => acc + chunk + (index < values.length ? String(values[index]) : ''),
      '',
    );
  return { t };
});

vi.mock('@lingui/react', () => ({
  useLingui: () => ({ i18n: { locale: 'zh-CN' } }),
}));

import { RecentTranslations } from '@/features/translation/components/RecentTranslations';
import { TranslationInput } from '@/features/translation/components/TranslationInput';
import { TranslationResult } from '@/features/translation/components/TranslationResult';
import {
  buildOrderedSenses,
  classifyTranslationError,
  estimateLongTextSegmentation,
  extractProtectedTokens,
  formatRelativeAge,
  formatWordResultCopyText,
  RECENT_HISTORY_LIMIT,
  resolveEffectiveMode,
  resolveWorkbenchPersona,
  shouldShowCapturedContext,
  tokenizeCodeProtectedText,
} from '@/features/translation/lib/translation-workbench';

const featureIndexSource = readFileSync(
  fileURLToPath(new URL('../../src/features/translation/index.tsx', import.meta.url)),
  'utf8',
);
const useTranslationSource = readFileSync(
  fileURLToPath(new URL('../../src/features/translation/hooks/useTranslation.ts', import.meta.url)),
  'utf8',
);
const inputSource = readFileSync(
  fileURLToPath(
    new URL(
      '../../src/features/translation/components/TranslationInput/index.tsx',
      import.meta.url,
    ),
  ),
  'utf8',
);
const resultSource = readFileSync(
  fileURLToPath(
    new URL(
      '../../src/features/translation/components/TranslationResult/index.tsx',
      import.meta.url,
    ),
  ),
  'utf8',
);

const mockPersonas: PersonaDto[] = [
  {
    id: DEFAULT_PERSONA_ID,
    name: DEFAULT_PERSONA_NAME,
    prompt: '精通计算机科学与主流软硬件开发的技术专家',
    isSystem: true,
    isDefault: true,
    sortOrder: 0,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    rev: 1,
    deletedAt: null,
    originDevice: 'dev',
  },
  {
    id: 'persona-academic',
    name: '学术论文',
    prompt: '专注计算机与机器学习学术文献的严谨译者',
    isSystem: false,
    isDefault: false,
    sortOrder: 1,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    rev: 1,
    deletedAt: null,
    originDevice: 'dev',
  },
  {
    id: 'persona-finance',
    name: '金融研报',
    prompt: '熟悉资本市场与宏观研究术语的专业译者',
    isSystem: false,
    isDefault: false,
    sortOrder: 2,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    rev: 1,
    deletedAt: null,
    originDevice: 'dev',
  },
];

const mockWordResult: WordTranslationResult = {
  word: 'idempotent',
  phonetic_us: 'ˌaɪdəmˈpoʊtənt',
  phonetic_uk: 'ˌaɪdəmˈpəʊtənt',
  context_sense: '幂等的（多次执行结果与一次相同）',
  context_snippet: 'HTTP PUT requests must remain idempotent across retries.',
  senses: [
    { pos: 'adj.', def: '（数学）幂等的', example: 'An idempotent matrix satisfies A^2 = A.' },
    {
      pos: '[计]',
      def: '幂等的；重复调用不改变系统状态的',
      example: 'Make webhook handlers idempotent.',
    },
  ],
  matched_index: 1,
  source: 'local_dict',
};

const mockSentenceResult: SentenceTranslationResult = {
  text: '在 `useEffect` 中调用 `callIpc` 读取 `packages/main/src/index.ts` 并传参 --strict（版本 v1.4.0，参考 https://example.com/docs ）。',
};

function createHistoryItem(overrides: Partial<TranslationHistoryItem>): TranslationHistoryItem {
  return {
    id: 'hist-1',
    timestamp: Date.now() - 120_000,
    source: 'home',
    mode: 'word',
    text: 'idempotent',
    personaId: DEFAULT_PERSONA_ID,
    personaName: DEFAULT_PERSONA_NAME,
    result: { mode: 'word', data: mockWordResult },
    ...overrides,
  };
}

describe('主窗口翻译工作台纯逻辑契约（Issue #53）', () => {
  it('自动模式准确区分单词与句子，显式模式优先生效', () => {
    expect(resolveEffectiveMode('auto', 'idempotent')).toBe('word');
    expect(resolveEffectiveMode('auto', 'two-phase')).toBe('word');
    expect(resolveEffectiveMode('auto', 'Use strict mode.')).toBe('sentence');
    expect(resolveEffectiveMode('sentence', 'idempotent')).toBe('sentence');
    expect(resolveEffectiveMode('word', 'Use strict mode.')).toBe('word');
  });

  it('工作台局部角色解析：默认跟随全局默认，局部覆盖不改动全局默认，缺失角色安全回落', () => {
    const initial = resolveWorkbenchPersona(mockPersonas, null);
    expect(initial.active.id).toBe(DEFAULT_PERSONA_ID);
    expect(initial.globalDefault.id).toBe(DEFAULT_PERSONA_ID);
    expect(initial.isLocalOverride).toBe(false);

    const overridden = resolveWorkbenchPersona(mockPersonas, 'persona-academic');
    expect(overridden.active.id).toBe('persona-academic');
    expect(overridden.active.name).toBe('学术论文');
    expect(overridden.globalDefault.id).toBe(DEFAULT_PERSONA_ID);
    expect(overridden.isLocalOverride).toBe(true);

    const missingFallback = resolveWorkbenchPersona(mockPersonas, 'deleted-persona');
    expect(missingFallback.active.id).toBe(DEFAULT_PERSONA_ID);
    expect(missingFallback.isLocalOverride).toBe(false);

    const emptyFallback = resolveWorkbenchPersona([], null);
    expect(emptyFallback.active.id).toBe(DEFAULT_PERSONA_ID);
    expect(emptyFallback.active.name).toBe(DEFAULT_PERSONA_NAME);
  });

  it('长文分段预估：正确计算字符数、段数、估算 token 与 20,000 字上限', () => {
    const shortEstimate = estimateLongTextSegmentation('Hello world');
    expect(shortEstimate.isLongText).toBe(false);
    expect(shortEstimate.exceedsMaxLength).toBe(false);
    expect(shortEstimate.chunkCount).toBe(1);

    const longText = 'a'.repeat(6240);
    const longEstimate = estimateLongTextSegmentation(longText);
    expect(longEstimate.charCount).toBe(6240);
    expect(longEstimate.isLongText).toBe(true);
    expect(longEstimate.exceedsMaxLength).toBe(false);
    expect(longEstimate.chunkCount).toBe(4);
    expect(longEstimate.estimatedTokens).toBe(1560);

    const overLimit = estimateLongTextSegmentation('x'.repeat(MAX_TRANSLATABLE_CHARS + 1));
    expect(overLimit.exceedsMaxLength).toBe(true);
  });

  it('等宽代码占位符保护分词：准确识别反引号代码、路径、参数、版本号、URL 与驼峰/蛇形标识符', () => {
    const segments = tokenizeCodeProtectedText(mockSentenceResult.text);
    const codeTokens = segments.filter((seg) => seg.kind === 'code').map((seg) => seg.value);

    expect(codeTokens).toContain('useEffect');
    expect(codeTokens).toContain('callIpc');
    expect(codeTokens).toContain('packages/main/src/index.ts');
    expect(codeTokens).toContain('--strict');
    expect(codeTokens).toContain('v1.4.0');
    expect(codeTokens).toContain('https://example.com/docs');

    const snakeTokens = tokenizeCodeProtectedText('读取 translation_history 表并检查 API_KEY');
    expect(snakeTokens.filter((s) => s.kind === 'code').map((s) => s.value)).toEqual([
      'translation_history',
      'API_KEY',
    ]);
  });

  it('只读捕获原句仅在划词来源（card）且原句非空时展示，原句内高亮命中单词', () => {
    expect(shouldShowCapturedContext('card', 'Make requests idempotent.')).toBe(true);
    expect(shouldShowCapturedContext('card', '   ')).toBe(false);
    expect(shouldShowCapturedContext('home', 'Make requests idempotent.')).toBe(false);
    expect(shouldShowCapturedContext(null, 'Make requests idempotent.')).toBe(false);

    const highlighted = splitHighlightSegments(
      'HTTP PUT requests must remain Idempotent across retries.',
      'idempotent',
    );
    expect(highlighted.some((seg) => seg.highlighted && seg.text === 'Idempotent')).toBe(true);
  });

  it('编号义项排序将语境命中义项置顶并保持清晰 1..N 编号', () => {
    const ordered = buildOrderedSenses(mockWordResult);
    expect(ordered).toHaveLength(2);
    expect(ordered[0]?.originalIndex).toBe(1);
    expect(ordered[0]?.displayNumber).toBe(1);
    expect(ordered[0]?.isMatched).toBe(true);
    expect(ordered[1]?.originalIndex).toBe(0);
    expect(ordered[1]?.displayNumber).toBe(2);
    expect(ordered[1]?.isMatched).toBe(false);
  });

  it('三段式错误分类准确映射翻译管线错误码与常见报错文案', () => {
    expect(classifyTranslationError('还没有配置翻译接口').kind).toBe('unconfigured');
    expect(classifyTranslationError('认证失败', ErrorCode.TRANSLATION_AUTH_FAILED).kind).toBe(
      'auth',
    );
    expect(classifyTranslationError('限流', ErrorCode.TRANSLATION_RATE_LIMITED).kind).toBe(
      'rate_limited',
    );
    expect(classifyTranslationError('超时', ErrorCode.TRANSLATION_TIMEOUT).kind).toBe('timeout');
    expect(classifyTranslationError('网络不可达', ErrorCode.TRANSLATION_NETWORK_ERROR).kind).toBe(
      'network',
    );
    expect(
      classifyTranslationError('分隔符冲突', ErrorCode.TRANSLATION_DELIMITER_CONFLICT).canRetry,
    ).toBe(false);
  });

  it('侧栏速览摘要与相对时间计算正确', () => {
    const wordItem = createHistoryItem({});
    expect(formatHistoryPreview(wordItem)).toBe('幂等的（多次执行结果与一次相同）');

    const sentenceItem = createHistoryItem({
      mode: 'sentence',
      result: { mode: 'sentence', data: { text: '这是译文摘要' } },
    });
    expect(formatHistoryPreview(sentenceItem)).toBe('这是译文摘要');

    // 无语境义的词条回落到首条词典义，并保留「词性 + 释义」（命令面板与侧栏共用同一摘录）
    const bareSenseItem = createHistoryItem({
      result: {
        mode: 'word',
        data: {
          ...mockWordResult,
          context_sense: '',
          senses: [{ pos: 'adj.', def: '幂等的' }],
        } as typeof mockWordResult,
      },
    });
    expect(formatHistoryPreview(bareSenseItem)).toBe('adj. 幂等的');

    const now = 1_700_000_000_000;
    expect(formatRelativeAge(now - 10_000, now)).toEqual({ unit: 'just_now', count: 0 });
    expect(formatRelativeAge(now - 5 * 60_000, now)).toEqual({ unit: 'minutes', count: 5 });
    expect(formatRelativeAge(now - 3 * 3_600_000, now)).toEqual({ unit: 'hours', count: 3 });
    expect(formatRelativeAge(now - 2 * 86_400_000, now)).toEqual({ unit: 'days', count: 2 });
    expect(RECENT_HISTORY_LIMIT).toBe(8);
  });
});

describe('主窗口翻译工作台组件渲染与规范门禁（Issue #53）', () => {
  it('TranslationInput：支持模式切换、局部角色 chip、字数统计、长文预估与唯一主按钮，无上下文输入框', () => {
    const longText = 'Example technical paragraph. '.repeat(80);
    const estimate = estimateLongTextSegmentation(longText);

    const html = renderToStaticMarkup(
      createElement(TranslationInput, {
        text: longText,
        onTextChange: vi.fn(),
        mode: 'sentence',
        onModeChange: vi.fn(),
        effectiveMode: 'sentence',
        longTextEstimate: estimate,
        personas: mockPersonas,
        activePersona: mockPersonas[1]!,
        isLocalPersonaOverride: true,
        onSelectPersona: vi.fn(),
        isLoading: false,
        hasResultOrError: false,
        onTranslate: vi.fn(),
        onAbort: vi.fn(),
        onClear: vi.fn(),
      }),
    );

    expect(html).toContain('data-testid="workbench-persona-chip"');
    expect(html).toContain('data-local-override="true"');
    expect(html).toContain('学术论文');
    expect(html).toContain('本次');
    expect(html).toContain('data-testid="translation-char-count"');
    expect(html).toContain('data-testid="long-text-estimate-banner"');
    expect(html).toContain('预计分 2 段处理');
    expect(html).toContain('kbd kbd-weak');
    expect(html).toContain('立即翻译，自动保护代码标识符');
    expect(html).toContain('data-testid="translation-submit-btn"');

    // 严禁可编辑语境输入框
    expect(html).not.toContain('可选上下文语境');
    expect(inputSource).not.toContain('Collapse');

    // 无边框浮层必须挂 .no-drag；且局部角色切换绝不修改全局默认
    expect(inputSource).toContain('rootClassName="no-drag');
    expect(inputSource).toContain("root: 'no-drag', item: 'no-drag'");
    expect(useTranslationSource).not.toContain('IPC_CHANNELS.PERSONAS_SET_DEFAULT');
    expect(useTranslationSource).not.toContain('window.api');
  });

  it('useTranslation 的「已配置」判定复用全局免鉴权口径（覆盖内置端侧引擎与本机回环端点）', () => {
    // 内置端侧引擎（local-llama）与本机回环端点（如 Ollama）均无 Key 即可调用；
    // 统一经 isProviderCredentialReady 判定，避免误报「尚未配置翻译接口」。
    expect(useTranslationSource).toContain('isProviderCredentialReady');
    expect(useTranslationSource).not.toMatch(/primaryProvider\?\.apiKeyStatus\.configured/);
    expect(
      isProviderCredentialReady({
        id: LOCAL_LLM_PROVIDER_ID,
        name: 'Snapword 本地引擎',
        protocol: LOCAL_LLM_PROTOCOL,
        baseUrl: '',
        models: ['qwen3.5-2b'],
        apiKeyStatus: { configured: false, source: 'none', maskedPreview: '' },
      }),
    ).toBe(true);
    expect(
      isProviderCredentialReady({
        id: 'ollama',
        name: 'Ollama',
        protocol: 'openai-compatible',
        baseUrl: 'http://127.0.0.1:11434/v1',
        models: ['qwen2.5:7b'],
        apiKeyStatus: { configured: false, source: 'none', maskedPreview: '' },
      }),
    ).toBe(true);
  });

  it('TranslationResult 单词态：3px 栗棕左刻线中性语境块、仅划词来源展示只读原句、无音标/朗读/浮卡预览', () => {
    const fromCardHtml = renderToStaticMarkup(
      createElement(TranslationResult, {
        sourceText: 'idempotent',
        capturedContext: 'HTTP PUT requests must remain idempotent across retries.',
        resultSource: 'card',
        resultPersonaName: '学术论文',
        apiKeyConfigured: true,
        isLoading: false,
        isStopped: false,
        streamingText: '',
        wordResult: mockWordResult,
        sentenceResult: null,
        longTextEstimate: estimateLongTextSegmentation('idempotent'),
        lookupPhase: 'decided',
        error: null,
        isFavorite: false,
        onToggleFavorite: vi.fn(async () => true),
        onRetry: vi.fn(),
        onOpenSettings: vi.fn(),
      }),
    );

    expect(fromCardHtml).toContain('data-testid="translation-word-result"');
    expect(fromCardHtml).toContain('text-2xl font-bold');
    expect(fromCardHtml).toContain('border-l-[3px] border-l-primary bg-background-sunken');
    expect(fromCardHtml).toContain('本句含义');
    expect(fromCardHtml).toContain('学术论文');
    expect(fromCardHtml).toContain('data-testid="captured-context-quote"');
    expect(fromCardHtml).toContain('<mark');
    expect(fromCardHtml).toContain('语境命中');
    expect(fromCardHtml).toContain('data-sense-index="0"');
    expect(fromCardHtml).toContain('data-sense-index="1"');

    // Backlog 裁减项严禁出现：音标（IPA）、朗读（TTS）、「在悬浮卡片预览」
    expect(fromCardHtml).not.toContain(mockWordResult.phonetic_us);
    expect(fromCardHtml).not.toContain(mockWordResult.phonetic_uk!);
    expect(fromCardHtml).not.toContain('朗读');
    expect(fromCardHtml).not.toContain('在悬浮卡片预览');
    expect(resultSource).not.toContain('SoundOutlined');
    expect(resultSource).not.toContain('speechSynthesis');
    expect(resultSource).not.toContain('animate-pulse');

    // 手动输入来源（home）绝不展示划词捕获原句
    const fromHomeHtml = renderToStaticMarkup(
      createElement(TranslationResult, {
        sourceText: 'idempotent',
        capturedContext: '',
        resultSource: 'home',
        resultPersonaName: DEFAULT_PERSONA_NAME,
        apiKeyConfigured: true,
        isLoading: false,
        isStopped: false,
        streamingText: '',
        wordResult: mockWordResult,
        sentenceResult: null,
        longTextEstimate: estimateLongTextSegmentation('idempotent'),
        lookupPhase: 'decided',
        error: null,
        isFavorite: true,
        onToggleFavorite: vi.fn(async () => true),
        onRetry: vi.fn(),
        onOpenSettings: vi.fn(),
      }),
    );
    expect(fromHomeHtml).not.toContain('data-testid="captured-context-quote"');
    // 收藏态以图标钮的 data-saved / aria-pressed 表达，不再回写正文文案
    expect(fromHomeHtml).toContain('data-saved="true"');
    expect(fromHomeHtml).toContain('aria-pressed="true"');
  });

  it('TranslationResult 句子态与三段式异常态：呈现 .code-token 代码保护胶囊与三段式排错 + 复制原文兜底', () => {
    const sentenceHtml = renderToStaticMarkup(
      createElement(TranslationResult, {
        sourceText: 'Call useEffect with --strict',
        capturedContext: '',
        resultSource: 'home',
        resultPersonaName: DEFAULT_PERSONA_NAME,
        apiKeyConfigured: true,
        isLoading: false,
        isStopped: false,
        streamingText: mockSentenceResult.text,
        wordResult: null,
        sentenceResult: mockSentenceResult,
        longTextEstimate: estimateLongTextSegmentation('Call useEffect with --strict'),
        lookupPhase: 'idle',
        error: null,
        isFavorite: false,
        onToggleFavorite: vi.fn(async () => false),
        onRetry: vi.fn(),
        onOpenSettings: vi.fn(),
      }),
    );

    expect(sentenceHtml).toContain('data-testid="translation-sentence-result"');
    expect(sentenceHtml).toContain('class="code-token');
    expect(sentenceHtml).toContain('useEffect');
    expect(sentenceHtml).toContain('--strict');
    expect(sentenceHtml).toContain('data-testid="sentence-protected-strip"');
    expect(sentenceHtml).toContain('已保护 6 处代码');
    expect(sentenceHtml).not.toContain('朗读');

    const errorHtml = renderToStaticMarkup(
      createElement(TranslationResult, {
        sourceText: 'Original text to preserve',
        capturedContext: '',
        resultSource: 'home',
        resultPersonaName: DEFAULT_PERSONA_NAME,
        apiKeyConfigured: true,
        isLoading: false,
        isStopped: false,
        streamingText: '',
        wordResult: null,
        sentenceResult: null,
        longTextEstimate: estimateLongTextSegmentation('Original text to preserve'),
        lookupPhase: 'idle',
        error: '无法连接接口 · 检查网络或 Base URL',
        errorCode: ErrorCode.TRANSLATION_NETWORK_ERROR,
        isFavorite: false,
        onToggleFavorite: vi.fn(async () => false),
        onRetry: vi.fn(),
        onOpenSettings: vi.fn(),
      }),
    );

    expect(errorHtml).toContain('data-testid="translation-error-panel"');
    expect(errorHtml).toContain('无法连接翻译接口');
    expect(errorHtml).toContain('网络连接异常');
    expect(errorHtml).toContain('data-testid="error-retry-btn"');
    expect(errorHtml).toContain('data-testid="error-settings-btn"');
    expect(errorHtml).toContain('data-testid="error-copy-source-btn"');
    expect(errorHtml).toContain('复制原文');
    expect(errorHtml).not.toContain('系统繁忙');
  });

  it('RecentTranslations 左侧语境侧栏速览：呈现精简历史、无冗余搜索框与筛选条，并经 SidebarSlot 注入', () => {
    const items: TranslationHistoryItem[] = [
      createHistoryItem({ id: 'h1', text: 'idempotent', source: 'card' }),
      createHistoryItem({
        id: 'h2',
        text: 'backpressure',
        source: 'home',
        mode: 'sentence',
        result: { mode: 'sentence', data: { text: '背压控制机制' } },
      }),
    ];

    const html = renderToStaticMarkup(
      createElement(RecentTranslations, {
        items,
        activeId: 'h1',
        onSelect: vi.fn(),
        onOpenHistoryPalette: vi.fn(),
      }),
    );

    expect(html).toContain('data-testid="translation-sidebar-recent"');
    expect(html).toContain('最近翻译');
    expect(html).toContain('idempotent');
    expect(html).toContain('backpressure');
    expect(html).toContain('划词');
    expect(html).toContain('data-active="true"');
    // 决策 ⑥：脚注只留紧凑容量，检索入口在标题行右端（不再重复 sidebar-open-history）
    expect(html).toContain('data-testid="recent-translations-capacity"');
    expect(html).not.toContain('data-testid="sidebar-open-history"');
    // 顶右检索入口（Issue #76 故事 12）：标题行右端的 Search 图标按钮，中文 aria-label + 键位提示
    expect(html).toContain('data-testid="recent-translations-search"');
    expect(html).toContain('aria-label="检索历史与命令"');
    expect(html).toContain('title="检索历史与命令（Ctrl+P）"');
    // 严禁在侧栏速览放置冗余搜索框与筛选条
    expect(html).not.toContain('<input');
    expect(html).not.toContain('ant-select');

    // Feature 入口必须经 SidebarSlot 注入侧栏且无 default 导出
    expect(featureIndexSource).toContain('<SidebarSlot>');
    expect(featureIndexSource).not.toContain('export default');
  });
});

describe('单词释义复制文本（Issue #78 / spec #74 §4）', () => {
  it('复制完整释义：首行严格为词头，随后语境义、词性与释义、缩进例句、捕获原句', () => {
    const expected = [
      'idempotent',
      '语境义：幂等的（多次执行结果与一次相同）',
      'adj. （数学）幂等的',
      '  An idempotent matrix satisfies A^2 = A.',
      '[计] 幂等的；重复调用不改变系统状态的',
      '  Make webhook handlers idempotent.',
      '「HTTP PUT requests must remain idempotent across retries.」',
    ].join('\n');

    expect(formatWordResultCopyText(mockWordResult)).toBe(expected);
  });

  it('缺少语境义 / 例句 / 原句时不产生空行、null 字面量与尾随换行', () => {
    const bare: WordTranslationResult = {
      word: 'boundary',
      context_sense: null,
      context_snippet: '   ',
      senses: [{ pos: 'n.', def: '边界' }],
      matched_index: null,
      source: 'llm',
    };

    const text = formatWordResultCopyText(bare);
    expect(text).toBe('boundary\nn. 边界');
    expect(text).not.toContain('语境义');
    expect(text).not.toContain('null');
    expect(text.endsWith('\n')).toBe(false);
  });
});

describe('译文占位符保护标识符清单（Issue #78 / spec #74 §4）', () => {
  it('按首次出现顺序列出受保护的代码标识符，并去重重复项', () => {
    expect(extractProtectedTokens(mockSentenceResult.text)).toEqual([
      'useEffect',
      'callIpc',
      'packages/main/src/index.ts',
      '--strict',
      'v1.4.0',
      'https://example.com/docs',
    ]);

    expect(extractProtectedTokens('`useEffect` 与 useEffect 都指向同一个 API_KEY')).toEqual([
      'useEffect',
      'API_KEY',
    ]);
  });

  it('纯自然语言译文不产生标识符清单', () => {
    expect(extractProtectedTokens('这是一段没有任何技术标识符的中文译文。')).toEqual([]);
    expect(extractProtectedTokens('')).toEqual([]);
  });
});

describe('翻译工作台纸面重构（Issue #78 / spec #74 §4）', () => {
  it('输入区自成一张纯白纸卡：无 AppCard 套娃、无框文本域、全圆角模式胶囊、顶部分隔线动作条', () => {
    // 外壳套娃消除：feature 入口不再渲或引用 AppCard（注释文字不计），阅读列收敛到 720px
    expect(featureIndexSource).not.toContain('<AppCard');
    expect(featureIndexSource).not.toContain('ui/AppCard');
    expect(featureIndexSource).toContain('max-w-[720px]');
    expect(featureIndexSource).toContain('gap-6');

    expect(inputSource).toContain('bg-paper');
    // 决策 ③：聚焦改「发丝线加深 + 3px 7% 暖晕」的软环，不再铺 2px 近黑环
    expect(inputSource).toContain('focus-ring-soft');
    expect(inputSource).not.toContain('focus-within:ring-focus-ring');
    expect(inputSource).toContain('variant="borderless"');
    // 模式切换走全圆角胶囊轨道，不再用 antd Segmented 的方圆角轨道
    expect(inputSource).not.toContain('Segmented');
    expect(inputSource).toContain('rounded-full');

    const html = renderToStaticMarkup(
      createElement(TranslationInput, {
        text: 'idempotent',
        onTextChange: vi.fn(),
        mode: 'word',
        onModeChange: vi.fn(),
        effectiveMode: 'word',
        longTextEstimate: estimateLongTextSegmentation('idempotent'),
        personas: mockPersonas,
        activePersona: mockPersonas[0]!,
        isLocalPersonaOverride: false,
        onSelectPersona: vi.fn(),
        isLoading: false,
        hasResultOrError: false,
        onTranslate: vi.fn(),
        onAbort: vi.fn(),
        onClear: vi.fn(),
      }),
    );

    expect(html).toContain('data-testid="translation-input-card"');
    expect(html).toContain('bg-paper');
    expect(html).toContain('data-testid="translation-mode-word"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('data-testid="translation-mode-sentence"');
    expect(html).toContain('aria-pressed="false"');
    // 动作条：左侧键帽提示 + 语言方向，右侧清空 + 唯一主按钮
    expect(html).toContain('立即翻译，自动保护代码标识符');
    expect(html).toContain('英文 → 简体中文');
    expect(html).toContain('data-testid="translation-clear-btn"');
    expect(html).toContain('data-testid="translation-submit-btn"');
  });

  it('翻译中的停止钮改为中性次级，不再是危险色实心钮', () => {
    const html = renderToStaticMarkup(
      createElement(TranslationInput, {
        text: 'example sentence',
        onTextChange: vi.fn(),
        mode: 'sentence',
        onModeChange: vi.fn(),
        effectiveMode: 'sentence',
        longTextEstimate: estimateLongTextSegmentation('example sentence'),
        personas: mockPersonas,
        activePersona: mockPersonas[0]!,
        isLocalPersonaOverride: false,
        onSelectPersona: vi.fn(),
        isLoading: true,
        hasResultOrError: false,
        onTranslate: vi.fn(),
        onAbort: vi.fn(),
        onClear: vi.fn(),
      }),
    );

    expect(html).toContain('data-testid="translation-abort-btn"');
    expect(inputSource).not.toMatch(/danger[\s\S]{0,80}translation-abort-btn/);
    expect(inputSource).not.toContain('key="abort-btn"\n              danger');
  });

  it('单词模式：词头独占一行、阶段 2 琥珀黄分析胶囊、纯图标收藏方钮、复制完整释义、角色名不重复', () => {
    const html = renderToStaticMarkup(
      createElement(TranslationResult, {
        sourceText: 'idempotent',
        capturedContext: 'HTTP PUT requests must remain idempotent across retries.',
        resultSource: 'card',
        resultPersonaName: '学术论文',
        apiKeyConfigured: true,
        isLoading: false,
        isStopped: false,
        streamingText: '',
        wordResult: mockWordResult,
        sentenceResult: null,
        longTextEstimate: estimateLongTextSegmentation('idempotent'),
        lookupPhase: 'local_ready',
        error: null,
        isFavorite: false,
        onToggleFavorite: vi.fn(async () => true),
        onRetry: vi.fn(),
        onOpenSettings: vi.fn(),
      }),
    );

    // 阶段 2 结合语境分析以琥珀黄（warning）胶囊呈现
    expect(html).toContain('data-testid="word-analysis-pill"');
    expect(html).toContain('bg-warning-soft');

    // 收藏为纯图标方钮：无可见文字、有可访问名、未收藏时不带琥珀黄底
    expect(html).toContain('data-testid="word-favorite-btn"');
    expect(html).toContain('data-saved="false"');
    expect(html).toContain('aria-label="收藏到生词本"');
    expect(html).not.toContain('已收藏');

    // 复制语义改为「复制完整释义」，实参由纯函数组装
    expect(html).toContain('复制释义');
    expect(resultSource).toContain('formatWordResultCopyText(wordResult)');
    expect(resultSource).not.toContain("handleCopy(wordResult.word, 'word')");

    // 角色名不重复：词头不再挂角色徽标，仅语境块展示一枚
    expect(html.split('学术论文')).toHaveLength(2);
    expect(html).not.toContain('data-testid="result-persona-badge"');

    // 义项为纯白卡 + 浅底词性标签，无序号、命中胶囊不带圆点
    expect(html).toContain('bg-paper');
    expect(html).not.toContain('size-1.5 rounded-full');
    expect(resultSource).not.toContain('<Divider');
    // 例句 2px 左竖线
    expect(html).toContain('border-l-2 border-split');
  });

  it('已收藏态：纯图标方钮转为琥珀黄浅底，仍由 onToggleFavorite 返回值决定 toast', () => {
    const html = renderToStaticMarkup(
      createElement(TranslationResult, {
        sourceText: 'idempotent',
        capturedContext: '',
        resultSource: 'home',
        resultPersonaName: DEFAULT_PERSONA_NAME,
        apiKeyConfigured: true,
        isLoading: false,
        isStopped: false,
        streamingText: '',
        wordResult: mockWordResult,
        sentenceResult: null,
        longTextEstimate: estimateLongTextSegmentation('idempotent'),
        lookupPhase: 'decided',
        error: null,
        isFavorite: true,
        onToggleFavorite: vi.fn(async () => true),
        onRetry: vi.fn(),
        onOpenSettings: vi.fn(),
      }),
    );

    expect(html).toContain('data-saved="true"');
    expect(html).toContain('border-warning-border');
    expect(html).toContain('bg-warning-soft');
    expect(html).toContain('aria-label="已在生词本"');
    // 收藏 toast 仍由组件依 onToggleFavorite 返回值触发，不下沉到 hook
    expect(resultSource).toContain('const ok = await onToggleFavorite()');
    expect(resultSource).toContain('message.success');
  });

  it('句子模式：译文纯白纸卡，底部分隔线列出本次占位符保护标识符清单', () => {
    const html = renderToStaticMarkup(
      createElement(TranslationResult, {
        sourceText: 'Call useEffect with --strict',
        capturedContext: '',
        resultSource: 'home',
        resultPersonaName: DEFAULT_PERSONA_NAME,
        apiKeyConfigured: true,
        isLoading: false,
        isStopped: false,
        streamingText: mockSentenceResult.text,
        wordResult: null,
        sentenceResult: mockSentenceResult,
        longTextEstimate: estimateLongTextSegmentation(mockSentenceResult.text),
        lookupPhase: 'idle',
        error: null,
        isFavorite: false,
        onToggleFavorite: vi.fn(async () => false),
        onRetry: vi.fn(),
        onOpenSettings: vi.fn(),
      }),
    );

    expect(html).toContain('data-testid="sentence-translation-body"');
    expect(html).toContain('bg-paper');
    expect(html).toContain('data-testid="sentence-protected-strip"');
    expect(html).toContain('border-t border-split');

    const strip = html.slice(html.indexOf('data-testid="sentence-protected-strip"'));
    for (const token of ['useEffect', 'callIpc', '--strict', 'v1.4.0']) {
      expect(strip).toContain(token);
    }
  });

  it('无代码标识符的译文不渲染占位符保护清单', () => {
    const plainSentence: SentenceTranslationResult = { text: '这是一段纯中文译文。' };
    const html = renderToStaticMarkup(
      createElement(TranslationResult, {
        sourceText: 'plain',
        capturedContext: '',
        resultSource: 'home',
        resultPersonaName: DEFAULT_PERSONA_NAME,
        apiKeyConfigured: true,
        isLoading: false,
        isStopped: false,
        streamingText: plainSentence.text,
        wordResult: null,
        sentenceResult: plainSentence,
        longTextEstimate: estimateLongTextSegmentation('plain'),
        lookupPhase: 'idle',
        error: null,
        isFavorite: false,
        onToggleFavorite: vi.fn(async () => false),
        onRetry: vi.fn(),
        onOpenSettings: vi.fn(),
      }),
    );

    expect(html).not.toContain('data-testid="sentence-protected-strip"');
  });
});
