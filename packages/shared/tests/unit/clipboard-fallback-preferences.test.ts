import {
  CLIPBOARD_AUTO_TRANSLATE_MAX_CHARS,
  CLIPBOARD_FALLBACK_MODES,
  CLIPBOARD_PREVIEW_MAX_CHARS,
  DEFAULT_CLIPBOARD_FALLBACK_MODE,
  HOTKEY_DEDUPE_WINDOW_MS,
  TRANSLATION_CACHE_MAX_ITEMS,
} from '@app/shared/constants/preferences';
import { describe, expect, it } from 'vitest';

/**
 * spec #93 实施决策 §1 · 常量单点真源。
 * 期望值取自规格正文（独立真源），不复用实现里的字面量。
 */
describe('剪贴板兜底与请求去重常量契约', () => {
  it('剪贴板兜底模式仅两种，默认预览确认', () => {
    expect(CLIPBOARD_FALLBACK_MODES).toEqual(['preview', 'auto']);
    expect(DEFAULT_CLIPBOARD_FALLBACK_MODE).toBe('preview');
    expect(CLIPBOARD_FALLBACK_MODES).toContain(DEFAULT_CLIPBOARD_FALLBACK_MODE);
  });

  it('自动开译防呆上限 2000 字，卡片摘要截断上限 160 字', () => {
    expect(CLIPBOARD_AUTO_TRANSLATE_MAX_CHARS).toBe(2000);
    expect(CLIPBOARD_PREVIEW_MAX_CHARS).toBe(160);
  });

  it('热键节流窗口 300ms，本次运行缓存上限 200 条', () => {
    expect(HOTKEY_DEDUPE_WINDOW_MS).toBe(300);
    expect(TRANSLATION_CACHE_MAX_ITEMS).toBe(200);
  });
});
