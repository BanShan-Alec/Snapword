import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { AppConfig } from '@app/shared/schemas/config';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@lingui/core/macro', () => {
  const t = (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce(
      (acc, chunk, index) => acc + chunk + (index < values.length ? String(values[index]) : ''),
      '',
    );
  return { t };
});

vi.mock('@lingui/react', () => ({
  useLingui: () => ({}),
}));

const capturedButtons = vi.hoisted(() => [] as Array<Record<string, unknown>>);
const capturedSelects = vi.hoisted(() => [] as Array<Record<string, unknown>>);
const capturedPopconfirms = vi.hoisted(() => [] as Array<Record<string, unknown>>);

vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('antd')>();
  const SpyButton = (props: Record<string, unknown>) => {
    capturedButtons.push({ ...props });
    return createElement('button', { 'data-testid': 'spy-button' }, props.children);
  };
  const SpySelect = (props: Record<string, unknown>) => {
    capturedSelects.push({ ...props });
    const value = props.value;
    const placeholder = props.placeholder;
    return createElement(
      'select',
      { 'data-testid': 'spy-select' },
      value ? String(value) : placeholder ? String(placeholder) : '',
    );
  };
  const SpyPopconfirm = (props: Record<string, unknown>) => {
    capturedPopconfirms.push({ ...props });
    return createElement('div', { 'data-testid': 'spy-popconfirm' });
  };
  return {
    ...actual,
    Button: SpyButton,
    Select: SpySelect,
    Popconfirm: SpyPopconfirm,
  };
});

import { ModelAssignmentCard } from '@/features/settings/components/ModelAssignmentCard';
import { ProviderPoolCard } from '@/features/settings/components/ProviderPoolCard';
import {
  buildAssignmentGroups,
  buildJudgeOptions,
  classifyTestConnectionResult,
  FOLLOW_PRIMARY_VALUE,
  flattenJudgeOptions,
  parseAssignmentValue,
} from '@/features/settings/lib/model-options';

const modelCardSource = readFileSync(
  fileURLToPath(
    new URL('../../src/features/settings/components/ModelConfigCard/index.tsx', import.meta.url),
  ),
  'utf8',
);
const assignmentCardSource = readFileSync(
  fileURLToPath(
    new URL(
      '../../src/features/settings/components/ModelAssignmentCard/index.tsx',
      import.meta.url,
    ),
  ),
  'utf8',
);
const poolCardSource = readFileSync(
  fileURLToPath(
    new URL('../../src/features/settings/components/ProviderPoolCard/index.tsx', import.meta.url),
  ),
  'utf8',
);

const openAiProvider = {
  id: 'prov-openai',
  name: 'OpenAI',
  protocol: 'openai-compatible' as const,
  baseUrl: 'https://api.openai.com/v1',
  models: ['gpt-4.1-mini', 'gpt-4.1'],
  apiKeyStatus: {
    configured: true,
    masked: 'sk-****1234',
    source: 'saved' as const,
  },
};

const typesafeProvider = {
  id: 'prov-typesafe',
  name: 'TypeSafe AI (System One)',
  protocol: 'typesafe-systemone' as const,
  baseUrl: 'https://api.typesafe.ai',
  models: ['jev-latest'],
  apiKeyStatus: { configured: false, masked: '', source: 'unset' as const },
};

const appConfig: AppConfig = {
  providers: [openAiProvider, typesafeProvider],
  primaryModel: { providerId: 'prov-openai', modelId: 'gpt-4.1-mini' },
  judgeModel: null,
} as AppConfig;

function findButton(text: string): Record<string, unknown> | undefined {
  return capturedButtons.find(
    (btn) => typeof btn.children === 'string' && btn.children.includes(text),
  );
}

beforeEach(() => {
  capturedButtons.length = 0;
  capturedSelects.length = 0;
  capturedPopconfirms.length = 0;
});

function findSelect(testLabel: string): Record<string, unknown> | undefined {
  return capturedSelects.find((sel) => sel['aria-label'] === testLabel);
}

function renderPool(overrides: Partial<Record<string, unknown>> = {}) {
  const props = {
    appConfig,
    isTestingConnection: false,
    onCreateProvider: vi.fn(),
    onUpdateProvider: vi.fn(),
    onDeleteProvider: vi.fn(),
    onSetProviderApiKey: vi.fn(),
    onFetchModels: vi.fn(),
    onTestConnection: vi.fn(),
    ...overrides,
  };
  return {
    props: props as {
      onCreateProvider: ReturnType<typeof vi.fn>;
      onUpdateProvider: ReturnType<typeof vi.fn>;
      onDeleteProvider: ReturnType<typeof vi.fn>;
      onSetProviderApiKey: ReturnType<typeof vi.fn>;
      onFetchModels: ReturnType<typeof vi.fn>;
      onTestConnection: ReturnType<typeof vi.fn>;
    },
    markup: renderToStaticMarkup(createElement(ProviderPoolCard, props)),
  };
}

