import {
  AimOutlined,
  ApiOutlined,
  BookOutlined,
  CloudDownloadOutlined,
  SafetyOutlined,
  SettingOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { clsx } from 'clsx';
import type { ReactNode } from 'react';
import { memo } from 'react';
import { SidebarSlot } from '@/components/layout/Sidebar/SidebarSlotContext';
import type { SettingsSectionId } from '../../lib/sections';

// 1. 私有常量
interface SettingsNavItemConfig {
  id: SettingsSectionId;
  icon: ReactNode;
}

const SETTINGS_NAV_ITEMS: readonly SettingsNavItemConfig[] = [
  { id: 'general', icon: <SettingOutlined className="text-sm" /> },
  { id: 'capture', icon: <AimOutlined className="text-sm" /> },
  { id: 'models', icon: <ApiOutlined className="text-sm" /> },
  { id: 'personas', icon: <UserOutlined className="text-sm" /> },
  { id: 'glossary', icon: <BookOutlined className="text-sm" /> },
  { id: 'backup', icon: <SafetyOutlined className="text-sm" /> },
  { id: 'diagnostics', icon: <CloudDownloadOutlined className="text-sm" /> },
];

// 2. 可抽离的纯逻辑/子渲染函数

// 3. 组件本体
const _SettingsSidebarNav = (props: SettingsSidebarNavProps) => {
  useLingui();

  // ① 变量声明、解构
  const { activeSection, onSelectSection } = props;

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const sectionLabels: Record<SettingsSectionId, string> = {
    general: t`通用与语言`,
    capture: t`取词与圆点`,
    models: t`模型与接口`,
    personas: t`翻译角色`,
    glossary: t`术语表`,
    backup: t`备份与迁移`,
    diagnostics: t`软件更新与自检诊断`,
  };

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
          {SETTINGS_NAV_ITEMS.map((item) => {
            const label = sectionLabels[item.id];
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`settings-nav-${item.id}`}
                data-active={isActive ? 'true' : 'false'}
                aria-current={isActive ? 'location' : undefined}
                onClick={() => onSelectSection(item.id)}
                className={clsx(
                  'flex h-8 w-full items-center gap-2 rounded-control px-2.5 text-left text-13 transition-[background-color,color] duration-150 ease-out cursor-pointer',
                  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring',
                  isActive
                    ? 'bg-background-sunken text-primary-text font-semibold'
                    : 'text-foreground-secondary hover:bg-background-hover hover:text-foreground font-medium',
                )}
              >
                <span className="shrink-0 flex items-center justify-center">{item.icon}</span>
                <span className="flex-1 truncate">{label}</span>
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
