import { IPC_CHANNELS } from '../../packages/shared/src/constants/ipc-channels';
import { expect, test } from '../helpers/fixture';
import { openUpdaterWindow } from '../helpers/navigation';

async function destroyUpdaterWindows(electronApp: import('@playwright/test').ElectronApplication) {
  await electronApp.evaluate(({ BrowserWindow }) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && win.webContents.getURL().includes('entries/updater')) {
        win.destroy();
      }
    }
  });
}

/**
 * 回归（上游 #154 移植）：英文语言模式下冷启动打开更新窗口，首帧即为英文，不闪中文源文案。
 *
 * 观测由 context.addInitScript 在文档生命周期起点安装 MutationObserver + 5ms 采样，
 * 覆盖 React 挂载前后整段生命周期；本地纸感结构断言取 Topbar 标题、应用更新小节 aria-label
 * 与右上角 Close 按钮，不依赖上游骨架占位 DOM。
 */
test('英文模式下打开更新窗口首帧即为英文，不闪中文', async ({ page, electronApp }) => {
  await destroyUpdaterWindows(electronApp);

  try {
    await page.evaluate(async (channel) => {
      await (window as any).api?.[channel]?.({ language: 'en-US' });
    }, IPC_CHANNELS.CONFIG_UPDATE);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');

    // 主窗口同样由主进程在创建时写入首帧语言 query（与主题常量同源）
    const homeQueryLanguage = await page.evaluate(() =>
      new URL(window.location.href).searchParams.get('language'),
    );
    expect(['zh-CN', 'en-US', 'system']).toContain(homeQueryLanguage);

    await electronApp.context().addInitScript(() => {
      // context.addInitScript 为 worker 级共享 context 注入：只在更新窗口文档启用，避免污染后续用例页面
      if (!location.href.includes('entries/updater')) return;
      const CJK = /[\u4e00-\u9fff]/;
      const log: { lang: string; text: string }[] = [];
      (window as any).__i18nFlashLog = log;
      const scan = () => {
        const body = document.body;
        if (!body) return;
        const text = body.innerText || '';
        if (CJK.test(text) && log.length < 100) {
          log.push({
            lang: document.documentElement.lang,
            text: text.replace(/\s+/g, ' ').slice(0, 120),
          });
        }
      };
      const start = () => {
        const observer = new MutationObserver(scan);
        observer.observe(document.documentElement, {
          childList: true,
          subtree: true,
          characterData: true,
        });
        scan();
        const timer = setInterval(scan, 5);
        const stop = () => {
          observer.disconnect();
          clearInterval(timer);
        };
        // 首帧观测窗口足够（测试 1～2 秒内读取 log），5 秒后自动收尾定时器与 observer
        setTimeout(stop, 5000);
        window.addEventListener('beforeunload', stop);
      };
      if (document.documentElement) start();
      else document.addEventListener('DOMContentLoaded', start);
    });

    const updaterPage = await openUpdaterWindow(electronApp, page);

    expect(new URL(updaterPage.url()).searchParams.get('language')).toBe('en-US');
    await expect(updaterPage.locator('html')).toHaveAttribute('lang', 'en-US');
    await expect(updaterPage.getByText('About & Updates')).toBeVisible();
    await expect(updaterPage.locator('section[aria-label="App updates"]')).toBeVisible();
    await expect(updaterPage.getByRole('button', { name: 'Close' }).first()).toBeVisible();
    await updaterPage.waitForTimeout(300);

    const flashLog = await updaterPage.evaluate(() => (window as any).__i18nFlashLog);
    expect(flashLog).toEqual([]);
  } finally {
    // 还原共享 app 状态：重置 idle 供后续 updater 用例重新自动检查，销毁更新窗并恢复中文
    await electronApp.evaluate(() => {
      (globalThis as any).__updaterMock?.emit({ type: 'idle' });
    });
    await destroyUpdaterWindows(electronApp);
    await page.evaluate(async (channel) => {
      await (window as any).api?.[channel]?.({ language: 'zh-CN' });
    }, IPC_CHANNELS.CONFIG_UPDATE);
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
  }
});
