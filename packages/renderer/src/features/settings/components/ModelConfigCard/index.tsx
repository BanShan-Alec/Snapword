import { ApiOutlined } from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type {
  AppConfig,
  SecretKeyStatus,
  TestConnectionInput,
  TestConnectionResult,
  UpdateConfigInput,
} from '@shared/schemas/config';
import { Button, Divider, Flex, Input, InputNumber, Popconfirm, Select, Space, Tag } from 'antd';
import { memo, useEffect, useState } from 'react';
import { AppCard } from '@/components/ui/AppCard';
import { CardTitle } from '@/components/ui/CardTitle';
import { StatusTag } from '@/components/ui/StatusTag';

// 1. 私有常量
const FIELD_BOX_CLASS = 'flex flex-col gap-1.5 bg-background-sunken p-3 rounded-control';
const POPUP_CLASS_NAMES = { root: 'no-drag' } as const;
const SELECT_POPUP_CLASS_NAMES = { popup: { root: 'no-drag' } } as const;

// 2. 可抽离的纯逻辑/子渲染函数
function renderKeyStatusTag(status?: SecretKeyStatus) {
  if (!status || status.source === 'unset') {
    return <Tag>{t`未配置`}</Tag>;
  }
  const sourceLabel = status.source === 'saved' ? t`已加密保存` : t`环境变量`;
  const tone = status.source === 'saved' ? 'success' : 'info';
  return (
    <StatusTag tone={tone}>
      {sourceLabel} · {status.masked}
    </StatusTag>
  );
}

