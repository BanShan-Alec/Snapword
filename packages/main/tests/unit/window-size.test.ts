import { describe, expect, it } from 'vitest';
import {
  calculateAdaptiveInitialSize,
  calculateCenteredCoordinates,
  calculateUpdaterWindowSize,
  clampDimension,
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  resolveWindowBounds,
  UPDATER_WINDOW_HEIGHT,
  UPDATER_WINDOW_MIN_HEIGHT,
  UPDATER_WINDOW_MIN_WIDTH,
  UPDATER_WINDOW_WIDTH,
} from '../../src/modules/window/window-size';

describe('calculateUpdaterWindowSize (更新窗口小屏保护)', () => {
  it('大屏下采用基准 700×460', () => {
    const size = calculateUpdaterWindowSize({ width: 1920, height: 1032 });
    expect(size.width).toBe(UPDATER_WINDOW_WIDTH);
    expect(size.height).toBe(UPDATER_WINDOW_HEIGHT);
  });

  it('1366×768 @150%（工作区约 1092×512）下高度收缩到 85%，关闭钮不会被推出屏幕', () => {
    const size = calculateUpdaterWindowSize({ width: 1092, height: 512 });
    expect(size.height).toBe(435); // Math.floor(512 * 0.85)
    expect(size.height).toBeLessThan(512);
    expect(size.width).toBe(UPDATER_WINDOW_WIDTH);
  });

  it('工作区比基准更窄时宽度同步收缩', () => {
    const size = calculateUpdaterWindowSize({ width: 640, height: 900 });
    expect(size.width).toBe(608); // Math.floor(640 * 0.95)
  });

  it('极端狭小工作区下不低于更新窗口下限', () => {
    const size = calculateUpdaterWindowSize({ width: 400, height: 300 });
    expect(size.width).toBe(UPDATER_WINDOW_MIN_WIDTH);
    expect(size.height).toBe(UPDATER_WINDOW_MIN_HEIGHT);
  });
});

