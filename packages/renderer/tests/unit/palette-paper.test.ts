import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PALETTE_GROUP_TITLE_CLASS,
  PALETTE_ICON_BOX_CLASS,
  PALETTE_LIST_CLASS,
  PALETTE_ROW_ACTIVE_CLASS,
  PALETTE_ROW_BASE_CLASS,
  PALETTE_ROW_REST_CLASS,
  paletteIconBoxClass,
  paletteRightGroupClass,
  paletteRowDescriptionClass,
  paletteRowStateClass,
  paletteRowTitleClass,
  paletteScopeCountClass,
  paletteScopePrefixClass,
  paletteScopeTabClass,
  paletteSubPillClass,
  paletteToggleStateClass,
  resolveRowRightMode,
} from '@/components/layout/CommandPalette/lib/palette-visual';

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8');

const paletteSource = readSource('../../src/components/layout/CommandPalette/index.tsx');
const historyListSource = readSource(
  '../../src/components/layout/CommandPalette/components/HistoryScopeList/index.tsx',
);
const commandListSource = readSource(
  '../../src/components/layout/CommandPalette/components/CommandScopeList/index.tsx',
);
const vocabListSource = readSource(
  '../../src/components/layout/CommandPalette/components/VocabScopeList/index.tsx',
);
const closeDialogSource = readSource(
  '../../src/components/close-behavior/CloseBehaviorDialog/index.tsx',
);
const indexCss = readSource('../../src/styles/index.css');

const tokens = (className: string): string[] => className.split(/\s+/).filter(Boolean);

