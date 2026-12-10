import { type ElectronApplication, expect, type Page } from '@playwright/test';

/**
 * 设置中心 7 分组 ID，与 `packages/renderer/src/features/settings/lib/settings-groups.ts`
 * 的 `SETTINGS_GROUP_IDS` 一一对应（#80 的「7 选 1 单页」骨架）。
 */
export const SETTINGS_GROUP_IDS = [
  'general',
  'capture',
  'models',
  'personas',
  'glossary',
  'backup',
  'diagnostics',
] as const;

export type SettingsGroupId = (typeof SETTINGS_GROUP_IDS)[number];

/** 设置单页 `data-testid` 命名约定（`settings-nav-<id>` / `settings-group-<id>`） */
export function settingsGroupTestId(groupId: SettingsGroupId): string {
  return `settings-group-${groupId}`;
}

/**
 * 进入设置中心并切到指定分组。
 *
 * #80 起设置页是「左侧 7 项目录 + 右侧单页」，锚点滚动式的
 * `[data-settings-section]` 全量渲染已不存在，因此所有需要某个分组控件的
 * 用例都必须先走这一次点击，而不是只点 `nav-settings` 就假设控件已在页面上。
 */
export async function gotoSettingsGroup(page: Page, groupId: SettingsGroupId): Promise<void> {
  await page.locator('[data-testid="nav-settings"]').click();
  const navItem = page.locator(`[data-testid="settings-nav-${groupId}"]`);
  await expect(navItem).toBeVisible();
  await navItem.click();
  await expect(navItem).toHaveAttribute('aria-current', 'page');
  await expect(page.locator(`[data-testid="${settingsGroupTestId(groupId)}"]`)).toBeVisible();
}

/**
 * 打开更新与关于窗口：已开着就复用，否则从设置第 7 组（更新与自检诊断）点「检查更新」拉起。
 *
 * 更新入口在 #83 之后只存在于诊断分组，原「设置页任意位置可见检查更新按钮」的假设失效。
 */
export async function openUpdaterWindow(
  electronApp: ElectronApplication,
  mainPage: Page,
): Promise<Page> {
  const existing = electronApp.windows().find((win) => win.url().includes('entries/updater'));
  if (existing) {
    return existing;
  }
  await gotoSettingsGroup(mainPage, 'diagnostics');
  const [updaterPage] = await Promise.all([
    electronApp.waitForEvent('window'),
    mainPage.getByRole('button', { name: /检查更新|Check for updates/ }).click(),
  ]);
  await updaterPage.waitForLoadState('domcontentloaded');
  return updaterPage;
}
