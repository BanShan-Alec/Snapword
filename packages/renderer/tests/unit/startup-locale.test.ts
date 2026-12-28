import { DEFAULT_LANGUAGE } from '@app/shared/constants/preferences';
import { i18n } from '@lingui/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  activateStartupLocale,
  activateStartupLocaleSafely,
  activateStartupLocaleSync,
  resolveStartupLocale,
} from '@/lib/startup-locale';
import * as i18nModule from '@/locales/i18n';
import { activateLocaleSync } from '@/locales/i18n';
import { useAppStore } from '@/stores/useAppStore';

const SAMPLE_MESSAGES = {
  'zh-CN': { 检查更新: '检查更新' },
  'en-US': { 检查更新: 'Check for updates' },
};

function stubBrowserGlobals(search: string, navigatorLanguage = 'en-US') {
  vi.stubGlobal('window', { location: { search } });
  vi.stubGlobal('navigator', { language: navigatorLanguage });
  vi.stubGlobal('document', { documentElement: { lang: 'zh-CN' } });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useAppStore.getState().setLanguage(DEFAULT_LANGUAGE);
});

describe('resolveStartupLocale', () => {
  it('reads the startup language query, writes it into store and resolves locale synchronously', () => {
    stubBrowserGlobals('?language=en-US');

    expect(resolveStartupLocale()).toBe('en-US');
    expect(useAppStore.getState().language).toBe('en-US');
    expect(document.documentElement.lang).toBe('zh-CN');
  });

  it('falls back to the default language when the query value is missing or invalid', () => {
    stubBrowserGlobals('?language=fr-FR');
    expect(resolveStartupLocale()).toBe(DEFAULT_LANGUAGE);
    expect(useAppStore.getState().language).toBe(DEFAULT_LANGUAGE);

    stubBrowserGlobals('');
    expect(resolveStartupLocale()).toBe(DEFAULT_LANGUAGE);
    expect(useAppStore.getState().language).toBe(DEFAULT_LANGUAGE);
  });

  it('resolves system mode against the renderer system locale while keeping mode in store', () => {
    stubBrowserGlobals('?language=system', 'en-GB');
    expect(resolveStartupLocale()).toBe('en-US');
    expect(useAppStore.getState().language).toBe('system');
  });
});

describe('activateLocaleSync / activateStartupLocaleSync', () => {
  it('loads, activates and updates document lang synchronously before returning', () => {
    stubBrowserGlobals('?language=en-US');
    const activateSpy = vi.spyOn(i18nModule, 'dynamicActivate');

    activateStartupLocaleSync(SAMPLE_MESSAGES);

    expect(i18n.locale).toBe('en-US');
    expect(i18n._('检查更新')).toBe('Check for updates');
    expect(document.documentElement.lang).toBe('en-US');
    expect(activateSpy).not.toHaveBeenCalled();
  });

  it('re-uses already registered catalogs without reloading them on dynamicActivate', async () => {
    const registerSpy = vi.spyOn(i18n, 'load');
    activateLocaleSync('en-US', SAMPLE_MESSAGES['en-US']);
    const callsAfterFirstLoad = registerSpy.mock.calls.length;

    await i18nModule.dynamicActivate('en-US');

    expect(registerSpy.mock.calls.length).toBe(callsAfterFirstLoad);
    expect(i18n.locale).toBe('en-US');
  });
});

describe('activateStartupLocale (home entry dynamic chunk)', () => {
  it('awaits dynamic language chunk activation for the query locale before resolving', async () => {
    stubBrowserGlobals('?language=en-US', 'zh-CN');
    const dynamicSpy = vi
      .spyOn(i18nModule, 'dynamicActivate')
      .mockImplementation(async (locale) => {
        i18n.load(locale, SAMPLE_MESSAGES[locale]);
        i18n.activate(locale);
      });

    await activateStartupLocale();

    expect(dynamicSpy).toHaveBeenCalledTimes(1);
    expect(dynamicSpy).toHaveBeenCalledWith('en-US');
    expect(i18n.locale).toBe('en-US');
    expect(useAppStore.getState().language).toBe('en-US');
  });
});

describe('activateStartupLocaleSafely (首帧语言包加载失败兜底)', () => {
  it('语言包 chunk 加载 reject 时记录英文错误日志并正常 resolve 不抛出', async () => {
    stubBrowserGlobals('?language=en-US', 'zh-CN');
    const loadError = new Error('chunk network offline');
    vi.spyOn(i18nModule, 'dynamicActivate').mockRejectedValue(loadError);
    const errorLog = vi.fn();
    vi.stubGlobal('logger', { error: errorLog, warn: vi.fn(), info: vi.fn(), debug: vi.fn() });

    await expect(activateStartupLocaleSafely()).resolves.toBeUndefined();

    expect(errorLog).toHaveBeenCalledTimes(1);
    expect(errorLog.mock.calls[0]?.[0]).toBe('Failed to activate startup locale');
    expect(errorLog.mock.calls[0]?.[1]).toBe(loadError);
    expect(useAppStore.getState().language).toBe('en-US');
  });

  it('语言包正常激活时不记录错误日志并 resolve', async () => {
    stubBrowserGlobals('?language=en-US', 'zh-CN');
    vi.spyOn(i18nModule, 'dynamicActivate').mockResolvedValue(undefined);
    const errorLog = vi.fn();
    vi.stubGlobal('logger', { error: errorLog, warn: vi.fn(), info: vi.fn(), debug: vi.fn() });

    await expect(activateStartupLocaleSafely()).resolves.toBeUndefined();
    expect(errorLog).not.toHaveBeenCalled();
  });
});
