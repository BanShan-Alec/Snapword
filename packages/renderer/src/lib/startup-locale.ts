import {
  parseLanguageMode,
  resolveLocale,
  type SupportedLocale,
} from '@app/shared/constants/preferences';
import { STARTUP_LANGUAGE_QUERY_KEY } from '@app/shared/constants/windows';
import type { Messages } from '@lingui/core';
import { activateLocaleSync, dynamicActivate } from '@/locales/i18n';
import { useAppStore } from '@/stores/useAppStore';

/**
 * 读取主进程写入的首帧语言偏好（URL 查询参数，与首帧主题常量同置于 windows.ts），
 * 同步写进 store 并返回解析后的目标语种。
 *
 * 缺了这一步，首帧语言会回落 store 默认值（zh-CN），而真实偏好要等挂载后的
 * `IPC_CHANNELS.CONFIG_GET` 异步返回才生效——Source-as-Key 的源文案正是中文，英文模式下会先闪一帧中文。
 */
export function resolveStartupLocale(): SupportedLocale {
  const mode = parseLanguageMode(
    new URLSearchParams(window.location.search).get(STARTUP_LANGUAGE_QUERY_KEY),
  );
  useAppStore.getState().setLanguage(mode);
  return resolveLocale(mode, navigator.language);
}

/**
 * 首帧语言引导（动态 chunk，home 入口）：
 * React 挂载前等待语言包 Chunk 激活；启动壳遮住等待期。
 */
export async function activateStartupLocale(): Promise<void> {
  await dynamicActivate(resolveStartupLocale());
}

/**
 * 带兜底的首帧语言激活：语言包 Chunk 加载失败时落一条英文错误日志并正常 resolve，
 * 让 home 入口照常挂载 React（Lingui 回退 Source-as-Key 源文案），不卡在启动壳。
 */
export async function activateStartupLocaleSafely(): Promise<void> {
  try {
    await activateStartupLocale();
  } catch (error) {
    logger.error('Failed to activate startup locale', error);
  }
}

/**
 * 首帧语言引导（同步内联，updater 入口）：
 * 语言包已静态打包进入口，调用返回即完成激活，React 挂载即可渲染目标语言文案。
 *
 * 当前 updater 入口传入全量 PRELOADED_MESSAGES（仅中英两个语种）。
 * 若将来内联白名单收窄为部分语种：`resolveStartupLocale()` 仍必须无条件先执行（写 store），
 * 未内联语种不要直接 `activateLocaleSync`，改为 `void dynamicActivate(locale)` 异步加载，
 * 接受首帧 Source-as-Key 中文闪烁（届时参数类型相应放宽为 Partial<Record<SupportedLocale, Messages>>）。
 */
export function activateStartupLocaleSync(
  messagesByLocale: Record<SupportedLocale, Messages>,
): void {
  const locale = resolveStartupLocale();
  activateLocaleSync(locale, messagesByLocale[locale]);
}
