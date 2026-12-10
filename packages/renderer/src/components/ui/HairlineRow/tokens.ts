/**
 * 发丝线分隔行类名契约（DESIGN.md §7「分隔与分组」）。
 *
 * 行本身透明无圆角、无卡片底，只用 1px 上发丝线表达分组；
 * 靠内边距制造呼吸感，禁止再叠加背景色块。
 */
export const HAIRLINE_ROW_CLASS =
  'flex items-center gap-3 border-t border-split bg-transparent px-4 py-3';

/** 分组首行不需要上发丝线（否则与外层卡片头部重复一条线） */
export const HAIRLINE_ROW_FIRST_CLASS = 'border-t-0';

/** 计算分隔行最终类名：首行去掉上发丝线 */
export function hairlineRowClass(options?: { first?: boolean; className?: string }): string {
  const classes = [HAIRLINE_ROW_CLASS];
  if (options?.first) {
    classes.push(HAIRLINE_ROW_FIRST_CLASS);
  }
  if (options?.className) {
    classes.push(options.className);
  }
  return classes.join(' ');
}
