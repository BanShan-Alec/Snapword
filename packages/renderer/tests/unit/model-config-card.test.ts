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
const capturedSteps = vi.hoisted(() => [] as Array<Record<string, unknown>>);
const capturedModals = vi.hoisted(() => [] as Array<Record<string, unknown>>);

vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('antd')>();
  const SpyButton = (props: Record<string, unknown>) => {
    capturedButtons.push({ ...props });
    return createElement('button', { 'data-testid': 'spy-button' }, props.children as string);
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
    return createElement(
      'div',
      { 'data-testid': 'spy-popconfirm' },
      props.children as React.ReactNode,
    );
  };
  const SpySteps = (props: Record<string, unknown>) => {
    capturedSteps.push({ ...props });
    return createElement('div', { 'data-testid': 'spy-steps' });
  };
  const SpyModal = (props: Record<string, unknown>) => {
    capturedModals.push({ ...props });
    if (!props.open) return null;
    return createElement(
      'div',
      { 'data-testid': 'spy-modal' },
      props.children as React.ReactNode,
      props.footer as React.ReactNode,
    );
  };
  return {
    ...actual,
    App: {
      ...actual.App,
      useApp: () => ({
        message: {
          success: vi.fn(),
          error: vi.fn(),
          warning: vi.fn(),
          info: vi.fn(),
        },
      }),
    },
    Button: SpyButton,
    Select: SpySelect,
    Popconfirm: SpyPopconfirm,
    Steps: SpySteps,
    Modal: SpyModal,
  };
});

