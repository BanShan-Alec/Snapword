import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CARD_WINDOW_HEIGHT, CARD_WINDOW_WIDTH } from '@app/shared/constants/window-geometry';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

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

const capturedButtons = vi.hoisted(
  () =>
    [] as Array<{
      children?: unknown;
      ariaLabel?: string;
      onClick?: () => void;
    }>,
);

const hookState = vi.hoisted(() => ({
  value: {
    action: 'translate' as 'idle' | 'notice' | 'translate',
    notice: null as string | null,
    text: 'ephemeral',
    context: 'Ephemeral state disappears after reload.',
    mode: 'word' as 'word' | 'sentence',
    lookupPhase: 'decided' as 'idle' | 'local_ready' | 'decided' | 'fallback',
    isLoading: false,
    isSlow: false,
    streamingText: '',
    wordResult: {
      word: 'ephemeral',
      phonetic_us: 'ɪˈfɛmərəl',
      phonetic_uk: 'ɪˈfɛmərəl',
      context_sense: '短暂的；瞬息的',
      context_snippet: 'Ephemeral state disappears after reload.',
      senses: [
        {
          pos: 'adj.',
          def: '短暂的，转瞬即逝的',
          example: 'Fame in the tech world is ephemeral.',
        },
      ],
    } as {
      word: string;
      phonetic_us?: string;
      phonetic_uk?: string;
      context_sense: string;
      context_snippet?: string;
      senses: Array<{ pos: string; def: string; example?: string }>;
    } | null,
    sentenceResult: null as { text: string } | null,
    error: null as string | null,
    isStopped: false,
    isPinned: false,
    isFavorite: false,
    autoPinNotice: false,
    personas: [
      {
        id: 'sys-default',
        name: '通用技术',
        prompt: '精通计算机科学与主流软硬件开发的技术专家',
        isSystem: true,
        isDefault: true,
        sortOrder: 0,
        createdAt: '',
        updatedAt: '',
        rev: 0,
        deletedAt: null,
        originDevice: 'local',
      },
      {
        id: 'academic',
        name: '学术论文',
        prompt: '学术文献精读译者',
        isSystem: false,
        isDefault: false,
        sortOrder: 1,
        createdAt: '',
        updatedAt: '',
        rev: 0,
        deletedAt: null,
        originDevice: 'local',
      },
    ],
    activePersonaId: 'sys-default',
    activePersonaName: '通用技术',
    triggerTranslate: vi.fn(),
    stopTranslation: vi.fn(),
    retry: vi.fn(),
    togglePin: vi.fn(),
    dismissAutoPinNotice: vi.fn(),
    hideCard: vi.fn(),
    openInHome: vi.fn(),
    copyText: vi.fn(),
    toggleFavorite: vi.fn(),
    saveFavorite: vi.fn(),
  },
}));

vi.mock('@/features/card/hooks/useCardTranslation', () => ({
  useCardTranslation: () => hookState.value,
}));

vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('antd')>();
  const OriginalButton = actual.Button;
  const SpyButton = (props: Record<string, unknown>) => {
    capturedButtons.push({
      children: props.children,
      ariaLabel: props['aria-label'] as string | undefined,
      onClick: props.onClick as (() => void) | undefined,
    });
    return createElement(OriginalButton, props);
  };
  return {
    ...actual,
    Button: SpyButton,
  };
});

import { CardFeature } from '@/features/card';
import { CardHeader } from '@/features/card/components/CardHeader';
import { splitInlineCodeTokens } from '@/features/card/components/CardSentenceResult';

const cardEntryHtml = readFileSync(
  fileURLToPath(new URL('../../src/entries/card/index.html', import.meta.url)),
  'utf8',
);

const cardFeatureSource = readFileSync(
  fileURLToPath(new URL('../../src/features/card/index.tsx', import.meta.url)),
  'utf8',
);

