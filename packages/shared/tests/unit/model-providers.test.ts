import {
  BUILTIN_LOCAL_PROVIDER_BASE,
  CUSTOM_PROVIDER_PRESET,
  LOCAL_LLM_PROTOCOL,
  LOCAL_LLM_PROVIDER_ID,
  LOCAL_LLM_PROVIDER_NAME,
  MODEL_CAPABILITIES,
  MODEL_PROTOCOL_CAPABILITIES,
  MODEL_PROTOCOLS,
  MODEL_PROVIDER_PRESETS,
} from '@app/shared/constants/model-presets';
import {
  fetchProviderModelsInputSchema,
  modelProviderDtoSchema,
  modelProviderSchema,
  modelRefSchema,
  providerConnectivityTestInputSchema,
} from '@app/shared/schemas/model-providers';
import { describe, expect, it } from 'vitest';

describe('模型服务商池共享契约', () => {
  it('协议与能力枚举覆盖云端与内置端侧协议', () => {
    expect(MODEL_PROTOCOLS).toEqual(['openai-compatible', 'typesafe-systemone', 'local-llama']);
    expect(MODEL_CAPABILITIES).toEqual(['translate', 'judge']);
  });

  it('协议能力表：openai-compatible 与 local-llama 支持翻译与决策，typesafe-systemone 仅支持决策', () => {
    expect(MODEL_PROTOCOL_CAPABILITIES['openai-compatible']).toEqual(['translate', 'judge']);
    expect(MODEL_PROTOCOL_CAPABILITIES['typesafe-systemone']).toEqual(['judge']);
    expect(MODEL_PROTOCOL_CAPABILITIES['local-llama']).toEqual(['translate', 'judge']);
  });

  it('内置端侧服务商常量定义固定 ID、展示名与协议', () => {
    expect(LOCAL_LLM_PROVIDER_ID).toBe('snapword-local');
    expect(LOCAL_LLM_PROVIDER_NAME).toBe('Snapword 端侧引擎');
    expect(LOCAL_LLM_PROTOCOL).toBe('local-llama');
    expect(BUILTIN_LOCAL_PROVIDER_BASE).toEqual({
      id: 'snapword-local',
      name: 'Snapword 端侧引擎',
      protocol: 'local-llama',
      baseUrl: '',
    });
  });

  it('local-llama 连通性测试与拉取模型入参允许空 baseUrl', () => {
    expect(
      providerConnectivityTestInputSchema.safeParse({
        providerId: LOCAL_LLM_PROVIDER_ID,
      }).success,
    ).toBe(true);
    expect(
      providerConnectivityTestInputSchema.safeParse({
        protocol: 'local-llama',
        modelId: 'qwen3.5-2b',
      }).success,
    ).toBe(true);
    expect(
      fetchProviderModelsInputSchema.safeParse({
        protocol: 'local-llama',
      }).success,
    ).toBe(true);
  });

  it('内置服务商预设收敛为 TypeSafe System One 决策模型 + 自定义（OpenAI 兼容）模板', () => {
    expect(MODEL_PROVIDER_PRESETS).toHaveLength(1);
    const presetIds = MODEL_PROVIDER_PRESETS.map((preset) => preset.id);
    expect(presetIds).toEqual(['typesafe-systemone']);

    // TypeSafe System One 仅具备 judge 能力，预设自带默认端点与模型
    const typeSafe = MODEL_PROVIDER_PRESETS[0];
    expect(typeSafe.protocol).toBe('typesafe-systemone');
    expect(typeSafe.baseUrl).toBe('https://api.typesafe.ai');
    expect(typeSafe.models).toEqual(['jev-latest']);
    expect(typeSafe.apiKeyRequired).toBe(true);

    // 自定义模板为 OpenAI 兼容空白草稿（覆盖通用云端 / 中转站 / 本地 Ollama）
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
