import { IPC_CHANNELS } from '../../packages/shared/src/constants/ipc-channels';
import type { ElectronApi } from '../../packages/shared/src/types/api';
import { expect, test } from '../helpers/fixture';

type WindowWithElectronApi = Window & { api?: ElectronApi };

/**
 * 生词本软删除契约（#79 / spec #74）：
 * 单条删除直进「无阻断确认 + 画布底部居中 5 秒撤销条」，撤销条以生词本画布为定位锚、
 * 只占底部窄带（不遮挡列表与详情主操作），且生词本内不再挂载术语表二级编辑界面
 * （已迁至设置第 5 组，见 visual-contract.spec.ts 的 7 选 1 单页骨架）。
 */
test.describe('生词本单条删除：无阻断确认 + 画布底部撤销条不遮挡', () => {
  test('删除不弹阻断确认、撤销条居中且只占底部窄带、撤销可恢复，术语表二级入口已移除', async ({
    page,
  }) => {
    const ids = await page.evaluate(async (channel) => {
      const api = (window as unknown as WindowWithElectronApi).api;
      const saved: number[] = [];
      for (const word of ['ephemeral', 'serendipity']) {
        const res = await api?.[channel]?.({
          word,
          contextSense: '瞬态的；短暂存在的',
          senses: [{ pos: 'adj.', def: '短暂的；朝生暮死的；瞬息的' }],
          tags: ['k8s'],
        });
        if (res?.success) saved.push(res.data.record.id);
      }
      return saved;
    }, IPC_CHANNELS.VOCABULARY_SAVE);
    expect(ids.length, '两条生词均须写入成功').toBe(2);
    const [deletedId, survivorId] = ids;

    try {
      await page.locator('[data-testid="nav-vocabulary"]').click();
      const deletedRow = page.locator(`[data-testid="vocab-row-${deletedId}"]`);
      const survivorRow = page.locator(`[data-testid="vocab-row-${survivorId}"]`);
      await expect(deletedRow).toBeVisible();
      await expect(survivorRow).toBeVisible();

      await deletedRow.click();
      await expect(page.locator('[data-testid="vocab-detail-word"]')).toContainText('ephemeral');

      await page.locator('[data-testid="vocab-delete-btn"]').click();

      // 无阻断确认：不出现 antd 弹窗、不出现 alertdialog，行立即消失
      await expect(page.locator('.ant-modal')).toHaveCount(0);
      await expect(page.locator('[role="alertdialog"]')).toHaveCount(0);
      await expect(deletedRow).toHaveCount(0);

      // 5 秒撤销条：role=status（非模态可操作）、含词名与倒计时
      const undoBar = page.locator('[data-testid="vocabulary-undo-bar"]');
      await expect(undoBar).toBeVisible();
      await expect(undoBar).toHaveAttribute('role', 'status');
      await expect(undoBar).toContainText('ephemeral');
      await expect(page.locator('[data-testid="vocabulary-undo-countdown"]')).toHaveText(/^\d+s$/);

      // 几何契约：以生词本画布（不是整窗）为定位锚，水平居中、完整落在画布内、只占底部窄带
      const geometry = await page.evaluate(() => {
        const canvas = document.querySelector<HTMLElement>('[data-testid="vocabulary-view"]');
        const bar = document.querySelector<HTMLElement>('[data-testid="vocabulary-undo-bar"]');
        if (!canvas || !bar) return null;
        const c = canvas.getBoundingClientRect();
        const b = bar.getBoundingClientRect();
        return {
          canvasCenterX: c.left + c.width / 2,
          canvasTop: c.top,
          canvasBottom: c.bottom,
          canvasHeight: c.height,
          canvasLeft: c.left,
          canvasRight: c.right,
          barCenterX: b.left + b.width / 2,
          barTop: b.top,
          barBottom: b.bottom,
          barLeft: b.left,
          barRight: b.right,
          barHeight: b.height,
        };
      });
      expect(geometry).not.toBeNull();
      expect(
        Math.abs((geometry?.barCenterX ?? 0) - (geometry?.canvasCenterX ?? 0)),
        '撤销条须水平居中于生词本画布',
      ).toBeLessThanOrEqual(2);
      expect(geometry?.barLeft ?? 0).toBeGreaterThanOrEqual((geometry?.canvasLeft ?? 0) - 0.5);
      expect(geometry?.barRight ?? 0).toBeLessThanOrEqual((geometry?.canvasRight ?? 0) + 0.5);
      expect(geometry?.barBottom ?? 0).toBeLessThanOrEqual((geometry?.canvasBottom ?? 0) + 0.5);
      // 只占底部窄带：上沿不得越过画布中线，绝不压住列表与详情的主操作区
      expect(
        (geometry?.barTop ?? 0) - (geometry?.canvasTop ?? 0),
        '撤销条上沿须位于画布中线以下（不遮挡上半区）',
      ).toBeGreaterThan((geometry?.canvasHeight ?? 0) / 2);
      expect(geometry?.barHeight ?? 0, '撤销条高度须为单行窄带').toBeLessThanOrEqual(64);

      // 不遮挡验证：撤销条在场时，另一条生词仍可被正常点选（未被浮层拦截）
      await survivorRow.click();
      await expect(page.locator('[data-testid="vocab-detail-word"]')).toContainText('serendipity');

      // 撤销恢复：被删词条回到列表，撤销条消失
      await page.locator('[data-testid="vocabulary-undo-btn"]').click();
      await expect(deletedRow).toBeVisible();
      await expect(undoBar).toHaveCount(0);

      // 术语表二级入口已从生词本彻底移除（#79）：语境侧栏不再有 tab 按钮，
      // 术语表编辑 UI 只存在于设置第 5 组
      await expect(page.locator('[data-testid="vocab-tab-glossary"]')).toHaveCount(0);
      await expect(page.locator('[data-testid="vocab-tab-words"]')).toHaveCount(0);
      await expect(page.locator('[data-testid="vocabulary-view"]')).toBeVisible();
      await expect(page.locator('[data-testid="vocab-list-col"]')).toBeVisible();
      await expect(page.locator('[data-testid="glossary-term-input"]')).toHaveCount(0);
      await expect(page.locator('[data-testid="glossary-settings-card"]')).toHaveCount(0);
    } finally {
      await page.evaluate(async (channel) => {
        const api = (window as unknown as WindowWithElectronApi).api;
        await api?.[channel]?.();
      }, IPC_CHANNELS.VOCABULARY_CLEAR);
    }
  });
});
