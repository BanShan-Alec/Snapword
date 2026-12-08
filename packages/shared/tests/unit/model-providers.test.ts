import {
  CUSTOM_PROVIDER_PRESET,
  MODEL_CAPABILITIES,
  MODEL_PROTOCOL_CAPABILITIES,
  MODEL_PROTOCOLS,
  MODEL_PROVIDER_PRESETS,
} from '@app/shared/constants/model-presets';
import {
  modelProviderDtoSchema,
  modelProviderSchema,
  modelRefSchema,
} from '@app/shared/schemas/model-providers';
import { describe, expect, it } from 'vitest';

describe('模型服务商池共享契约', () => {
  it('协议与能力枚举覆盖 ADR-0011 的两个内置协议', () => {
    expect(MODEL_PROTOCOLS).toEqual(['openai-compatible', 'typesafe-systemone']);
    expect(MODEL_CAPABILITIES).toEqual(['translate', 'judge']);
  });

  it('协议能力表：openai-compatible 支持翻译与决策，typesafe-systemone 仅支持决策', () => {
    expect(MODEL_PROTOCOL_CAPABILITIES['openai-compatible']).toEqual(['translate', 'judge']);
    expect(MODEL_PROTOCOL_CAPABILITIES['typesafe-systemone']).toEqual(['judge']);
  });

  it('内置 6 个主流预设模板 + 1 个自定义兼容模板', () => {
    expect(MODEL_PROVIDER_PRESETS).toHaveLength(6);
    const presetIds = MODEL_PROVIDER_PRESETS.map((preset) => preset.id);
    expect(presetIds).toEqual([
      'openai',
      'openrouter',
      'google-gemini',
      'deepseek',
      'ollama',
      'typesafe-systemone',
    ]);

    // 每个预设都携带可直接带入的 Base URL、协议与初始模型列表
    for (const preset of MODEL_PROVIDER_PRESETS) {
      expect(preset.protocol === 'typesafe-systemone' || preset.baseUrl.length > 0).toBe(true);
      expect(preset.models.length).toBeGreaterThan(0);
    }

    // Google Gemini 走官方 OpenAI 兼容端点（ADR-0011 §2 表格）
    const gemini = MODEL_PROVIDER_PRESETS.find((preset) => preset.id === 'google-gemini');
    expect(gemini?.baseUrl).toBe('https://generativelanguage.googleapis.com/v1beta/openai');

    // Ollama 本地免密钥
    const ollama = MODEL_PROVIDER_PRESETS.find((preset) => preset.id === 'ollama');
    expect(ollama?.apiKeyRequired).toBe(false);

    // TypeSafe System One 仅具备 judge 能力，因此预设协议为 typesafe-systemone
    const typeSafe = MODEL_PROVIDER_PRESETS.find((preset) => preset.id === 'typesafe-systemone');
    expect(typeSafe?.protocol).toBe('typesafe-systemone');

    // 自定义模板为 OpenAI 兼容空白草稿
    expect(CUSTOM_PROVIDER_PRESET.protocol).toBe('openai-compatible');
    expect(CUSTOM_PROVIDER_PRESET.baseUrl).toBe('');
    expect(CUSTOM_PROVIDER_PRESET.models).toEqual([]);
    expect(CUSTOM_PROVIDER_PRESET.apiKeyRequired).toBe(true);
  });

  it('ModelRef 拒绝空 providerId / modelId，接受完整指派', () => {
    expect(modelRefSchema.parse({ providerId: 'p-1', modelId: 'gpt-4.1-mini' })).toEqual({
      providerId: 'p-1',
      modelId: 'gpt-4.1-mini',
    });

    expect(modelRefSchema.safeParse({ providerId: '', modelId: 'm' }).success).toBe(false);
    expect(modelRefSchema.safeParse({ providerId: 'p', modelId: '' }).success).toBe(false);
    expect(modelRefSchema.safeParse({ providerId: 'p' }).success).toBe(false);
  });

  it('ModelProvider 校验服务商结构：协议白名单、必填字段与模型列表', () => {
    const valid = {
      id: 'p-1',
      name: '我的 OpenRouter',
      protocol: 'openai-compatible',
      baseUrl: 'https://openrouter.ai/api/v1',
      models: ['openai/gpt-4.1-mini', 'google/gemini-2.5-flash'],
    };
    expect(modelProviderSchema.parse(valid)).toEqual(valid);

    // 未知协议拒绝（为未来原生协议预留扩展位的同肘防止脏数据入库）
    expect(modelProviderSchema.safeParse({ ...valid, protocol: 'anthropic' }).success).toBe(false);
    // 空名称 / 缺少 baseUrl / 空模型 ID 拒绝
    expect(modelProviderSchema.safeParse({ ...valid, name: '' }).success).toBe(false);
    expect(modelProviderSchema.safeParse({ ...valid, baseUrl: undefined }).success).toBe(false);
    expect(modelProviderSchema.safeParse({ ...valid, models: [''] }).success).toBe(false);
  });

  it('ModelProviderDto 附带脱敏 apiKeyStatus，结构可独立解析', () => {
    const dto = modelProviderDtoSchema.parse({
      id: 'p-1',
      name: 'Ollama',
      protocol: 'openai-compatible',
      baseUrl: 'http://localhost:11434/v1',
      models: ['qwen2.5:7b'],
      apiKeyStatus: { configured: false, masked: '', source: 'unset' },
    });
    expect(dto.apiKeyStatus.configured).toBe(false);
    expect(dto.apiKeyStatus.source).toBe('unset');

    // 未提供 apiKeyStatus 时按未配置默认值补全（脱敏状态由主进程运行时合成）
    const withDefault = modelProviderDtoSchema.parse({
      id: 'p-1',
      name: 'Ollama',
      protocol: 'openai-compatible',
      baseUrl: 'http://localhost:11434/v1',
      models: [],
    });
    expect(withDefault.apiKeyStatus).toEqual({
      configured: false,
      masked: '',
      source: 'unset',
    });
  });
});
