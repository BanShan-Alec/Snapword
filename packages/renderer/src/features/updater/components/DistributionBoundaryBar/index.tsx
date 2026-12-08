import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { AutoLaunchStatus } from '@shared/types/system';
import { Tag } from 'antd';
import { memo } from 'react';
import { StatusTag } from '@/components/ui/StatusTag';

// 私有常量

// 可抽离的逻辑处理函数/组件

function resolveBoundaryNotice(autoLaunchStatus: AutoLaunchStatus | null): {
  badgeTone?: 'warning' | 'info';
  badgeLabel: string;
  description: string;
} {
  if (autoLaunchStatus?.unsupportedReason === 'unpacked-copy') {
    return {
      badgeTone: 'warning',
      badgeLabel: t`免安装 / 便携版`,
      description: t`当前为免安装副本：不支持开机自启与应用内自动更新；如需升级，请手动下载新版替换。`,
    };
  }

  if (autoLaunchStatus?.unsupportedReason === 'source-run') {
    return {
      badgeLabel: t`开发预览`,
      description: t`安装版支持开机自启与应用内更新；便携版不支持自启与自动更新，需手动下载新版。`,
    };
  }

  if (autoLaunchStatus?.unsupportedReason === 'platform') {
    return {
      badgeLabel: t`版本说明`,
      description: t`当前平台不支持自启；Windows 安装版支持开机自启与应用内更新，便携版需手动更新。`,
    };
  }

  return {
    badgeTone: autoLaunchStatus?.isSupported ? 'info' : undefined,
    badgeLabel: autoLaunchStatus?.isSupported ? t`安装版` : t`版本边界`,
    description: t`安装版支持开机自启与应用内更新；便携版不支持自启与自动更新，需手动下载新版。`,
  };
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
  return (
    <section
      aria-label={t`安装版与便携版能力说明`}
      className="flex shrink-0 items-center gap-2.5 border-t border-split bg-shell px-6 py-2 text-xs text-foreground-secondary"
    >
      <div className="shrink-0">
        {notice.badgeTone ? (
          <StatusTag tone={notice.badgeTone}>{notice.badgeLabel}</StatusTag>
        ) : (
          <Tag className="m-0 border-border-accent bg-background-sunken text-xs font-medium text-foreground-secondary">
            {notice.badgeLabel}
          </Tag>
        )}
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
