import {
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  PlusOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Tooltip } from 'antd';
import type { ReactNode } from 'react';
import { memo } from 'react';
import logoFull from '@/assets/logo.svg?url';

// 1. 私有常量
const TOOLTIP_CLASS_NAMES = { root: 'no-drag' } as const;

// 2. 可抽离的纯逻辑/子渲染函数
function formatVersionLabel(rawVersion?: string): string {
  const trimmed = rawVersion?.trim();
  if (!trimmed) return 'v0.0.0';
  return trimmed.startsWith('v') ? trimmed : `v${trimmed}`;
}

function renderShortcutTooltip(label: string, shortcut: string): ReactNode {
  return (
    <span className="inline-flex items-center gap-2">
      <span>{label}</span>
      <kbd className="rounded-chip bg-canvas/15 px-1 py-0.5 font-mono text-xs text-on-primary">
        {shortcut}
      </kbd>
    </span>
  );
}

// 3. 组件本体
const _Header = (props: HeaderProps) => {
  useLingui();

  // ① 变量声明、解构
  const { sidebarCollapsed, onToggleSidebar, onOpenPalette, onNewTranslation } = props;

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const appName = window.__APP_ENV__?.appName || 'Snapword';
  const versionLabel = formatVersionLabel(window.__APP_ENV__?.appVersion);
  const toggleSidebarLabel = sidebarCollapsed ? t`展开侧栏` : t`折叠侧栏`;

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <header
      data-testid="app-header"
      className="drag-region relative h-[46px] shrink-0 flex items-center gap-3 pl-3.5 bg-shell select-none"
    >
      {/* 左区：完整飞燕圆标（26×26）+ 应用名 + 等宽版本号（基线对齐）+ 侧栏折叠键 */}
      <div className="flex items-center gap-2.5 min-w-0 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <img
            src={logoFull}
            alt=""
            draggable={false}
            data-testid="brand-logo"
            className="w-[26px] h-[26px] shrink-0"
          />
          <div className="flex items-baseline gap-1.5 min-w-0">
            <span className="text-sm font-semibold text-foreground tracking-tight truncate">
              {appName}
            </span>
            <span
              data-testid="app-version-badge"
              className="shrink-0 rounded-chip border border-split bg-background-sunken px-1.5 py-0.5 font-mono text-xs text-foreground-secondary tabular-nums leading-none"
            >
              {versionLabel}
            </span>
          </div>
        </div>

        <Tooltip
          placement="bottom"
          classNames={TOOLTIP_CLASS_NAMES}
          title={renderShortcutTooltip(toggleSidebarLabel, 'Ctrl+B')}
        >
          <Button
            type="text"
            size="small"
            data-testid="sidebar-toggle"
            aria-label={toggleSidebarLabel}
            aria-expanded={!sidebarCollapsed}
            icon={sidebarCollapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
            onClick={onToggleSidebar}
            className="no-drag shrink-0 text-foreground-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          />
        </Tooltip>
      </div>

      {/* 中区：全局检索触发条（Ctrl+P）+ 轻量「+ 新建翻译（Ctrl+N）」 */}
      <div className="flex-1 min-w-0 flex items-center justify-center gap-2 px-2">
        <Tooltip
          placement="bottom"
          classNames={TOOLTIP_CLASS_NAMES}
          title={renderShortcutTooltip(t`检索历史与命令`, 'Ctrl+P')}
        >
          <button
            type="button"
            data-testid="command-palette-trigger"
            aria-label={t`检索历史与命令`}
            onClick={onOpenPalette}
            className="no-drag flex h-8 w-full max-w-[360px] min-w-[180px] items-center gap-2 rounded-control border border-border bg-canvas px-2.5 text-13 text-foreground-secondary transition-[background-color,border-color,color] duration-150 hover:bg-background-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring cursor-pointer"
          >
            <SearchOutlined className="text-xs text-foreground-muted shrink-0" />
            <span className="flex-1 truncate text-left">{t`检索翻译历史、生词或命令…`}</span>
            <kbd className="kbd shrink-0">Ctrl+P</kbd>
          </button>
        </Tooltip>

        <Tooltip
          placement="bottom"
          classNames={TOOLTIP_CLASS_NAMES}
          title={renderShortcutTooltip(t`新建翻译`, 'Ctrl+N')}
        >
          <button
            type="button"
            data-testid="new-translation-btn"
            aria-label={t`新建翻译`}
            onClick={onNewTranslation}
            className="no-drag inline-flex h-8 shrink-0 items-center gap-1.5 rounded-control border border-border bg-canvas px-2.5 text-13 font-medium text-foreground transition-[background-color,border-color,color] duration-150 hover:bg-background-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring cursor-pointer"
          >
            <PlusOutlined className="text-xs shrink-0" />
            <span>{t`新建翻译`}</span>
            <kbd className="kbd shrink-0">Ctrl+N</kbd>
          </button>
        </Tooltip>
      </div>
    </header>
  );
};

// 4. Props 类型定义
export interface HeaderProps {
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  onOpenPalette: () => void;
  onNewTranslation: () => void;
}

// 5. 导出与 Memo
export const Header = memo(_Header);
