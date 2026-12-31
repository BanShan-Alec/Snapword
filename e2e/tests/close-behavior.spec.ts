import fs from 'node:fs';
import path from 'node:path';
import { IPC_CHANNELS } from '../../packages/shared/src/constants/ipc-channels';
import type { ElectronApi } from '../../packages/shared/src/types/api';
import { launchElectronApp } from '../helpers/electron';
import { expect, test } from '../helpers/fixture';

type WindowWithElectronApi = Window & { api?: ElectronApi };

async function closeHomeWindow(
  electronApp: Awaited<ReturnType<typeof launchElectronApp>>['electronApp'],
) {
  await electronApp.evaluate(({ BrowserWindow }) => {
    const homeWindow = BrowserWindow.getAllWindows().find(
      (window) => !window.isDestroyed() && !window.webContents.getURL().includes('entries/updater'),
    );
    homeWindow?.close();
  });
}

async function setChineseLanguage(page: import('@playwright/test').Page) {
  await page.evaluate(async (channel) => {
    const api = (window as unknown as WindowWithElectronApi).api;
    await api?.[channel]?.({ language: 'zh-CN' });
  }, IPC_CHANNELS.CONFIG_UPDATE);
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
}

async function homeWindowExists(
  electronApp: Awaited<ReturnType<typeof launchElectronApp>>['electronApp'],
) {
  // 防御竞态：窗口销毁与 getAllWindows 快照之间可能交错，
  // 已销毁窗口再读 webContents 会抛 "Object has been destroyed"（CI 上必现）
  return electronApp.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().some((window) => {
      if (window.isDestroyed()) {
        return false;
      }
      try {
        return !window.webContents.getURL().includes('entries/updater');
      } catch {
        return false;
      }
    }),
  );
}

test.describe('首次关闭确认', () => {
  test('选择关闭窗口后销毁主窗口并保留托盘进程', async () => {
    const ctx = await launchElectronApp();
    try {
      await expect(ctx.page.locator('body')).toHaveClass(/app-startup-ready/, {
        timeout: 10_000,
      });
      await setChineseLanguage(ctx.page);
      await closeHomeWindow(ctx.electronApp);
      const dialog = ctx.page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('关闭后应用留在托盘');
      await expect(ctx.page.locator('.ant-modal-centered')).toHaveCount(1);
      const trayAction = ctx.page.getByRole('button', { name: /留在托盘/ });
      await expect(trayAction).toBeFocused();
      await closeHomeWindow(ctx.electronApp);
      await expect(ctx.page.locator('.ant-modal')).toHaveCount(1);
      // 该点击会同步触发窗口销毁：用 evaluate 派发 DOM click，避免 Playwright
      // 在动作收尾阶段发现 page 已关闭而抛「Target page ... closed」（CI 时序竞态）
      await trayAction.evaluate((el: HTMLElement) => el.click());

      await expect.poll(() => homeWindowExists(ctx.electronApp), { timeout: 5_000 }).toBe(false);
      // 配置落盘发生在关闭处理链中，轮询等待文件可见
      await expect
        .poll(() => {
          try {
            return JSON.parse(
              fs.readFileSync(path.join(ctx.tempUserDataDir, 'config.json'), 'utf-8'),
            ).closeBehaviorConfirmed;
          } catch {
            return false;
          }
        })
        .toBe(true);
      const savedConfig = JSON.parse(
        fs.readFileSync(path.join(ctx.tempUserDataDir, 'config.json'), 'utf-8'),
      );
      expect(savedConfig.minimizeToTray).toBe(true);
      expect(savedConfig.closeBehaviorConfirmed).toBe(true);

      expect(await ctx.electronApp.evaluate(({ app }) => app.isReady())).toBe(true);
    } finally {
      await ctx.cleanup();
    }
  });

  test('取消不保存选择，下一次关闭再次询问', async () => {
    const ctx = await launchElectronApp();
    try {
      await expect(ctx.page.locator('body')).toHaveClass(/app-startup-ready/, {
        timeout: 10_000,
      });
      await setChineseLanguage(ctx.page);
      await closeHomeWindow(ctx.electronApp);
      const dialog = ctx.page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await ctx.page.keyboard.press('Escape');
      await expect(dialog).toBeVisible();
      await ctx.page.locator('.ant-modal-mask').dispatchEvent('click');
      await expect(dialog).toBeVisible();
      expect(await homeWindowExists(ctx.electronApp), '遮罩点击与 Esc 均不得关闭主窗口').toBe(true);
      // #84 起首次关闭确认弹窗 `closable: false`：没有右上角关闭叉，只能经底栏按钮作答
      await expect(ctx.page.locator('.ant-modal-close')).toHaveCount(0);
      await ctx.page.getByRole('button', { name: '取消', exact: true }).click();
      await expect(ctx.page.getByRole('dialog')).toBeHidden();
      expect(await homeWindowExists(ctx.electronApp)).toBe(true);

      const configPath = path.join(ctx.tempUserDataDir, 'config.json');
      const savedConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      expect(savedConfig.closeBehaviorConfirmed).toBe(false);

      await closeHomeWindow(ctx.electronApp);
      await expect(ctx.page.getByRole('dialog')).toBeVisible();
    } finally {
      await ctx.cleanup();
    }
  });

  test('下载中选择退出应用会取消下载并结束进程', async () => {
    const ctx = await launchElectronApp();
    try {
      await expect(ctx.page.locator('body')).toHaveClass(/app-startup-ready/, {
        timeout: 10_000,
      });
      await setChineseLanguage(ctx.page);
      await ctx.electronApp.evaluate(() => {
        (globalThis as any).__updaterMock?.emit({ type: 'progress', percent: 30 });
      });
      const state = await ctx.electronApp.evaluate(() => {
        return (globalThis as any).__updaterService?.getState();
      });
      expect(state).toBe('downloading');

      await closeHomeWindow(ctx.electronApp);
      await expect(ctx.page.getByRole('dialog')).toBeVisible();
      // 同上：该点击触发应用退出，改用 evaluate 派发避免 page-closed 竞态
      await ctx.page
        .getByRole('button', { name: '退出应用', exact: true })
        .evaluate((el: HTMLElement) => el.click());

      await ctx.electronApp.waitForEvent('close', { timeout: 10_000 });
    } finally {
      await ctx.cleanup();
    }
  });
});
