import type { SupportedLocale } from '@app/shared/constants/preferences';
import type { Messages } from '@lingui/core';
// @ts-expect-error .po format is transformed by @lingui/vite-plugin at build time
import { messages as enUSMessages } from './en-US/messages.po';
// @ts-expect-error .po format is transformed by @lingui/vite-plugin at build time
import { messages as zhCNMessages } from './zh-CN/messages.po';

/**
 * 同步内联语言包（仅 updater 入口消费）。
 *
 * 更新窗口体量小、只有两个语种，静态打进入口后可在 React 挂载前同步激活：
 * 窗口 ready-to-show 即带完整目标语言文案，不暴露 Source-as-Key 中文首帧或空白帧。
 * home 入口有启动壳遮挡，继续走 locales/i18n.ts 的动态 chunk 按需加载。
 *
 * 内联白名单只承诺中英两个语种（zh-CN / en-US）的零闪烁：
 * - 新增第三语种时不要顺手在这里加 import；未内联语种接受首帧 Source-as-Key 中文闪烁，
 *   由挂载后的 `dynamicActivate` 异步切到目标语言即可（详见 lib/startup-locale.ts）。
 * - 只有某语种升级为「主力语种、要求零闪烁」时才显式加进白名单，并把本常量的
 *   `Record<SupportedLocale, Messages>` 类型同步调整为白名单穷举，避免加语种时被类型误伤。
 * - 重新评估时机：语种数达到 5 个左右，或单语种 catalog 涨到首帧多出约 50KB gzip 时，
 *   改为「按语种懒加载 + 渲染就绪后再 show 窗口」方案，而不是继续扩大内联。
 */
export const PRELOADED_MESSAGES: Record<SupportedLocale, Messages> = {
  // 白名单策略见上方注释：目前仅承诺中英首帧同步
  'en-US': enUSMessages,
  'zh-CN': zhCNMessages,
};
