import { SearchOutlined } from '@ant-design/icons';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Badge, Segmented, Tooltip } from 'antd';
import type { ReactNode } from 'react';
import { memo, useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import logoCompact from '@/assets/logo-compact.svg?url';
import { subscribeIpc } from '@/lib/ipc';

// 可抽离的逻辑处理函数/组件
function resolveActiveNav(location: string): NavKey {
  if (location === '/settings') return 'settings';
  if (location === '/vocabulary') return 'vocabulary';
  if (location === '/history') return 'history';
  return 'translation';
}

const NAV_TARGETS: Record<NavKey, string> = {
  translation: '/',
  history: '/history',
  vocabulary: '/vocabulary',
  settings: '/settings',
};

const _Header = (props: HeaderProps) => {
  useLingui();
  const [location, navigate] = useLocation();

  // 变量声明、解构
  const activeNav = resolveActiveNav(location);
  const [vocabCount, setVocabCount] = useState<number>(0);

  // 监听生词本实时总数变更
  useEffect(() => {
    let mounted = true;
    window.api?.vocabulary
      ?.getCount()
      .then((res) => {
        if (mounted && res?.success && typeof res.data.count === 'number') {
          setVocabCount(res.data.count);
        }
      })
      .catch(() => {});

    const unbind = subscribeIpc('vocabulary.onChanged', (payload) => {
      if (!mounted) return;
      if (
        payload &&
        typeof payload === 'object' &&
        'count' in payload &&
        typeof (payload as { count: number }).count === 'number'
      ) {
        setVocabCount((payload as { count: number }).count);
      } else {
        window.api?.vocabulary
          ?.getCount()
          .then((res) => {
            if (mounted && res?.success && typeof res.data.count === 'number') {
              setVocabCount(res.data.count);
            }
          })
          .catch(() => {});
      }
    });

    return () => {
      mounted = false;
      unbind?.();
    };
  }, []);

  // 数据转换
  const appName = window.__APP_ENV__?.appName || 'Snapword';
  const navOptions: Array<{ value: NavKey; label: ReactNode }> = [
    {
      value: 'translation',
      label: <span data-testid="nav-translation">{t`翻译`}</span>,
    },
    { value: 'history', label: <span data-testid="nav-history">{t`历史`}</span> },
    {
      value: 'vocabulary',
      label: (
        <span data-testid="nav-vocabulary" className="flex items-center gap-1.5">
          <span>{t`生词本`}</span>
          {vocabCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full text-xs bg-primary/10 text-primary-text font-semibold tabular-nums">
              {vocabCount}
            </span>
          )}
        </span>
      ),
    },
    { value: 'settings', label: <span data-testid="nav-settings">{t`设置`}</span> },
  ];

  // 逻辑处理函数
  const handleNavChange = (value: string | number) => {
    const nextKey = value as NavKey;
    navigate(NAV_TARGETS[nextKey]);
    props.onTabChange?.(nextKey);
  };

  // 组件渲染
  return (
    <header className="drag-region relative h-12 shrink-0 flex items-center gap-3 pl-4 bg-background-sunken border-b border-border/60 select-none">
      {/* 左侧品牌区（随顶栏拖拽） */}
      <div className="flex items-center gap-2 min-w-0 shrink-0">
        <img src={logoCompact} alt="" draggable={false} className="w-4 h-4 shrink-0" />
        <span className="text-xs font-semibold text-foreground tracking-tight truncate">
          {appName}
        </span>
        <Badge
          count={window.__APP_ENV__?.appVersion || 'v0.0.0'}
          color="var(--color-primary)"
          className="shrink-0 scale-90 origin-left"
        />
      </div>

      {/* 分段导航 */}
      <div className="no-drag shrink-0">
        <Segmented size="small" value={activeNav} options={navOptions} onChange={handleNavChange} />
      </div>

      {/* 命令面板触发条：弹性避让左侧导航与右侧 WCO，窄窗（720–767px）折叠为纯图标按钮 */}
      <div className="flex-1 min-w-0 flex items-center justify-end md:justify-center">
        <Tooltip title={t`打开命令面板`}>
          <button
            type="button"
            aria-label={t`打开命令面板`}
            onClick={props.onOpenPalette}
            className="no-drag flex h-8 w-8 md:w-auto items-center justify-center gap-2 rounded-control border border-border bg-background-container md:px-3 text-xs text-foreground-secondary transition-colors hover:border-primary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <SearchOutlined className="text-xs shrink-0" />
            <span className="hidden md:inline truncate">{t`搜索或跳转`}</span>
            <kbd className="hidden md:inline rounded-chip border border-border bg-background-sunken px-1 font-mono text-xs text-foreground-muted shrink-0">
              Ctrl K
            </kbd>
          </button>
        </Tooltip>
      </div>
    </header>
  );
};

// props 类型定义
export type NavKey = 'translation' | 'history' | 'vocabulary' | 'settings';

export interface HeaderProps {
  onTabChange?: (tab: NavKey) => void;
  onOpenPalette: () => void;
}

export const Header = memo(_Header);
