import type { UpdaterProgress } from '@app/shared/types/updater';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Progress } from 'antd';
import { memo } from 'react';

// 私有常量

// 可抽离的逻辑处理函数/组件

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatSpeed(bytesPerSecond: number): string {
  if (bytesPerSecond <= 0) return '0 KB/s';
  if (bytesPerSecond < 1024 * 1024) {
    return `${(bytesPerSecond / 1024).toFixed(1)} KB/s`;
  }
  if (bytesPerSecond < 1024 * 1024 * 1024) {
    return `${(bytesPerSecond / (1024 * 1024)).toFixed(2)} MB/s`;
  }
  return `${(bytesPerSecond / (1024 * 1024 * 1024)).toFixed(2)} GB/s`;
}

/**
 * 下载进度：裸排进度条（DESIGN.md §4.4「下载中」态）。
 *
 * 不套卡片——原型里进度条与读数直接用留白分组；百分比只保留舞台动作行的一处等宽读数，
 * 这里不再重复第二遍（#85「移除重复百分比读数」）。
 */
const _ProgressCard = (props: ProgressCardProps) => {
  useLingui();

  // ① 变量声明、解构
  const { progress } = props;

  // ② 组件状态

  // ③ 网络IO / 异步操作

  // ④ 数据转换 / 派生
  const percent = progress?.percent ? Math.min(100, Math.max(0, progress.percent)) : 0;
  const speedText = progress ? formatSpeed(progress.bytesPerSecond) : '0 KB/s';
  const transferredText = progress ? formatBytes(progress.transferred) : '0 MB';
  const totalText = progress ? formatBytes(progress.total) : '0 MB';

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <div className="flex shrink-0 flex-col gap-2">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-foreground">{t`下载进度`}</span>
        <span className="font-mono tabular-nums text-foreground-secondary">
          {`${transferredText} / ${totalText}`}
        </span>
      </div>

      <Progress percent={percent} status="normal" showInfo={false} strokeLinecap="round" />

      <div className="text-xs text-foreground-secondary">
        {t`传输速率`}:{' '}
        <span className="font-mono tabular-nums text-foreground-secondary">{speedText}</span>
      </div>
    </div>
  );
};

// 4. Props 类型定义
export interface ProgressCardProps {
  progress?: UpdaterProgress | null;
}

// 5. 导出与 Memo
export const ProgressCard = memo(_ProgressCard);
