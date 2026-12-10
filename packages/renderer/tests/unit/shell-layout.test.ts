import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  HOME_HEADER_HEIGHT,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
} from '@app/shared/constants/window-geometry';
import { describe, expect, it } from 'vitest';
import {
  isLegacyHistoryRoute,
  PRIMARY_NAV_ORDER,
  PRIMARY_NAV_ROUTES,
  readSidebarCollapsed,
  resolvePrimaryNav,
  resolveShellShortcutAction,
  SIDEBAR_COLLAPSED_WIDTH,
  SIDEBAR_EXPANDED_WIDTH,
  SIDEBAR_STORAGE_KEY,
  writeSidebarCollapsed,
} from '@/components/layout/Sidebar/lib/sidebar';

const headerSource = readFileSync(
  fileURLToPath(new URL('../../src/components/layout/Header/index.tsx', import.meta.url)),
  'utf8',
);
const hintBarSource = readFileSync(
  fileURLToPath(new URL('../../src/components/layout/HintBar/index.tsx', import.meta.url)),
  'utf8',
);
const appSource = readFileSync(
  fileURLToPath(new URL('../../src/entries/home/App.tsx', import.meta.url)),
  'utf8',
);

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
}

describe('主窗口几何骨架与统一外壳契约（Issue #51 / ADR-0010）', () => {
  it('主窗口默认尺寸 1280×800、最小尺寸 960×640、顶栏 46px 与侧栏 244px ↔ 56px 对齐设计规范', () => {
    expect(DEFAULT_WINDOW_WIDTH).toBe(1280);
    expect(DEFAULT_WINDOW_HEIGHT).toBe(800);
    expect(MIN_WINDOW_WIDTH).toBe(960);
    expect(MIN_WINDOW_HEIGHT).toBe(640);
    expect(HOME_HEADER_HEIGHT).toBe(46);
    expect(SIDEBAR_EXPANDED_WIDTH).toBe(244);
    expect(SIDEBAR_COLLAPSED_WIDTH).toBe(56);
  });

  it('主导航严格收敛为 翻译 / 生词本 / 设置 三项，旧 /history 路由收敛回翻译页', () => {
    expect(PRIMARY_NAV_ORDER).toEqual(['translation', 'vocabulary', 'settings']);
    expect(Object.keys(PRIMARY_NAV_ROUTES)).toEqual(['translation', 'vocabulary', 'settings']);
    expect(resolvePrimaryNav('/')).toBe('translation');
    expect(resolvePrimaryNav('/vocabulary')).toBe('vocabulary');
    expect(resolvePrimaryNav('/settings')).toBe('settings');
    expect(resolvePrimaryNav('/history')).toBe('translation');
    expect(resolvePrimaryNav('/unknown')).toBe('translation');

    expect(isLegacyHistoryRoute('/history')).toBe(true);
    expect(isLegacyHistoryRoute('/history/123')).toBe(true);
    expect(isLegacyHistoryRoute('/')).toBe(false);
    expect(isLegacyHistoryRoute('/vocabulary')).toBe(false);
  });

  it('侧栏折叠状态可跨会话持久化读写并在异常存储下安全回落', () => {
    const storage = createMemoryStorage();
    expect(readSidebarCollapsed(storage)).toBe(false);

    writeSidebarCollapsed(true, storage);
    expect(storage.getItem(SIDEBAR_STORAGE_KEY)).toBe('1');
    expect(readSidebarCollapsed(storage)).toBe(true);

    writeSidebarCollapsed(false, storage);
    expect(storage.getItem(SIDEBAR_STORAGE_KEY)).toBe('0');
    expect(readSidebarCollapsed(storage)).toBe(false);

    const brokenStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(readSidebarCollapsed(brokenStorage)).toBe(false);
    expect(() => writeSidebarCollapsed(true, brokenStorage)).not.toThrow();
  });

  it('快捷键裁决：支持 Ctrl+P / Ctrl+B / Ctrl+N / Ctrl+1~3，彻底移除 Ctrl+K 与 Ctrl+H', () => {
    const base = { ctrlKey: true, metaKey: false, altKey: false, shiftKey: false };

    expect(resolveShellShortcutAction({ ...base, key: 'p' })).toBe('open-palette');
    expect(resolveShellShortcutAction({ ...base, key: 'P', shiftKey: true })).toBe('open-palette');
    expect(resolveShellShortcutAction({ ...base, key: 'b' })).toBe('toggle-sidebar');
    expect(resolveShellShortcutAction({ ...base, key: 'n' })).toBe('new-translation');
    expect(resolveShellShortcutAction({ ...base, key: '1' })).toBe('nav-translation');
    expect(resolveShellShortcutAction({ ...base, key: '2' })).toBe('nav-vocabulary');
    expect(resolveShellShortcutAction({ ...base, key: '3' })).toBe('nav-settings');

    // 已废弃热键绝不拦截，保留输入框原生语义
    expect(resolveShellShortcutAction({ ...base, key: 'k' })).toBeNull();
    expect(resolveShellShortcutAction({ ...base, key: 'K' })).toBeNull();
    expect(resolveShellShortcutAction({ ...base, key: 'h' })).toBeNull();
    expect(resolveShellShortcutAction({ ...base, key: 'H' })).toBeNull();

    // 组合法输入态或含 Alt/无 Ctrl/Meta 不触发
    expect(resolveShellShortcutAction({ ...base, key: 'p', isComposing: true })).toBeNull();
    expect(resolveShellShortcutAction({ ...base, key: 'b', altKey: true })).toBeNull();
    expect(resolveShellShortcutAction({ ...base, ctrlKey: false, key: 'p' })).toBeNull();
    expect(resolveShellShortcutAction({ ...base, key: 'b', shiftKey: true })).toBeNull();
  });

  it('46px 顶栏使用完整飞燕圆标 logo.svg、无边框 .no-drag 防拖拽，底栏不展示 Ctrl+K / Ctrl+H', () => {
    expect(headerSource).toContain('@/assets/logo.svg?url');
    expect(headerSource).not.toContain('logo-compact.svg');
    expect(headerSource).toContain('h-[46px]');
    expect(headerSource).toContain('drag-region');
    expect(headerSource).toContain('no-drag');
    expect(headerSource).toContain('Ctrl+P');
    expect(headerSource).toContain('Ctrl+N');
    expect(headerSource).not.toContain('Ctrl K');
    expect(headerSource).not.toContain('Ctrl+K');

    expect(hintBarSource).toContain('Ctrl+P');
    expect(hintBarSource).toContain('Ctrl+↵');
    expect(hintBarSource).toContain('Ctrl+N');
    expect(hintBarSource).toContain('Ctrl+B');
    expect(hintBarSource).toContain('Alt+W');
    expect(hintBarSource).not.toContain('Ctrl K');
    expect(hintBarSource).not.toContain('Ctrl+K');
    expect(hintBarSource).not.toContain('Ctrl+H');
    expect(hintBarSource).not.toContain('Ctrl+Shift+P');

    expect(appSource).not.toContain('HistoryFeature');
  });

  it('顶栏三列对称网格落在标题栏 padding box 全宽上，使中区相对窗口居中（Issue #76 / WCO 避让补偿）', () => {
    // 三列网格：左右等宽 1fr + 中区 auto，中区因此天然居中
    expect(headerSource).toContain('grid-cols-[1fr_auto_1fr]');
    // 网格绝对定位铺满标题栏 padding box（padding box = 窗口全宽），WCO 单边 padding 不再挤压中区
    expect(headerSource).toContain('absolute inset-x-0');
    // 左右内边距必须对称，禁止单边 pl-3.5（会被 base.css 的 win32 右侧避让放大成偏移）
    expect(headerSource).toContain('px-3.5');
    expect(headerSource).not.toContain('pl-3.5');
    // 铺满全宽后不得吞掉拖拽区：容器放行指针事件，交互件自身 pointer-events-auto
    expect(headerSource).toContain('pointer-events-none');
    expect(headerSource).toContain('pointer-events-auto');
    // 旧的非居中 flex 中区写法必须消失
    expect(headerSource).not.toContain('flex-1 min-w-0 flex items-center justify-center');
  });

  it('顶栏纸感细节：无边框全圆角版本胶囊、发丝线检索条、暖灰浅底新建按钮、侧栏分栏图标', () => {
    // 版本号：无边框全圆角胶囊 + 中性墨底 + muted 字
    expect(headerSource).not.toContain('rounded-chip border border-split bg-background-sunken');
    expect(headerSource).toContain('rounded-pill');
    expect(headerSource).toContain('bg-foreground/5');

    // 检索触发条：静息发丝线（--color-split）+ 悬停加深边框，圆角走 rounded-button（8px）
    expect(headerSource).toContain('border-split');
    expect(headerSource).toContain('hover:border-border');
    expect(headerSource).toContain('rounded-button');

    // 新建翻译：暖灰浅底 + 深棕强调字
    expect(headerSource).toContain('bg-primary-light');
    expect(headerSource).toContain('text-primary-text');

    // 折叠键换「侧栏分栏」图标，来自 lucide-react（唯一图标来源）
    expect(headerSource).toContain('lucide-react');
    expect(headerSource).toContain('PanelLeft');
    expect(headerSource).not.toContain('MenuFoldOutlined');

    // 键帽统一走 #75 的 Keycap 微件
    expect(headerSource).toContain('Keycap');
  });

  it('32px 底栏：弱墨文字 + 轻量键帽 + 纯语义绿点「本地词典已就绪」', () => {
    expect(hintBarSource).toContain('h-8');
    expect(hintBarSource).toContain('text-foreground-muted');
    expect(hintBarSource).toContain('本地词典已就绪');
    // 纯语义圆点微件替代 antd Badge 灰盒
    expect(hintBarSource).toContain('StatusDot');
    expect(hintBarSource).not.toContain('Badge');
    expect(hintBarSource).toContain('Keycap');

    // 原型顺序：Ctrl+P → Ctrl+N → Ctrl+B → Ctrl+↵ → Alt+W
    const order = ['Ctrl+P', 'Ctrl+N', 'Ctrl+B', 'Ctrl+↵', 'Alt+W'].map((keycap) =>
      hintBarSource.indexOf(keycap),
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});
