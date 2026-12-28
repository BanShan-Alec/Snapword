import { SUPPORTED_LOCALES, type SupportedLocale } from '@app/shared/constants/preferences';
import { i18n, type Messages } from '@lingui/core';
import type { Locale as AntdLocale } from 'antd/es/locale';
import enUS from 'antd/locale/en_US';
import zhCN from 'antd/locale/zh_CN';

export { SUPPORTED_LOCALES, type SupportedLocale };

const ANTD_LOCALES: Record<SupportedLocale, AntdLocale> = {
  'zh-CN': zhCN,
  'en-US': enUS,
};

export function getAntdLocale(locale: SupportedLocale): AntdLocale {
  return ANTD_LOCALES[locale] ?? zhCN;
}

/**
 * 已加载 catalog 的语种集合：入口首帧引导与 AppProviders 挂载/切换会重复调用，
 * 已加载的语种跳过动态 import 与 i18n.load，避免每次调用重复装载词条。
 */
const loadedLocales = new Set<SupportedLocale>();

function registerMessages(locale: SupportedLocale, messages: Messages): void {
  if (loadedLocales.has(locale)) {
    return;
  }
  i18n.load(locale, messages);
  loadedLocales.add(locale);
}

function activate(locale: SupportedLocale): void {
  i18n.activate(locale);

  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale;
  }
}

/**
 * 同步激活（调用方已静态内联语言包，如 updater 入口）：
 * 不经过动态 import，调用返回即可渲染目标语言
 */
export function activateLocaleSync(locale: SupportedLocale, messages: Messages): void {
  registerMessages(locale, messages);
  activate(locale);
}

/**
 * 运行时通过动态 import 按需加载语言包 Chunk，避免所有语种打包进主 Bundle
 */
export async function dynamicActivate(locale: SupportedLocale): Promise<void> {
  if (!loadedLocales.has(locale)) {
    if (locale === 'en-US') {
      // @ts-expect-error .po format is transformed by @lingui/vite-plugin at build time
      const { messages } = await import('./en-US/messages.po');
      registerMessages('en-US', messages);
    } else {
      // @ts-expect-error .po format is transformed by @lingui/vite-plugin at build time
      const { messages } = await import('./zh-CN/messages.po');
      registerMessages('zh-CN', messages);
    }
  }

  activate(locale);
}

export { i18n };
