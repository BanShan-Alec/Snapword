import {
  CUSTOM_PROVIDER_PRESET,
  LOCAL_LLM_PROVIDER_ID,
  MODEL_PROVIDER_PRESETS,
  type ModelProtocol,
} from '@app/shared/constants/model-presets';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { AppConfig, TestConnectionResult } from '@shared/schemas/config';
import type {
  CreateProviderInput,
  DeleteProviderInput,
  FetchProviderModelsInput,
  ModelProviderDto,
  ModelRef,
  ProviderConnectivityTestInput,
  SetProviderApiKeyInput,
  UpdateModelAssignmentsInput,
  UpdateProviderInput,
} from '@shared/schemas/model-providers';
import { App, Button, Checkbox, Input, Modal, Popconfirm, Steps, Tag } from 'antd';
import { CloudDownload, Plus, ShieldCheck, Trash2, Zap } from 'lucide-react';
import { memo, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { StatusTag } from '@/components/ui/StatusTag';
import { isLocalEndpointUrl, protocolSupportsCapability } from '@/lib/model-capability';
import {
  canProceedProviderWizardStep,
  classifyTestConnectionResult,
  previewProviderEndpoint,
  resolveCreatedProviderId,
} from '../../lib/model-options';
import { SETTINGS_MODAL_CLASS_NAMES } from '../../lib/surface-style';

// 1. 私有常量
const POPCONFIRM_CLASS_NAMES = { root: 'no-drag' } as const;
const SYSTEM_ONE_PRESET = MODEL_PROVIDER_PRESETS[0];
const LAST_STEP_INDEX = 2;

type ProviderTemplateKind = 'custom' | 'typesafe-systemone';

interface WizardDraft {
  template: ProviderTemplateKind;
  name: string;
  protocol: ModelProtocol;
  baseUrl: string;
  apiKey: string;
  models: string[];
}

// 2. 可抽离的纯逻辑/子渲染函数
function createInitialDraft(initialProvider: ModelProviderDto | null): WizardDraft {
  if (initialProvider) {
    return {
      template: initialProvider.protocol === 'typesafe-systemone' ? 'typesafe-systemone' : 'custom',
      name: initialProvider.name,
      protocol: initialProvider.protocol,
      baseUrl: initialProvider.baseUrl,
      apiKey: '',
      models: [...initialProvider.models],
    };
  }
  return {
    template: 'custom',
    name: '',
    protocol: CUSTOM_PROVIDER_PRESET.protocol,
    baseUrl: CUSTOM_PROVIDER_PRESET.baseUrl,
    apiKey: '',
    models: [],
  };
}

function buildTemplateDraft(kind: ProviderTemplateKind, currentApiKey: string): WizardDraft {
  if (kind === 'typesafe-systemone' && SYSTEM_ONE_PRESET) {
    return {
      template: 'typesafe-systemone',
      name: SYSTEM_ONE_PRESET.name,
      protocol: SYSTEM_ONE_PRESET.protocol,
      baseUrl: SYSTEM_ONE_PRESET.baseUrl,
      apiKey: currentApiKey,
      models: [...SYSTEM_ONE_PRESET.models],
    };
  }
  return {
    template: 'custom',
    name: '',
    protocol: CUSTOM_PROVIDER_PRESET.protocol,
    baseUrl: CUSTOM_PROVIDER_PRESET.baseUrl,
    apiKey: currentApiKey,
    models: [],
  };
}

function renderSavedKeyStatus(provider: ModelProviderDto) {
  if (isLocalEndpointUrl(provider.baseUrl) && !provider.apiKeyStatus.configured) {
    return <StatusTag tone="success">{t`本机端点 · 免密钥`}</StatusTag>;
  }
  if (provider.apiKeyStatus.source === 'env') {
    return (
      <StatusTag tone="info">
        {t`环境变量`} · <span className="font-mono">{provider.apiKeyStatus.masked}</span>
      </StatusTag>
    );
  }
  if (provider.apiKeyStatus.source === 'saved' && provider.apiKeyStatus.configured) {
    return (
      <StatusTag tone="success">
        {t`已加密保存`} · <span className="font-mono">{provider.apiKeyStatus.masked}</span>
      </StatusTag>
    );
  }
  return <StatusTag tone="warning">{t`未配置密钥`}</StatusTag>;
}

function renderTestBadge(result: TestConnectionResult) {
  const classified = classifyTestConnectionResult(result);
  const tone =
    classified.tone === 'success' ? 'success' : classified.tone === 'error' ? 'danger' : 'warning';
  return <StatusTag tone={tone}>{classified.text}</StatusTag>;
}

function isModelRefMatch(ref: ModelRef | null, providerId: string, modelId: string): boolean {
  return Boolean(ref && ref.providerId === providerId && ref.modelId === modelId);
}

// 3. 组件本体
/**
 * 服务商分步配置弹窗（方案 A · Modal Step 向导）：
 * 将「连接信息 → 密钥与测速 → 模型清单」拆为三步，单步内容精简克制；
 * 服务商模板仅保留「自定义（OpenAI 兼容）」与「System One 决策模型」。
 */
const _ProviderWizardModal = (props: ProviderWizardModalProps) => {
  useLingui();
  const { message } = App.useApp();

  // ① 变量声明、解构
  const {
    open,
    mode,
    initialStep = 0,
    initialProvider,
    existingProviders,
    primaryModel,
    judgeModel,
    isTestingConnection,
    onClose,
    onCreateProvider,
    onUpdateProvider,
    onDeleteProvider,
    onSetProviderApiKey,
    onUpdateAssignments,
    onFetchModels,
    onTestConnection,
    onRecordTestResult,
  } = props;

  // ② 组件状态
  const [step, setStep] = useState<number>(initialStep);
  const [draft, setDraft] = useState<WizardDraft>(() => createInitialDraft(initialProvider));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isFetchingModels, setIsFetchingModels] = useState(false);
  const [remoteModels, setRemoteModels] = useState<string[] | null>(null);
  const [remoteQuery, setRemoteQuery] = useState('');
  const [manualModel, setManualModel] = useState('');
  const [localTestResult, setLocalTestResult] = useState<TestConnectionResult | null>(null);

  // ④ 数据转换 / 派生
  const isEdit = mode === 'edit' && initialProvider !== null;
  const endpointPreview = previewProviderEndpoint(draft.baseUrl, draft.protocol);
  const canProceedCurrent = canProceedProviderWizardStep(step, draft);
  const canSave = canProceedProviderWizardStep(0, draft);
  const isLocalDraft = isLocalEndpointUrl(draft.baseUrl);
  const supportsTranslate = protocolSupportsCapability(draft.protocol, 'translate');
  const trimmedRemoteQuery = remoteQuery.trim().toLowerCase();
  const visibleRemoteModels = remoteModels
    ? remoteModels.filter(
        (modelId) => !trimmedRemoteQuery || modelId.toLowerCase().includes(trimmedRemoteQuery),
      )
    : null;

  // 去企业步骤条图标：只留中性标题与位置表达，当前步靠墨阶与描边区分
  const stepItems = [{ title: t`连接信息` }, { title: t`密钥与验证` }, { title: t`模型列表` }];

  // ⑤ 逻辑处理函数
  const handleSelectTemplate = (kind: ProviderTemplateKind) => {
    if (isEdit) return;
    setDraft((prev) => buildTemplateDraft(kind, prev.apiKey));
    setRemoteModels(null);
    setLocalTestResult(null);
  };

  const handleStepChange = (nextStep: number) => {
    if (nextStep > 0 && !canProceedProviderWizardStep(0, draft)) {
      message.warning(t`请先填写服务商名称与 Base URL`);
      return;
    }
    setStep(nextStep);
  };

  const handleNextStep = () => {
    if (!canProceedCurrent) {
      message.warning(t`请先填写服务商名称与 Base URL`);
      return;
    }
    setStep((prev) => Math.min(LAST_STEP_INDEX, prev + 1));
  };

  const handlePrevStep = () => {
    setStep((prev) => Math.max(0, prev - 1));
  };

  const handleTestDraft = async () => {
    const trimmedUrl = draft.baseUrl.trim();
    if (!trimmedUrl) {
      message.warning(t`请先填写 Base URL`);
      return;
    }
    const trimmedKey = draft.apiKey.trim();
    const firstModel = draft.models[0];
    const payload: ProviderConnectivityTestInput =
      isEdit && initialProvider && !trimmedKey
        ? {
            providerId: initialProvider.id,
            protocol: draft.protocol,
            baseUrl: trimmedUrl,
            modelId: firstModel,
          }
        : {
            protocol: draft.protocol,
            baseUrl: trimmedUrl,
            apiKey: trimmedKey || undefined,
            modelId: firstModel,
          };

    const result = await onTestConnection(payload);
    if (result) {
      setLocalTestResult(result);
      if (isEdit && initialProvider) {
        onRecordTestResult(initialProvider.id, result);
      }
    }
  };

  const handleClearSavedKey = async () => {
    if (!isEdit || !initialProvider) return;
    try {
      await onSetProviderApiKey({
        providerId: initialProvider.id,
        apiKey: null,
      });
      message.success(t`已清除该服务商保存的 API Key`);
    } catch {
      message.error(t`清除密钥失败，请重试`);
    }
  };

  const handleFetchRemoteModels = async () => {
    const trimmedUrl = draft.baseUrl.trim();
    if (!trimmedUrl) {
      message.warning(t`请先填写 Base URL`);
      return;
    }
    const trimmedKey = draft.apiKey.trim();
    const payload: FetchProviderModelsInput =
      isEdit && initialProvider && !trimmedKey
        ? {
            providerId: initialProvider.id,
            protocol: draft.protocol,
            baseUrl: trimmedUrl,
          }
        : {
            protocol: draft.protocol,
            baseUrl: trimmedUrl,
            apiKey: trimmedKey || undefined,
          };

    setIsFetchingModels(true);
    try {
      const models = await onFetchModels(payload);
      setRemoteModels(models);
      setRemoteQuery('');
      if (models.length === 0) {
        message.info(t`上游未返回模型列表，可直接手动输入模型 ID`);
      }
    } catch {
      message.error(t`拉取模型失败，请检查 Base URL、密钥或网络`);
    } finally {
      setIsFetchingModels(false);
    }
  };

  const handleToggleModel = (modelId: string, checked: boolean) => {
    setDraft((prev) => ({
      ...prev,
      models: checked
        ? prev.models.includes(modelId)
          ? prev.models
          : [...prev.models, modelId]
        : prev.models.filter((item) => item !== modelId),
    }));
  };

  const handleAddManualModel = () => {
    const id = manualModel.trim();
    if (!id) return;
    if (!draft.models.includes(id)) {
      setDraft((prev) => ({ ...prev, models: [...prev.models, id] }));
    }
    setManualModel('');
  };

  const handleRemoveModel = (modelId: string) => {
    setDraft((prev) => ({
      ...prev,
      models: prev.models.filter((item) => item !== modelId),
    }));
  };

  const handleQuickAssign = async (role: 'primary' | 'judge', modelId: string) => {
    if (!isEdit || !initialProvider) return;
    try {
      if (role === 'primary') {
        await onUpdateAssignments({
          primaryModel: { providerId: initialProvider.id, modelId },
        });
        message.success(t`已设为默认主翻译模型`);
      } else {
        await onUpdateAssignments({
          judgeModel: { providerId: initialProvider.id, modelId },
        });
        message.success(t`已设为阶段 2 语境决策模型`);
      }
    } catch {
      message.error(t`场景指派保存失败，请重试`);
    }
  };

  const handleDeleteCurrent = async () => {
    if (!isEdit || !initialProvider) return;
    setIsSubmitting(true);
    try {
      await onDeleteProvider({ providerId: initialProvider.id });
      message.success(t`已删除服务商`);
      onClose();
    } catch {
      message.error(t`删除服务商失败，请重试`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSave = async () => {
    const trimmedName = draft.name.trim();
    const trimmedUrl = draft.baseUrl.trim();
    if (!trimmedName || !trimmedUrl) {
      setStep(0);
      message.warning(t`请先填写服务商名称与 Base URL`);
      return;
    }

    const trimmedKey = draft.apiKey.trim();
    setIsSubmitting(true);
    try {
      if (isEdit && initialProvider) {
        await onUpdateProvider({
          id: initialProvider.id,
          name: trimmedName,
          protocol: draft.protocol,
          baseUrl: trimmedUrl,
          models: draft.models,
        });
        if (trimmedKey) {
          await onSetProviderApiKey({
            providerId: initialProvider.id,
            apiKey: trimmedKey,
          });
        }
        message.success(t`服务商配置已保存`);
        onClose();
        return;
      }

      const beforeIds = existingProviders.map((provider) => provider.id);
      const updatedConfig = await onCreateProvider({
        name: trimmedName,
        protocol: draft.protocol,
        baseUrl: trimmedUrl,
        models: draft.models,
      });
      const createdId = resolveCreatedProviderId(beforeIds, updatedConfig.providers);

      if (createdId && trimmedKey) {
        await onSetProviderApiKey({
          providerId: createdId,
          apiKey: trimmedKey,
        });
      }

      // 首次接入可翻译模型时自动完成主翻译指派，省去二次手工挑选
      if (
        createdId &&
        !primaryModel &&
        supportsTranslate &&
        draft.models.length > 0 &&
        (Boolean(trimmedKey) || isLocalDraft)
      ) {
        await onUpdateAssignments({
          primaryModel: { providerId: createdId, modelId: draft.models[0] },
        });
        message.success(t`已添加服务商并自动设为默认主翻译模型`);
      } else {
        message.success(t`服务商已添加`);
      }
      onClose();
    } catch {
      message.error(isEdit ? t`保存服务商失败，请重试` : t`添加服务商失败，请重试`);
    } finally {
      setIsSubmitting(false);
    }
  };

  // ⑦ 组件渲染
  const modalTitle = isEdit ? t`配置服务商 · ${initialProvider.name}` : t`添加模型服务商`;

  return (
    <Modal
      open={open}
      width={540}
      destroyOnHidden
      title={modalTitle}
      classNames={SETTINGS_MODAL_CLASS_NAMES}
      onCancel={onClose}
      footer={
        <div className="flex items-center justify-between gap-2 pt-2">
          <div>
            {isEdit && initialProvider?.id !== LOCAL_LLM_PROVIDER_ID ? (
              <Popconfirm
                title={t`删除该服务商？其加密 API Key 将一并清理，场景指派自动回退`}
                classNames={POPCONFIRM_CLASS_NAMES}
                onConfirm={() => void handleDeleteCurrent()}
              >
                <Button
                  type="text"
                  size="small"
                  danger
                  icon={<Icon glyph={Trash2} size="sm" />}
                  loading={isSubmitting}
                >
                  {t`删除服务商`}
                </Button>
              </Popconfirm>
            ) : (
              <span className="text-xs text-foreground-muted">{t`步骤 ${step + 1} / 3`}</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {step > 0 ? (
              <Button size="small" onClick={handlePrevStep} disabled={isSubmitting}>
                {t`上一步`}
              </Button>
            ) : (
              <Button size="small" onClick={onClose} disabled={isSubmitting}>
                {t`取消`}
              </Button>
            )}

            {step < LAST_STEP_INDEX ? (
              <>
                {isEdit ? (
                  <Button
                    size="small"
                    disabled={!canSave}
                    loading={isSubmitting}
                    onClick={() => void handleSave()}
                  >
                    {t`保存`}
                  </Button>
                ) : null}
                <Button
                  size="small"
                  type="primary"
                  disabled={!canProceedCurrent}
                  onClick={handleNextStep}
                >
                  {t`下一步`}
                </Button>
              </>
            ) : (
              <Button
                size="small"
                type="primary"
                disabled={!canSave}
                loading={isSubmitting}
                onClick={() => void handleSave()}
              >
                {isEdit ? t`保存更改` : t`完成并添加`}
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-5 pt-2 no-drag">
        <Steps size="small" current={step} items={stepItems} onChange={handleStepChange} />

        {/* Step 1: 类型与连接信息 */}
        {step === 0 ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <span className="text-xs font-semibold text-foreground-secondary">
                {t`服务商类型`}
              </span>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  data-template-id="custom"
                  disabled={isEdit}
                  onClick={() => handleSelectTemplate('custom')}
                  className={`flex flex-col gap-1 rounded-control border p-3 text-left transition-colors ${
                    draft.template === 'custom'
                      ? 'border-foreground bg-background-sunken'
                      : 'border-split bg-canvas hover:bg-background-sunken'
                  } ${isEdit ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'}`}
                >
                  <span className="text-xs font-semibold text-foreground">
                    {t`自定义（OpenAI 兼容）`}
                  </span>
                  <span className="text-xs text-foreground-secondary">
                    {t`主翻译与语境通用，支持 DeepSeek、OpenRouter、Ollama 及任意中转站`}
                  </span>
                </button>

                <button
                  type="button"
                  data-template-id="typesafe-systemone"
                  disabled={isEdit}
                  onClick={() => handleSelectTemplate('typesafe-systemone')}
                  className={`flex flex-col gap-1 rounded-control border p-3 text-left transition-colors ${
                    draft.template === 'typesafe-systemone'
                      ? 'border-foreground bg-background-sunken'
                      : 'border-split bg-canvas hover:bg-background-sunken'
                  } ${isEdit ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'}`}
                >
                  <span className="text-xs font-semibold text-foreground">
                    {t`System One 决策模型`}
                  </span>
                  <span className="text-xs text-foreground-secondary">
                    {t`TypeSafe AI 专用协议，仅用于阶段 2 极速语境消歧`}
                  </span>
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="provider-wizard-name"
                className="text-xs font-semibold text-foreground-secondary"
              >
                {t`服务商名称`}
              </label>
              <Input
                id="provider-wizard-name"
                aria-label={t`服务商名称`}
                placeholder={
                  draft.template === 'typesafe-systemone'
                    ? 'TypeSafe AI (System One)'
                    : t`例如：DeepSeek / OpenRouter / 本机 Ollama`
                }
                value={draft.name}
                onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="provider-wizard-url"
                className="text-xs font-semibold text-foreground-secondary"
              >
                {t`Base URL`}
              </label>
              <Input
                id="provider-wizard-url"
                aria-label={t`Base URL`}
                className="font-mono text-xs"
                placeholder={
                  draft.template === 'typesafe-systemone'
                    ? 'https://api.typesafe.ai'
                    : 'https://api.deepseek.com/v1'
                }
                value={draft.baseUrl}
                onChange={(e) => setDraft((prev) => ({ ...prev, baseUrl: e.target.value }))}
              />
              {endpointPreview ? (
                <div className="rounded-control border border-split bg-background-sunken px-2.5 py-1.5 font-mono text-xs text-foreground-secondary break-all select-text">
                  {t`实际请求`}：{endpointPreview}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Step 2: 密钥与连通性测试 */}
        {step === 1 ? (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between rounded-control border border-split bg-background-sunken px-3 py-2.5">
              <div className="flex items-center gap-2 text-xs text-foreground-secondary">
                <Icon glyph={ShieldCheck} size="sm" />
                <span>{t`当前凭据状态`}</span>
              </div>
              <div className="flex items-center gap-2">
                {isEdit && initialProvider ? (
                  <>
                    {renderSavedKeyStatus(initialProvider)}
                    {initialProvider.apiKeyStatus.source === 'saved' ? (
                      <Popconfirm
                        title={t`清除该服务商已保存的 API Key？`}
                        classNames={POPCONFIRM_CLASS_NAMES}
                        onConfirm={() => void handleClearSavedKey()}
                      >
                        <Button size="small" type="text" danger>
                          {t`清除密钥`}
                        </Button>
                      </Popconfirm>
                    ) : null}
                  </>
                ) : isLocalDraft ? (
                  <StatusTag tone="success">{t`本机端点 · 可免密钥`}</StatusTag>
                ) : draft.apiKey.trim() ? (
                  <StatusTag tone="info">{t`保存时将加密写入系统凭据库`}</StatusTag>
                ) : (
                  <StatusTag tone="warning">{t`未填写密钥`}</StatusTag>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="provider-wizard-apikey"
                className="text-xs font-semibold text-foreground-secondary"
              >
                {t`API Key`}
              </label>
              <Input.Password
                id="provider-wizard-apikey"
                aria-label={t`API Key`}
                autoComplete="off"
                className="font-mono text-xs"
                placeholder={
                  isEdit && initialProvider?.apiKeyStatus.configured
                    ? t`留空则保留现有密钥；输入新 Key 可覆盖`
                    : isLocalDraft
                      ? t`本机服务（如 Ollama）可留空直连`
                      : t`粘贴 API Key（经系统 safeStorage 加密保存，永不明文回显）`
                }
                value={draft.apiKey}
                onChange={(e) => setDraft((prev) => ({ ...prev, apiKey: e.target.value }))}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-split bg-canvas px-3 py-2.5">
              <span className="text-xs text-foreground-secondary">
                {t`保存前可直接验证当前地址与密钥是否连通`}
              </span>
              <Button
                size="small"
                icon={<Icon glyph={Zap} size="sm" />}
                loading={isTestingConnection}
                onClick={() => void handleTestDraft()}
              >
                {t`测试连接`}
              </Button>
            </div>

            {localTestResult ? <div>{renderTestBadge(localTestResult)}</div> : null}
          </div>
        ) : null}

        {/* Step 3: 模型列表 */}
        {step === 2 ? (
          <div className="flex flex-col gap-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground-secondary">
                {t`可用模型（${draft.models.length}）`}
              </span>
              <Button
                size="small"
                icon={<Icon glyph={CloudDownload} size="sm" />}
                loading={isFetchingModels}
                onClick={() => void handleFetchRemoteModels()}
              >
                {t`拉取模型`}
              </Button>
            </div>

            {visibleRemoteModels ? (
              <div className="flex flex-col gap-2 rounded-control border border-border-accent bg-background-sunken p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <Input
                    size="small"
                    aria-label={t`搜索远程模型`}
                    placeholder={t`搜索远程模型（共 ${remoteModels?.length ?? 0} 个）`}
                    value={remoteQuery}
                    onChange={(e) => setRemoteQuery(e.target.value)}
                  />
                  <Button size="small" type="text" onClick={() => setRemoteModels(null)}>
                    {t`收起`}
                  </Button>
                </div>
                {visibleRemoteModels.length === 0 ? (
                  <span className="py-2 text-center text-xs text-foreground-muted">
                    {t`没有匹配的远程模型`}
                  </span>
                ) : (
                  <div className="flex max-h-40 flex-col gap-1 overflow-y-auto pr-1">
                    {visibleRemoteModels.map((modelId) => (
                      <Checkbox
                        key={modelId}
                        checked={draft.models.includes(modelId)}
                        onChange={(e) => handleToggleModel(modelId, e.target.checked)}
                      >
                        <span className="font-mono text-xs text-foreground">{modelId}</span>
                      </Checkbox>
                    ))}
                  </div>
                )}
              </div>
            ) : null}

            <div className="flex items-center gap-2">
              <Input
                size="small"
                aria-label={t`手动输入模型 ID`}
                className="flex-1 font-mono text-xs"
                placeholder={t`手动输入模型 ID（如 deepseek-chat），回车添加`}
                value={manualModel}
                onChange={(e) => setManualModel(e.target.value)}
                onPressEnter={handleAddManualModel}
              />
              <Button
                size="small"
                icon={<Icon glyph={Plus} size="sm" />}
                onClick={handleAddManualModel}
              >
                {t`添加`}
              </Button>
            </div>

            <div className="max-h-48 overflow-y-auto rounded-control border border-split bg-canvas">
              {draft.models.length === 0 ? (
                <div className="px-3 py-5 text-center text-xs text-foreground-muted">
                  {t`暂无模型 · 点击上方「拉取模型」或手动输入模型 ID`}
                </div>
              ) : (
                <div className="divide-y divide-split">
                  {draft.models.map((modelId) => {
                    const isPrimary =
                      isEdit &&
                      initialProvider !== null &&
                      isModelRefMatch(primaryModel, initialProvider.id, modelId);
                    const isJudge =
                      isEdit &&
                      initialProvider !== null &&
                      isModelRefMatch(judgeModel, initialProvider.id, modelId);
                    return (
                      <div
                        key={modelId}
                        className="flex items-center justify-between gap-2 px-3 py-2"
                      >
                        <span className="truncate font-mono text-xs text-foreground">
                          {modelId}
                        </span>
                        <div className="flex shrink-0 items-center gap-1">
                          {isEdit && supportsTranslate ? (
                            isPrimary ? (
                              <Tag className="m-0 text-xs">{t`主翻译`}</Tag>
                            ) : (
                              <Button
                                size="small"
                                type="text"
                                onClick={() => void handleQuickAssign('primary', modelId)}
                              >
                                {t`设为主翻译`}
                              </Button>
                            )
                          ) : null}
                          {isEdit ? (
                            isJudge ? (
                              <Tag className="m-0 text-xs">{t`语境`}</Tag>
                            ) : (
                              <Button
                                size="small"
                                type="text"
                                onClick={() => void handleQuickAssign('judge', modelId)}
                              >
                                {t`设为语境`}
                              </Button>
                            )
                          ) : null}
                          <Button
                            size="small"
                            type="text"
                            aria-label={t`移除模型 ${modelId}`}
                            data-remove-model={modelId}
                            onClick={() => handleRemoveModel(modelId)}
                          >
                            ×
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  );
};

// 4. Props 类型定义
export interface ProviderWizardModalProps {
  open: boolean;
  mode: 'create' | 'edit';
  initialStep?: number;
  initialProvider: ModelProviderDto | null;
  existingProviders: readonly ModelProviderDto[];
  primaryModel: ModelRef | null;
  judgeModel: ModelRef | null;
  isTestingConnection: boolean;
  onClose: () => void;
  onCreateProvider: (input: CreateProviderInput) => Promise<AppConfig>;
  onUpdateProvider: (input: UpdateProviderInput) => Promise<AppConfig>;
  onDeleteProvider: (input: DeleteProviderInput) => Promise<AppConfig>;
  onSetProviderApiKey: (input: SetProviderApiKeyInput) => Promise<AppConfig>;
  onUpdateAssignments: (input: UpdateModelAssignmentsInput) => Promise<AppConfig>;
  onFetchModels: (input: FetchProviderModelsInput) => Promise<string[]>;
  onTestConnection: (input: ProviderConnectivityTestInput) => Promise<TestConnectionResult | null>;
  onRecordTestResult: (providerId: string, result: TestConnectionResult) => void;
}

// 5. 导出与 Memo
export const ProviderWizardModal = memo(_ProviderWizardModal);
