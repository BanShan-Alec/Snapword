import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { LocalModelTier } from '@shared/constants/local-models';
import { LOCAL_LLM_PROVIDER_ID } from '@shared/constants/model-presets';
import type { AppConfig } from '@shared/schemas/config';
import type { LocalModelProgressEvent } from '@shared/schemas/local-model';
import type { UpdateModelAssignmentsInput } from '@shared/schemas/model-providers';
import type {
  LocalLlmRuntimeState,
  LocalLlmRuntimeStatus,
  LocalModelCatalogSnapshot,
} from '@shared/types/local-model';
import { App, Button, Popconfirm, Progress, Skeleton } from 'antd';
import { Check, Cpu, Download, Power, Sparkles, Trash2, X } from 'lucide-react';
import { memo, useState } from 'react';
import { EmptyState } from '@/components/ui/EmptyState';
import { HairlineRow } from '@/components/ui/HairlineRow';
import { Icon } from '@/components/ui/Icon';
import { PaperCard } from '@/components/ui/PaperCard';
import { StatusTag } from '@/components/ui/StatusTag';
import {
  canReleaseLocalRuntime,
  formatDownloadSpeed,
  formatModelBytes,
  formatRuntimeBackendTag,
  isLocalModelAssignedAsDefault,
  isLocalModelPrimary,
  resolveModelRowView,
  resolveRuntimeStateMeta,
} from '../../lib/local-model-format';
import {
  SETTINGS_POPUP_CLASS_NAMES,
  SETTINGS_ROW_DESC_CLASS,
  SETTINGS_ROW_LABEL_CLASS,
  SETTINGS_ROW_TITLE_CLASS,
} from '../../lib/surface-style';

// 1. 私有常量
const TEXT_ACTION_CLASS = 'px-1.5';

// 2. 可抽离的纯逻辑/子渲染函数
function resolveTierLabel(tier: LocalModelTier): string {
  return tier === 'lightweight' ? t`极速轻量` : t`均衡高质`;
}

function resolveHardwareHint(tier: LocalModelTier, fallback: string): string {
  if (tier === 'lightweight') {
    return t`8GB+ 内存，轻薄本 / 纯 CPU 流畅运行`;
  }
  if (tier === 'balanced') {
    return t`16GB+ 内存，核显 / 独显推荐`;
  }
  return fallback;
}

function resolveSourceLabel(source?: 'primary' | 'fallback'): string {
  if (source === 'fallback') return t`备用源`;
  return t`主源`;
}

function resolveRuntimeStateLabel(state: LocalLlmRuntimeState): string {
  switch (state) {
    case 'ready':
      return t`运行中`;
    case 'starting':
      return t`唤醒中`;
    case 'switching':
      return t`切换中`;
    case 'stopped':
      return t`已休眠`;
    case 'error':
      return t`异常`;
    default:
      return t`未下载`;
  }
}

// 3. 组件本体
/**
 * 「Snapword 端侧引擎」内置模型管理纸面卡：
 * 置顶于模型服务商区域，展示两档精选 Qwen3.5 端侧模型（体积、硬件建议、安装态）与磁盘占用，
 * 支持一键下载、实时进度条（百分比 / 速率 / 源标签）与取消、删除以及下载完成后一键设为默认主翻译模型。
 */
