import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { LOCAL_LLM_PROTOCOL, LOCAL_LLM_PROVIDER_ID } from '@shared/constants/model-presets';
import type { AppConfig, TestConnectionResult } from '@shared/schemas/config';
import type { ModelProviderDto } from '@shared/schemas/model-providers';
import { Button } from 'antd';
import { Plus, Settings, Zap } from 'lucide-react';
import { memo } from 'react';
import { EllipsisText } from '@/components/ui/EllipsisText';
import { EmptyState } from '@/components/ui/EmptyState';
import { HairlineRow } from '@/components/ui/HairlineRow';
import { Icon } from '@/components/ui/Icon';
import { PaperCard } from '@/components/ui/PaperCard';
import { StatusTag } from '@/components/ui/StatusTag';
import { isLocalEndpointUrl } from '@/lib/model-capability';
import {
  classifyTestConnectionResult,
  getProviderMonogram,
  type ProviderServiceRole,
  resolveProviderServiceBadges,
} from '../../lib/model-options';

// 1. 私有常量
/** 服务商行内动作统一无边框文字态（三级动作，hover 才显底色） */
const TEXT_ACTION_CLASS = 'px-1.5';

// 2. 可抽离的纯逻辑/子渲染函数
function resolveRoleLabel(role: ProviderServiceRole): string {
  switch (role) {
    case 'primaryAndJudge':
      return t`主翻译 + 语境`;
    case 'primary':
      return t`主翻译`;
    case 'judge':
      return t`语境`;
    default:
      return t`未指派`;
  }
}

function isBuiltinLocalProvider(provider: ModelProviderDto): boolean {
  return provider.id === LOCAL_LLM_PROVIDER_ID || provider.protocol === LOCAL_LLM_PROTOCOL;
}

function renderKeyStatusTag(provider: ModelProviderDto) {
  if (isBuiltinLocalProvider(provider)) {
    return <StatusTag tone="success">{t`内置端侧 · 免密钥`}</StatusTag>;
  }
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
 * 「模型服务商」纸面卡（ADR-0013 服务商池）：
 * 卡头承载全组唯一实心动作「添加服务商」，卡内为发丝线单行清单——
 * 微标 + 名称 + 服役标签（主翻译 / 语境 / 仅语境协议，最多两枚）+ 端点与模型数，
 * 右侧密钥状态与无边框文字动作（测试连接 / 配置）；空态为安静文字 + 次级按钮。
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
    <PaperCard
      title={t`模型服务商`}
      className="no-drag"
      subtitle={
        providers.length > 0
          ? t`${providers.length} 个已接入 · 密钥经系统加密，只在本机保存`
          : t`密钥经系统加密，只在本机保存`
      }
      extra={
        <Button type="primary" icon={<Icon glyph={Plus} size="sm" />} onClick={onOpenCreateModal}>
          {t`添加服务商`}
        </Button>
      }
      flush
    >
      {providers.length === 0 ? (
        <EmptyState
          className="px-4"
          title={t`尚未配置任何模型服务商`}
          description={t`离线词典不受影响；添加服务商后即可用于翻译`}
          action={
            <Button icon={<Icon glyph={Plus} size="sm" />} onClick={onOpenCreateModal}>
              {t`添加第一个服务商`}
            </Button>
          }
        />
      ) : (
        providers.map((provider, index) => {
          const { role, protocolOnly } = resolveProviderServiceBadges(provider, {
            primaryProviderId,
            judgeProviderId,
          });
          const testResult = testResults[provider.id];
          const isTesting = testingProviderId === provider.id;
          const modelCount = provider.models.length;
          const isBuiltinLocal = isBuiltinLocalProvider(provider);

          return (
            <HairlineRow
              key={provider.id}
              first={index === 0}
              className="flex-wrap hover:bg-background-sunken sm:flex-nowrap"
            >
              <div
                data-provider-id={provider.id}
                className="flex min-w-0 flex-1 items-center gap-3"
              >
                <div
                  aria-hidden="true"
                  className="flex size-7 shrink-0 items-center justify-center rounded-chip border border-border-accent bg-background-sunken font-mono text-xs font-semibold text-foreground-strong"
                >
                  {getProviderMonogram(provider.name)}
                </div>

                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-semibold text-foreground">{provider.name}</span>
                    {isBuiltinLocal ? <StatusTag tone="neutral">{t`系统内置`}</StatusTag> : null}
                    <StatusTag tone={role === 'unassigned' ? 'neutral' : 'info'}>
                      {resolveRoleLabel(role)}
                    </StatusTag>
                    {protocolOnly ? <StatusTag tone="neutral">{t`仅语境协议`}</StatusTag> : null}
                  </div>
                  <div className="flex items-center gap-2 text-13 text-foreground-muted">
                    <EllipsisText className="font-mono text-xs text-foreground-muted">
                      {isBuiltinLocal ? t`本机端侧推理 · 离线可用` : provider.baseUrl}
                    </EllipsisText>
                    <span aria-hidden="true">·</span>
                    <span className="shrink-0 font-mono text-xs tabular-nums">
                      {t`${modelCount} 个模型`}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
                {renderKeyStatusTag(provider)}
                {renderTestTag(testResult)}
                <Button
                  type="text"
                  size="small"
                  icon={<Icon glyph={Zap} size="sm" />}
                  loading={isTesting}
                  className={TEXT_ACTION_CLASS}
                  data-test-provider={provider.id}
                  onClick={() => void onTestProvider(provider)}
                >
                  {t`测试连接`}
                </Button>
                {!isBuiltinLocal ? (
                  <Button
                    type="text"
                    size="small"
                    icon={<Icon glyph={Settings} size="sm" />}
                    className={TEXT_ACTION_CLASS}
                    data-edit-provider={provider.id}
                    onClick={() => onOpenEditProvider(provider.id, 0)}
                  >
                    {t`配置`}
                  </Button>
                ) : null}
              </div>
            </HairlineRow>
          );
        })
      )}
    </PaperCard>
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
