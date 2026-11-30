import { exceedsDragThreshold } from '@app/main/modules/window/card-geometry';
import { describe, expect, it } from 'vitest';

describe('卡片拖离自动防误关阈值（Issue #25 / #31）', () => {
  it('微小位移（未超过 6 DIP）不触发', () => {
    expect(exceedsDragThreshold({ x: 100, y: 100 }, { x: 103, y: 104 }, 6)).toBe(false);
    expect(exceedsDragThreshold({ x: 100, y: 100 }, { x: 100, y: 100 }, 6)).toBe(false);
  });

  it('明显拖拽（超过 6 DIP）触发一次判定为真', () => {
    expect(exceedsDragThreshold({ x: 100, y: 100 }, { x: 120, y: 100 }, 6)).toBe(true);
    expect(exceedsDragThreshold({ x: 100, y: 100 }, { x: 100, y: 92 }, 6)).toBe(true);
  });

  it('斜向拖拽使用欧氏距离', () => {
    // sqrt(5^2+5^2) ≈ 7.07 > 6
    expect(exceedsDragThreshold({ x: 0, y: 0 }, { x: 5, y: 5 }, 6)).toBe(true);
    // sqrt(4^2+4^2) ≈ 5.66 <= 6
    expect(exceedsDragThreshold({ x: 0, y: 0 }, { x: 4, y: 4 }, 6)).toBe(false);
  });
});
