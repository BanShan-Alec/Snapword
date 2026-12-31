import { parseLanguageMode } from '@app/shared/constants/preferences';
import { STARTUP_LANGUAGE_QUERY_KEY } from '@app/shared/constants/windows';
import type { BrowserWindow } from 'electron';
import { getAppConfigStore } from '../config.module';

/**
 * 统一加载窗口渲染入口，并注入首帧语言查询参数（避免首帧回退 Source-as-Key 中文）。
 */
export async function loadWindowRenderer(
  browserWindow: BrowserWindow,
  renderer: { path: string } | URL,
): Promise<void> {
  const startupLanguage = parseLanguageMode(getAppConfigStore().get('language'));

  if (renderer instanceof URL) {
    const url = new URL(renderer.href);
    url.searchParams.set(STARTUP_LANGUAGE_QUERY_KEY, startupLanguage);
    await browserWindow.loadURL(url.href);
  } else {
    await browserWindow.loadFile(renderer.path, {
      query: { [STARTUP_LANGUAGE_QUERY_KEY]: startupLanguage },
    });
  }
}
