import {
  CUSTOM_PROVIDER_PRESET,
  MODEL_PROVIDER_PRESETS,
} from '@app/shared/constants/model-presets';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { AppConfig, TestConnectionResult } from '@shared/schemas/config';
import type {
  CreateProviderInput,
  DeleteProviderInput,
  FetchProviderModelsInput,
  ModelProviderDto,
  ProviderConnectivityTestInput,
  SetProviderApiKeyInput,
  UpdateProviderInput,
} from '@shared/schemas/model-providers';
import { App, Button, Checkbox, Empty, Input, Modal, Popconfirm, Select, Tag } from 'antd';
import { memo, useState } from 'react';
import { classifyTestConnectionResult } from '../../lib/model-options';

// 1. 私有常量
const PROTOCOL_OPTIONS = [
  { label: 'OpenAI 兼容', value: 'openai-compatible' as const },
  {
    label: 'TypeSafe System One（仅语境决策）',
    value: 'typesafe-systemone' as const,
  },
];

interface FetchState {
  providerId: string;
  loading: boolean;
  remote: string[];
  selected: string[];
  manual: string;
}

// 草稿态：新增/编辑服务商共用；modelsText 为编辑态手动输入模型 ID 的未提交输入框值
type ProviderDraft = CreateProviderInput & { id?: string; modelsText?: string };

// 2. 可抽离的纯逻辑/子渲染函数
function renderKeyStatusTag(provider: ModelProviderDto) {
  const { source, masked, configured } = provider.apiKeyStatus;
  if (source === 'env') {
    return (
      <Tag color="processing" className="text-xs">
        {t`环境变量`} · {masked}
      </Tag>
    );
  }
  if (source === 'saved' && configured) {
    return (
      <Tag color="success" className="text-xs">
        {t`已加密保存`} · {masked}
      </Tag>
    );
  }
  return <Tag className="text-xs">{t`未配置密钥`}</Tag>;
}

function renderModelCapsules(provider: ModelProviderDto, onRemoveModel: (modelId: string) => void) {
  if (provider.models.length === 0) {
    return (
      <span className="text-xs text-foreground-secondary">{t`暂无模型 · 点击「拉取模型」或手动输入`}</span>
    );
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {provider.models.map((modelId) => (
        <span
          key={modelId}
          className="inline-flex items-center gap-1 rounded-full bg-background-sunken px-2 py-0.5 font-mono text-xs text-foreground"
        >
          {modelId}
          <Button
            type="text"
            size="small"
            aria-label={t`移除模型 ${modelId}`}
            data-remove-model={modelId}
            onClick={() => onRemoveModel(modelId)}
            className="size-4 min-w-4 p-0 text-foreground-secondary"
          >
            ×
          </Button>
        </span>
      ))}
    </div>
  );
}

// 3. 组件本体
/**
 * 下方「模型服务商」管理区（ADR-0011 / 工单 #67）：
 * 预设一键快速添加 / 自定义表单添加与编辑；脱敏密钥状态与一键清除；
 * 拉取模型检索勾选或手动输入模型 ID；删除模型胶囊（被指派引用时主进程级联回退）；
 * 删除服务商；测试连接展示成功毫秒数 / 401-403 / 网络不可达。Ollama 免 Key 直连。
 */
