import { PlusOutlined, SettingOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { AppConfig, TestConnectionResult } from '@shared/schemas/config';
import type { ModelProviderDto } from '@shared/schemas/model-providers';
import { Button, Empty, Tag } from 'antd';
import { memo } from 'react';
import { EllipsisText } from '@/components/ui/EllipsisText';
import { StatusTag } from '@/components/ui/StatusTag';
import { isLocalEndpointUrl } from '@/lib/model-capability';
import { classifyTestConnectionResult, getProviderMonogram } from '../../lib/model-options';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数
function renderKeyStatusTag(provider: ModelProviderDto) {
  const { source, masked, configured } = provider.apiKeyStatus;
  if (isLocalEndpointUrl(provider.baseUrl) && !configured) {
    return <StatusTag tone="success">{t`免密钥 · 本机`}</StatusTag>;
  }
  if (source === 'env') {
    return (
      <StatusTag tone="info">
        {t`环境变量`} · <span className="font-mono">{masked}</span>
      </StatusTag>
    );
  }
  if (source === 'saved' && configured) {
    return (
      <StatusTag tone="success">
        {t`已加密保存`} · <span className="font-mono">{masked}</span>
      </StatusTag>
    );
  }
  return <StatusTag tone="warning">{t`未配置密钥`}</StatusTag>;
}

function renderTestTag(result: TestConnectionResult | undefined) {
  if (!result) return null;
  const classified = classifyTestConnectionResult(result);
  const tone =
    classified.tone === 'success' ? 'success' : classified.tone === 'error' ? 'danger' : 'warning';
  return <StatusTag tone={tone}>{classified.text}</StatusTag>;
}

// 3. 组件本体
/**
 * 方案 A 下半区「已接入服务商」极简单行清单：
 * 收敛繁杂卡片与预设按钮，发丝线单行展示服务商微标、服役标记、密钥状态与模型数；
 * 添加与编辑统一通过分步配置 Modal 完成，保持设置页安静克制。
 */
const _ProviderPoolCard = (props: ProviderPoolCardProps) => {
  useLingui();

  // ① 变量声明、解构
  const {
    appConfig,
    testingProviderId,
    testResults,
    onOpenCreateModal,
    onOpenEditProvider,
    onTestProvider,
  } = props;

  // ④ 数据转换 / 派生
  const providers = appConfig?.providers ?? [];
  const primaryProviderId = appConfig?.primaryModel?.providerId ?? null;
  const judgeProviderId = appConfig?.judgeModel?.providerId ?? null;

  // ⑦ 组件渲染
  return (
    <div className="no-drag flex flex-col gap-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-foreground-secondary">
          {t`已接入服务商（${providers.length}）`}
        </span>
        {providers.length > 0 ? (
          <span className="text-xs text-foreground-muted">
            {t`点击「配置」可在分步弹窗中管理密钥与模型列表`}
          </span>
        ) : null}
      </div>

      {providers.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-control border border-dashed border-border bg-shell px-4 py-6">
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t`尚未配置任何模型服务商，离线词典不受影响`}
          />
          <Button size="small" icon={<PlusOutlined />} onClick={onOpenCreateModal}>
            {t`添加第一个服务商`}
          </Button>
        </div>
      ) : (
        <div className="divide-y divide-split overflow-hidden rounded-control border border-split bg-canvas">
          {providers.map((provider) => {
            const isPrimary = primaryProviderId === provider.id;
            const isJudge = judgeProviderId === provider.id;
            const isSystemOne = provider.protocol === 'typesafe-systemone';
            const testResult = testResults[provider.id];
            const isTesting = testingProviderId === provider.id;
            const modelCount = provider.models.length;

            return (
              <div
                key={provider.id}
                data-provider-id={provider.id}
                className="flex flex-col gap-2.5 px-4 py-3 transition-colors hover:bg-background-sunken sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div
                    aria-hidden="true"
                    className="flex size-7 shrink-0 items-center justify-center rounded-chip border border-border-accent bg-background-sunken font-mono text-xs font-semibold text-foreground-strong"
                  >
                    {getProviderMonogram(provider.name)}
                  </div>

                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex flex-wrap items-baseline gap-1.5">
                      <span className="text-sm font-semibold text-foreground">{provider.name}</span>
                      {isPrimary ? <StatusTag tone="info">{t`主翻译`}</StatusTag> : null}
                      {isJudge ? <Tag className="m-0 text-xs">{t`语境`}</Tag> : null}
                      {isSystemOne ? <Tag className="m-0 text-xs">{t`仅语境协议`}</Tag> : null}
                    </div>
                    <div className="flex items-center gap-2 text-xs text-foreground-muted">
                      <EllipsisText className="font-mono text-xs text-foreground-muted">
                        {provider.baseUrl}
                      </EllipsisText>
                      <span aria-hidden="true">·</span>
                      <span className="shrink-0 font-mono tabular-nums">
                        {t`${modelCount} 个模型`}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
                  {renderKeyStatusTag(provider)}
                  {renderTestTag(testResult)}
                  <Button
                    size="small"
                    icon={<ThunderboltOutlined />}
                    loading={isTesting}
                    data-test-provider={provider.id}
                    onClick={() => void onTestProvider(provider)}
                  >
                    {t`测试连接`}
                  </Button>
                  <Button
                    size="small"
                    icon={<SettingOutlined />}
                    data-edit-provider={provider.id}
                    onClick={() => onOpenEditProvider(provider.id, 0)}
                  >
                    {t`配置`}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

// 4. Props 类型定义
export interface ProviderPoolCardProps {
  appConfig: AppConfig | null;
  testingProviderId: string | null;
  testResults: Readonly<Record<string, TestConnectionResult | undefined>>;
  onOpenCreateModal: () => void;
  onOpenEditProvider: (providerId: string, initialStep?: number) => void;
  onTestProvider: (provider: ModelProviderDto) => Promise<void>;
}

// 5. 导出与 Memo
export const ProviderPoolCard = memo(_ProviderPoolCard);