import { ModelAssignmentCard } from '@/features/settings/components/ModelAssignmentCard';
import { ProviderPoolCard } from '@/features/settings/components/ProviderPoolCard';
import { ProviderWizardModal } from '@/features/settings/components/ProviderWizardModal';
import {
  buildAssignmentGroups,
  buildJudgeOptions,
  canProceedProviderWizardStep,
  classifyTestConnectionResult,
  FOLLOW_PRIMARY_VALUE,
  flattenJudgeOptions,
  getProviderMonogram,
  parseAssignmentValue,
  previewProviderEndpoint,
  resolveCreatedProviderId,
  resolveProviderServiceBadges,
} from '@/features/settings/lib/model-options';
import { settingsGroupDescription } from '@/features/settings/lib/settings-groups';
import { isLocalEndpointUrl, isProviderCredentialReady } from '@/lib/model-capability';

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
const wizardModalSource = readFileSync(
  fileURLToPath(
    new URL(
      '../../src/features/settings/components/ProviderWizardModal/index.tsx',
      import.meta.url,
    ),
  ),
  'utf8',
);
const settingsRegistrySource = readFileSync(
  fileURLToPath(
    new URL(
      '../../src/features/settings/components/SettingsGroupRegistry/index.tsx',
      import.meta.url,
    ),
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

const localOllamaProvider = {
  id: 'prov-ollama',
  name: 'Ollama',
  protocol: 'openai-compatible' as const,
  baseUrl: 'http://localhost:11434/v1',
  models: ['qwen2.5:7b'],
  apiKeyStatus: { configured: false, masked: '', source: 'unset' as const },
};

const appConfig: AppConfig = {
  providers: [openAiProvider, typesafeProvider],
  primaryModel: { providerId: 'prov-openai', modelId: 'gpt-4.1-mini' },
  judgeModel: null,
} as AppConfig;

beforeEach(() => {
  capturedButtons.length = 0;
  capturedSelects.length = 0;
  capturedPopconfirms.length = 0;
  capturedSteps.length = 0;
  capturedModals.length = 0;
});

function findSelect(testLabel: string): Record<string, unknown> | undefined {
  return capturedSelects.find((sel) => sel['aria-label'] === testLabel);
}

function renderPool(overrides: Partial<Record<string, unknown>> = {}) {
  const props = {
    appConfig,
    testingProviderId: null,
    testResults: {},
    onOpenCreateModal: vi.fn(),
    onOpenEditProvider: vi.fn(),
    onTestProvider: vi.fn(),
    ...overrides,
  };
  return {
    props: props as {
      onOpenCreateModal: ReturnType<typeof vi.fn>;
      onOpenEditProvider: ReturnType<typeof vi.fn>;
      onTestProvider: ReturnType<typeof vi.fn>;
    },
    markup: renderToStaticMarkup(createElement(ProviderPoolCard, props)),
  };
}

function renderWizard(overrides: Partial<Record<string, unknown>> = {}) {
  const props = {
    open: true,
    mode: 'create' as const,
    initialStep: 0,
    initialProvider: null,
    existingProviders: appConfig.providers,
    primaryModel: appConfig.primaryModel,
    judgeModel: appConfig.judgeModel,
    isTestingConnection: false,
    onClose: vi.fn(),
    onCreateProvider: vi.fn().mockResolvedValue(appConfig),
    onUpdateProvider: vi.fn().mockResolvedValue(appConfig),
    onDeleteProvider: vi.fn().mockResolvedValue(appConfig),
    onSetProviderApiKey: vi.fn().mockResolvedValue(appConfig),
    onUpdateAssignments: vi.fn().mockResolvedValue(appConfig),
    onFetchModels: vi.fn().mockResolvedValue([]),
    onTestConnection: vi.fn().mockResolvedValue(null),
    onRecordTestResult: vi.fn(),
    ...overrides,
  };
  return {
    props,
    markup: renderToStaticMarkup(createElement(ProviderWizardModal, props)),
  };
}

describe('设置页「模型与接口」方案 A 路由表与分步 Modal 向导', () => {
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
    expect(parseAssignmentValue('provider-without-separator')).toBeNull();
    expect(parseAssignmentValue('::model-only')).toBeNull();
    expect(parseAssignmentValue('provider-only::')).toBeNull();
  });

  it('端点预览、本机免密钥识别、新建 ID 定位与步骤校验纯函数准确', () => {
    expect(previewProviderEndpoint('https://api.deepseek.com/v1/', 'openai-compatible')).toBe(
      'POST https://api.deepseek.com/v1/chat/completions',
    );
    expect(
      previewProviderEndpoint('https://relay.example.com/v1/chat/completions', 'openai-compatible'),
    ).toBe('POST https://relay.example.com/v1/chat/completions');
    expect(previewProviderEndpoint('https://api.typesafe.ai', 'typesafe-systemone')).toBe(
      'POST https://api.typesafe.ai/v1/systemone',
    );
    expect(previewProviderEndpoint('https://api.typesafe.ai/v1', 'typesafe-systemone')).toBe(
      'POST https://api.typesafe.ai/v1/systemone',
    );

    expect(isLocalEndpointUrl('http://localhost:11434/v1')).toBe(true);
    expect(isLocalEndpointUrl('http://127.0.0.1:3425/v1')).toBe(true);
    expect(isLocalEndpointUrl('https://api.openai.com/v1')).toBe(false);
    expect(isProviderCredentialReady(localOllamaProvider)).toBe(true);
    expect(isProviderCredentialReady(typesafeProvider)).toBe(false);
    expect(isProviderCredentialReady(openAiProvider)).toBe(true);

    expect(getProviderMonogram('DeepSeek')).toBe('DE');
    expect(getProviderMonogram('')).toBe('AI');

    expect(resolveCreatedProviderId(['prov-openai'], [openAiProvider, typesafeProvider])).toBe(
      'prov-typesafe',
    );

    expect(
      canProceedProviderWizardStep(0, {
        name: '',
        baseUrl: 'https://a.com/v1',
      }),
    ).toBe(false);
    expect(canProceedProviderWizardStep(0, { name: 'DS', baseUrl: '' })).toBe(false);
    expect(
      canProceedProviderWizardStep(0, {
        name: 'DS',
        baseUrl: 'https://a.com/v1',
      }),
    ).toBe(true);
    expect(canProceedProviderWizardStep(1, { name: '', baseUrl: '' })).toBe(true);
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
    for (const src of [modelCardSource, assignmentCardSource, poolCardSource, wizardModalSource]) {
      expect(src).not.toContain('温度');
      expect(src).not.toContain('temperature');
      expect(src).not.toContain('推理强度');
      expect(src).not.toContain('超时');
      expect(src).not.toContain('timeoutMs');
    }
  });

  it('顶部路由表渲染两行可搜索下拉，改选即持久化（无保存按钮）', async () => {
    const onUpdateAssignments = vi.fn().mockResolvedValue(appConfig);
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
    expect(JSON.stringify(judgeSelect?.options)).toContain('跟随主翻译模型（默认）');

    const primaryOnChange = primarySelect?.onChange as (value: string) => void;
    primaryOnChange('prov-openai::gpt-4.1');
    expect(onUpdateAssignments).toHaveBeenCalledWith({
      primaryModel: { providerId: 'prov-openai', modelId: 'gpt-4.1' },
    });

    const judgeOnChange = judgeSelect?.onChange as (value: string) => void;
    judgeOnChange(FOLLOW_PRIMARY_VALUE);
    expect(onUpdateAssignments).toHaveBeenCalledWith({ judgeModel: null });

    judgeOnChange('prov-typesafe::jev-latest');
    expect(onUpdateAssignments).toHaveBeenCalledWith({
      judgeModel: { providerId: 'prov-typesafe', modelId: 'jev-latest' },
    });

    await vi.waitFor(() => expect(onUpdateAssignments).toHaveBeenCalledTimes(3));
  });

  it('已接入服务商单行列表展示脱敏密钥、模型数与测试/配置动作', () => {
    const { props, markup } = renderPool();
    expect(markup).toContain('OpenAI');
    expect(markup).toContain('sk-****1234');
    expect(markup).toContain('TypeSafe AI (System One)');
    expect(markup).toContain('2 个模型');

    const testBtn = capturedButtons.find((btn) => btn['data-test-provider'] === 'prov-openai');
    expect(testBtn).toBeDefined();
    (testBtn?.onClick as () => void)?.();
    expect(props.onTestProvider).toHaveBeenCalledWith(openAiProvider);

    const editBtn = capturedButtons.find((btn) => btn['data-edit-provider'] === 'prov-openai');
    expect(editBtn).toBeDefined();
    (editBtn?.onClick as () => void)?.();
    expect(props.onOpenEditProvider).toHaveBeenCalledWith('prov-openai', 0);
  });

  it('未配置服务商时展示清晰空态与添加入口；本机端点与环境变量态正确展示', () => {
    const emptyRes = renderPool({
      appConfig: { ...appConfig, providers: [] },
    });
    expect(emptyRes.markup).toContain('尚未配置任何模型服务商');
    expect(emptyRes.markup).toContain('离线词典不受影响');

    const envRes = renderPool({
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
          localOllamaProvider,
        ],
      },
    });
    expect(envRes.markup).toContain('环境变量');
    expect(envRes.markup).toContain('sk-****env');
    expect(envRes.markup).toContain('免密钥');
  });

  it('分步 Modal 向导第 1 步仅保留自定义（OpenAI 兼容）与 System One 决策模型，3 步结构清晰', () => {
    const { markup } = renderWizard({ mode: 'create', initialStep: 0 });
    expect(capturedSteps).toHaveLength(1);
    expect((capturedSteps[0].items as Array<{ title: string }>).map((item) => item.title)).toEqual([
      '连接信息',
      '密钥与验证',
      '模型列表',
    ]);
    expect(markup).toContain('data-template-id="custom"');
    expect(markup).toContain('data-template-id="typesafe-systemone"');
    expect(markup).toContain('自定义（OpenAI 兼容）');
    expect(markup).toContain('System One 决策模型');
    expect(markup).not.toContain('data-template-id="openai"');
    expect(markup).not.toContain('data-template-id="deepseek"');
  });

  it('分步 Modal 编辑态第 2 步支持清除密钥与测速，底部支持删除服务商', () => {
    const { props, markup } = renderWizard({
      mode: 'edit',
      initialStep: 1,
      initialProvider: openAiProvider,
    });
    expect(markup).toContain('sk-****1234');
    expect(markup).toContain('API Key');

    const clearKeyPopconfirm = capturedPopconfirms.find((pc) =>
      String(pc.title).includes('清除该服务商'),
    );
    expect(clearKeyPopconfirm).toBeDefined();
    (clearKeyPopconfirm?.onConfirm as () => void)?.();
    expect(props.onSetProviderApiKey).toHaveBeenCalledWith({
      providerId: 'prov-openai',
      apiKey: null,
    });

    const deletePopconfirm = capturedPopconfirms.find((pc) =>
      String(pc.title).includes('删除该服务商'),
    );
    expect(deletePopconfirm).toBeDefined();
    (deletePopconfirm?.onConfirm as () => void)?.();
    expect(props.onDeleteProvider).toHaveBeenCalledWith({
      providerId: 'prov-openai',
    });
  });

  it('分组页锚点由 #80 骨架单页容器提供，正文只挂载两张纸卡与 no-drag 浮层纪律', () => {
    // 页头（标题 18px + 描述 + 发丝线）与 settings-group-models testid 由注册表统一挂载
    expect(settingsRegistrySource).toContain('<SettingsGroupPage groupId="models">');
    expect(settingsRegistrySource).toContain(
      '<ModelConfigCard appConfig={appConfig} {...models} />',
    );

    // 去掉最外层多余大卡：正文直接是两张平级纸卡
    expect(modelCardSource).not.toContain('AppCard');
    expect(modelCardSource).not.toContain('data-settings-section="models"');
    expect(modelCardSource).toContain('ModelAssignmentCard');
    expect(modelCardSource).toContain('ProviderPoolCard');
    expect(modelCardSource).toContain('ProviderWizardModal');
    for (const src of [modelCardSource, assignmentCardSource, poolCardSource, wizardModalSource]) {
      expect(src).toContain('no-drag');
    }
  });
});

