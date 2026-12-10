import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Tooltip } from 'antd';
import { PanelLeftClose, PanelLeftOpen, Plus, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { memo } from 'react';
import logoFull from '@/assets/logo.svg?url';
import { Icon } from '@/components/ui/Icon';
import { Keycap } from '@/components/ui/Keycap';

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
      <Keycap className="shrink-0">{shortcut}</Keycap>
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
  const ToggleSidebarGlyph = sidebarCollapsed ? PanelLeftOpen : PanelLeftClose;

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <header
      data-testid="app-header"
      className="drag-region relative h-[46px] shrink-0 bg-shell select-none"
    >
      {/*
        三列对称网格（DESIGN.md §4.1）：绝对定位铺满标题栏的 padding box（= 窗口全宽），
        win32 下 base.css 给 .drag-region 的单边 WCO 右侧避让只会收窄内容盒，
        铺满 padding box 后 1fr/auto/1fr 三列左右等宽，中区因此始终相对窗口居中。
        容器放行指针事件以保住整条拖拽区，仅交互件自身 pointer-events-auto。
      */}
      <div className="pointer-events-none absolute inset-x-0 top-0 grid h-full grid-cols-[1fr_auto_1fr] items-center px-3.5">
        {/* 左区：完整飞燕圆标（26×26）+ 应用名 + 等宽版本号（基线对齐）+ 侧栏折叠键 */}
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <img
              src={logoFull}
              alt=""
              draggable={false}
              data-testid="brand-logo"
              className="h-[26px] w-[26px] shrink-0 rounded-pill object-contain"
            />
            <div className="flex min-w-0 items-baseline gap-1.5">
              <span className="truncate text-sm font-bold tracking-tight text-foreground">
                {appName}
              </span>
              <span
                data-testid="app-version-badge"
                className="shrink-0 rounded-pill bg-foreground/5 px-1.5 py-0.5 font-mono text-xs leading-none text-foreground-muted tabular-nums"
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
            <button
              type="button"
              data-testid="sidebar-toggle"
              aria-label={toggleSidebarLabel}
              aria-expanded={!sidebarCollapsed}
              onClick={onToggleSidebar}
              className="no-drag pointer-events-auto inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-button text-foreground-secondary transition-[background-color,color] duration-150 hover:bg-background-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              <Icon glyph={ToggleSidebarGlyph} size="sm" />
            </button>
          </Tooltip>
        </div>

        {/* 中区：全局检索触发条（Ctrl+P）+ 轻量「+ 新建翻译（Ctrl+N）」 */}
        <div className="flex min-w-0 items-center justify-center gap-2 px-2">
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
              className="no-drag pointer-events-auto flex h-8 w-[280px] cursor-pointer items-center gap-2 rounded-button border border-split bg-canvas px-2.5 text-13 text-foreground-muted transition-[background-color,border-color,color,box-shadow] duration-150 hover:border-border hover:text-foreground-secondary hover:shadow-canvas focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              <Icon glyph={Search} size="sm" />
              <span className="flex-1 truncate text-left">{t`搜索历史、命令与设置`}</span>
              <Keycap variant="weak" className="shrink-0">
                Ctrl+P
              </Keycap>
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
              className="no-drag pointer-events-auto inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-button border border-border-accent bg-primary-light px-2.5 text-13 font-semibold text-primary-text transition-[background-color,border-color,color] duration-150 hover:text-primary-active focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              <Icon glyph={Plus} size="sm" />
              <span>{t`新建翻译`}</span>
              <Keycap variant="accent" className="shrink-0">
                Ctrl+N
              </Keycap>
            </button>
          </Tooltip>
        </div>

        {/* 右区：Windows 11 原生 WCO 窗口控制区覆盖，产品不复刻窗口控制按钮 */}
        <div aria-hidden="true" className="min-w-0" />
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