describe('Card Fixed Viewport UI Seam (440x320 / ADR-0010)', () => {
  beforeEach(() => {
    capturedButtons.length = 0;
    hookState.value.action = 'translate';
    hookState.value.mode = 'word';
    hookState.value.text = 'ephemeral';
    hookState.value.isLoading = false;
    hookState.value.streamingText = '';
    hookState.value.sentenceResult = null;
    hookState.value.error = null;
    hookState.value.activePersonaId = 'sys-default';
    hookState.value.activePersonaName = '通用技术';
    hookState.value.wordResult = {
      word: 'ephemeral',
      phonetic_us: 'ɪˈfɛmərəl',
      phonetic_uk: 'ɪˈfɛmərəl',
      context_sense: '短暂的；瞬息的',
      context_snippet: 'Ephemeral state disappears after reload.',
      senses: [
        {
          pos: 'adj.',
          def: '短暂的，转瞬即逝的',
          example: 'Fame in the tech world is ephemeral.',
        },
      ],
    };
    hookState.value.openInHome.mockReset();
  });

  it('共享几何契约升级为 440×320，根容器铺满原生窗口视口且无旧尺寸与自绘阴影残留', () => {
    expect(CARD_WINDOW_WIDTH).toBe(440);
    expect(CARD_WINDOW_HEIGHT).toBe(320);

    const html = renderToStaticMarkup(createElement(CardFeature));

    expect(html).toContain('w-screen');
    expect(html).toContain('h-screen');
    expect(html).toContain('bg-canvas');
    expect(html).toContain('h-9.5');
    expect(html).toContain('h-10');
    expect(html).toContain('no-drag');
    expect(html).not.toContain('h-[32px]');
    expect(html).not.toContain('h-[34px]');
    expect(html).not.toContain('w-[452px]');
    expect(html).not.toContain('w-[420px]');
    expect(html).not.toContain('floating-card-shadow');
    expect(html).not.toContain('p-4 bg-transparent');
    // 无边框窗口本体也需要 1px 外框描边（Issue #84：外壳纸感对齐）
    expect(html).toContain('border border-border');
    expect(cardEntryHtml).not.toContain('bg-transparent');
    expect(cardFeatureSource).not.toContain('ResizeObserver(() =>');
    expect(cardFeatureSource).not.toContain('card.resize');
    // 刻意不响应 ESC 关闭整卡
    expect(cardFeatureSource).not.toContain('Escape');
  });

  it('短单词模式下呈现纸感排布、只读角色徽标、语境义与编号义项，且移除音标、朗读与底栏重复展开入口', () => {
    const html = renderToStaticMarkup(createElement(CardFeature));

    expect(html).toContain('ephemeral');
    expect(html).toContain('data-testid="card-persona-badge"');
    expect(html).toContain('通用技术');
    expect(html).toContain('本句含义');
    expect(html).toContain('border-l-primary');
    expect(html).toContain('短暂的；瞬息的');
    expect(html).toContain('短暂的，转瞬即逝的');
    expect(html).toContain('重译');
    // v1.0 Backlog 裁减项：不展示音标、朗读及底栏重复展开按钮
    expect(html).not.toContain('ɪˈfɛmərəl');
    expect(html).not.toContain('美式发音');
    expect(html).not.toContain('英式发音');
    expect(html).not.toContain('在主窗口展开');
  });

  it('未获取到选中文本提示态下支持在固定视口内垂直居中', () => {
    hookState.value.action = 'notice';
    hookState.value.notice = '未获取到选中文本';
    hookState.value.text = '';
    hookState.value.wordResult = null;

    const html = renderToStaticMarkup(createElement(CardFeature));

    expect(html).toContain('未获取到选中文本');
    expect(html).toContain('min-h-full');
    expect(html).toContain('flex-1');
    expect(html).toContain('justify-center');
  });

  it('长句/流式翻译模式下挂载滚动容器、底部淡出遮罩与代码胶囊，移除朗读控件与底栏重复展开入口', () => {
    hookState.value.mode = 'sentence';
    hookState.value.wordResult = null;
    hookState.value.text = 'Use `useEffect` to sync external state in long paragraph test.';
    hookState.value.streamingText = '使用 `useEffect` 同步外部状态。\n'.repeat(12);

    const html = renderToStaticMarkup(createElement(CardFeature));

    expect(html).toContain('overflow-y-auto');
    expect(html).toContain('usb-scroll-fade');
    expect(html).toContain('usb-scroll-fade-bottom');
    expect(html).toContain('code-token');
    expect(html).toContain('useEffect');
    expect(html).not.toContain('朗读原文');
    expect(html).not.toContain('在主窗口展开');
    expect(splitInlineCodeTokens('调用 `foo()` 后返回')).toEqual([
      { type: 'text', content: '调用 ' },
      { type: 'code', content: 'foo()' },
      { type: 'text', content: ' 后返回' },
    ]);
  });

  it('点击顶栏「在主窗口打开」图标按钮或双击头部非控件区时触发 openInHome', () => {
    const openInHomeSpy = vi.fn();

    renderToStaticMarkup(
      createElement(CardHeader, {
        mode: 'word',
        personaName: '学术论文',
        isPinned: false,
        onTogglePin: vi.fn(),
        onClose: vi.fn(),
        onOpenInHome: openInHomeSpy,
      }),
    );

    const expandButton = capturedButtons.find((btn) => btn.ariaLabel === '在主窗口打开');
    expect(expandButton).toBeDefined();
    expandButton?.onClick?.();
    expect(openInHomeSpy).toHaveBeenCalledTimes(1);

    // 验证头部双击非按钮区域触发 openInHome
    const headerRendered = (
      CardHeader as unknown as {
        type: (props: {
          mode: 'word' | 'sentence';
          personaName?: string;
          isPinned: boolean;
          onTogglePin: () => void;
          onClose: () => void;
          onOpenInHome: () => void;
        }) => React.ReactElement<{ onDoubleClick?: (e: unknown) => void }>;
      }
    ).type({
      mode: 'word',
      personaName: '学术论文',
      isPinned: false,
      onTogglePin: vi.fn(),
      onClose: vi.fn(),
      onOpenInHome: openInHomeSpy,
    });

    headerRendered.props.onDoubleClick?.({
      target: { closest: () => null },
    });
    expect(openInHomeSpy).toHaveBeenCalledTimes(2);

    // 双击按钮内部不应误触发 openInHome
    headerRendered.props.onDoubleClick?.({
      target: { closest: () => ({}) },
    });
    expect(openInHomeSpy).toHaveBeenCalledTimes(2);
  });

  it('自动防误关轻提示改为顶栏下方深墨紧凑浮条，不遮挡顶栏图标按钮（Issue #84）', () => {
    hookState.value.autoPinNotice = true;

    const html = renderToStaticMarkup(createElement(CardFeature));

    const noticeClass = html.slice(html.indexOf('已拖离原位')).match(/class="([^"]*)"/)?.[1] ?? '';
    // 浮条落在 38px 顶栏之下，不再压在右侧图标上
    expect(html).toContain('已拖离原位 · 自动开启防误关');
    expect(html).toContain('top-10');
    expect(html).toContain('bg-foreground');
    expect(html).not.toContain('top-1.5 z-40');
    expect(noticeClass).not.toContain('bg-canvas');
  });

  it('错误态贴顶红字标题且保留底栏（重译/复制入口不退场；Issue #84）', () => {
    hookState.value.error = '网络请求超时，请稍后重试。';
    hookState.value.wordResult = null;

    const html = renderToStaticMarkup(createElement(CardFeature));

    expect(html).toContain('网络请求超时，请稍后重试。');
    // 底栏保留：重译触发器仍在
    expect(html).toContain('data-retranslate-trigger="true"');
  });
});
