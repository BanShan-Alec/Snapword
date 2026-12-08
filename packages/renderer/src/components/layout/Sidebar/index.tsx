import {
  BookOutlined,
  HistoryOutlined,
  SettingOutlined,
  TranslationOutlined,
} from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Tooltip } from 'antd';
import { clsx } from 'clsx';
import type { ReactNode } from 'react';
import { memo } from 'react';
import { useVocabCount } from './hooks/useVocabCount';
import { type PrimaryNavKey, SIDEBAR_COLLAPSED_WIDTH, SIDEBAR_EXPANDED_WIDTH } from './lib/sidebar';
import { useSidebarSlotContext } from './SidebarSlotContext';

// 1. 私有常量
const TOOLTIP_CLASS_NAMES = { root: 'no-drag' } as const;

interface PrimaryNavItemConfig {
  key: PrimaryNavKey;
  testId: string;
  shortcut: string;
  icon: ReactNode;
}

const NAV_ITEMS: readonly PrimaryNavItemConfig[] = [
  {
    key: 'translation',
    testId: 'nav-translation',
    shortcut: 'Ctrl+1',
    icon: <TranslationOutlined className="text-sm" />,
  },
  {
    key: 'vocabulary',
    testId: 'nav-vocabulary',
    shortcut: 'Ctrl+2',
    icon: <BookOutlined className="text-sm" />,
  },
  {
    key: 'settings',
    testId: 'nav-settings',
    shortcut: 'Ctrl+3',
    icon: <SettingOutlined className="text-sm" />,
  },
];

// 2. 可抽离的纯逻辑/子渲染函数
function renderTooltipTitle(label: string, shortcut: string, badge?: number): ReactNode {
  return (
    <span className="inline-flex items-center gap-2">
      <span>{badge && badge > 0 ? `${label} (${badge})` : label}</span>
      <kbd className="rounded-chip bg-canvas/15 px-1 py-0.5 font-mono text-xs text-on-primary">
        {shortcut}
      </kbd>
    </span>
  );
}