const _ProviderPoolCard = (props: ProviderPoolCardProps) => {
  useLingui();
  const { message } = App.useApp();

  // ① 变量声明、解构
  const {
    appConfig,
    isTestingConnection,
    onCreateProvider,
    onUpdateProvider,
    onDeleteProvider,
    onSetProviderApiKey,
    onFetchModels,
    onTestConnection,
  } = props;

  // ② 组件状态
  const [draft, setDraft] = useState<ProviderDraft | null>(null);
  const [fetchState, setFetchState] = useState<FetchState | null>(null);
  const [testResults, setTestResults] = useState<Record<string, TestConnectionResult | null>>({});

  // ⑤ 逻辑处理函数（IPC 回调均为 Promise：统一捕获错误并提示，避免 unhandled rejection
  // 与「界面已变更、配置未生效」的静默不一致；Promise.resolve 包裹兼容非 Promise 返回）
  const handlePresetCreate = (preset: (typeof MODEL_PROVIDER_PRESETS)[number]) => {
    void Promise.resolve(
      onCreateProvider({
        name: preset.name,
        protocol: preset.protocol,
        baseUrl: preset.baseUrl,
        models: [...preset.models],
      }),
    ).catch(() => message.error(t`添加服务商失败，请重试`));
  };

  const handleCustomPreset = () => {
    setDraft({
      name: '',
      protocol: CUSTOM_PROVIDER_PRESET.protocol,
      baseUrl: '',
      models: [],
    });
  };

  const handleCreateSubmit = () => {
    if (!draft) return;
    const name = draft.name.trim();
    const baseUrl = draft.baseUrl.trim();
    if (!name || !baseUrl) return;
    void Promise.resolve(
      onCreateProvider({
        name,
        protocol: draft.protocol,
        baseUrl,
        models: draft.models,
      }),
    )
      .then(() => setDraft(null))
      .catch(() => message.error(t`添加服务商失败，请重试`));
  };

  const handleEdit = (provider: ModelProviderDto) => {
    setDraft({
      id: provider.id,
      name: provider.name,
      protocol: provider.protocol,
      baseUrl: provider.baseUrl,
      models: [...provider.models],
    });
  };

  const handleSaveEdit = () => {
    if (!draft?.id) return;
    const name = draft.name.trim();
    const baseUrl = draft.baseUrl.trim();
    if (!name || !baseUrl) return;
    void Promise.resolve(
      onUpdateProvider({
        id: draft.id,
        name,
        protocol: draft.protocol,
        baseUrl,
        models: draft.models,
      }),
    )
      .then(() => setDraft(null))
      .catch(() => message.error(t`保存服务商失败，请重试`));
  };

  const handleRemoveModel = (provider: ModelProviderDto, modelId: string) => {
    void Promise.resolve(
      onUpdateProvider({
        id: provider.id,
        name: provider.name,
        protocol: provider.protocol,
        baseUrl: provider.baseUrl,
        models: provider.models.filter((model) => model !== modelId),
      }),
    ).catch(() => message.error(t`移除模型失败，请重试`));
  };

  const handleClearKey = (providerId: string) => {
    void Promise.resolve(onSetProviderApiKey({ providerId, apiKey: null })).catch(() =>
      message.error(t`清除密钥失败，请重试`),
    );
  };

  const handleDeleteProvider = (providerId: string) => {
    void Promise.resolve(onDeleteProvider({ providerId })).catch(() =>
      message.error(t`删除服务商失败，请重试`),
    );
  };

  const handleFetch = async (provider: ModelProviderDto) => {
    // 先置 loading 态：按钮 loading 属性与弹窗打开态均由 fetchState 驱动
    setFetchState({
      providerId: provider.id,
      loading: true,
      remote: [],
      selected: [...provider.models],
      manual: '',
    });
    try {
      const models = await onFetchModels({
        providerId: provider.id,
      } satisfies FetchProviderModelsInput);
      setFetchState((prev) =>
        prev && prev.providerId === provider.id
          ? { ...prev, loading: false, remote: models ?? [] }
          : prev,
      );
    } catch {
      setFetchState(null);
      message.error(t`拉取模型失败，请检查 Base URL 或网络`);
    }
  };

  const handleManualAddToDraft = (modelId: string) => {
    const id = modelId.trim();
    if (!id || !draft) return;
    if (draft.models.includes(id)) return;
    setDraft({ ...draft, models: [...draft.models, id] });
  };

  const handleFetchApply = () => {
    if (!fetchState || !appConfig) return;
    const provider = appConfig.providers.find((p) => p.id === fetchState.providerId);
    if (!provider) {
      setFetchState(null);
      return;
    }
    void Promise.resolve(
      onUpdateProvider({
        id: provider.id,
        name: provider.name,
        protocol: provider.protocol,
        baseUrl: provider.baseUrl,
        models: fetchState.selected,
      }),
    )
      .then(() => setFetchState(null))
      .catch(() => message.error(t`应用模型列表失败，请重试`));
  };

  const handleTest = async (provider: ModelProviderDto) => {
    const result = await onTestConnection({
      providerId: provider.id,
    } satisfies ProviderConnectivityTestInput);
    if (result) {
      setTestResults((prev) => ({ ...prev, [provider.id]: result }));
    }
  };

  // ⑦ 组件渲染
  return (
    <div className="flex flex-col gap-4 text-xs">
      {/* 快速添加：6 个主流预设一键带入 Base URL 与推荐模型；自定义走空白表单 */}
      <div className="no-drag flex flex-col gap-2">
        <span className="text-foreground-secondary font-semibold">{t`快速添加`}</span>
        <div className="flex flex-wrap gap-1.5">
          {MODEL_PROVIDER_PRESETS.map((preset) => (
            <Button
              key={preset.id}
              size="small"
              data-preset-id={preset.id}
              onClick={() => handlePresetCreate(preset)}
            >
              {preset.name}
              {preset.apiKeyRequired ? null : (
                <span className="ml-1 text-foreground-secondary">{t`免密钥`}</span>
              )}
            </Button>
          ))}
          <Button size="small" data-preset-id="custom" onClick={handleCustomPreset}>
            {CUSTOM_PROVIDER_PRESET.name}
          </Button>
        </div>
      </div>

      {/* 自定义（OpenAI 兼容）空白表单 */}
      {draft && !draft.id ? (
        <div className="no-drag flex flex-col gap-2 rounded-control bg-background-sunken p-3">
          <Input
            aria-label={t`服务商名称`}
            placeholder={t`服务商名称（如 MyRelay）`}
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
          <Select
            aria-label={t`协议`}
            rootClassName="no-drag"
            value={draft.protocol}
            options={PROTOCOL_OPTIONS}
            className="w-full"
            onChange={(value) => setDraft({ ...draft, protocol: value })}
          />
          <Input
            aria-label={t`Base URL`}
            placeholder={t`Base URL（如 https://relay.example.com/v1）`}
            value={draft.baseUrl}
            onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
          />
          <div className="flex items-center justify-between">
            <Button onClick={handleCreateSubmit}>{t`添加服务商`}</Button>
            <Button type="link" onClick={() => setDraft(null)}>
              {t`取消`}
            </Button>
          </div>
        </div>
      ) : null}

      {/* 服务商清单 */}
      {appConfig && appConfig.providers.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={t`尚未配置任何模型服务商，离线词典不受影响；添加后即可在顶部完成场景指派`}
        />
      ) : null}

      {appConfig ? (
        <div className="flex flex-col gap-3">
          {appConfig.providers.map((provider) => {
            const isEditing = draft?.id === provider.id;
            const testResult = testResults[provider.id];
            return (
              <div
                key={provider.id}
                className="no-drag flex flex-col gap-2 rounded-control bg-background-sunken p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-sm font-semibold text-foreground">
                      {provider.name}
                      <span className="ml-2 font-mono text-xs text-foreground-secondary">
                        {provider.protocol}
                      </span>
                    </span>
                    <span className="font-mono text-xs text-foreground-secondary break-all">
                      {provider.baseUrl}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {renderKeyStatusTag(provider)}
                    {!isEditing ? (
                      <>
                        <Button size="small" onClick={() => handleEdit(provider)}>
                          {t`编辑`}
                        </Button>
                        <Popconfirm
                          title={t`删除该服务商？其加密 API Key 将一并清理，场景指派自动回退`}
                          overlayClassName="no-drag"
                          onConfirm={() => handleDeleteProvider(provider.id)}
                        >
                          <Button size="small" danger>
                            {t`删除服务商`}
                          </Button>
                        </Popconfirm>
                      </>
                    ) : null}
                  </div>
                </div>

                {isEditing ? (
                  <div className="flex flex-col gap-2">
                    <Input
                      aria-label={t`服务商名称`}
                      value={draft?.name ?? ''}
                      onChange={(e) => draft && setDraft({ ...draft, name: e.target.value })}
                    />
                    <Select
                      aria-label={t`协议`}
                      rootClassName="no-drag"
                      value={draft?.protocol}
                      options={PROTOCOL_OPTIONS}
                      className="w-full"
                      onChange={(value) => draft && setDraft({ ...draft, protocol: value })}
                    />
                    <Input
                      aria-label={t`Base URL`}
                      value={draft?.baseUrl ?? ''}
                      onChange={(e) => draft && setDraft({ ...draft, baseUrl: e.target.value })}
                    />
                    <div className="flex items-center gap-1.5">
                      <Input
                        aria-label={t`手动输入模型 ID`}
                        size="small"
                        className="flex-1"
                        placeholder={t`输入模型 ID 回车添加`}
                        value={draft?.modelsText ?? ''}
                        onChange={(e) =>
                          draft && setDraft({ ...draft, modelsText: e.target.value })
                        }
                        onPressEnter={() => {
                          if (!draft?.modelsText?.trim()) return;
                          handleManualAddToDraft(draft.modelsText);
                        }}
                      />
                    </div>
                    {draft
                      ? renderModelCapsules(
                          // 编辑态胶囊基于 draft.models 渲染：手动新增即时可见、移除即时生效，
                          // 保存前不污染已持久化的 provider 列表
                          { ...provider, models: draft.models },
                          (modelId) =>
                            setDraft((prev) =>
                              prev
                                ? { ...prev, models: prev.models.filter((m) => m !== modelId) }
                                : prev,
                            ),
                        )
                      : null}
                    <div className="flex items-center justify-between">
                      <Button onClick={() => void handleSaveEdit()}>{t`保存`}</Button>
                      <Button type="link" onClick={() => setDraft(null)}>
                        {t`取消`}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {renderModelCapsules(provider, (modelId) =>
                      handleRemoveModel(provider, modelId),
                    )}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        size="small"
                        loading={fetchState?.loading}
                        onClick={() => void handleFetch(provider)}
                      >
                        {t`拉取模型`}
                      </Button>
                      <Popconfirm
                        title={t`清除该服务商已保存的 API Key？`}
                        overlayClassName="no-drag"
                        onConfirm={() => handleClearKey(provider.id)}
                      >
                        <Button size="small">{t`清除密钥`}</Button>
                      </Popconfirm>
                      <Button
                        size="small"
                        loading={isTestingConnection}
                        onClick={() => void handleTest(provider)}
                      >
                        {t`测试连接`}
                      </Button>
                      {testResult ? (
                        <span
                          className={
                            classifyTestConnectionResult(testResult).tone === 'success'
                              ? 'text-xs text-emerald-600'
                              : classifyTestConnectionResult(testResult).tone === 'error'
                                ? 'text-xs text-red-600'
                                : 'text-xs text-amber-600'
                          }
                        >
                          {classifyTestConnectionResult(testResult).text}
                        </span>
                      ) : null}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : null}

      {/* 拉取模型弹窗：检索勾选 + 手动输入回车添加 */}
      <Modal
        open={fetchState !== null}
        title={t`拉取模型`}
        wrapClassName="no-drag"
        onCancel={() => setFetchState(null)}
        footer={[
          <Button key="cancel" onClick={() => setFetchState(null)}>
            {t`取消`}
          </Button>,
          <Button key="apply" type="primary" onClick={() => void handleFetchApply()}>
            {t`应用`}
          </Button>,
        ]}
      >
        {fetchState ? (
          <div className="flex flex-col gap-2">
            {fetchState.remote.length === 0 ? (
              <span className="text-xs text-foreground-secondary">
                {t`上游未返回模型列表（可能不支持 /models 接口），可直接手动输入模型 ID`}
              </span>
            ) : (
              <div className="flex flex-col gap-1 max-h-64 overflow-y-auto">
                {fetchState.remote.map((modelId) => (
                  <Checkbox
                    key={modelId}
                    checked={fetchState.selected.includes(modelId)}
                    onChange={(e) =>
                      setFetchState((prev) =>
                        prev
                          ? {
                              ...prev,
                              selected: e.target.checked
                                ? [...prev.selected, modelId]
                                : prev.selected.filter((m) => m !== modelId),
                            }
                          : prev,
                      )
                    }
                  >
                    <span className="font-mono text-xs">{modelId}</span>
                  </Checkbox>
                ))}
              </div>
            )}
            <Input
              aria-label={t`手动输入模型 ID`}
              placeholder={t`输入模型 ID 回车添加到勾选列表`}
              value={fetchState.manual}
              onChange={(e) =>
                setFetchState((prev) => (prev ? { ...prev, manual: e.target.value } : prev))
              }
              onPressEnter={() => {
                const id = fetchState.manual.trim();
                if (!id) return;
                setFetchState((prev) =>
                  prev
                    ? {
                        ...prev,
                        manual: '',
                        selected: prev.selected.includes(id)
                          ? prev.selected
                          : [...prev.selected, id],
                      }
                    : prev,
                );
              }}
            />
          </div>
        ) : null}
      </Modal>
    </div>
  );
};

// 4. Props 类型定义
export interface ProviderPoolCardProps {
  appConfig: AppConfig | null;
  isTestingConnection: boolean;
  onCreateProvider: (input: CreateProviderInput) => Promise<void>;
  onUpdateProvider: (input: UpdateProviderInput) => Promise<void>;
  onDeleteProvider: (input: DeleteProviderInput) => Promise<void>;
  onSetProviderApiKey: (input: SetProviderApiKeyInput) => Promise<void>;
  onFetchModels: (input: FetchProviderModelsInput) => Promise<string[] | null>;
  onTestConnection: (input: ProviderConnectivityTestInput) => Promise<TestConnectionResult | null>;
}

// 5. 导出与 Memo
export const ProviderPoolCard = memo(_ProviderPoolCard);