describe('window-size 纯算法模块', () => {
  describe('clampDimension', () => {
    it('在安全范围内保留原始值', () => {
      expect(clampDimension(900, 720, 1200)).toBe(900);
    });

    it('低于下限时提升至 minimum', () => {
      expect(clampDimension(600, 720, 1200)).toBe(720);
    });

    it('高于可用空间时截断至 available', () => {
      expect(clampDimension(1400, 720, 1200)).toBe(1200);
    });
  });

  describe('calculateAdaptiveInitialSize (自适应小屏留白)', () => {
    it('在 1080p @ 150% 缩放（逻辑 1280x672）下宽高按比例压降并受最小下限 960x640 保护', () => {
      const size = calculateAdaptiveInitialSize({ width: 1280, height: 672 });
      expect(size.width).toBe(1216); // Math.floor(1280 * 0.95) = 1216
      expect(size.height).toBe(MIN_WINDOW_HEIGHT); // Math.floor(672 * 0.85) = 571 -> 钳至 640
      expect(size.height).toBeLessThan(672);
      expect(size.height).toBeGreaterThanOrEqual(MIN_WINDOW_HEIGHT);
    });

    it('在 1366x768（逻辑 1366x720）笔记本屏幕下宽度满足 1280px，高度受最小下限 640px 保护', () => {
      const size = calculateAdaptiveInitialSize({ width: 1366, height: 720 });
      expect(size.width).toBe(DEFAULT_WINDOW_WIDTH); // Math.floor(1366 * 0.95) = 1297 -> 1280
      expect(size.height).toBe(MIN_WINDOW_HEIGHT); // Math.floor(720 * 0.85) = 612 -> 钳至 640
    });

    it('在标准 1080p @ 100%（工作区 1920x1032）大屏下采用默认 1280x800', () => {
      const size = calculateAdaptiveInitialSize({ width: 1920, height: 1032 });
      expect(size.width).toBe(DEFAULT_WINDOW_WIDTH);
      expect(size.height).toBe(DEFAULT_WINDOW_HEIGHT);
      expect(size.width).toBe(1280);
      expect(size.height).toBe(800);
    });

    it('在极窄临界屏幕（如 980x660）下严格截断在工作区可用尺寸内', () => {
      const size = calculateAdaptiveInitialSize({ width: 980, height: 660 });
      expect(size.width).toBeLessThanOrEqual(980);
      expect(size.height).toBeLessThanOrEqual(660);
      expect(size.width).toBe(MIN_WINDOW_WIDTH);
      expect(size.height).toBe(MIN_WINDOW_HEIGHT);
    });

    it('在极端狭小屏幕下不低于最小下限 minWidth/minHeight', () => {
      const size = calculateAdaptiveInitialSize({ width: 600, height: 400 });
      expect(size.width).toBe(MIN_WINDOW_WIDTH);
      expect(size.height).toBe(MIN_WINDOW_HEIGHT);
    });
  });

  describe('calculateCenteredCoordinates (工作区视觉居中)', () => {
    it('在标准工作区居中计算上下左右对称坐标', () => {
      const workArea = { x: 0, y: 0, width: 1920, height: 1032 };
      const size = { width: 1280, height: 800 };
      const { x, y } = calculateCenteredCoordinates(size, workArea);

      expect(x).toBe(Math.round((1920 - 1280) / 2)); // 320
      expect(y).toBe(Math.round((1032 - 800) / 2)); // 116

      // 验证上下留白绝对对称
      const topMargin = y - workArea.y;
      const bottomMargin = workArea.y + workArea.height - (y + size.height);
      expect(topMargin).toBe(bottomMargin);
    });

    it('窗口比工作区大时贴左上角，不产生负坐标（768p@200% 约 683×336）', () => {
      const workArea = { x: 0, y: 0, width: 683, height: 336 };

      // home 窗口下限 960×640：居中会得到负坐标，必须钳到 (0, 0)
      expect(calculateCenteredCoordinates({ width: 960, height: 640 }, workArea)).toEqual({
        x: 0,
        y: 0,
      });

      // 更新窗口 648×380：宽度还能居中，高度超界 → 贴顶
      expect(calculateCenteredCoordinates({ width: 648, height: 380 }, workArea)).toEqual({
        x: 18,
        y: 0,
      });
    });

    it('窗口恰与工作区等高时贴顶（y=0）而非居中为负', () => {
      const workArea = { x: 0, y: 40, width: 1280, height: 640 };
      const { y } = calculateCenteredCoordinates({ width: 960, height: 640 }, workArea);
      expect(y).toBe(40);
    });

    it('考虑副屏或任务栏偏移坐标（如顶部任务栏或副屏坐标偏移）', () => {
      const workArea = { x: 1920, y: 40, width: 1280, height: 680 };
      const size = { width: 1216, height: 640 };
      const { x, y } = calculateCenteredCoordinates(size, workArea);

      expect(x).toBe(1920 + Math.round((1280 - 1216) / 2));
      expect(y).toBe(40 + Math.round((680 - 640) / 2));
    });
  });

  describe('resolveWindowBounds (综合裁决与超屏保护)', () => {
    const laptop150Display = {
      workArea: { x: 0, y: 0, width: 1280, height: 672 },
    };

    it('初次启动（无持久化状态）自动计算 150% 缩放下的自适应尺寸与居中', () => {
      const bounds = resolveWindowBounds(undefined, laptop150Display);
      expect(bounds.width).toBe(1216);
      expect(bounds.height).toBe(640);
      expect(bounds.x).toBe(Math.round((1280 - 1216) / 2));
      expect(bounds.y).toBe(Math.round((672 - 640) / 2));
      expect(bounds.isMaximized).toBe(false);
    });

    it('Grill-me 核心决策：4K 拔屏切回小屏，超屏历史尺寸直接重置为自适应舒适尺寸并居中', () => {
      // 用户在外接 4K 屏曾拉到了 1600x1000
      const oversizedHistory = {
        width: 1600,
        height: 1000,
        x: 100,
        y: 100,
        isMaximized: false,
      };

      const bounds = resolveWindowBounds(oversizedHistory, laptop150Display);
      // 坚决不按 1280x672 强制撑死屏幕，而是直接重置回自适应尺寸！
      expect(bounds.width).toBe(1216);
      expect(bounds.height).toBe(640);
      expect(bounds.x).toBe(Math.round((1280 - 1216) / 2));
      expect(bounds.y).toBe(Math.round((672 - 640) / 2));
    });

    it('历史尺寸在小屏容纳范围内时，正常保留用户自定义尺寸', () => {
      const validHistory = {
        width: 1020,
        height: 650,
        x: 100,
        y: 10,
        isMaximized: false,
      };

      const bounds = resolveWindowBounds(validHistory, laptop150Display);
      expect(bounds.width).toBe(1020);
      expect(bounds.height).toBe(650);
      expect(bounds.x).toBe(100);
      expect(bounds.y).toBe(10);
    });

    it('历史坐标飞出屏幕边界时自动重新居中', () => {
      const outOfBoundsHistory = {
        width: 1020,
        height: 650,
        x: 3000, // 远离屏幕的脏坐标
        y: 2000,
        isMaximized: false,
      };

      const bounds = resolveWindowBounds(outOfBoundsHistory, laptop150Display);
      expect(bounds.width).toBe(1020);
      expect(bounds.height).toBe(650);
      expect(bounds.x).toBe(Math.round((1280 - 1020) / 2));
      expect(bounds.y).toBe(Math.round((672 - 650) / 2));
    });

    it('保留最大化标志', () => {
      const maximizedHistory = {
        width: 1020,
        height: 650,
        x: 100,
        y: 10,
        isMaximized: true,
      };

      const bounds = resolveWindowBounds(maximizedHistory, laptop150Display);
      expect(bounds.isMaximized).toBe(true);
    });
  });
});
