import { useLingui } from '@lingui/react';
import { memo, type ReactNode } from 'react';
import type { SettingsSectionId } from '@/lib/settings-sections';
import {
  settingsGroupDescription,
  settingsGroupTestIds,
  settingsGroupTitle,
} from '../../lib/settings-groups';

// 私有常量

// 可抽离的纯逻辑/子渲染函数

/**
 * 设置单页容器：页头（分组标题 18px + 一句话描述 + 发丝线）＋ 分组正文。
 *
 * 同一时刻只挂载一个 `SettingsGroupPage`（7 选 1 单页），页头承担原来每张分组卡
 * 各自重复的标题/描述职责；`data-settings-section` / `aria-labelledby` 与
 * `settings-group-heading-<id>` 一起构成 e2e 与无障碍定位契约。
 */
const _SettingsGroupPage = (props: SettingsGroupPageProps) => {
  // ① 变量声明、解构
  useLingui();
  const { groupId, children } = props;

  // 数据转换 / 派生
  const testIds = settingsGroupTestIds(groupId);

  // 组件渲染
  return (
    <section
      id={`settings-section-${groupId}`}
      data-settings-section={groupId}
      data-testid={testIds.page}
      aria-labelledby={testIds.heading}
      className="flex flex-col gap-4"
    >
      <header className="flex flex-col gap-1 border-b border-split pb-3">
        <h1 id={testIds.heading} className="text-lg font-semibold text-foreground">
          {settingsGroupTitle(groupId)}
        </h1>
        <p className="max-w-prose text-13 text-foreground-secondary">
          {settingsGroupDescription(groupId)}
        </p>
      </header>

      <div className="flex flex-col gap-4">{children}</div>
    </section>
  );
};

// Props 类型定义
export interface SettingsGroupPageProps {
  groupId: SettingsSectionId;
  children: ReactNode;
}

// 导出与 Memo
export const SettingsGroupPage = memo(_SettingsGroupPage);
