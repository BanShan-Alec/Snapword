import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { clsx } from 'clsx';
import { memo } from 'react';
import { SidebarSlot } from '@/components/layout/Sidebar/SidebarSlotContext';
import type { SettingsSectionId } from '@/lib/settings-sections';
import { settingsGroupTestIds, settingsGroupTitle } from '../../lib/settings-groups';
import { SETTINGS_GROUP_ENTRIES } from '../SettingsGroupRegistry';

// 私有常量

// 可抽离的纯逻辑/子渲染函数

/**
 * 设置分组目录：7 项全部来自分组注册表，顺序、图标、标题与内容区同源。
 *
 * 选中态与主窗口侧栏语境区一致「抬升纸面」（纯白底 + 发丝线 + `shadow-raised`），
 * 用 `aria-current="page"` 暴露当前位置（7 选 1 单页，不是页内锚点）。
 */
const _SettingsSidebarNav = (props: SettingsSidebarNavProps) => {
  useLingui();

  // ① 变量声明、解构
  const { activeSection, onSelectSection } = props;

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <SidebarSlot>
      <section
        data-testid="settings-sidebar-nav"
        aria-label={t`设置分组目录`}
        className="flex-1 min-h-0 flex flex-col overflow-hidden"
      >
        <div className="px-2 pb-1.5 text-xs font-semibold uppercase tracking-wider text-foreground-muted shrink-0">
          {t`设置分组`}
        </div>

        <nav
          aria-label={t`设置分组`}
          className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-0.5 pr-0.5"
        >
          {SETTINGS_GROUP_ENTRIES.map((entry) => {
            const isActive = activeSection === entry.id;
            return (
              <button
                key={entry.id}
                type="button"
                data-testid={settingsGroupTestIds(entry.id).nav}
                data-active={isActive ? 'true' : 'false'}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onSelectSection(entry.id)}
                className={clsx(
                  'flex h-8 w-full items-center gap-2 rounded-row border px-2.5 text-left text-13 transition-[background-color,border-color,box-shadow,color] duration-150 ease-out cursor-pointer',
                  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring',
                  isActive
                    ? 'bg-paper border-split shadow-raised text-primary-text font-semibold'
                    : 'border-transparent text-foreground-secondary hover:bg-background-hover hover:text-foreground font-medium',
                )}
              >
                <span className="shrink-0 flex items-center justify-center">{entry.icon}</span>
                <span className="flex-1 truncate">{settingsGroupTitle(entry.id)}</span>
              </button>
            );
          })}
        </nav>
      </section>
    </SidebarSlot>
  );
};

// 4. Props 类型定义
export interface SettingsSidebarNavProps {
  activeSection: SettingsSectionId;
  onSelectSection: (section: SettingsSectionId) => void;
}

// 5. 导出与 Memo
export const SettingsSidebarNav = memo(_SettingsSidebarNav);