describe('设置页「模型与接口」上下两段式（Issue #67 / ADR-0011）', () => {
  it('场景指派下拉选项按服务商分组且能力过滤：主翻译排除仅 judge 能力的 TypeSafe', () => {
    const primary = buildAssignmentGroups(appConfig.providers, 'translate');
    expect(primary).toHaveLength(1);
    expect(primary[0].label).toBe('OpenAI');
    expect(primary[0].options.map((o) => o.value)).toEqual([
      'prov-openai::gpt-4.1-mini',
      'prov-openai::gpt-4.1',
    ]);
    expect(JSON.stringify(primary)).not.toContain('jev-latest');
    expect(JSON.stringify(primary)).not.toContain('prov-typesafe');
  });

  it('语境决策首项固定「跟随主翻译模型」且包含通用小模型与 TypeSafe', () => {
    const judge = buildJudgeOptions(appConfig.providers);
    expect(judge[0]).toEqual({
      label: '跟随主翻译模型（默认）',
      value: FOLLOW_PRIMARY_VALUE,
    });
    const values = flattenJudgeOptions(judge).map((o) => o.value);
    expect(values).toContain('prov-openai::gpt-4.1-mini');
    expect(values).toContain('prov-typesafe::jev-latest');
  });

  it('指派选项值编解码往返稳定', () => {
    const ref = parseAssignmentValue('prov-openai::gpt-4.1');
    expect(ref).toEqual({ providerId: 'prov-openai', modelId: 'gpt-4.1' });
    expect(parseAssignmentValue(FOLLOW_PRIMARY_VALUE)).toBeNull();
    expect(parseAssignmentValue('broken')).toBeNull();
    // 显式无分隔符（indexOf 返回 -1）与前导分隔符均视为非法
    expect(parseAssignmentValue('provider-without-separator')).toBeNull();
    expect(parseAssignmentValue('::model-only')).toBeNull();
    expect(parseAssignmentValue('provider-only::')).toBeNull();
  });

  it('测试连接结果三分类：成功毫秒数 / 401-403 认证失败 / 网络不可达', () => {
    expect(
      classifyTestConnectionResult({
        ok: true,
        latencyMs: 380,
        message: '连接成功（380ms）',
      }),
    ).toEqual({
      tone: 'success',
      text: '连接成功 · 380 ms',
    });
    expect(
      classifyTestConnectionResult({
        ok: false,
        latencyMs: 12,
        message: '认证失败 · Key 可能已失效',
      }),
    ).toEqual({ tone: 'error', text: '认证失败（401/403）· Key 可能已失效' });
    expect(
      classifyTestConnectionResult({
        ok: false,
        latencyMs: 0,
        message: '无法连接接口 · fetch failed',
      }),
    ).toEqual({ tone: 'warning', text: '网络不可达 · 请检查 Base URL' });
  });

  it('界面彻底移除采样温度 / 推理强度 / 超时等高级参数控件', () => {
    for (const src of [modelCardSource, assignmentCardSource, poolCardSource]) {
      expect(src).not.toContain('温度');
      expect(src).not.toContain('temperature');
      expect(src).not.toContain('推理强度');
      expect(src).not.toContain('超时');
      expect(src).not.toContain('timeoutMs');
    }
  });

  it('顶部指派卡片渲染两行下拉，改选即持久化（无保存按钮）', async () => {
    const onUpdateAssignments = vi.fn().mockResolvedValue(undefined);
    renderToStaticMarkup(
      createElement(ModelAssignmentCard, {
        appConfig,
        onUpdateAssignments,
      }),
    );

    const primarySelect = findSelect('主翻译模型');
    expect(primarySelect).toBeDefined();
    expect(primarySelect?.value).toBe('prov-openai::gpt-4.1-mini');
    expect(primarySelect?.placeholder).toContain('未选择');

    const judgeSelect = findSelect('阶段 2 语境决策模型');
    expect(judgeSelect).toBeDefined();
    expect(judgeSelect?.value).toBe(FOLLOW_PRIMARY_VALUE);
    expect(judgeSelect?.options).toBeDefined();
    expect(JSON.stringify(judgeSelect?.options)).toContain('跟随主翻译模型（默认）');

    // 主翻译改选 → 立即持久化 ModelRef
    const primaryOnChange = primarySelect?.onChange as (value: string) => void;
    primaryOnChange('prov-openai::gpt-4.1');
    expect(onUpdateAssignments).toHaveBeenCalledWith({
      primaryModel: { providerId: 'prov-openai', modelId: 'gpt-4.1' },
    });

    // 语境决策改选回「跟随主翻译模型」→ 立即持久化 null
    const judgeOnChange = judgeSelect?.onChange as (value: string) => void;
    judgeOnChange(FOLLOW_PRIMARY_VALUE);
    expect(onUpdateAssignments).toHaveBeenCalledWith({ judgeModel: null });

    // 语境决策改选到 TypeSafe（仅 judge 能力可用）
    judgeOnChange('prov-typesafe::jev-latest');
    expect(onUpdateAssignments).toHaveBeenCalledWith({
      judgeModel: { providerId: 'prov-typesafe', modelId: 'jev-latest' },
    });

    await vi.waitFor(() => expect(onUpdateAssignments).toHaveBeenCalledTimes(3));
  });

  it('服务商管理区渲染预设入口与既有服务商，脱敏密钥状态可见', () => {
    const { markup } = renderPool();
    expect(markup).toContain('OpenAI');
    expect(markup).toContain('sk-****1234');
    expect(markup).toContain('TypeSafe AI (System One)');
    expect(markup).toContain('拉取模型');
    expect(markup).toContain('测试连接');
    expect(capturedButtons.some((btn) => btn['data-preset-id'] === 'openai')).toBe(true);
    expect(capturedButtons.some((btn) => btn['data-preset-id'] === 'ollama')).toBe(true);
    expect(capturedButtons.some((btn) => btn['data-preset-id'] === 'custom')).toBe(true);
  });

  it('未配置服务商时展示前往添加的引导文案', () => {
    const { markup } = renderPool({
      appConfig: { ...appConfig, providers: [] },
    });
    expect(markup).toContain('尚未配置任何模型服务商');
    expect(markup).toContain('离线词典不受影响');
  });

  it('服务商 CRUD / 拉模型 / 清除密钥 / 测试连接回调携带正确载荷', () => {
    const { props } = renderPool();

    // 预设一键快速添加：直接以预设名称/协议/Base URL/推荐模型创建服务商
    const presetButton = capturedButtons.find((btn) => btn['data-preset-id'] === 'openai');
    expect(presetButton).toBeDefined();
    (presetButton?.onClick as () => void)?.();
    expect(props.onCreateProvider).toHaveBeenCalledWith({
      name: 'OpenAI',
      protocol: 'openai-compatible',
      baseUrl: 'https://api.openai.com/v1',
      models: ['gpt-4.1-mini', 'gpt-4.1'],
    });

    // 删除服务商（安全回退场景指派）
    const deletePopconfirm = capturedPopconfirms.find((pc) =>
      String(pc.title).includes('删除该服务商'),
    );
    expect(deletePopconfirm).toBeDefined();
    (deletePopconfirm?.onConfirm as () => void)?.();
    expect(props.onDeleteProvider).toHaveBeenCalledWith({
      providerId: 'prov-openai',
    });

    // 清除密钥（单向写入 null）
    const clearKeyPopconfirm = capturedPopconfirms.find((pc) =>
      String(pc.title).includes('清除该服务商'),
    );
    expect(clearKeyPopconfirm).toBeDefined();
    (clearKeyPopconfirm?.onConfirm as () => void)?.();
    expect(props.onSetProviderApiKey).toHaveBeenCalledWith({
      providerId: 'prov-openai',
      apiKey: null,
    });

    // 拉取模型 / 测试连接均面向服务商
    const fetchBtn = findButton('拉取模型');
    expect(fetchBtn).toBeDefined();
    (fetchBtn?.onClick as () => void)?.();
    expect(props.onFetchModels).toHaveBeenCalledWith({
      providerId: 'prov-openai',
    });

    const testBtn = findButton('测试连接');
    expect(testBtn).toBeDefined();
    (testBtn?.onClick as () => void)?.();
    expect(props.onTestConnection).toHaveBeenCalledWith({
      providerId: 'prov-openai',
    });

    // 删除模型胶囊：被指派引用时主进程级联回退（回调载荷仅移除该模型）
    const removeModelBtn = capturedButtons.find(
      (btn) => btn['data-remove-model'] === 'gpt-4.1-mini',
    );
    expect(removeModelBtn).toBeDefined();
    (removeModelBtn?.onClick as () => void)?.();
    expect(props.onUpdateProvider).toHaveBeenCalledWith({
      id: 'prov-openai',
      name: 'OpenAI',
      protocol: 'openai-compatible',
      baseUrl: 'https://api.openai.com/v1',
      models: ['gpt-4.1'],
    });
  });

  it('环境变量调试覆写时凭据来源直观反映为环境变量', () => {
    const { markup } = renderPool({
      appConfig: {
        ...appConfig,
        providers: [
          {
            ...openAiProvider,
            apiKeyStatus: {
              configured: true,
              masked: 'sk-****env',
              source: 'env' as const,
            },
          },
        ],
      },
    });
    expect(markup).toContain('环境变量');
    expect(markup).toContain('sk-****env');
  });

  it('Ollama 预设免密钥直连提示', () => {
    const { markup } = renderPool();
    expect(markup).toContain('免密钥');
  });

  it('外层两段式容器保留设置分组锚点与 no-drag 浮层纪律', () => {
    expect(modelCardSource).toContain('data-settings-section="models"');
    expect(modelCardSource).toContain('ModelAssignmentCard');
    expect(modelCardSource).toContain('ProviderPoolCard');
    for (const src of [modelCardSource, assignmentCardSource, poolCardSource]) {
      expect(src).toContain('no-drag');
    }
  });
});
