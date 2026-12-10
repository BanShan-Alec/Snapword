/**
 * Lucide 图标体系常量（DESIGN.md §2「图标规范」）。
 *
 * - 尺寸只走 14 / 16 / 20 三档，随字阶（13 / 14 / 18）微调，禁止奇数 px 与任意值；
 * - 线宽固定 1.75：极简圆头线性，既不是后台风 1px 细线，也不是插画风 2.5px 粗线。
 */
export const ICON_SIZE_STEPS = Object.freeze({
  sm: 14,
  md: 16,
  lg: 20,
} as const);

export type IconSize = keyof typeof ICON_SIZE_STEPS;

export const ICON_STROKE_WIDTH = 1.75;
