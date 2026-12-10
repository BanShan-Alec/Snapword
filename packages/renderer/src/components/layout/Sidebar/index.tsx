import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Tooltip } from 'antd';
import { clsx } from 'clsx';
import type { LucideIcon } from 'lucide-react';
import { History, Languages, LibraryBig, Settings } from 'lucide-react';
import type { ReactNode } from 'react';
import { memo } from 'react';
import { Icon } from '@/components/ui/Icon';
import { Keycap } from '@/components/ui/Keycap';
import { useVocabCount } from './hooks/useVocabCount';
import {
  type PrimaryNavKey,
  resolveNavBadgeLayout,
  SIDEBAR_COLLAPSED_WIDTH,
  SIDEBAR_EXPANDED_WIDTH,
  SIDEBAR_RAIL_BUTTON_SIZE,
} from './lib/sidebar';
import { useSidebarSlotContext } from './SidebarSlotContext';

// 1. 私有常量
const TOOLTIP_CLASS_NAMES = { root: 'no-drag' } as const;

interface PrimaryNavItemConfig {
  key: PrimaryNavKey;
  testId: string;
  shortcut: string;
  glyph: LucideIcon;
}

const NAV_ITEMS: readonly PrimaryNavItemConfig[] = [
  {
    key: 'translation',
    testId: 'nav-translation',
    shortcut: 'Ctrl+1',
    glyph: Languages,
  },
  {
    key: 'vocabulary',
    testId: 'nav-vocabulary',
    shortcut: 'Ctrl+2',
    glyph: LibraryBig,
  },
  {
    key: 'settings',
    testId: 'nav-settings',
    shortcut: 'Ctrl+3',
    glyph: Settings,
  },
];

/** 折叠态图标轨按钮：40×40 正方形（SIDEBAR_RAIL_BUTTON_SIZE），显式内联宽高避免类名漂移 */
const RAIL_BUTTON_STYLE = Object.freeze({
  width: SIDEBAR_RAIL_BUTTON_SIZE,
  height: SIDEBAR_RAIL_BUTTON_SIZE,
});

// 2. 可抽离的纯逻辑/子渲染函数
function renderTooltipTitle(label: string, shortcut: string, badge?: number): ReactNode {
  return (
    <span className="inline-flex items-center gap-2">
      <span>{badge && badge > 0 ? `${label} (${badge})` : label}</span>
      <Keycap className="shrink-0">{shortcut}</Keycap>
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
  // 折叠态绝不把计数撑进 56px 图标轨，只在展开态用行内计数胶囊
  const badgeLayout = resolveNavBadgeLayout(collapsed, vocabCount);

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
        'flex min-h-0 shrink-0 flex-col overflow-hidden bg-shell select-none',
        'transition-[width,padding] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
        collapsed ? 'px-2 py-2' : 'px-3 py-2',
      )}
    >
      {/* 顶置 3 主导航（翻译 / 生词本 / 设置）：纸面抬升选中 */}
      <nav aria-label={t`主导航`} className="flex shrink-0 flex-col gap-1">
        {NAV_ITEMS.map((item) => {
          const label = navLabels[item.key];
          const isActive = activeNav === item.key;
          // 计数徽标只服务生词本：其它导航无「待办量」语义；0 不渲染任何徽标
          const badgeCount = item.key === 'vocabulary' ? vocabCount : 0;
          const showBadge = badgeCount > 0;

          const button = (
            <button
              key={item.key}
              type="button"
              data-testid={item.testId}
              data-active={isActive ? 'true' : 'false'}
              aria-current={isActive ? 'page' : undefined}
              aria-label={label}
              onClick={() => onSelectNav(item.key)}
              style={collapsed ? RAIL_BUTTON_STYLE : undefined}
              className={clsx(
                'group relative flex cursor-pointer items-center rounded-control transition-[background-color,border-color,box-shadow,color] duration-150 ease-out',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring',
                collapsed ? 'justify-center' : 'h-9 w-full gap-2.5 px-2.5',
                isActive
                  ? 'border border-border-accent bg-primary-light font-semibold text-primary-text shadow-canvas'
                  : 'border border-transparent font-medium text-foreground-secondary hover:bg-background-hover hover:text-foreground',
              )}
            >
              <Icon glyph={item.glyph} size="md" className="shrink-0" />
              {!collapsed && (
                <>
                  <span className="flex-1 truncate text-left text-13">{label}</span>
                  {showBadge && badgeLayout === 'pill' && (
                    <span
                      data-testid="nav-vocabulary-count"
                      className="shrink-0 rounded-chip border border-border-accent bg-canvas px-1.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-primary-text"
                    >
                      {badgeCount}
                    </span>
                  )}
                </>
              )}
              {showBadge && badgeLayout === 'rail' && (
                <span
                  data-testid="nav-vocabulary-count"
                  aria-hidden="true"
                  className="absolute top-1.5 right-1.5 size-1.5 rounded-pill border border-canvas bg-primary"
                />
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
      {!collapsed && <div className="my-2.5 shrink-0 border-t border-split" />}

      {/* 始终挂载 Portal 宿主节点，折叠时隐藏，避免 Ctrl+B 切换导致子视图卸载重拉 */}
      <div
        ref={setSlotElement}
        data-testid="sidebar-context-slot"
        data-view={activeNav}
        className={clsx(
          'flex min-h-0 flex-1 flex-col overflow-hidden',
          (collapsed || portalCount === 0) && 'hidden',
        )}
      />

      {/* 展开态默认语境槽位占位（当具体视图尚未经 SidebarSlot 挂载定制内容时展示） */}
      {!collapsed && portalCount === 0 && (
        <section
          data-testid="sidebar-context-fallback"
          data-view={activeNav}
          aria-label={currentMeta.title}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div className="shrink-0 px-2 pb-1.5 text-xs font-semibold tracking-wider text-foreground-muted uppercase">
            {currentMeta.title}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
            <p className="text-xs leading-relaxed text-foreground-secondary">{currentMeta.hint}</p>
          </div>
          {activeNav === 'translation' && (
            <div className="shrink-0 pt-2">
              <button
                type="button"
                data-testid="sidebar-open-history"
                onClick={onOpenPalette}
                className="flex h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-control border border-split bg-canvas px-2.5 text-xs text-foreground-secondary transition-[background-color,border-color,color] duration-150 hover:border-border hover:bg-background-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
              >
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <Icon glyph={History} size="sm" />
                  <span className="truncate">{t`检索翻译历史`}</span>
                </span>
                <Keycap variant="weak" className="shrink-0">
                  Ctrl+P
                </Keycap>
              </button>
            </div>
          )}
        </section>
      )}

      {/* 折叠态（56px 图标轨）底部保留 Ctrl+P 历史检索入口 */}
      {collapsed && (
        <div className="mt-auto flex shrink-0 justify-center border-t border-split pt-2">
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
              style={RAIL_BUTTON_STYLE}
              className="flex cursor-pointer items-center justify-center rounded-control border border-transparent text-foreground-secondary transition-[background-color,color] duration-150 hover:bg-background-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              <Icon glyph={History} size="md" />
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
