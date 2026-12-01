import { ApiOutlined, CheckCircleOutlined, CloseCircleOutlined } from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type {
  AppConfig,
  SecretKeyStatus,
  TestConnectionInput,
  TestConnectionResult,
  UpdateConfigInput,
} from '@shared/schemas/config';
import { Button, Divider, Flex, Input, InputNumber, Select, Space, Tag } from 'antd';
import { memo, useEffect, useState } from 'react';
import { AppCard } from '@/components/ui/AppCard';
import { CardTitle } from '@/components/ui/CardTitle';

// 1. 私有常量
const FIELD_BOX_CLASS =
  'flex flex-col gap-1.5 bg-background-sunken p-3 rounded-lg border border-border';

// 2. 可抽离的纯逻辑/子渲染函数
function getKeyStatusColor(source: SecretKeyStatus['source']): string {
  if (source === 'saved') return 'green';
  if (source === 'env') return 'blue';
  return 'default';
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
  const renderKeyStatusTag = (status?: SecretKeyStatus) => {
    if (!status || status.source === 'unset') {
      return <Tag color="default">{t`未配置`}</Tag>;
    }
    const sourceLabel = status.source === 'saved' ? t`已加密保存` : t`环境变量`;
    return (
      <Tag color={getKeyStatusColor(status.source)}>
        {sourceLabel} · {status.masked}
      </Tag>
    );
  };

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
    <AppCard
      title={
        <CardTitle
          icon={<ApiOutlined />}
          title={t`模型与接口配置`}
          subtitle={t`API Key 经系统安全存储加密落盘，优先级高于 .env.local，保存即生效`}
        />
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
                <span className="text-sm font-semibold text-foreground block">
                  {t`主翻译模型（OpenAI 兼容）`}
                </span>
                <span className="text-xs text-foreground-secondary">
                  {t`负责句子翻译、传统 word-v1 查词与词典未命中自动回退`}
                </span>
              </div>
              {renderKeyStatusTag(appConfig.apiKeyStatus)}
            </Flex>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className={FIELD_BOX_CLASS}>
                <label htmlFor="primary-base-url" className="text-foreground-secondary font-medium">
                  Base URL
                </label>
                <Input
                  id="primary-base-url"
                  size="small"
                  value={apiBaseUrl}
                  placeholder="https://token.sensenova.cn/v1"
                  onChange={(e) => setApiBaseUrl(e.target.value)}
                />
              </div>

              <div className={FIELD_BOX_CLASS}>
                <label htmlFor="primary-model" className="text-foreground-secondary font-medium">
                  {t`模型名 (Model)`}
                </label>
                <Input
                  id="primary-model"
                  size="small"
                  value={apiModel}
                  placeholder="sensenova-6.8-flash-lite"
                  onChange={(e) => setApiModel(e.target.value)}
                />
              </div>

              <div className={FIELD_BOX_CLASS}>
                <Flex justify="space-between" align="center">
                  <label
                    htmlFor="primary-api-key"
                    className="text-foreground-secondary font-medium"
                  >
                    API Key
                  </label>
                  {appConfig.apiKeyStatus.source === 'saved' && (
                    <Button
                      type="link"
                      size="small"
                      danger
                      className="h-auto p-0 text-xs"
                      onClick={handleClearPrimaryKey}
                    >
                      {t`清除已存密钥`}
                    </Button>
                  )}
                </Flex>
                <Input.Password
                  id="primary-api-key"
                  size="small"
                  value={apiKeyDraft}
                  placeholder={t`留空保持当前密钥不变；输入新值覆盖保存`}
                  onChange={(e) => setApiKeyDraft(e.target.value)}
                />
              </div>

              <div className={FIELD_BOX_CLASS}>
                <label
                  htmlFor="primary-temperature"
                  className="text-foreground-secondary font-medium"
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
                  className="w-full"
                />
              </div>
            </div>

            <Flex justify="space-between" align="center" wrap="wrap" gap={8}>
              <div>
                {primaryTestResult && (
                  <Tag
                    icon={primaryTestResult.ok ? <CheckCircleOutlined /> : <CloseCircleOutlined />}
                    color={primaryTestResult.ok ? 'success' : 'error'}
                  >
                    {primaryTestResult.message}
                  </Tag>
                )}
              </div>
              <Space size="small">
                <Button size="small" loading={isTestingConnection} onClick={handleTestPrimary}>
                  {t`测试连接`}
                </Button>
                <Button type="primary" size="small" loading={isLoading} onClick={handleSavePrimary}>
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
                <span className="text-sm font-semibold text-foreground block">
                  {t`阶段 2 语境决策模型`}
                </span>
                <span className="text-xs text-foreground-secondary">
                  {t`在两阶段单词查词中根据上下文与角色挑选最贴切的词典义项`}
                </span>
              </div>
              {judgeProvider === 'typesafe' && renderKeyStatusTag(appConfig.judgeKeyStatus)}
            </Flex>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className={`${FIELD_BOX_CLASS} sm:col-span-2`}>
                <label
                  htmlFor="judge-provider-select"
                  className="text-foreground-secondary font-medium"
                >
                  {t`决策引擎模式`}
                </label>
                <Select
                  id="judge-provider-select"
                  size="small"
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
                      className="text-foreground-secondary font-medium"
                    >
                      TypeSafe Base URL
                    </label>
                    <Input
                      id="judge-base-url"
                      size="small"
                      value={judgeBaseUrl}
                      placeholder="https://api.typesafe.ai"
                      onChange={(e) => setJudgeBaseUrl(e.target.value)}
                    />
                  </div>

                  <div className={FIELD_BOX_CLASS}>
                    <label htmlFor="judge-model" className="text-foreground-secondary font-medium">
                      {t`决策模型名`}
                    </label>
                    <Input
                      id="judge-model"
                      size="small"
                      value={judgeModel}
                      placeholder="jev-latest"
                      onChange={(e) => setJudgeModel(e.target.value)}
                    />
                  </div>

                  <div className={`${FIELD_BOX_CLASS} sm:col-span-2`}>
                    <Flex justify="space-between" align="center">
                      <label
                        htmlFor="judge-api-key"
                        className="text-foreground-secondary font-medium"
                      >
                        TypeSafe API Key
                      </label>
                      {appConfig.judgeKeyStatus.source === 'saved' && (
                        <Button
                          type="link"
                          size="small"
                          danger
                          className="h-auto p-0 text-xs"
                          onClick={handleClearJudgeKey}
                        >
                          {t`清除已存密钥`}
                        </Button>
                      )}
                    </Flex>
                    <Input.Password
                      id="judge-api-key"
                      size="small"
                      value={judgeKeyDraft}
                      placeholder={t`留空保持当前密钥不变；输入新值覆盖保存`}
                      onChange={(e) => setJudgeKeyDraft(e.target.value)}
                    />
                  </div>
                </>
              )}
            </div>

            <Flex justify="space-between" align="center" wrap="wrap" gap={8}>
              <div>
                {judgeTestResult && (
                  <Tag
                    icon={judgeTestResult.ok ? <CheckCircleOutlined /> : <CloseCircleOutlined />}
                    color={judgeTestResult.ok ? 'success' : 'error'}
                  >
                    {judgeTestResult.message}
                  </Tag>
                )}
              </div>
              <Space size="small">
                <Button size="small" loading={isTestingConnection} onClick={handleTestJudge}>
                  {t`测试连接`}
                </Button>
                <Button type="primary" size="small" loading={isLoading} onClick={handleSaveJudge}>
                  {t`保存决策模型配置`}
                </Button>
              </Space>
            </Flex>
          </div>
        </div>
      )}
    </AppCard>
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