const _LocalEngineCard = (props: LocalEngineCardProps) => {
  // ① 变量声明、解构
  useLingui();
  const { message } = App.useApp();
  const {
    appConfig,
    snapshot,
    error,
    progressById,
    errorById,
    deletingModelId,
    cancellingModelId,
    runtimeStatus = null,
    isReleasingRuntime = false,
    onReleaseRuntime,
    onDownload,
    onCancel,
    onDelete,
    onUpdateAssignments,
  } = props;

  // ② 组件状态
  const [assigningModelId, setAssigningModelId] = useState<string | null>(null);

  // ④ 数据转换 / 派生
  const showSkeleton = snapshot === null && !error;
  const models = snapshot?.models ?? [];
  const totalInstalledBytes = snapshot?.totalInstalledBytes ?? 0;
  const installedCount = models.filter((item) => item.status === 'installed').length;
  const diskUsageText =
    installedCount > 0 ? t`已占用 ${formatModelBytes(totalInstalledBytes)}` : t`尚未下载模型`;
  const runtimeMeta = resolveRuntimeStateMeta(runtimeStatus, installedCount);
  const backendTag = formatRuntimeBackendTag(runtimeStatus?.backend);
  const canRelease = canReleaseLocalRuntime(runtimeStatus);
  const activeModelDisplayName = runtimeStatus?.activeModelId
    ? (models.find((item) => item.id === runtimeStatus.activeModelId)?.displayName ??
      runtimeStatus.activeModelId)
    : null;

  // ⑤ 逻辑处理函数
  const handleSetDefaultPrimary = async (modelId: string, displayName: string) => {
    setAssigningModelId(modelId);
    try {
      await onUpdateAssignments({
        primaryModel: { providerId: LOCAL_LLM_PROVIDER_ID, modelId },
        judgeModel: null,
      });
      message.success(t`已将 ${displayName} 设为默认主翻译模型（语境决策同步跟随）`);
    } catch {
      message.error(t`设为默认主翻译模型失败，请重试`);
    } finally {
      setAssigningModelId((prev) => (prev === modelId ? null : prev));
    }
  };

  // ⑦ 组件渲染
  return (
    <PaperCard
      title={t`Snapword 端侧引擎`}
      className="no-drag"
      subtitle={t`内置本机离线英译中与语境决策 · 免配置 API Key，按需下载模型权重`}
      extra={
        <StatusTag tone={installedCount > 0 ? 'success' : 'neutral'}>{diskUsageText}</StatusTag>
      }
      flush
    >
      {showSkeleton ? (
        <div className="px-4 py-3">
          <Skeleton paragraph={{ rows: 3 }} />
        </div>
      ) : !snapshot ? (
        <div className="px-4 py-6">
          <EmptyState
            title={t`读取端侧模型目录失败`}
            description={error?.message || t`请稍后重试`}
          />
        </div>
      ) : (
        <>
          <HairlineRow first className="flex-col items-stretch gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                data-testid="local-engine-runtime-state"
                className="flex flex-wrap items-center gap-1.5"
              >
                <span className="text-xs font-medium text-foreground-secondary">{t`运行状态`}</span>
                <StatusTag tone={runtimeMeta.tone} dot={runtimeMeta.dot}>
                  {resolveRuntimeStateLabel(runtimeMeta.state)}
                </StatusTag>
                {backendTag ? <StatusTag tone="info">{backendTag}</StatusTag> : null}
                {runtimeStatus?.degradedToCpu ? (
                  <StatusTag tone="warning">{t`GPU 已自动降级为 CPU`}</StatusTag>
                ) : null}
                {activeModelDisplayName &&
                (runtimeMeta.state === 'ready' || runtimeMeta.state === 'switching') ? (
                  <span className="text-xs text-foreground-muted">
                    · {t`当前驻留 ${activeModelDisplayName}`}
                  </span>
                ) : null}
              </div>

              <Button
                size="small"
                icon={<Icon glyph={Power} size="sm" />}
                disabled={!canRelease}
                loading={isReleasingRuntime}
                data-testid="release-local-runtime-btn"
                onClick={() => void onReleaseRuntime?.()}
              >
                {runtimeMeta.state === 'error' ? t`重置引擎` : t`立即释放内存`}
              </Button>
            </div>

            {runtimeMeta.state === 'error' && runtimeStatus?.errorMessage ? (
              <div
                role="alert"
                className="rounded-control border border-danger-border bg-danger-soft px-3 py-2 text-xs text-danger-text"
              >
                {runtimeStatus.errorMessage}
              </div>
            ) : null}
          </HairlineRow>

          {models.map((item) => {
            const liveEvent = progressById[item.id];
            const rowView = resolveModelRowView(item, liveEvent);
            const errorText = errorById[item.id];
            const isDefault = isLocalModelAssignedAsDefault(appConfig, item.id);
            const isPrimary = isLocalModelPrimary(appConfig, item.id);
            const displaySize = formatModelBytes(item.installedSizeBytes ?? item.sizeBytes);
            const progress = rowView.progress;
            const percentText = progress
              ? `${progress.percent.toFixed(1).replace(/\.0$/, '')}%`
              : '';

            return (
              <HairlineRow key={item.id} className="flex-col items-stretch gap-2.5">
                <div
                  data-local-model-id={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 sm:flex-nowrap"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <div
                      aria-hidden="true"
                      className="flex size-7 shrink-0 items-center justify-center rounded-chip border border-border-accent bg-background-sunken text-foreground-secondary"
                    >
                      <Icon glyph={Cpu} size="sm" />
                    </div>

                    <div className={SETTINGS_ROW_LABEL_CLASS}>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={SETTINGS_ROW_TITLE_CLASS}>{item.displayName}</span>
                        <StatusTag tone="neutral">{resolveTierLabel(item.tier)}</StatusTag>
                        <span className="font-mono text-xs text-foreground-muted">
                          {item.quantization}
                        </span>
                        {rowView.status === 'installed' ? (
                          <StatusTag tone="success">{t`已安装`}</StatusTag>
                        ) : rowView.status === 'downloading' ? (
                          <StatusTag tone="info">{t`下载中`}</StatusTag>
                        ) : rowView.status === 'verifying' ? (
                          <StatusTag tone="warning">{t`校验中`}</StatusTag>
                        ) : (
                          <StatusTag tone="neutral">{t`未下载`}</StatusTag>
                        )}
                        {isPrimary ? <StatusTag tone="info">{t`当前主翻译`}</StatusTag> : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs tabular-nums text-foreground-secondary">
                          {displaySize}
                        </span>
                        <span aria-hidden="true" className="text-foreground-muted">
                          ·
                        </span>
                        <span className={SETTINGS_ROW_DESC_CLASS}>
                          {resolveHardwareHint(item.tier, item.recommendedHardware)}
                        </span>
                        {rowView.status === 'not_installed' && item.partialBytes > 0 ? (
                          <span className="text-xs text-foreground-muted">
                            · {t`已缓存 ${formatModelBytes(item.partialBytes)}，可断点续传`}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
                    {rowView.status === 'not_installed' ? (
                      <Button
                        size="small"
                        icon={<Icon glyph={Download} size="sm" />}
                        data-download-local-model={item.id}
                        onClick={() => void onDownload(item.id)}
                      >
                        {item.partialBytes > 0 ? t`继续下载` : t`一键下载`}
                      </Button>
                    ) : null}

                    {rowView.status === 'downloading' ? (
                      <Button
                        size="small"
                        icon={<Icon glyph={X} size="sm" />}
                        loading={cancellingModelId === item.id}
                        data-cancel-local-model={item.id}
                        onClick={() => void onCancel(item.id)}
                      >
                        {t`取消下载`}
                      </Button>
                    ) : null}

                    {rowView.status === 'verifying' ? (
                      <Button size="small" loading disabled>
                        {t`校验中…`}
                      </Button>
                    ) : null}

                    {rowView.status === 'installed' ? (
                      <>
                        {isDefault ? (
                          <span className="inline-flex items-center gap-1 px-1.5 text-xs text-foreground-muted">
                            <Icon glyph={Check} size="sm" />
                            {t`默认主翻译`}
                          </span>
                        ) : (
                          <Button
                            size="small"
                            icon={<Icon glyph={Sparkles} size="sm" />}
                            loading={assigningModelId === item.id}
                            data-set-default-local-model={item.id}
                            onClick={() => void handleSetDefaultPrimary(item.id, item.displayName)}
                          >
                            {t`设为默认主翻译模型`}
                          </Button>
                        )}

                        <Popconfirm
                          title={t`删除本地模型 ${item.displayName}？删除后将释放磁盘空间，若当前正在使用会自动回退配置`}
                          classNames={SETTINGS_POPUP_CLASS_NAMES}
                          onConfirm={() => void onDelete(item.id)}
                        >
                          <Button
                            type="text"
                            size="small"
                            danger
                            icon={<Icon glyph={Trash2} size="sm" />}
                            loading={deletingModelId === item.id}
                            className={TEXT_ACTION_CLASS}
                            data-delete-local-model={item.id}
                          >
                            {t`删除`}
                          </Button>
                        </Popconfirm>
                      </>
                    ) : null}
                  </div>
                </div>

                {rowView.status === 'downloading' && progress ? (
                  <div className="flex flex-col gap-1.5 rounded-control border border-split bg-background-sunken px-3 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-foreground-secondary">
                        {resolveSourceLabel(progress.source)} ·{' '}
                        <span className="font-mono tabular-nums">
                          {`${formatModelBytes(progress.transferredBytes)} / ${formatModelBytes(progress.totalBytes)}`}
                        </span>
                      </span>
                      <span className="font-mono tabular-nums text-foreground-secondary">
                        {`${percentText} · ${formatDownloadSpeed(progress.bytesPerSecond)}`}
                      </span>
                    </div>
                    <Progress
                      percent={progress.percent}
                      status="normal"
                      showInfo={false}
                      size="small"
                      strokeLinecap="round"
                    />
                  </div>
                ) : null}

                {rowView.status === 'verifying' ? (
                  <div className="flex items-center justify-between rounded-control border border-split bg-background-sunken px-3 py-2 text-xs text-foreground-secondary">
                    <span>{t`下载完成，正在校验 SHA-256 完整性…`}</span>
                    <span className="font-mono tabular-nums">100%</span>
                  </div>
                ) : null}

                {errorText ? (
                  <div
                    role="alert"
                    className="rounded-control border border-danger-border bg-danger-soft px-3 py-2 text-xs text-danger-text"
                  >
                    {errorText}
                  </div>
                ) : null}
              </HairlineRow>
            );
          })}
        </>
      )}
    </PaperCard>
  );
};

// 4. Props 类型定义
export interface LocalEngineCardProps {
  appConfig: AppConfig | null;
  snapshot: LocalModelCatalogSnapshot | null;
  error?: Error | undefined;
  progressById: Readonly<Record<string, LocalModelProgressEvent | undefined>>;
  errorById: Readonly<Record<string, string | undefined>>;
  deletingModelId: string | null;
  cancellingModelId: string | null;
  runtimeStatus?: LocalLlmRuntimeStatus | null;
  isReleasingRuntime?: boolean;
  onReleaseRuntime?: () => Promise<void>;
  onDownload: (modelId: string) => Promise<void>;
  onCancel: (modelId: string) => Promise<void>;
  onDelete: (modelId: string) => Promise<void>;
  onUpdateAssignments: (input: UpdateModelAssignmentsInput) => Promise<unknown>;
}

// 5. 导出与 Memo
export const LocalEngineCard = memo(_LocalEngineCard);
