import { describe, expect, it } from 'vitest';
import { isSameOriginFrame } from '../../src/content/frame-origin';

/**
 * 跨源 frame 口径（规格 US 7 / #123 验收只承诺同源 iframe）：
 * 跨源 frame 不扫描、不提交分段，因此也不占用单次触发额度。
 */
describe('同源 frame 判定', () => {
  it('顶层 frame 与自身同源：照常翻译', () => {
    expect(isSameOriginFrame('https://example.com', 'https://example.com')).toBe(true);
  });

  it('同源 iframe 照常翻译', () => {
    expect(isSameOriginFrame('https://example.com', 'https://example.com')).toBe(true);
  });

  it('origin 不同视为跨源：保守跳过', () => {
    expect(isSameOriginFrame('https://ads.example', 'https://example.com')).toBe(false);
  });

  it('读不到顶层 origin（跨源访问被拒绝）即视为跨源：保守跳过', () => {
    expect(isSameOriginFrame('https://ads.example', null)).toBe(false);
    expect(isSameOriginFrame('https://ads.example', '')).toBe(false);
  });

  it('自身 origin 缺失（如沙箱 frame）保守跳过', () => {
    expect(isSameOriginFrame('', 'https://example.com')).toBe(false);
  });
});
