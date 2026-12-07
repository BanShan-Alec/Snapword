import type { PersonaDto } from '@app/shared/schemas/personas';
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

import { CardBottomBar } from '@/features/card/components/CardBottomBar';
import { CardEditBubble } from '@/features/card/components/CardEditBubble';

const openEndedPersonas: PersonaDto[] = [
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
    prompt: '学术期刊风格译者',
    isSystem: false,
    isDefault: false,
    sortOrder: 1,
    createdAt: '',
    updatedAt: '',
    rev: 0,
    deletedAt: null,
    originDevice: 'local',
  },
  {
    id: 'finance',
    name: '金融研报',
    prompt: '二级市场分析师视角',
    isSystem: false,
    isDefault: false,
    sortOrder: 2,
    createdAt: '',
    updatedAt: '',
    rev: 0,
    deletedAt: null,
    originDevice: 'local',
  },
  {
    id: 'biomed',
    name: '生物医药',
    prompt: '临床研究与生命科学视角',
    isSystem: false,
    isDefault: false,
    sortOrder: 3,
    createdAt: '',
    updatedAt: '',
    rev: 0,
    deletedAt: null,
    originDevice: 'local',
  },
];

const baseProps = {
  mode: 'word' as const,
  contentToCopy: 'ephemeral',
  isLoading: false,
  isStopped: false,
  isFavorite: false,
  initialText: 'ephemeral',
  activePersonaId: 'sys-default',
  personas: openEndedPersonas,
  onStop: vi.fn(),
  onRetry: vi.fn(),
  onToggleFavorite: vi.fn(),
  onUpdateFavorite: vi.fn(),
  onRetranslate: vi.fn(),
};

describe('Card 重译气泡与底栏收敛 (#49 / ADR-0010)', () => {
  it('默认不渲染重译输入气泡，底栏收敛为「重译 / 复制 / 收藏」且无旧「改词」与重复展开入口', () => {
    const html = renderToStaticMarkup(createElement(CardBottomBar, baseProps));
    expect(html).toContain('重译');
    expect(html).toContain('复制');
    expect(html).toContain('收藏');
    expect(html).toContain('no-drag');
    expect(html).not.toContain('改词');
    expect(html).not.toContain('在主窗口展开');
    // 气泡未挂载：不出现输入框（aria-label="重译输入框"）
    expect(html).not.toContain('重译输入框');
  });

  it('已收藏单词态展示「已收藏」高亮入口并保持无边框 no-drag 契约', () => {
    const html = renderToStaticMarkup(
      createElement(CardBottomBar, {
        ...baseProps,
        isFavorite: true,
      }),
    );
    expect(html).toContain('已收藏');
    expect(html).toContain('text-warning-text');
    expect(html).toContain('no-drag');
  });

  it('气泡挂载后预填当前文本，呈现单行输入 + 「重译」主按钮 + 开放翻译角色选择入口', () => {
    const html = renderToStaticMarkup(
      createElement(CardEditBubble, {
        initialValue: 'ephemeral',
        initialPersonaId: 'academic',
        personas: openEndedPersonas,
        onClose: vi.fn(),
        onSubmit: vi.fn(),
      }),
    );
    expect(html).toContain('重译输入框');
    expect(html).toContain('value="ephemeral"');
    expect(html).toContain('重译');
    expect(html).toContain('角色：学术论文');
    expect(html).toContain('data-testid="retranslate-persona-trigger"');
    expect(html).toContain('rounded-panel');
    expect(html).toContain('shadow-popover');
    expect(html).toContain('no-drag');
    expect(html).toContain('Enter 提交 · Esc 收起');
  });
});