// 3. 组件本体
const _Sidebar = (props: SidebarProps) => {
  useLingui();

  // ① 变量声明、解构
  const { activeNav, collapsed, onSelectNav, onOpenPalette } = props;
  const { setSlotElement, portalCount } = useSidebarSlotContext();

  // ② 组件状态

  // ③ 网络IO / 异步操作
  const vocabCount = useVocabCount();

  // ④ 数据转换 / 派生
  const navLabels: Record<PrimaryNavKey, string> = {
    translation: t`翻译`,
    vocabulary: t`生词本`,
    settings: t`设置`,
  };

  const contextSlotMeta: Record<PrimaryNavKey, { title: string; hint: string }> = {
    translation: {
      title: t`最近翻译`,
      hint: t`按 Ctrl+P 检索历史与快捷命令`,
    },
    vocabulary: {
      title: t`筛选与排序`,
      hint: t`生词本标签筛选与排序控制位`,
    },
    settings: {
      title: t`设置分组`,
      hint: t`通用、取词圆点、模型接口与角色目录位`,
    },
  };

  const currentMeta = contextSlotMeta[activeNav];
  const sidebarWidth = collapsed ? SIDEBAR_COLLAPSED_WIDTH : SIDEBAR_EXPANDED_WIDTH;

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <aside
      data-testid="app-sidebar"
      data-collapsed={collapsed ? 'true' : 'false'}
      aria-label={t`主导航与语境侧栏`}
      style={{ width: sidebarWidth }}
      className={clsx(
        'shrink-0 flex flex-col min-h-0 bg-shell select-none overflow-hidden',
        'transition-[width,padding] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
        collapsed ? 'px-2 py-2' : 'px-3 py-2',
      )}
    >
      {/* 顶置 3 主导航（翻译 / 生词本 / 设置） */}
      <nav aria-label={t`主导航`} className="shrink-0 flex flex-col gap-1">
        {NAV_ITEMS.map((item) => {
          const label = navLabels[item.key];
          const isActive = activeNav === item.key;
          const badgeCount = item.key === 'vocabulary' ? vocabCount : 0;

          const button = (
            <button
              key={item.key}
              type="button"
              data-testid={item.testId}
              data-active={isActive ? 'true' : 'false'}
              aria-current={isActive ? 'page' : undefined}
              aria-label={label}
              onClick={() => onSelectNav(item.key)}
              className={clsx(
                'group relative flex items-center rounded-control transition-[background-color,color] duration-150 ease-out cursor-pointer',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring',
                collapsed ? 'h-9 w-10 justify-center mx-auto' : 'h-9 w-full gap-2.5 px-2.5',
                isActive
                  ? 'bg-background-sunken text-primary-text font-semibold'
                  : 'text-foreground-secondary hover:bg-background-hover hover:text-foreground font-medium',
              )}
            >
              <span className="shrink-0 flex items-center justify-center">{item.icon}</span>
              {!collapsed && (
                <>
                  <span className="flex-1 truncate text-left text-13">{label}</span>
                  {badgeCount > 0 && (
                    <span
                      data-testid="nav-vocabulary-count"
                      className={clsx(
                        'shrink-0 rounded-full px-1.5 py-0.5 font-mono text-xs tabular-nums border',
                        isActive
                          ? 'bg-canvas border-border-accent text-primary-text font-semibold'
                          : 'bg-background-sunken border-split text-foreground-secondary',
                      )}
                    >
                      {badgeCount}
                    </span>
                  )}
                </>
              )}
            </button>
          );

          if (collapsed) {
            return (
              <Tooltip
                key={item.key}
                placement="right"
                classNames={TOOLTIP_CLASS_NAMES}
                title={renderTooltipTitle(label, item.shortcut, badgeCount)}
              >
                {button}
              </Tooltip>
            );
          }

          return button;
        })}
      </nav>

      {/* 下半区：展开态承接当前视图的语境槽位 */}
      {!collapsed && <div className="my-2.5 border-t border-split shrink-0" />}

      {/* 始终挂载 Portal 宿主节点，折叠时隐藏，避免 Ctrl+B 切换导致子视图卸载重拉 */}
      <div
        ref={setSlotElement}
        data-testid="sidebar-context-slot"
        data-view={activeNav}
        className={clsx(
          'flex-1 min-h-0 flex flex-col overflow-hidden',
          (collapsed || portalCount === 0) && 'hidden',
        )}
      />

      {/* 展开态默认语境槽位占位（当具体视图尚未经 SidebarSlot 挂载定制内容时展示） */}
      {!collapsed && portalCount === 0 && (
        <section
          data-testid="sidebar-context-fallback"
          data-view={activeNav}
          aria-label={currentMeta.title}
          className="flex-1 min-h-0 flex flex-col overflow-hidden"
        >
          <div className="px-2 pb-1.5 text-xs font-semibold uppercase tracking-wider text-foreground-muted shrink-0">
            {currentMeta.title}
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto px-2 py-1">
            <p className="text-xs leading-relaxed text-foreground-secondary">{currentMeta.hint}</p>
          </div>
          {activeNav === 'translation' && (
            <div className="pt-2 shrink-0">
              <button
                type="button"
                data-testid="sidebar-open-history"
                onClick={onOpenPalette}
                className="flex h-8 w-full items-center justify-between gap-2 rounded-control border border-split bg-canvas px-2.5 text-xs text-foreground-secondary transition-[background-color,border-color,color] duration-150 hover:border-border hover:bg-background-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <HistoryOutlined className="shrink-0 text-xs" />
                  <span className="truncate">{t`检索翻译历史`}</span>
                </span>
                <kbd className="kbd shrink-0">Ctrl+P</kbd>
              </button>
            </div>
          )}
        </section>
      )}

      {/* 折叠态（56px 图标轨）底部保留 Ctrl+P 历史检索入口 */}
      {collapsed && (
        <div className="mt-auto pt-2 border-t border-split flex justify-center shrink-0">
          <Tooltip
            placement="right"
            classNames={TOOLTIP_CLASS_NAMES}
            title={renderTooltipTitle(t`检索历史与命令`, 'Ctrl+P')}
          >
            <button
              type="button"
              data-testid="sidebar-history-rail-btn"
              aria-label={t`检索历史与命令`}
              onClick={onOpenPalette}
              className="flex h-9 w-10 items-center justify-center rounded-control text-foreground-secondary transition-[background-color,color] duration-150 hover:bg-background-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring cursor-pointer"
            >
              <HistoryOutlined className="text-sm" />
            </button>
          </Tooltip>
        </div>
      )}
    </aside>
  );
};

// 4. Props 类型定义
export interface SidebarProps {
  activeNav: PrimaryNavKey;
  collapsed: boolean;
  onSelectNav: (nav: PrimaryNavKey) => void;
  onOpenPalette: () => void;
}

// 5. 导出与 Memo
export const Sidebar = memo(_Sidebar);
