import { translationInputSchema } from '@app/shared/schemas/translate';
import { describe, expect, it } from 'vitest';

describe('翻译入参 · 场景级模型覆写（ADR-0011）', () => {
  const base = { mode: 'word' as const, text: 'hello' };

  it('缺省不携带 modelOverride，沿用全局场景指派链路', () => {
    const parsed = translationInputSchema.parse(base);
    expect('modelOverride' in parsed).toBe(false);
  });

  it('携带合法 ModelRef 时原样透传', () => {
    const parsed = translationInputSchema.parse({
      ...base,
      modelOverride: { providerId: 'openai', modelId: 'gpt-4o-mini' },
    });
    expect(parsed.modelOverride).toEqual({
      providerId: 'openai',
      modelId: 'gpt-4o-mini',
    });
  });

  it('非法覆写结构被拒绝：缺 modelId 报错而非静默降级', () => {
    const result = translationInputSchema.safeParse({
      ...base,
      modelOverride: { providerId: 'openai' },
    });
    expect(result.success).toBe(false);
  });

  it('非法覆写结构被拒绝：多余字段被剥离', () => {
    const result = translationInputSchema.safeParse({
      ...base,
      modelOverride: { providerId: 'openai', modelId: 'gpt-4o-mini', extra: 1 },
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect('extra' in (result.data.modelOverride ?? {})).toBe(false);
    }
  });
});
