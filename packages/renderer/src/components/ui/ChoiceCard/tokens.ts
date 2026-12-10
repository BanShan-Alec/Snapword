/**
 * 可点击单选卡类名契约（DESIGN.md §7「选择卡」）。
 *
 * 选中态用中性墨色描边而非品牌栗棕实边：品牌色只留给唯一主按钮，
 * 选项被选中属于「当前位置」而非「主要动作」。
 */
export const CHOICE_CARD_STATE_CLASS = Object.freeze({
  idle: 'border-split bg-paper',
  selected: 'border-foreground bg-paper',
});

/** 基础外观：同心圆角卡 + 1px 描边 + 统一内边距，颜色状态由 CHOICE_CARD_STATE_CLASS 覆盖 */
export const CHOICE_CARD_BASE_CLASS =
  'flex w-full items-start gap-3 rounded-card border px-4 py-3 text-start transition-colors duration-150 cursor-pointer';

/** 计算单选卡最终类名 */
export function choiceCardClass(options: { selected: boolean; className?: string }): string {
  const classes = [
    CHOICE_CARD_BASE_CLASS,
    options.selected ? CHOICE_CARD_STATE_CLASS.selected : CHOICE_CARD_STATE_CLASS.idle,
  ];
  if (options.className) {
    classes.push(options.className);
  }
  return classes.join(' ');
}
