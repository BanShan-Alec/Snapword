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
});
