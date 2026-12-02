import {
  ArrowRightOutlined,
  BgColorsOutlined,
  FileTextOutlined,
  HistoryOutlined,
  SettingOutlined,
  StarOutlined,
} from '@ant-design/icons';
import type { AppConfig } from '@app/shared/schemas/config';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Empty, Input } from 'antd';
import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { useAppStore } from '@/stores/useAppStore';
import { useCommandPaletteData } from './hooks/useCommandPalette';
import { filterPaletteEntries, type PaletteEntry } from './lib/palette';

// 私有常量

// 可抽离的纯逻辑见 ./lib/palette.ts（无 lingui/antd 依赖，便于单测）

const _CommandPalette = (props: CommandPaletteProps) => {
  useLingui();
  const { open, onClose } = props;
  const [, navigate] = useLocation();
  const themeMode = useAppStore((s) => s.themeMode);
  const resolvedTheme = useAppStore((s) => s.resolvedTheme);
  const setThemeMode = useAppStore((s) => s.setThemeMode);

  // ② 组件状态
  const [query, setQuery] = useState('');

  // ③ 网络IO
  const { words, updateTheme } = useCommandPaletteData(open);

  // ④ 数据转换 / 派生
  const entries: PaletteEntry[] = (() => {
    const pages: PaletteEntry[] = [
      {
        key: 'nav-translation',
        label: t`翻译`,
        group: t`页面`,
        keywords: 'translation translate',
        icon: <FileTextOutlined />,
        run: () => go('/'),
      },
      {
        key: 'nav-history',
        label: t`历史`,
        group: t`页面`,
        keywords: 'history',
        icon: <HistoryOutlined />,
        run: () => go('/history'),
      },
      {
        key: 'nav-vocabulary',
        label: t`生词本`,
        group: t`页面`,
        keywords: 'vocabulary words',
        icon: <StarOutlined />,
        run: () => go('/vocabulary'),
      },
      {
        key: 'nav-settings',
        label: t`设置`,
        group: t`页面`,
        keywords: 'settings preference',
        icon: <SettingOutlined />,
        run: () => go('/settings'),
      },
    ];
    const theme: PaletteEntry = {
      key: 'toggle-theme',
      label: resolvedTheme === 'dark' ? t`切换到浅色主题` : t`切换到深色主题`,
      group: t`主题`,
      keywords: `theme ${themeMode}`,
      icon: <BgColorsOutlined />,
      run: handleToggleTheme,
    };
    const wordEntries: PaletteEntry[] = words.map((word) => ({
      key: `word-${word}`,
      label: word,
      group: t`生词`,
      keywords: 'vocabulary word',
      icon: <StarOutlined />,
      run: () => go('/vocabulary'),
    }));
    return [...pages, theme, ...wordEntries];
  })();

  const filtered = filterPaletteEntries(entries, query);

  // ⑤ 逻辑处理函数
  function handleToggleTheme() {
    const next: AppConfig['theme'] = resolvedTheme === 'dark' ? 'light' : 'dark';
    setThemeMode(next);
    updateTheme(next);
    onClose();
  }

  function go(path: string) {
    navigate(path);
    onClose();
  }

  // ⑥ 组件 Effect
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  // 按 group 分组渲染
  const groups = new Map<string, PaletteEntry[]>();
  for (const entry of filtered) {
    const arr = groups.get(entry.group) ?? [];
    arr.push(entry);
    groups.set(entry.group, arr);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-16 sm:pt-24">
      <button
        type="button"
        aria-label={t`关闭命令面板`}
        onClick={onClose}
        className="absolute inset-0 bg-mask"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t`命令面板`}
        className="relative w-full max-w-lg overflow-hidden rounded-panel border border-border bg-background-elevated shadow-overlay"
      >
        <div className="border-b border-border p-2">
          <Input
            autoFocus
            allowClear
            size="small"
            placeholder={t`搜索页面、主题或生词…`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onPressEnter={() => {
              if (filtered[0]) filtered[0].run();
            }}
          />
        </div>
        <div className="max-h-80 overflow-y-auto p-1">
          {filtered.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t`无匹配结果`} />
          ) : (
            Array.from(groups.entries()).map(([group, items]) => (
              <div key={group} className="mb-1">
                <div className="px-2 py-1 text-xs font-semibold text-foreground-muted">{group}</div>
                {items.map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    onClick={entry.run}
                    className="flex w-full items-center gap-2 rounded-control px-2 py-1.5 text-left text-sm text-foreground hover:bg-background-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <span className="text-foreground-secondary">{entry.icon}</span>
                    <span className="flex-1 truncate">{entry.label}</span>
                    <ArrowRightOutlined className="text-xs text-foreground-muted" />
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

// props 类型定义
export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

export const CommandPalette = _CommandPalette;
