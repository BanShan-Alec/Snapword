import type { Page } from '@playwright/test';
import { IPC_CHANNELS } from '../../packages/shared/src/constants/ipc-channels';
import type { ElectronApi } from '../../packages/shared/src/types/api';
import { openCardWindow } from '../helpers/card';
import { expect, test } from '../helpers/fixture';

type WindowWithTestBridge = Window & {
  api?: ElectronApi;
};

/**
 * 翻译卡片 440×320 内的「重译气泡」几何契约（ADR-0010 / DESIGN.md §4.2）。
 *
 * 这里取代了原先 `card-word-440x320.png` 的像素比对：气泡曾被固定 `h-[320px]`
 * 顶出 320 高视口而整体被裁切，因此改为断言真实 rect —— 气泡、角色/模型上弹菜单
 * 必须完整落在 440×320 的卡片视口内，且首行控件等高、根节点不裁切子元素。
 */

interface RectReadout {
  width: number;
  height: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

async function readRect(
  page: Page,
  selector: string,
): Promise<RectReadout & { vw: number; vh: number }> {
  const rect = await page.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      width: r.width,
      height: r.height,
      left: r.left,
      top: r.top,
      right: r.right,
      bottom: r.bottom,
      vw: window.innerWidth,
      vh: window.innerHeight,
    };
  }, selector);
  expect(rect, `${selector} 必须存在于卡片 DOM`).not.toBeNull();
  return rect as RectReadout & { vw: number; vh: number };
}

function expectInsideViewport(rect: RectReadout & { vw: number; vh: number }, label: string): void {
  expect(rect.width, `${label}: 宽度须为正值`).toBeGreaterThan(0);
  expect(rect.height, `${label}: 高度须为正值`).toBeGreaterThan(0);
  expect(rect.left, `${label}: 左边界不得越界`).toBeGreaterThanOrEqual(-0.5);
  expect(rect.top, `${label}: 上边界不得越界（不得被卡片顶边裁切）`).toBeGreaterThanOrEqual(-0.5);
  expect(rect.right, `${label}: 右边界不得越界`).toBeLessThanOrEqual(rect.vw + 0.5);
  expect(rect.bottom, `${label}: 下边界不得越界`).toBeLessThanOrEqual(rect.vh + 0.5);
}

test.describe
  .serial('翻译卡片重译气泡：440×320 内不裁切、同行等高、菜单上弹', () => {
    test('气泡与角色菜单完整落在卡片视口内，首行控件等高，Esc 先收菜单再收气泡', async ({
      electronApp,
      page,
    }) => {
      const cardPage = await openCardWindow(electronApp);
      try {
        await cardPage.locator('[data-retranslate-trigger="true"]').click();

        const bubble = cardPage.locator('[data-testid="card-retranslate-bubble"]');
        await expect(bubble).toBeVisible();
        await expect(bubble).toHaveAttribute('role', 'dialog');

        const bubbleRect = await readRect(cardPage, '[data-testid="card-retranslate-bubble"]');
        expectInsideViewport(bubbleRect, '重译气泡');

        // 根节点禁止 overflow 裁剪：角色/模型菜单靠 bottom-full 上弹，被裁即不可点
        const overflow = await bubble.evaluate((el) => {
          const style = getComputedStyle(el);
          return {
            overflowX: style.overflowX,
            overflowY: style.overflowY,
            maxHeightPx: Number.parseFloat(style.maxHeight),
          };
        });
        expect(overflow.overflowX).toBe('visible');
        expect(overflow.overflowY).toBe('visible');
        // 高度预算 = 视口 − 顶栏 38 − 底栏 40 − 与底栏间距 8（DESIGN.md §4.2）
        expect(
          Math.abs(overflow.maxHeightPx - (bubbleRect.vh - 86)),
          '气泡高度上限须按视口预算收敛到 vh-86',
        ).toBeLessThanOrEqual(1);

        // 首行「原文输入框 + 重译主按钮」同行等高（高度差 0px）
        const rowHeights = await bubble.evaluate((el) => {
          const input = el.querySelector<HTMLElement>('input');
          const primary = Array.from(el.querySelectorAll<HTMLElement>('button')).find(
            (btn) => btn.className.includes('ant-btn-primary') || btn.textContent?.includes('重译'),
          );
          const inputRect = input?.getBoundingClientRect();
          const buttonRect = primary?.getBoundingClientRect();
          return {
            inputHeight: inputRect?.height ?? null,
            buttonHeight: buttonRect?.height ?? null,
            inputTop: inputRect?.top ?? null,
            buttonTop: buttonRect?.top ?? null,
          };
        });
        expect(rowHeights.inputHeight).not.toBeNull();
        expect(rowHeights.buttonHeight).not.toBeNull();
        expect(
          Math.abs((rowHeights.inputHeight ?? 0) - (rowHeights.buttonHeight ?? 0)),
          '输入框与重译按钮须等高',
        ).toBeLessThanOrEqual(1);
        expect(
          Math.abs((rowHeights.inputTop ?? 0) - (rowHeights.buttonTop ?? 0)),
          '输入框与重译按钮须同行',
        ).toBeLessThanOrEqual(1);

        // 角色菜单向上弹出，且完整落在卡片视口内
        const personaTrigger = cardPage.locator('[data-testid="retranslate-persona-trigger"]');
        await personaTrigger.click();
        const personaMenu = cardPage.locator('[data-testid="retranslate-persona-menu"]');
        await expect(personaMenu).toBeVisible();
        const menuRect = await readRect(cardPage, '[data-testid="retranslate-persona-menu"]');
        expectInsideViewport(menuRect, '角色菜单');
        const triggerRect = await readRect(cardPage, '[data-testid="retranslate-persona-trigger"]');
        expect(menuRect.bottom, '角色菜单须向上弹出（贴在触发器上沿）').toBeLessThanOrEqual(
          triggerRect.top + 1,
        );

        // Esc 分层关闭：先收菜单，再收气泡，卡片本身不关
        await cardPage.keyboard.press('Escape');
        await expect(personaMenu).toHaveCount(0);
        await expect(bubble).toBeVisible();
        await cardPage.keyboard.press('Escape');
        await expect(bubble).toHaveCount(0);
        await expect(cardPage.locator('[data-lookup-phase]')).toBeVisible();
        await expect(cardPage.getByRole('heading', { name: 'ephemeral' })).toBeVisible();
      } finally {
        await cardPage.close();
        // 同一 worker 的 Electron 实例跨文件共享临时 userData：卡片翻译会写入历史表，
        // 不清就会把后续 command-palette 的「N / 500」基数顶偏
        await page.evaluate(async (channel) => {
          const api = (window as unknown as WindowWithTestBridge).api;
          await api?.[channel]?.();
        }, IPC_CHANNELS.HISTORY_CLEAR);
      }
    });
  });
