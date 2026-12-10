import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { WordTranslationResult } from '@app/shared/schemas/translate';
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

import { CardHeader } from '@/features/card/components/CardHeader';
import { CardNotice } from '@/features/card/components/CardNotice';
import { CardSourceText } from '@/features/card/components/CardSourceText';
import { CardWordResult } from '@/features/card/components/CardWordResult';

const readSibling = (relative: string) =>
  readFileSync(fileURLToPath(new URL(`../../src/${relative}`, import.meta.url)), 'utf8');

const cardSource = readSibling('features/card/index.tsx');
const headerSource = readSibling('features/card/components/CardHeader/index.tsx');
const bottomBarSource = readSibling('features/card/components/CardBottomBar/index.tsx');
const sourceTextSource = readSibling('features/card/components/CardSourceText/index.tsx');

const localWord: WordTranslationResult = {
  word: 'thread',
  phonetic_us: 'θred',
  phonetic_uk: null,
  context_sense: null,
  context_snippet: 'Worker thread executes background tasks.',
  senses: [
    { pos: 'n.', def: '线；细丝' },
    { pos: '[计]', def: '线程；线索' },
  ],
  matched_index: null,
  source: 'local_dict',
};

const headerProps = {
  mode: 'word' as const,
  personaName: '学术论文',
  isPinned: false,
  onTogglePin: vi.fn(),
  onClose: vi.fn(),
  onOpenInHome: vi.fn(),
};

/** 反复剥离标签直至稳定：单趟替换会残留嵌套片段，拿不到纯文本 */
function stripTagsToText(markup: string): string {
  let previous: string;
  let current = markup;
  do {
    previous = current;
    current = current.replace(/<[^>]+>/g, '');
  } while (current !== previous);
  return current;
}

describe('Card 440×320 纸感外壳与顶栏收敛（Issue #84 / spec #74 §6）', () => {
  it('顶栏 38px 保持紧凑内边距与间距，右侧三枚图标按钮收敛到 26px 且置顶激活叠加浅底', () => {
    const html = renderToStaticMarkup(createElement(CardHeader, headerProps));

    expect(html).toContain('h-9.5');
    expect(html).toContain('px-2.5');
    expect(html).not.toContain('px-3 ');
    // 三枚图标按钮统一 26px（h-7/28px 已收敛）
    expect((html.match(/h-6\.5 w-6\.5/g) ?? []).length).toBe(3);
    expect(html).not.toMatch(/h-7 w-7/);
  });

  it('置顶激活态叠加浅底，未激活态不留浅底', () => {
    const idleHtml = renderToStaticMarkup(createElement(CardHeader, headerProps));
    const pinnedHtml = renderToStaticMarkup(
      createElement(CardHeader, { ...headerProps, isPinned: true }),
    );

    expect(idleHtml).not.toContain('bg-background-hover text-primary');
    expect(pinnedHtml).toContain('bg-background-hover');
    expect(pinnedHtml).toContain('aria-pressed="true"');
  });

  it('只读角色徽标为方圆角且无边框，模式胶囊不带状态圆点', () => {
    const html = renderToStaticMarkup(createElement(CardHeader, headerProps));

    const badgeClass =
      html.slice(html.indexOf('data-testid="card-persona-badge"')).match(/class="([^"]*)"/)?.[1] ??
      '';
    expect(badgeClass).toContain('rounded-control');
    expect(badgeClass).not.toContain('rounded-full');
    expect(badgeClass).not.toContain('border');
    // 模式胶囊（StatusTag）默认不携带状态圆点
    expect(html).toContain('词典');
    expect(html).not.toContain('size-1.5 rounded-full');
    expect(headerSource).toContain('StatusTag');
  });

  it('自动防误关浮条随 auto_pin 退场：卡片壳不再渲染顶栏下方的深墨提示条', () => {
    expect(cardSource).not.toContain('已拖离原位');
    expect(cardSource).not.toContain('autoPinNotice');
    expect(cardSource).not.toMatch(/pointer-events-none absolute inset-x-2\.5 top-10/);
  });
});