describe('设置·模型与接口纸面化（Issue #82）', () => {
  it('分组描述只讲服务商池与场景指派，不暴露调参概念（ADR-0013 零调参）', () => {
    const description = settingsGroupDescription('models');
    expect(description).toContain('服务商');
    expect(description).toContain('指派');
    for (const banned of ['采样', '温度', 'temperature', '推理强度']) {
      expect(description).not.toContain(banned);
    }
  });
  it('服务商服役标签收敛为 ≤2 枚语义胶囊（主翻译 / 语境 / 仅协议）', () => {
    const primaryOnly = resolveProviderServiceBadges(openAiProvider, {
      primaryProviderId: 'prov-openai',
      judgeProviderId: null,
    });
    expect(primaryOnly).toEqual({ role: 'primary', protocolOnly: false });

    const judgeProtocolOnly = resolveProviderServiceBadges(typesafeProvider, {
      primaryProviderId: 'prov-openai',
      judgeProviderId: 'prov-typesafe',
    });
    expect(judgeProtocolOnly).toEqual({ role: 'judge', protocolOnly: true });

    const dualRole = resolveProviderServiceBadges(openAiProvider, {
      primaryProviderId: 'prov-openai',
      judgeProviderId: 'prov-openai',
    });
    expect(dualRole).toEqual({ role: 'primaryAndJudge', protocolOnly: false });

    const idle = resolveProviderServiceBadges(localOllamaProvider, {
      primaryProviderId: 'prov-openai',
      judgeProviderId: null,
    });
    expect(idle).toEqual({ role: 'unassigned', protocolOnly: false });
  });

  it('两张平级纸卡：指派卡与服务商卡均为 PaperCard + 发丝线行，空态改用安静文字态', () => {
    expect(assignmentCardSource).toContain('PaperCard');
    expect(assignmentCardSource).toContain('HairlineRow');
    expect(poolCardSource).toContain('PaperCard');
    expect(poolCardSource).toContain('HairlineRow');
    expect(poolCardSource).toContain('EmptyState');
    // 移除灰盒虚框空态插画
    expect(poolCardSource).not.toContain('PRESENTED_IMAGE_SIMPLE');
    expect(poolCardSource).not.toContain('border-dashed');
    // 删除违规品牌棕实边选中态
    for (const src of [assignmentCardSource, poolCardSource, wizardModalSource]) {
      expect(src).not.toContain('border-primary');
    }
  });

  it('指派卡渲染纸面卡头、中性胶囊与两行发丝线行', () => {
    const markup = renderToStaticMarkup(
      createElement(ModelAssignmentCard, {
        appConfig,
        onUpdateAssignments: vi.fn(),
      }),
    );
    expect(markup).toContain('bg-paper');
    expect(markup).toContain('当前模型指派');
    // 中性说明胶囊，不暴露任何调参控件
    expect(markup).toContain('参数已自动锁定');
    // 两行发丝线（首行去掉上发丝线）
    expect(markup.split('border-t-0').length - 1).toBe(1);
    expect(markup.split('border-t border-split').length - 1).toBeGreaterThanOrEqual(2);
  });

  it('指派卡空态为安静文字 + 一个次级按钮，不套灰盒', () => {
    const markup = renderToStaticMarkup(
      createElement(ModelAssignmentCard, {
        appConfig: {
          ...appConfig,
          providers: [],
          primaryModel: null,
          judgeModel: null,
        },
        onUpdateAssignments: vi.fn(),
        onOpenCreateModal: vi.fn(),
      }),
    );
    expect(markup).toContain('尚未配置任何模型服务商');
    expect(markup).not.toContain('border-dashed');
    const primaryButtons = capturedButtons.filter((btn) => btn.type === 'primary');
    expect(primaryButtons).toHaveLength(0);
  });

  it('服务商卡：卡头唯一实心「添加服务商」，行内动作为无边框文字', () => {
    const { props, markup } = renderPool();
    expect(markup).toContain('bg-paper');
    expect(markup).toContain('模型服务商');

    const primaryButtons = capturedButtons.filter((btn) => btn.type === 'primary');
    expect(primaryButtons).toHaveLength(1);
    expect(String(primaryButtons[0].children)).toContain('添加服务商');
    (primaryButtons[0].onClick as () => void)();
    expect(props.onOpenCreateModal).toHaveBeenCalledTimes(1);

    const testBtn = capturedButtons.find((btn) => btn['data-test-provider'] === 'prov-openai');
    expect(testBtn?.type).toBe('text');
    const editBtn = capturedButtons.find((btn) => btn['data-edit-provider'] === 'prov-openai');
    expect(editBtn?.type).toBe('text');

    // 服役标签收敛：主翻译 + 仅协议，不再同时堆三枚 Tag
    expect(markup).toContain('主翻译');
    expect(markup).toContain('仅语境协议');
  });

  it('服务商卡空态为安静文字 + 次级按钮，无 antd 插画空态', () => {
    const { markup } = renderPool({
      appConfig: { ...appConfig, providers: [] },
    });
    expect(markup).toContain('尚未配置任何模型服务商');
    expect(markup).toContain('离线词典不受影响');
    expect(markup).not.toContain('ant-empty');
    const primaryButtons = capturedButtons.filter((btn) => btn.type === 'primary');
    // 卡头主按钮 + 空态次级按钮共存，空态按钮不得抢唯一实心位
    expect(primaryButtons).toHaveLength(1);
  });

  it('三步向导：去企业步骤条图标、删除按钮常态弱化危险文字、宽弹窗 540', () => {
    const { markup } = renderWizard({
      mode: 'edit',
      initialStep: 1,
      initialProvider: openAiProvider,
    });

    expect(capturedModals).toHaveLength(1);
    expect(capturedModals[0].width).toBe(540);

    expect(capturedSteps).toHaveLength(1);
    const stepItems = capturedSteps[0].items as Array<Record<string, unknown>>;
    expect(stepItems.map((item) => item.title)).toEqual(['连接信息', '密钥与验证', '模型列表']);
    expect(stepItems.every((item) => item.icon === undefined)).toBe(true);

    const deleteBtn = capturedButtons.find((btn) => String(btn.children).includes('删除服务商'));
    expect(deleteBtn).toBeDefined();
    expect(deleteBtn?.type).toBe('text');
    expect(deleteBtn?.danger).toBe(true);
    expect(markup).not.toContain('border-primary');
  });

  it('服务商类型选项选中态为中性强描边，不用品牌棕实边', () => {
    const { markup } = renderWizard({ mode: 'create' });
    expect(markup.split('data-template-id=').length - 1).toBe(2);
    expect(markup).not.toContain('border-primary');
    expect(markup).toContain('border-foreground bg-background-sunken');
  });
});
