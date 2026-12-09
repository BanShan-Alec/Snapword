import { PlusOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { AppConfig, TestConnectionResult } from '@shared/schemas/config';
import type {
  ModelProviderDto,
  UpdateModelAssignmentsInput,
} from '@shared/schemas/model-providers';
import { App, Button, Divider, Select } from 'antd';
import type { ReactElement, ReactNode } from 'react';
import { memo } from 'react';
import { StatusTag } from '@/components/ui/StatusTag';
import { isProviderCredentialReady } from '@/lib/model-capability';
import {
  buildAssignmentGroups,
  buildJudgeOptions,
  classifyTestConnectionResult,
  encodeModelRef,
  FOLLOW_PRIMARY_VALUE,
  parseAssignmentValue,
} from '../../lib/model-options';

// 1. 私有常量
const SELECT_CLASS_NAMES = { popup: { root: 'no-drag' } } as const;
const SELECT_SEARCH_CONFIG = { optionFilterProp: 'label' } as const;

// 2. 可抽离的纯逻辑/子渲染函数
function renderTestStatus(result: TestConnectionResult | undefined) {
  if (!result) return null;
  const classified = classifyTestConnectionResult(result);
  const tone =
    classified.tone === 'success' ? 'success' : classified.tone === 'error' ? 'danger' : 'warning';
  return <StatusTag tone={tone}>{classified.text}</StatusTag>;
}

function renderKeyHint(provider: ModelProviderDto | null) {
  if (!provider) return null;
  if (isProviderCredentialReady(provider)) {
    if (provider.apiKeyStatus.source === 'env') {
      return (
        <span className="text-xs text-foreground-muted">
          {t`环境变量`} · <span className="font-mono">{provider.apiKeyStatus.masked}</span>
        </span>
      );
    }
    if (provider.apiKeyStatus.source === 'saved') {
      return (
        <span className="text-xs text-foreground-muted">
          {t`已加密保存`} · <span className="font-mono">{provider.apiKeyStatus.masked}</span>
        </span>
      );
    }
    return <span className="text-xs text-foreground-muted">{t`本机端点 · 免密钥`}</span>;
  }
  return <span className="text-xs text-warning">{t`未配置密钥`}</span>;
}

interface RoutingRowProps {
  label: string;
  description: string;
  ariaLabel: string;
  value: string | undefined;
  options: Parameters<typeof Select>[0]['options'];
  placeholder: string;
  keyHint: ReactNode;
  testResult?: TestConnectionResult;
  canTest: boolean;
  isTesting: boolean;
  onChange: (value: string) => void;
  onTest?: () => void;
  onAddProvider?: () => void;
}

function RoutingRow(rowProps: RoutingRowProps) {
  const {
    label,
    description,
    ariaLabel,
    value,
    options,
    placeholder,
    keyHint,
    testResult,
    canTest,
    isTesting,
    onChange,
    onTest,
    onAddProvider,
  } = rowProps;

  const renderPopup = (menu: ReactElement) => (
    <>
      {menu}
      {onAddProvider ? (
        <>
          <Divider className="my-1" />
          <div className="px-2 pb-1">
            <Button
              type="text"
              size="small"
              icon={<PlusOutlined />}
              className="w-full justify-start"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onAddProvider}
            >
              {t`添加模型服务商`}
            </Button>
          </div>
        </>
      ) : null}
    </>
  );

  return (
    <div className="no-drag flex flex-col gap-2.5 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm font-semibold text-foreground">{label}</span>
        <span className="text-xs text-foreground-secondary">{description}</span>
        {keyHint || testResult ? (
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {keyHint}
            {renderTestStatus(testResult)}
          </div>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-2 sm:w-80">
        <Select
          aria-label={ariaLabel}
          rootClassName="no-drag"
          classNames={SELECT_CLASS_NAMES}
          showSearch={SELECT_SEARCH_CONFIG}
          value={value}
          options={options}
          placeholder={placeholder}
          onChange={onChange}
          popupRender={onAddProvider ? renderPopup : undefined}
          className="min-w-0 flex-1 text-sm"
        />
        {onTest ? (
          <Button
            size="small"
            icon={<ThunderboltOutlined />}
            disabled={!canTest}
            loading={isTesting}
            onClick={onTest}
          >
            {t`测试`}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

// 3. 组件本体
/**
 * 方案 A 上半区「场景路由表」（Magpie 路由风格 · ADR-0013）：
 * 紧凑双行展示「主翻译模型」与「阶段 2 语境决策模型」，支持搜索与就地单槽测速，
 * 改选即持久化，无保存按钮；缺密钥时顶部给出直达 Step 2 填密钥的入口。
 */
const _ModelAssignmentCard = (props: ModelAssignmentCardProps) => {
  useLingui();
  const { message } = App.useApp();

  // ① 变量声明、解构
  const {
    appConfig,
    testingProviderId,
    testResults,
    onUpdateAssignments,
    onTestProvider,
    onOpenCreateModal,
    onOpenEditProvider,
  } = props;

  // ④ 数据转换 / 派生
  const primaryValue = appConfig?.primaryModel ? encodeModelRef(appConfig.primaryModel) : undefined;
  const judgeValue = appConfig?.judgeModel
    ? encodeModelRef(appConfig.judgeModel)
    : FOLLOW_PRIMARY_VALUE;

  const primaryProvider = appConfig?.primaryModel
    ? (appConfig.providers.find((p) => p.id === appConfig.primaryModel?.providerId) ?? null)
    : null;
  const judgeProvider = appConfig?.judgeModel
    ? (appConfig.providers.find((p) => p.id === appConfig.judgeModel?.providerId) ?? null)
    : null;
  const effectiveJudgeProvider = judgeProvider ?? primaryProvider;
  const primaryMissingKey = primaryProvider !== null && !isProviderCredentialReady(primaryProvider);

  // ⑤ 逻辑处理函数（改选即持久化；失败提示并由受控值自动回滚）
  const handlePrimaryChange = (value: string) => {
    void Promise.resolve(onUpdateAssignments({ primaryModel: parseAssignmentValue(value) })).catch(
      () => {
        message.error(t`主翻译模型指派保存失败，请重试`);
      },
    );
  };

  const handleJudgeChange = (value: string) => {
    void Promise.resolve(onUpdateAssignments({ judgeModel: parseAssignmentValue(value) })).catch(
      () => {
        message.error(t`语境决策模型指派保存失败，请重试`);
      },
    );
  };

  // ⑦ 组件渲染
  if (!appConfig) {
    return <div className="p-4 text-xs text-foreground-secondary">{t`正在读取模型配置...`}</div>;
  }

  return (
    <div className="flex flex-col gap-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-foreground-secondary">
          {t`场景路由（改选即生效）`}
        </span>
        {primaryMissingKey && primaryProvider ? (
          <div className="flex items-center gap-1.5">
            <StatusTag tone="warning">{t`主翻译服务商尚未填写密钥`}</StatusTag>
            {onOpenEditProvider ? (
              <Button
                size="small"
                type="link"
                className="px-1 text-xs"
                onClick={() => onOpenEditProvider(primaryProvider.id, 1)}
              >
                {t`去配置密钥`}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      {appConfig.providers.length === 0 ? (
        <div className="flex items-center justify-between gap-3 rounded-control border border-split bg-background-sunken px-3.5 py-3">
          <span className="text-xs text-foreground-secondary">
            {t`尚未配置任何模型服务商，离线词典不受影响；添加服务商后即可在此指派翻译模型。`}
          </span>
          {onOpenCreateModal ? (
            <Button size="small" icon={<PlusOutlined />} onClick={onOpenCreateModal}>
              {t`添加服务商`}
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="divide-y divide-split overflow-hidden rounded-control border border-split bg-canvas">
          <RoutingRow
            label={t`主翻译模型`}
            description={t`负责句子翻译、纯大模型查词与本地词典未命中自动回退`}
            ariaLabel={t`主翻译模型`}
            value={primaryValue}
            options={buildAssignmentGroups(appConfig.providers, 'translate')}
            placeholder={t`未选择 · 请选择翻译模型`}
            keyHint={renderKeyHint(primaryProvider)}
            testResult={primaryProvider ? testResults?.[primaryProvider.id] : undefined}
            canTest={primaryProvider !== null}
            isTesting={primaryProvider !== null && testingProviderId === primaryProvider.id}
            onChange={handlePrimaryChange}
            onTest={
              onTestProvider && primaryProvider
                ? () => void onTestProvider(primaryProvider)
                : undefined
            }
            onAddProvider={onOpenCreateModal}
          />

          <RoutingRow
            label={t`阶段 2 语境决策模型`}
            description={t`在两阶段单词查词中结合原句与角色挑选最贴切的词典义项`}
            ariaLabel={t`阶段 2 语境决策模型`}
            value={judgeValue}
            options={buildJudgeOptions(appConfig.providers, t`跟随主翻译模型（默认）`)}
            placeholder={t`跟随主翻译模型（默认）`}
            keyHint={judgeProvider ? renderKeyHint(judgeProvider) : null}
            testResult={judgeProvider ? testResults?.[judgeProvider.id] : undefined}
            canTest={effectiveJudgeProvider !== null}
            isTesting={
              effectiveJudgeProvider !== null && testingProviderId === effectiveJudgeProvider.id
            }
            onChange={handleJudgeChange}
            onTest={
              onTestProvider && effectiveJudgeProvider
                ? () => void onTestProvider(effectiveJudgeProvider)
                : undefined
            }
            onAddProvider={onOpenCreateModal}
          />
        </div>
      )}
    </div>
  );
};

// 4. Props 类型定义
export interface ModelAssignmentCardProps {
  appConfig: AppConfig | null;
  testingProviderId?: string | null;
  testResults?: Readonly<Record<string, TestConnectionResult | undefined>>;
  onUpdateAssignments: (input: UpdateModelAssignmentsInput) => Promise<unknown>;
  onTestProvider?: (provider: ModelProviderDto) => Promise<void>;
  onOpenCreateModal?: () => void;
  onOpenEditProvider?: (providerId: string, initialStep?: number) => void;
}

// 5. 导出与 Memo
export const ModelAssignmentCard = memo(_ModelAssignmentCard);