describe('Card 正文纸感对齐（Issue #84 / spec #74 §6）', () => {
  it('单词态词头 18px 独占一行，去掉冗余分隔线与嵌套子卡', () => {
    const html = renderToStaticMarkup(
      createElement(CardWordResult, { data: localWord, phase: 'decided' }),
    );

    expect(html).toContain('text-lg');
    expect(html).not.toContain('text-xl');
    // 词头行不再画冗余分隔线
    expect(html).not.toMatch(/border-b border-split/);
    // 来源标改由 StatusTag（零隐性外边距）承载，不再嵌套 antd Tag 子卡
    expect(html).toContain('本地词典');
    expect(html).not.toContain('ant-tag');
    expect(html).not.toMatch(
      /<span class="[^"]*rounded-chip border border-border-accent bg-background-sunken/,
    );
  });

  it('语境决策期间保持只读语境片段可见，并展示独立琥珀黄状态胶囊', () => {
    const html = renderToStaticMarkup(
      createElement(CardWordResult, { data: localWord, phase: 'local_ready' }),
    );

    expect(html).toContain('data-testid="context-sense-placeholder"');
    // 只读语境片段在阶段 2 决策期间仍然可见（原文内含 mark 高亮，故先剔除标签再断言）
    expect(stripTagsToText(html)).toContain('Worker thread executes background tasks.');
    expect(html).toContain('原句：');
    // 独立琥珀黄胶囊（status tag warning 三件套）
    expect(html).toContain('bg-warning-soft');
    expect(html).toContain('border-warning-border');
    expect(html).toContain('text-warning-text');
    expect(html).toContain('本地词典');
    expect(html).not.toContain('animate-pulse');
  });

  it('句子态原文条压回单行可展开条（约 34px），复制与展开同行不再各占一行', () => {
    const html = renderToStaticMarkup(
      createElement(CardSourceText, {
        text: 'Use `useEffect` to sync external state in a long card paragraph that needs collapsing.',
      }),
    );

    expect(html).toContain('line-clamp-1');
    expect(html).toContain('h-8.5');
    expect(html).toContain('展开原文');
    // 不再有「文案行 + 操作行」两段式布局
    expect(html).not.toMatch(/border-t border-split pt-1\.5/);
    expect(sourceTextSource).toContain('line-clamp-1');
  });

  it('错误态贴顶红字标题（danger 深字），不再使用居中大卡片', () => {
    const html = renderToStaticMarkup(
      createElement(CardNotice, {
        notice: null,
        error: '网络请求超时，请稍后重试。',
        text: 'ephemeral',
        onRetry: vi.fn(),
        onClose: vi.fn(),
      }),
    );

    expect(html).toContain('网络请求超时，请稍后重试。');
    expect(html).toContain('text-danger-text');
    expect(html).toContain('items-start');
    expect(html).not.toContain('justify-center');
    expect(html).not.toContain('rounded-card');
    expect(html).not.toContain('bg-danger-soft');
  });

  it('错误态保留底栏（仅「未获取到选中文本」提示态隐藏底栏）', () => {
    // 底栏门禁只看「纯提示态」：错误态仍需重译/复制入口
    expect(cardSource).toContain('isNoticeOnly');
    expect(cardSource).toMatch(/!isNoticeOnly && \(/);
  });
});

describe('Card 底栏纸感对齐（Issue #84 / spec #74 §6）', () => {
  it('重译 / 复制 / 收藏 靠左排列，瞬态停止/重试独立靠右', () => {
    const actionsIndex = bottomBarSource.indexOf('重译');
    const transientIndex = bottomBarSource.indexOf('已停止 · 重试');
    expect(actionsIndex).toBeGreaterThan(0);
    expect(transientIndex).toBeGreaterThan(0);
    // 常驻动作容器不再用 ml-auto 推右
    expect(bottomBarSource).not.toMatch(/className="ml-auto flex shrink-0 items-center gap-1"/);
    // 瞬态控件容器承接右侧对齐
    expect(bottomBarSource).toMatch(/ml-auto/);
  });

  it('已收藏态补琥珀黄浅底与浅边（.fc-foot-btn.saved 对齐）', () => {
    expect(bottomBarSource).toContain('bg-warning-soft');
    expect(bottomBarSource).toContain('border-warning-border');
    expect(bottomBarSource).toContain('text-warning-text');
  });

  it('已收藏再点弹出纯白无箭头语境更新确认气泡', () => {
    expect(bottomBarSource).toContain('arrow={false}');
    expect(bottomBarSource).toContain('bg-paper');
  });
});
