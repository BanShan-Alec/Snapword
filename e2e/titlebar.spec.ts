import {
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
} from '../packages/shared/src/constants/window-geometry';
import { expect, test } from './helpers/fixture';

type WindowControlsOverlayLike = {
  visible: boolean;
  getTitlebarAreaRect(): { x: number; y: number; width: number; height: number };
};

test.describe('TitleBarOverlay (WCO) 与主窗口统一外壳 E2E 验证', () => {
  test('平台类名注入、WCO 环境变量生效与 46px 顶栏防拖拽命中', async ({ page }) => {
    const html = page.locator('html');
    const platformClass = await html.evaluate((el) =>
      Array.from(el.classList).find((c) => c.startsWith('platform-')),
    );
    expect(platformClass).toMatch(/^platform-(darwin|win32|linux)$/);

    const state = await page.evaluate(() => {
      const wco = (navigator as Navigator & { windowControlsOverlay?: WindowControlsOverlayLike })
        .windowControlsOverlay;
      const dragRegion = document.querySelector<HTMLElement>('.drag-region');
      const header = document.querySelector<HTMLElement>('header');
      const readAppRegion = (selector: string) => {
        const el = document.querySelector<HTMLElement>(selector);
        if (!el) return null;
        return (getComputedStyle(el) as CSSStyleDeclaration & { webkitAppRegion?: string })
          .webkitAppRegion;
      };
      return {
        wcoVisible: wco?.visible ?? null,
        area: wco?.getTitlebarAreaRect?.() ?? null,
        paddingLeft: dragRegion ? parseFloat(getComputedStyle(dragRegion).paddingLeft) : null,
        paddingRight: dragRegion ? parseFloat(getComputedStyle(dragRegion).paddingRight) : null,
        headerHeight: header ? parseFloat(getComputedStyle(header).height) : null,
        toggleRegion: readAppRegion('[data-testid="sidebar-toggle"]'),
        searchRegion: readAppRegion('[data-testid="command-palette-trigger"]'),
        newBtnRegion: readAppRegion('[data-testid="new-translation-btn"]'),
      };
    });

    expect(state.headerHeight).toBe(46);
    expect(state.toggleRegion).toBe('no-drag');
    expect(state.searchRegion).toBe('no-drag');
    expect(state.newBtnRegion).toBe('no-drag');

    if (platformClass === 'platform-win32') {
      // overlay 在创建时启用 → WCO JS API 可用，右侧避让由 env(titlebar-area-width) 计算
      expect(state.wcoVisible).toBe(true);
      expect(state.area).not.toBeNull();
      expect(state.paddingRight).toBeGreaterThan(0);
    } else if (platformClass === 'platform-darwin') {
      // macOS: overlay 仅启用 env(titlebar-area-x)，红绿灯左侧避让
      expect(state.paddingLeft).toBeGreaterThan(0);
    }
  });

  test('浅色单主题、三项主导航、内浮纸面画布与 32px 底部提示条对齐规范', async ({ page }) => {
    const html = page.locator('html');
    await expect(html).toHaveClass(/css-var-app/);
    await expect(html).not.toHaveAttribute('data-theme', 'dark');

    // 46px 顶栏关键元素完整可见
    await expect(page.locator('[data-testid="brand-logo"]')).toBeVisible();
    await expect(page.locator('[data-testid="app-version-badge"]')).toBeVisible();
    await expect(page.locator('[data-testid="sidebar-toggle"]')).toBeVisible();
    await expect(page.locator('[data-testid="command-palette-trigger"]')).toContainText('Ctrl+P');
    await expect(page.locator('[data-testid="new-translation-btn"]')).toContainText('Ctrl+N');

    // 主导航严格收敛为 3 项，彻底移除旧独立历史页入口
    await expect(page.locator('[data-testid="nav-translation"]')).toBeVisible();
    await expect(page.locator('[data-testid="nav-vocabulary"]')).toBeVisible();
    await expect(page.locator('[data-testid="nav-settings"]')).toBeVisible();
    await expect(page.locator('[data-testid="nav-history"]')).toHaveCount(0);

    // 切换到设置页：单浅色主题无 #theme-select
    await page.locator('[data-testid="nav-settings"]').click();
    await expect(page.locator('[data-testid="nav-settings"]')).toHaveAttribute(
      'data-active',
      'true',
    );
    await expect(page.locator('#theme-select')).toHaveCount(0);

    // 回到翻译页并校验内浮纸面画布与 32px 底栏
    await page.locator('[data-testid="nav-translation"]').click();
    await expect(page.locator('[data-testid="main-canvas"]')).toBeVisible();

    const hintBar = page.locator('[data-testid="hint-bar"]');
    await expect(hintBar).toBeVisible();
    const hintHeight = await hintBar.evaluate((el) => parseFloat(getComputedStyle(el).height));
    expect(hintHeight).toBe(32);
    await expect(hintBar).toContainText('Ctrl+P');
    await expect(hintBar).toContainText('Ctrl+↵');
    await expect(hintBar).toContainText('Ctrl+N');
    await expect(hintBar).toContainText('Ctrl+B');
    await expect(hintBar).toContainText('Alt+W');
    await expect(hintBar).not.toContainText('Ctrl+K');
    await expect(hintBar).not.toContainText('Ctrl K');
    await expect(hintBar).not.toContainText('Ctrl+H');
    await expect(page.locator('[data-testid="shell-ready-indicator"]')).toBeVisible();
  });

  test('左侧语境侧栏支持 244px ↔ 56px 折叠、Ctrl+B 快捷键与跨会话持久化', async ({ page }) => {
    const sidebar = page.locator('[data-testid="app-sidebar"]');
    const toggleBtn = page.locator('[data-testid="sidebar-toggle"]');

    // 确保起点为展开态（244px）
    if ((await sidebar.getAttribute('data-collapsed')) === 'true') {
      await toggleBtn.click();
    }
    await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    await expect
      .poll(() => sidebar.evaluate((el) => Math.round(el.getBoundingClientRect().width)))
      .toBe(244);

    // 点击折叠键收窄为 56px 图标轨
    await toggleBtn.click();
    await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    await expect(page.locator('[data-testid="sidebar-history-rail-btn"]')).toBeVisible();
    await expect
      .poll(() => sidebar.evaluate((el) => Math.round(el.getBoundingClientRect().width)))
      .toBe(56);

    // 刷新页面后折叠态持久化保持
    await page.reload();
    await expect(page.locator('body')).toHaveClass(/app-startup-ready/, { timeout: 5000 });
    await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    await expect
      .poll(() => sidebar.evaluate((el) => Math.round(el.getBoundingClientRect().width)))
      .toBe(56);

    // 按 Ctrl+B 恢复展开态（244px）
    await page.keyboard.press('Control+b');
    await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    await expect
      .poll(() => sidebar.evaluate((el) => Math.round(el.getBoundingClientRect().width)))
      .toBe(244);
  });

  test('侧栏「最近翻译」标题行保留命令面板检索入口（20×20 Search 图标）', async ({ page }) => {
    const sidebarRecent = page.locator('[data-testid="translation-sidebar-recent"]');
    await expect(sidebarRecent).toBeVisible();

    const searchBtn = page.locator('[data-testid="recent-translations-search"]');
    await expect(searchBtn).toBeVisible();
    await expect(searchBtn).toHaveAttribute('aria-label', '检索历史与命令');
    await expect(searchBtn).toHaveAttribute('title', /Ctrl\+P/);

    // 图标按钮为 20×20 正方形，且落在标题行（速览列表之上）
    const box = await searchBtn.boundingBox();
    expect(Math.round(box?.width ?? 0)).toBe(20);
    expect(Math.round(box?.height ?? 0)).toBe(20);
    const listBox = await page.locator('[data-testid="recent-translations-empty"]').boundingBox();
    if (listBox) {
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(listBox.y + 1);
    }

    // 点击即打开既有命令面板（Ctrl+P 同一能力，未新增 IPC / 全局事件）
    const dialog = page.locator('[data-testid="command-palette-dialog"]');
    await expect(dialog).toHaveCount(0);
    await searchBtn.click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });

  test('Ctrl+P 打开命令面板、Ctrl+K 不再触发面板、Ctrl+N 新建翻译且最小尺寸 960×640 无遮挡溢出', async ({
    page,
    electronApp,
  }) => {
    // Ctrl+K 不触发旧命令面板
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Ctrl+P 打开命令面板，ESC 关闭
    await page.keyboard.press('Control+p');
    const paletteDialog = page.getByRole('dialog');
    await expect(paletteDialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(paletteDialog).toHaveCount(0);

    // 在设置页按 Ctrl+N 回到翻译工作台
    await page.locator('[data-testid="nav-settings"]').click();
    await expect(page.locator('[data-testid="nav-settings"]')).toHaveAttribute(
      'data-active',
      'true',
    );
    await page.keyboard.press('Control+n');
    await expect(page.locator('[data-testid="nav-translation"]')).toHaveAttribute(
      'data-active',
      'true',
    );

    // 缩小至最小尺寸 960×640 校验外壳与画布无遮挡溢出
    const originalBounds = await electronApp.evaluate(({ BrowserWindow }) => {
      const home = BrowserWindow.getAllWindows().find(
        (w) => !w.isDestroyed() && !w.webContents.getURL().includes('entries/updater'),
      );
      return home?.getBounds() ?? null;
    });

    try {
      await electronApp.evaluate(
        ({ BrowserWindow }, minSize) => {
          const home = BrowserWindow.getAllWindows().find(
            (w) => !w.isDestroyed() && !w.webContents.getURL().includes('entries/updater'),
          );
          home?.setSize(minSize.width, minSize.height);
        },
        { width: MIN_WINDOW_WIDTH, height: MIN_WINDOW_HEIGHT },
      );

      await expect
        .poll(() =>
          page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          })),
        )
        .toEqual(
          expect.objectContaining({
            scrollWidth: expect.any(Number),
          }),
        );

      const layoutMetrics = await page.evaluate(() => {
        const searchRect = document
          .querySelector('[data-testid="command-palette-trigger"]')
          ?.getBoundingClientRect();
        const newBtnRect = document
          .querySelector('[data-testid="new-translation-btn"]')
          ?.getBoundingClientRect();
        const toggleRect = document
          .querySelector('[data-testid="sidebar-toggle"]')
          ?.getBoundingClientRect();
        const canvasRect = document
          .querySelector('[data-testid="main-canvas"]')
          ?.getBoundingClientRect();
        const hintRect = document
          .querySelector('[data-testid="hint-bar"]')
          ?.getBoundingClientRect();
        return {
          noHorizontalOverflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
          toggleBeforeSearch:
            Boolean(toggleRect && searchRect) && toggleRect!.right <= searchRect!.left + 1,
          searchBeforeNewBtn:
            Boolean(searchRect && newBtnRect) && searchRect!.right <= newBtnRect!.left + 1,
          canvasVisible: Boolean(canvasRect) && canvasRect!.width > 500 && canvasRect!.height > 400,
          hintInsideViewport: Boolean(hintRect) && hintRect!.bottom <= window.innerHeight + 1,
        };
      });

      expect(layoutMetrics.noHorizontalOverflow).toBe(true);
      expect(layoutMetrics.toggleBeforeSearch).toBe(true);
      expect(layoutMetrics.searchBeforeNewBtn).toBe(true);
      expect(layoutMetrics.canvasVisible).toBe(true);
      expect(layoutMetrics.hintInsideViewport).toBe(true);
    } finally {
      if (originalBounds) {
        await electronApp.evaluate(({ BrowserWindow }, bounds) => {
          const home = BrowserWindow.getAllWindows().find(
            (w) => !w.isDestroyed() && !w.webContents.getURL().includes('entries/updater'),
          );
          home?.setBounds(bounds);
        }, originalBounds);
      }
    }
  });
});
