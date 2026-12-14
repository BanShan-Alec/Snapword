import { configSchema, DEFAULT_CONFIG, updateConfigInputSchema } from '@app/shared/schemas/config';
import { describe, expect, it } from 'vitest';

const legacyFlatFields = {
  apiBaseUrl: 'https://token.sensenova.cn/v1',
  apiModel: 'sensenova-6.8-flash-lite',
  apiTemperature: 0.7,
  apiTimeoutMs: 60000,
  judgeProvider: 'typesafe',
  judgeBaseUrl: 'https://api.typesafe.ai',
  judgeModel: 'jev-latest',
  apiKeyStatus: { configured: true, masked: 'sk-****7890', source: 'saved' },
  judgeKeyStatus: { configured: false, masked: '', source: 'unset' },
} as const;

const newShape = {
  providers: [
    {
      id: 'p-1',
      name: 'OpenRouter',
      protocol: 'openai-compatible',
      baseUrl: 'https://openrouter.ai/api/v1',
      models: ['openai/gpt-4.1-mini'],
      apiKeyStatus: {
        configured: true,
        masked: 'sk-****7890',
        source: 'saved',
      },
    },
  ],
  primaryModel: { providerId: 'p-1', modelId: 'openai/gpt-4.1-mini' },
  judgeModel: null,
};

describe('应用配置 Schema · 服务商池与场景指派（ADR-0013）', () => {
  it('默认配置为空服务商池 + 双 null 指派（judgeModel=null 即跟随主翻译模型）', () => {
    expect(DEFAULT_CONFIG.providers).toEqual([]);
    expect(DEFAULT_CONFIG.primaryModel).toBe(null);
    expect(DEFAULT_CONFIG.judgeModel).toBe(null);
  });

  it('解析新结构：providers / primaryModel / judgeModel', () => {
    const parsed = configSchema.parse(newShape);
    expect(parsed.providers).toHaveLength(1);
    expect(parsed.providers[0]?.apiKeyStatus.configured).toBe(true);
    expect(parsed.primaryModel).toEqual({
      providerId: 'p-1',
      modelId: 'openai/gpt-4.1-mini',
    });
    expect(parsed.judgeModel).toBe(null);
  });

  it('旧版平铺字段被 Zod 静默剥离，不报错、不出现在解析结果中', () => {
    const parsed: Record<string, unknown> = configSchema.parse(legacyFlatFields);
    // 运行时契约：解析产物不含任何旧平铺键（AppConfig 兼容视图只是类型垫片，
    // parse 产物本身即新形状）
    expect('apiBaseUrl' in parsed).toBe(false);
    expect('apiModel' in parsed).toBe(false);
    expect('apiTemperature' in parsed).toBe(false);
    expect('apiTimeoutMs' in parsed).toBe(false);
    expect('judgeProvider' in parsed).toBe(false);
    expect('judgeBaseUrl' in parsed).toBe(false);
    expect(parsed.judgeModel).toBe(null); // 旧字符串字段被剥离后落到新 null 默认值
    expect('apiKeyStatus' in parsed).toBe(false);
    expect('judgeKeyStatus' in parsed).toBe(false);
    // 剥离的同时新字段取默认值（空池 + 未指派）
    expect(parsed.providers).toEqual([]);
    expect(parsed.primaryModel).toBe(null);
  });

  it('旧配置异常形态（数组）不触发整配置重置：降级为 null 而非 safeParse 失败', () => {
    // 手动编辑或异常同步产生的数组形态旧值，preprocess 应一并降级为 null
    const parsed = configSchema.safeParse({
      ...legacyFlatFields,
      primaryModel: ['prov-1', 'gpt-4.1'],
      judgeModel: ['prov-2', 'jev-latest'],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.primaryModel).toBe(null);
      expect(parsed.data.judgeModel).toBe(null);
    }
  });

  it('judgeModel 可显式指派独立小模型，也可回退 null（跟随主翻译模型）', () => {
    const withJudge = configSchema.parse({
      ...newShape,
      judgeModel: { providerId: 'p-2', modelId: 'gemini-2.5-flash-lite' },
    });
    expect(withJudge.judgeModel).toEqual({
      providerId: 'p-2',
      modelId: 'gemini-2.5-flash-lite',
    });

    const backToNull = configSchema.parse({ ...newShape, judgeModel: null });
    expect(backToNull.judgeModel).toBe(null);
  });

  it('非法指派结构被拒绝：悬空 ModelRef / 非法协议 / 模型 ID 空串', () => {
    expect(
      configSchema.safeParse({
        ...newShape,
        primaryModel: { providerId: 'p-x', modelId: '' },
      }).success,
    ).toBe(false);
    expect(
      configSchema.safeParse({
        providers: [
          {
            id: 'p-1',
            name: 'bad',
            protocol: 'anthropic',
            baseUrl: 'https://x.example.com',
            models: [],
          },
        ],
      }).success,
    ).toBe(false);
  });

  it('剪贴板兜底模式：旧配置缺省时静默回填 preview（spec #93）', () => {
    expect(configSchema.parse({}).clipboardFallbackMode).toBe('preview');
  });

  it('剪贴板兜底模式：preview / auto 均被接受，非法枚举值被拒绝', () => {
    expect(configSchema.parse({ clipboardFallbackMode: 'auto' }).clipboardFallbackMode).toBe(
      'auto',
    );
    expect(configSchema.safeParse({ clipboardFallbackMode: 'always' }).success).toBe(false);
    expect(configSchema.safeParse({ clipboardFallbackMode: '' }).success).toBe(false);
  });

  it('剪贴板兜底模式可经 updateConfigInputSchema 部分更新，未传时不出现在解析结果', () => {
    expect(updateConfigInputSchema.parse({ clipboardFallbackMode: 'auto' })).toEqual({
      clipboardFallbackMode: 'auto',
    });
    expect(updateConfigInputSchema.parse({ theme: 'dark' })).toEqual({ theme: 'dark' });
  });

  it('更新入参：普通字段可部分更新，旧平铺字段与 apiKey/judgeApiKey 单向写入被剥离', () => {
    const parsed = updateConfigInputSchema.parse({
      theme: 'dark',
      ...legacyFlatFields,
      apiKey: 'sk-new-key',
      judgeApiKey: '',
    } as Record<string, unknown>);
    expect(parsed.theme).toBe('dark');
    expect('apiBaseUrl' in parsed).toBe(false);
    expect('apiModel' in parsed).toBe(false);
    expect('apiTemperature' in parsed).toBe(false);
    expect('apiTimeoutMs' in parsed).toBe(false);
    expect('judgeProvider' in parsed).toBe(false);
    expect('judgeBaseUrl' in parsed).toBe(false);
    expect('judgeModel' in parsed).toBe(false);
    expect('apiKeyStatus' in parsed).toBe(false);
    expect('judgeKeyStatus' in parsed).toBe(false);
    expect('apiKey' in parsed).toBe(false);
    expect('judgeApiKey' in parsed).toBe(false);
  });
});
