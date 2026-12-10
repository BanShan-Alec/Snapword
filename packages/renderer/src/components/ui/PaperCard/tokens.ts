/**
 * 纸面分组卡类名契约（DESIGN.md §7「纸面内容块」）。
 *
 * 纯白纸面 + 1px 发丝线 + 10px 圆角，静态零投影、零位移；
 * 可点击场景由业务侧显式追加 hover/focus 反应，基础卡不再无条件加深边框。
 */
export const PAPER_CARD_CLASS = 'flex flex-col bg-paper border border-split rounded-card';

/** 卡片头部：统一内边距 + 底部发丝线，禁止各卡片各写一套 padding */
export const PAPER_CARD_HEADER_CLASS =
  'flex items-center gap-3 border-b border-split px-4 py-3 min-w-0';

/** 卡片主体：统一内边距 */
export const PAPER_CARD_BODY_CLASS = 'flex min-h-0 flex-1 flex-col px-4 py-3';