describe('命令面板行视觉（纸感重构）', () => {
  it('行容器共用同一基线：温和圆角 + 发丝边 + 仅颜色过渡', () => {
    const base = tokens(PALETTE_ROW_BASE_CLASS);
    expect(base).toContain('rounded-row');
    expect(base).toContain('border');
    expect(base).toContain('transition-[background-color,border-color]');
    expect(base).not.toContain('rounded-control');
  });

  it('激活态底色比悬停态更实：激活走 accent-soft，静息悬停走 surface-subtle', () => {
    const active = tokens(PALETTE_ROW_ACTIVE_CLASS);
    expect(active).toContain('bg-primary-light');
    expect(active).toContain('border-border-accent');
    expect(active).not.toContain('bg-background-sunken');

    const rest = tokens(PALETTE_ROW_REST_CLASS);
    expect(rest).toContain('border-transparent');
    expect(rest).toContain('hover:bg-background-sunken');
    expect(rest).not.toContain('bg-primary-light');
  });

  it('行状态合成：禁用行只降透明度，激活行叠加实底强调', () => {
    expect(paletteRowStateClass({ isActive: true })).toContain('bg-primary-light');
    expect(paletteRowStateClass({ isActive: false })).toContain('hover:bg-background-sunken');
    const disabled = paletteRowStateClass({ isActive: false, isDisabled: true });
    expect(disabled).toContain('opacity-60');
    expect(disabled).toContain('cursor-not-allowed');
    expect(paletteRowStateClass({ isActive: false })).toContain('cursor-pointer');
  });

  it('激活标题转深棕并加重，描述回到二级墨阶', () => {
    const activeTitle = tokens(paletteRowTitleClass(true));
    expect(activeTitle).toContain('text-primary-hover');
    expect(activeTitle).toContain('font-semibold');
    expect(activeTitle).not.toContain('text-foreground');

    const restTitle = tokens(paletteRowTitleClass(false));
    expect(restTitle).toContain('text-foreground');
    expect(restTitle).toContain('font-medium');

    expect(paletteRowDescriptionClass(true)).toContain('text-foreground-secondary');
    expect(paletteRowDescriptionClass(false)).toContain('text-foreground-muted');
  });

  it('行图标去掉小方框边框，只留凹槽底与语义色', () => {
    const iconBase = tokens(PALETTE_ICON_BOX_CLASS);
    expect(iconBase).not.toContain('border');
    expect(iconBase).not.toContain('border-split');
    expect(iconBase).toContain('bg-shell');
    expect(iconBase).toContain('rounded-control');
    expect(paletteIconBoxClass(true)).toContain('text-primary-hover');
    expect(paletteIconBoxClass(false)).toContain('text-foreground-secondary');
  });

  it('右侧元信息与动作区原地互换，不产生静息态留白错位', () => {
    expect(resolveRowRightMode(false)).toBe('meta');
    expect(resolveRowRightMode(true)).toBe('actions');

    const metaRest = tokens(
      paletteRightGroupClass({ mode: 'meta', isActive: false, hasActions: true }),
    );
    expect(metaRest).toContain('flex');
    expect(metaRest).toContain('group-hover:hidden');

    const metaActive = tokens(
      paletteRightGroupClass({ mode: 'meta', isActive: true, hasActions: true }),
    );
    expect(metaActive).toContain('hidden');
    expect(metaActive).not.toContain('flex');

    const actionsRest = tokens(
      paletteRightGroupClass({ mode: 'actions', isActive: false, hasActions: true }),
    );
    expect(actionsRest).toContain('hidden');
    expect(actionsRest).toContain('group-hover:flex');

    const actionsActive = tokens(
      paletteRightGroupClass({ mode: 'actions', isActive: true, hasActions: true }),
    );
    expect(actionsActive).toContain('flex');
    expect(actionsActive).not.toContain('hidden');

    // 无动作的行永远展示元信息，不会被 group-hover 隐藏
    const metaOnly = tokens(
      paletteRightGroupClass({ mode: 'meta', isActive: false, hasActions: false }),
    );
    expect(metaOnly).toContain('flex');
    expect(metaOnly).not.toContain('group-hover:hidden');
  });

  it('筛选胶囊全圆角等高：激活走 accent-soft 底 + 强边 + 深棕字', () => {
    const active = tokens(paletteSubPillClass(true));
    expect(active).toContain('rounded-pill');
    expect(active).toContain('h-6');
    expect(active).toContain('bg-primary-light');
    expect(active).toContain('border-border-accent');
    expect(active).toContain('text-primary-hover');

    const rest = tokens(paletteSubPillClass(false));
    expect(rest).toContain('rounded-pill');
    expect(rest).toContain('h-6');
    expect(rest).toContain('border-split');
    expect(rest).toContain('bg-canvas');
  });

  it('作用域标签为全圆角胶囊，激活态带轻投影与深棕字', () => {
    const active = tokens(paletteScopeTabClass(true));
    expect(active).toContain('rounded-pill');
    expect(active).toContain('bg-canvas');
    expect(active).toContain('border-border-accent');
    expect(active).toContain('text-primary-hover');
    expect(active).toContain('shadow-canvas');

    const rest = tokens(paletteScopeTabClass(false));
    expect(rest).toContain('rounded-pill');
    expect(rest).toContain('border-transparent');
    expect(rest).not.toContain('shadow-canvas');
  });

  it('前缀徽标与计数胶囊随激活态换底', () => {
    expect(tokens(paletteScopePrefixClass(true))).toContain('bg-primary-light');
    expect(tokens(paletteScopePrefixClass(true))).toContain('text-primary-hover');
    expect(tokens(paletteScopePrefixClass(false))).toContain('bg-background-hover');
    expect(tokens(paletteScopeCountClass(true))).toContain('bg-primary-light');
    expect(tokens(paletteScopeCountClass(false))).toContain('bg-background-sunken');
  });

  it('命令开关行补齐可读状态文字（激活且开启时转深棕）', () => {
    expect(tokens(paletteToggleStateClass(true, true))).toContain('text-primary-hover');
    expect(tokens(paletteToggleStateClass(false, true))).toContain('text-foreground-muted');
    expect(tokens(paletteToggleStateClass(true, false))).toContain('text-foreground-muted');
  });

  it('列表与分组头统一内边距，底部用 20px mask 渐隐而非叠色遮罩', () => {
    const list = tokens(PALETTE_LIST_CLASS);
    expect(list).toContain('palette-scroll-mask');
    expect(list).toContain('overflow-y-auto');
    expect(list).not.toContain('stable-scrollbar');
    expect(tokens(PALETTE_GROUP_TITLE_CLASS)).toContain('text-xs');
    expect(indexCss).toContain('.palette-scroll-mask');
    expect(indexCss).toContain('mask-image: linear-gradient');
    expect(indexCss).not.toMatch(/mask-image:[^;]*#[0-9a-fA-F]{3}/);
  });
});

describe('命令面板纸感骨架（源码契约）', () => {
  it('顶条为纯白纸面并带可点击 Esc 键帽', () => {
    expect(paletteSource).toContain('bg-paper');
    expect(paletteSource).toContain('data-testid="palette-esc-btn"');
    expect(paletteSource).toMatch(
      /data-testid="palette-esc-btn"[\s\S]{0,400}onClick=\{handleDismiss\}/,
    );
  });

  it('页脚补齐 `>` 命令与 `#` 生词本提示，且保留 Esc 关闭提示', () => {
    expect(paletteSource).toContain('t`命令`');
    expect(paletteSource).toContain('Esc');
    expect(paletteSource).toContain('data-testid="command-palette-footer"');
  });

  it('三个作用域列表改用安静文字空态，不再渲染 Empty 灰盒插画', () => {
    for (const source of [historyListSource, commandListSource, vocabListSource]) {
      expect(source).not.toContain('empty.PRESENTED_IMAGE_SIMPLE');
      expect(source).not.toContain('PRESENTED_IMAGE_SIMPLE');
      expect(source).toContain('EmptyState');
      expect(source).toContain('paletteRowStateClass');
    }
  });

  it('历史筛选条为独立浅灰底带，且不再插入竖向分隔柱', () => {
    expect(historyListSource).toContain('bg-background-sunken');
    expect(historyListSource).not.toContain('mx-1 h-3.5 w-px bg-split');
    expect(historyListSource).toContain('paletteSubPillClass');
  });

  it('历史行删除动作保留 testid 契约，且静息态不再用 opacity 占位', () => {
    expect(historyListSource).toContain('data-testid="history-item-delete"');
    expect(historyListSource).not.toContain('opacity-0 group-hover:opacity-100');
  });
});

describe('首次关闭确认弹窗纸感外壳（源码契约）', () => {
  it('440px 纸感卡片、14px 圆角强描边、无右上角关闭叉', () => {
    expect(closeDialogSource).toContain('width: 440');
    expect(closeDialogSource).toContain('closable: false');
    expect(closeDialogSource).not.toContain('closable: true');
  });

  it('遮罩复用面板毛玻璃（blur 4px）', () => {
    expect(closeDialogSource).toContain('backdrop-blur-[4px]');
    expect(closeDialogSource).toMatch(/mask:/);
  });

  it('三按钮按「取消 → 退出应用 → 留在托盘」稳定顺序出现', () => {
    const cancelIndex = closeDialogSource.indexOf('t`取消`');
    const quitIndex = closeDialogSource.indexOf('t`退出应用`');
    const trayIndex = closeDialogSource.indexOf('t`留在托盘`');
    expect(cancelIndex).toBeGreaterThan(0);
    expect(cancelIndex).toBeLessThan(quitIndex);
    expect(quitIndex).toBeLessThan(trayIndex);
  });

  it('正文内嵌 Alt+W 快捷键胶囊，键名不被 Lingui 宏包裹', () => {
    expect(closeDialogSource).toContain('code-token');
    expect(closeDialogSource).toMatch(/code-token[^>]*>\s*Alt\+W\s*</);
    expect(closeDialogSource).not.toMatch(/t`[^`]*Alt\+W/);
    expect(closeDialogSource).toContain('关闭后应用留在托盘');
  });
});
