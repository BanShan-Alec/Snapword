/**
 * 安静文字空态类名契约（DESIGN.md §7「空态」）。
 *
 * 只用墨阶文字 + 留白表达「这里暂时没有内容」，不带灰盒插画、不带卡片底与边框；
 * 需要引导时由业务侧传入一个安静文字按钮。
 */
export const EMPTY_STATE_TEXT_CLASS =
  'flex flex-col items-center gap-1 py-8 text-center text-foreground-secondary';

/** 空态标题：正文级墨阶，不用加粗大字 */
export const EMPTY_STATE_TITLE_CLASS = 'text-sm text-foreground';

/** 空态说明：弱化墨阶，与标题保持一行间距 */
export const EMPTY_STATE_DESCRIPTION_CLASS = 'text-xs text-foreground-muted';