// 3. 组件本体
const _ModelConfigCard = (props: ModelConfigCardProps) => {
  useLingui();

  // ① 变量声明、解构
  const { appConfig, isLoading, isTestingConnection, onUpdate, onTestConnection } = props;

  // ② 组件状态
  const [apiBaseUrl, setApiBaseUrl] = useState('');
  const [apiModel, setApiModel] = useState('');
  const [apiTemperature, setApiTemperature] = useState<number>(0);
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [primaryTestResult, setPrimaryTestResult] = useState<TestConnectionResult | null>(null);

  const [judgeProvider, setJudgeProvider] = useState<AppConfig['judgeProvider']>('typesafe');
  const [judgeBaseUrl, setJudgeBaseUrl] = useState('');
  const [judgeModel, setJudgeModel] = useState('');
  const [judgeKeyDraft, setJudgeKeyDraft] = useState('');
  const [judgeTestResult, setJudgeTestResult] = useState<TestConnectionResult | null>(null);

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const judgeProviderOptions = [
    { label: t`TypeSafe AI（独立极速决策模型）`, value: 'typesafe' },
    { label: t`复用主翻译模型（word-judge-v1）`, value: 'openai' },
  ];

  // ⑤ 逻辑处理函数
  const handleSavePrimary = async () => {
    const patch: UpdateConfigInput = {
      apiBaseUrl: apiBaseUrl.trim(),
      apiModel: apiModel.trim(),
      apiTemperature,
    };
    if (apiKeyDraft.trim()) {
      patch.apiKey = apiKeyDraft.trim();
    }
    await onUpdate(patch);
    setApiKeyDraft('');
    setPrimaryTestResult(null);
  };

  const handleClearPrimaryKey = async () => {
    await onUpdate({ apiKey: '' });
    setApiKeyDraft('');
    setPrimaryTestResult(null);
  };

  const handleTestPrimary = async () => {
    const res = await onTestConnection({
      target: 'primary',
      baseUrl: apiBaseUrl.trim() || undefined,
      model: apiModel.trim() || undefined,
      apiKey: apiKeyDraft.trim() || undefined,
    });
    if (res) {
      setPrimaryTestResult(res);
    }
  };

  const handleSaveJudge = async () => {
    const patch: UpdateConfigInput = {
      judgeProvider,
      judgeBaseUrl: judgeBaseUrl.trim(),
      judgeModel: judgeModel.trim(),
    };
    if (judgeKeyDraft.trim()) {
      patch.judgeApiKey = judgeKeyDraft.trim();
    }
    await onUpdate(patch);
    setJudgeKeyDraft('');
    setJudgeTestResult(null);
  };

  const handleClearJudgeKey = async () => {
    await onUpdate({ judgeApiKey: '' });
    setJudgeKeyDraft('');
    setJudgeTestResult(null);
  };

  const handleTestJudge = async () => {
    const res = await onTestConnection({
      target: 'judge',
      judgeProvider,
      baseUrl: judgeBaseUrl.trim() || undefined,
      model: judgeModel.trim() || undefined,
      apiKey: judgeKeyDraft.trim() || undefined,
    });
    if (res) {
      setJudgeTestResult(res);
    }
  };

  // ⑥ 组件 Effect
  useEffect(() => {
    if (!appConfig) return;
    setApiBaseUrl(appConfig.apiBaseUrl);
    setApiModel(appConfig.apiModel);
    setApiTemperature(appConfig.apiTemperature);
    setJudgeProvider(appConfig.judgeProvider);
    setJudgeBaseUrl(appConfig.judgeBaseUrl);
    setJudgeModel(appConfig.judgeModel);
  }, [appConfig]);

  // ⑦ 组件渲染
  return (
    <section
      id="settings-section-models"
      data-settings-section="models"
      aria-labelledby="settings-heading-models"
      className="scroll-mt-4"
    >
      <AppCard
        title={
          <div id="settings-heading-models">
            <CardTitle
              icon={<ApiOutlined />}
              title={t`模型与接口`}
              subtitle={t`API Key 经 Windows DPAPI 加密落盘（环境变量可覆盖），绝不回传明文给界面`}
            />
          </div>
        }
      >
        {!appConfig ? (
          <div className="p-4 text-xs text-foreground-secondary">{t`正在读取模型配置...`}</div>
        ) : (
          <div className="flex flex-col gap-4 text-xs">
            {/* 区块 1：主翻译模型 */}
            <div className="flex flex-col gap-3">
              <Flex justify="space-between" align="center" wrap="wrap" gap={8}>
                <div>
                  <span className="block text-sm font-semibold text-foreground">
                    {t`主翻译模型（OpenAI 兼容）`}
                  </span>
                  <span className="text-xs text-foreground-secondary">
                    {t`负责句子翻译、纯大模型查词与本地词典未命中自动回退`}
                  </span>
                </div>
                {renderKeyStatusTag(appConfig.apiKeyStatus)}
              </Flex>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className={FIELD_BOX_CLASS}>
                  <label
                    htmlFor="primary-base-url"
                    className="text-foreground-secondary font-semibold"
                  >
                    Base URL
                  </label>
                  <Input
                    id="primary-base-url"
                    size="small"
                    className="font-mono"
                    value={apiBaseUrl}
                    placeholder="https://token.sensenova.cn/v1"
                    onChange={(e) => setApiBaseUrl(e.target.value)}
                  />
                </div>

                <div className={FIELD_BOX_CLASS}>
                  <label
                    htmlFor="primary-model"
                    className="text-foreground-secondary font-semibold"
                  >
                    {t`模型名`}
                  </label>
                  <Input
                    id="primary-model"
                    size="small"
                    className="font-mono"
                    value={apiModel}
                    placeholder="sensenova-6.8-flash-lite"
                    onChange={(e) => setApiModel(e.target.value)}
                  />
                </div>

                <div className={FIELD_BOX_CLASS}>
                  <Flex justify="space-between" align="center">
                    <label
                      htmlFor="primary-api-key"
                      className="text-foreground-secondary font-semibold"
                    >
                      API Key
                    </label>
                    {appConfig.apiKeyStatus.source === 'saved' && (
                      <Popconfirm
                        classNames={POPUP_CLASS_NAMES}
                        title={t`确认清除主翻译模型已存 API Key？`}
                        description={t`清除后将无法发起远端翻译，除非系统环境变量已配置或重新输入新密钥。`}
                        okText={t`确认清除`}
                        cancelText={t`取消`}
                        okButtonProps={{ size: 'small', danger: true }}
                        cancelButtonProps={{ size: 'small' }}
                        onConfirm={handleClearPrimaryKey}
                      >
                        <Button type="link" size="small" danger className="h-auto p-0 text-xs">
                          {t`清除已存密钥`}
                        </Button>
                      </Popconfirm>
                    )}
                  </Flex>
                  <Input.Password
                    id="primary-api-key"
                    size="small"
                    className="font-mono"
                    value={apiKeyDraft}
                    placeholder={
                      appConfig.apiKeyStatus.configured
                        ? t`已脱敏保护（${appConfig.apiKeyStatus.masked}）；留空保持不变`
                        : t`输入 API Key（加密保存于本机）`
                    }
                    onChange={(e) => setApiKeyDraft(e.target.value)}
                  />
                </div>

                <div className={FIELD_BOX_CLASS}>
                  <label
                    htmlFor="primary-temperature"
                    className="text-foreground-secondary font-semibold"
                  >
                    {t`采样温度 (Temperature)`}
                  </label>
                  <InputNumber
                    id="primary-temperature"
                    size="small"
                    min={0}
                    max={2}
                    step={0.1}
                    value={apiTemperature}
                    onChange={(val) => setApiTemperature(typeof val === 'number' ? val : 0)}
                    className="w-full font-mono"
                  />
                </div>
              </div>

              <Flex justify="space-between" align="center" wrap="wrap" gap={8}>
                <div className="min-w-0 flex-1">
                  {primaryTestResult && (
                    <div className="flex flex-col gap-1">
                      <StatusTag tone={primaryTestResult.ok ? 'success' : 'danger'}>
                        {primaryTestResult.ok
                          ? t`已连接 · ${primaryTestResult.latencyMs} ms`
                          : t`连接失败`}
                      </StatusTag>
                      <span className="text-xs text-foreground-secondary break-all">
                        {primaryTestResult.ok
                          ? primaryTestResult.message
                          : t`${primaryTestResult.message}。请检查 Base URL、模型名与 API Key 权限或本地代理后重试`}
                      </span>
                    </div>
                  )}
                </div>
                <Space size="small">
                  <Button size="small" loading={isTestingConnection} onClick={handleTestPrimary}>
                    {t`测试连接`}
                  </Button>
                  <Button
                    type="primary"
                    size="small"
                    loading={isLoading}
                    onClick={handleSavePrimary}
                  >
                    {t`保存主模型配置`}
                  </Button>
                </Space>
              </Flex>
            </div>

            <Divider className="my-1" />

            {/* 区块 2：阶段 2 语境决策模型 */}
            <div className="flex flex-col gap-3">
              <Flex justify="space-between" align="center" wrap="wrap" gap={8}>
                <div>
                  <span className="block text-sm font-semibold text-foreground">
                    {t`阶段 2 语境决策模型`}
                  </span>
                  <span className="text-xs text-foreground-secondary">
                    {t`在两阶段单词查词中结合当前原句与翻译角色挑选最贴切的词典义项`}
                  </span>
                </div>
                {judgeProvider === 'typesafe' && renderKeyStatusTag(appConfig.judgeKeyStatus)}
              </Flex>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className={`${FIELD_BOX_CLASS} sm:col-span-2`}>
                  <label
                    htmlFor="judge-provider-select"
                    className="text-foreground-secondary font-semibold"
                  >
                    {t`决策引擎模式`}
                  </label>
                  <Select
                    id="judge-provider-select"
                    size="small"
                    classNames={SELECT_POPUP_CLASS_NAMES}
                    value={judgeProvider}
                    options={judgeProviderOptions}
                    onChange={(val) => setJudgeProvider(val as AppConfig['judgeProvider'])}
                  />
                </div>

                {judgeProvider === 'typesafe' && (
                  <>
                    <div className={FIELD_BOX_CLASS}>
                      <label
                        htmlFor="judge-base-url"
                        className="text-foreground-secondary font-semibold"
                      >
                        TypeSafe Base URL
                      </label>
                      <Input
                        id="judge-base-url"
                        size="small"
                        className="font-mono"
                        value={judgeBaseUrl}
                        placeholder="https://api.typesafe.ai"
                        onChange={(e) => setJudgeBaseUrl(e.target.value)}
                      />
                    </div>

                    <div className={FIELD_BOX_CLASS}>
                      <label
                        htmlFor="judge-model"
                        className="text-foreground-secondary font-semibold"
                      >
                        {t`决策模型名`}
                      </label>
                      <Input
                        id="judge-model"
                        size="small"
                        className="font-mono"
                        value={judgeModel}
                        placeholder="jev-latest"
                        onChange={(e) => setJudgeModel(e.target.value)}
                      />
                    </div>

                    <div className={`${FIELD_BOX_CLASS} sm:col-span-2`}>
                      <Flex justify="space-between" align="center">
                        <label
                          htmlFor="judge-api-key"
                          className="text-foreground-secondary font-semibold"
                        >
                          TypeSafe API Key
                        </label>
                        {appConfig.judgeKeyStatus.source === 'saved' && (
                          <Popconfirm
                            classNames={POPUP_CLASS_NAMES}
                            title={t`确认清除决策模型已存 API Key？`}
                            description={t`清除后阶段 2 独立通道将无法调用，除非环境变量已配置或切换为复用主翻译模型。`}
                            okText={t`确认清除`}
                            cancelText={t`取消`}
                            okButtonProps={{ size: 'small', danger: true }}
                            cancelButtonProps={{ size: 'small' }}
                            onConfirm={handleClearJudgeKey}
                          >
                            <Button type="link" size="small" danger className="h-auto p-0 text-xs">
                              {t`清除已存密钥`}
                            </Button>
                          </Popconfirm>
                        )}
                      </Flex>
                      <Input.Password
                        id="judge-api-key"
                        size="small"
                        className="font-mono"
                        value={judgeKeyDraft}
                        placeholder={
                          appConfig.judgeKeyStatus.configured
                            ? t`已脱敏保护（${appConfig.judgeKeyStatus.masked}）；留空保持不变`
                            : t`输入新密钥覆盖保存`
                        }
                        onChange={(e) => setJudgeKeyDraft(e.target.value)}
                      />
                    </div>
                  </>
                )}
              </div>

              <Flex justify="space-between" align="center" wrap="wrap" gap={8}>
                <div className="min-w-0 flex-1">
                  {judgeTestResult && (
                    <div className="flex flex-col gap-1">
                      <StatusTag tone={judgeTestResult.ok ? 'success' : 'danger'}>
                        {judgeTestResult.ok
                          ? t`已连接 · ${judgeTestResult.latencyMs} ms`
                          : t`连接失败`}
                      </StatusTag>
                      <span className="text-xs text-foreground-secondary break-all">
                        {judgeTestResult.ok
                          ? judgeTestResult.message
                          : t`${judgeTestResult.message}。请检查决策接口地址、模型名与密钥配置后重试`}
                      </span>
                    </div>
                  )}
                </div>
                <Space size="small">
                  <Button size="small" loading={isTestingConnection} onClick={handleTestJudge}>
                    {t`测试连接`}
                  </Button>
                  <Button size="small" loading={isLoading} onClick={handleSaveJudge}>
                    {t`保存决策模型配置`}
                  </Button>
                </Space>
              </Flex>
            </div>
          </div>
        )}
      </AppCard>
    </section>
  );
};

// 4. Props 类型定义
export interface ModelConfigCardProps {
  appConfig: AppConfig | null;
  isLoading: boolean;
  isTestingConnection: boolean;
  onUpdate: (partial: UpdateConfigInput) => Promise<void>;
  onTestConnection: (input: TestConnectionInput) => Promise<TestConnectionResult | null>;
}

// 5. 导出与 Memo
export const ModelConfigCard = memo(_ModelConfigCard);
