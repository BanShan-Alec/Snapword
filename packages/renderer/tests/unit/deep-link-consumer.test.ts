import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { DeepLinkAction } from '@app/shared/schemas/deep-link';
import { describe, expect, it, vi } from 'vitest';
import { applyDeepLinkAction } from '@/lib/deep-link';
import {
  SETTINGS_SECTION_NAVIGATE_EVENT,
  SETTINGS_SECTION_STORAGE_KEY,
} from '@/lib/settings-sections';

const appSource = readFileSync(
  fileURLToPath(new URL('../../src/entries/home/App.tsx', import.meta.url)),
  'utf8',
);
const translationFeatureSource = readFileSync(
  fileURLToPath(new URL('../../src/features/translation/index.tsx', import.meta.url)),
  'utf8',
);

function createDeps() {
  const storageMap = new Map<string, string>();
  const storage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => {
      storageMap.set(key, value);
    }),
    removeItem: vi.fn((key: string) => {
      storageMap.delete(key);
    }),
  };
  const dispatchedEvents: Array<{ type: string; detail?: unknown }> = [];
  const targetWindow = {
    dispatchEvent: vi.fn((event: Event) => {
      dispatchedEvents.push({
        type: event.type,
        detail: (event as CustomEvent).detail,
      });
      return true;
    }),
  };
  const navigate = vi.fn();
  const setPendingTranslate = vi.fn();
  const focusTranslateInput = vi.fn();
  const translateSpy = vi.fn();

  return {
    storageMap,
    storage,
    dispatchedEvents,
    targetWindow,
    navigate,
    setPendingTranslate,
    focusTranslateInput,
    translateSpy,
  };
}

describe('主窗口深链消费契约（#155 / ADR-0018）', () => {
  it('vocabulary 动作导航到 /vocabulary 且不触发翻译', () => {
    const deps = createDeps();
    const consumed = new WeakSet<object>();

    const handled = applyDeepLinkAction({ type: 'vocabulary' }, deps, consumed);

    expect(handled).toBe(true);
    expect(deps.navigate).toHaveBeenCalledWith('/vocabulary');
    expect(deps.setPendingTranslate).not.toHaveBeenCalled();
    expect(deps.translateSpy).not.toHaveBeenCalled();
  });

  it('settings 无 section 时清除残留深链键并导航到 /settings', () => {
    const deps = createDeps();
    const consumed = new WeakSet<object>();
    deps.storageMap.set(SETTINGS_SECTION_STORAGE_KEY, 'models');

    applyDeepLinkAction({ type: 'settings' }, deps, consumed);

    expect(deps.storage.removeItem).toHaveBeenCalledWith(SETTINGS_SECTION_STORAGE_KEY);
    expect(deps.navigate).toHaveBeenCalledWith('/settings');
    expect(deps.dispatchedEvents).toHaveLength(0);
  });

  it('settings 带白名单 section 时复用 sessionStorage + 自定义事件并导航到 /settings', () => {
    const deps = createDeps();
    const consumed = new WeakSet<object>();

    applyDeepLinkAction({ type: 'settings', section: 'glossary' }, deps, consumed);

    expect(deps.storage.setItem).toHaveBeenCalledWith(SETTINGS_SECTION_STORAGE_KEY, 'glossary');
    expect(deps.dispatchedEvents).toEqual([
      { type: SETTINGS_SECTION_NAVIGATE_EVENT, detail: 'glossary' },
    ]);
    expect(deps.navigate).toHaveBeenCalledWith('/settings');
  });

  it('translate 动作仅填充文本、导航到 / 并聚焦输入框，翻译调用次数严格为 0', () => {
    const deps = createDeps();
    const consumed = new WeakSet<object>();

    applyDeepLinkAction(
      { type: 'translate', text: 'hello world', truncated: true },
      deps,
      consumed,
    );

    expect(deps.setPendingTranslate).toHaveBeenCalledWith({
      text: 'hello world',
      truncated: true,
    });
    expect(deps.navigate).toHaveBeenCalledWith('/');
    expect(deps.focusTranslateInput).toHaveBeenCalledTimes(1);
    expect(deps.translateSpy).not.toHaveBeenCalled();
  });

  it('粘性重放防重复消费：同一对象引用仅处理一次，新投递对象即使内容相同仍正常处理', () => {
    const deps = createDeps();
    const consumed = new WeakSet<object>();
    const action: DeepLinkAction = { type: 'vocabulary' };

    expect(applyDeepLinkAction(action, deps, consumed)).toBe(true);
    expect(applyDeepLinkAction(action, deps, consumed)).toBe(false);
    expect(deps.navigate).toHaveBeenCalledTimes(1);

    const freshAction: DeepLinkAction = { type: 'vocabulary' };
    expect(applyDeepLinkAction(freshAction, deps, consumed)).toBe(true);
    expect(deps.navigate).toHaveBeenCalledTimes(2);
  });

  it('源码接线契约：App.tsx 经 subscribeIpc 订阅深链，TranslationFeature 只填不译', () => {
    expect(appSource).toContain("subscribeIpc('deepLink.onAction'");
    expect(appSource).not.toMatch(/window\.api\.deepLink/);
    expect(appSource).toContain('applyDeepLinkAction');

    const deepLinkEffectSlice = translationFeatureSource.slice(
      translationFeatureSource.indexOf('if (pendingDeepLinkTranslate)'),
      translationFeatureSource.indexOf('// ⑦ 组件渲染'),
    );
    expect(deepLinkEffectSlice).toContain('handleTextChange');
    expect(deepLinkEffectSlice).toContain('setPendingDeepLinkTranslate(null)');
    expect(deepLinkEffectSlice).not.toContain('handleTranslate');
    expect(deepLinkEffectSlice).not.toContain("callIpc('translation.translate'");
  });
});
