import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { AutoLaunchStatus } from '@shared/types/system';
import { memo } from 'react';
import { StatusTag } from '@/components/ui/StatusTag';

// 私有常量

// 可抽离的逻辑处理函数/组件

interface BoundaryNotice {
  badgeTone: 'warning' | 'info' | 'neutral';
  badgeLabel: string;
  description: string;
}

/**
 * 能力边界文案映射：只按 unsupportedReason 命中。
 *
 * 安装版（isSupported 且无 unsupportedReason）返回 null —— 「支持自动更新」是默认预期，
 * 在 700×460 里再占一行常驻说明只是噪音（#85：移除常驻底部能力边界条）。
 */
function resolveBoundaryNotice(autoLaunchStatus: AutoLaunchStatus | null): BoundaryNotice | null {
  if (!autoLaunchStatus) {
    return null;
  }

  if (autoLaunchStatus.unsupportedReason === 'unpacked-copy') {
    return {
      badgeTone: 'warning',
      badgeLabel: t`免安装 / 便携版`,
      description: t`当前为免安装副本：不支持开机自启与应用内自动更新；如需升级，请手动下载新版替换。`,
    };
  }

  if (autoLaunchStatus.unsupportedReason === 'source-run') {
    return {
      badgeTone: 'neutral',
      badgeLabel: t`开发预览`,
      description: t`安装版支持开机自启与应用内更新；便携版不支持自启与自动更新，需手动下载新版。`,
    };
  }

  if (autoLaunchStatus.unsupportedReason === 'platform') {
    return {
      badgeTone: 'neutral',
      badgeLabel: t`版本说明`,
      description: t`当前平台不支持自启；Windows 安装版支持开机自启与应用内更新，便携版需手动更新。`,
    };
  }

  return null;
}

const _DistributionBoundaryBar = (props: DistributionBoundaryBarProps) => {
  useLingui();

  // ① 变量声明、解构
  const { autoLaunchStatus } = props;

  // ② 组件状态

  // ③ 网络IO / 异步操作

  // ④ 数据转换 / 派生
  const notice = resolveBoundaryNotice(autoLaunchStatus);

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  if (!notice) {
    return null;
  }

  return (
    <section
      aria-label={t`安装版与便携版能力说明`}
      className="flex shrink-0 items-start gap-2.5 border-t border-split bg-canvas px-8 py-2.5 text-xs text-foreground-secondary"
    >
      <div className="shrink-0">
        <StatusTag tone={notice.badgeTone}>{notice.badgeLabel}</StatusTag>
      </div>
      <p className="m-0 min-w-0 flex-1 leading-snug text-foreground-secondary">
        {notice.description}
      </p>
    </section>
  );
};

// 4. Props 类型定义
export interface DistributionBoundaryBarProps {
  /** 来自主进程的运行形态与开机自启能力状态 */
  autoLaunchStatus: AutoLaunchStatus | null;
}

// 5. 导出与 Memo
export const DistributionBoundaryBar = memo(_DistributionBoundaryBar);
