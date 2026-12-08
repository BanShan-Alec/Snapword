import { BookOutlined, HistoryOutlined, TranslationOutlined } from '@ant-design/icons';
import type { TranslationHistoryItem } from '@app/shared/schemas/history';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { clsx } from 'clsx';
import { memo } from 'react';
import { EllipsisText } from '@/components/ui/EllipsisText';
import { extractRecentPreview, formatRelativeAge } from '../../lib/translation-workbench';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数
function renderRelativeAge(timestamp: number): string {
  const age = formatRelativeAge(timestamp);
  switch (age.unit) {
    case 'just_now':
      return t`刚刚`;
    case 'minutes':
      return t`${age.count} 分钟前`;
    case 'hours':
      return t`${age.count} 小时前`;
    case 'days':
      return t`${age.count} 天前`;
  }
}

// 3. 组件本体
/**
 * 翻译页左侧语境侧栏「最近翻译」精简速览（无冗余搜索框与筛选条，展示最近 6–8 条）。
 */
const _RecentTranslations = (props: RecentTranslationsProps) => {
  useLingui();

  // ① 变量声明、解构
  const { items, activeId, onSelect, onOpenHistoryPalette } = props;

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <section
      data-testid="translation-sidebar-recent"
      aria-label={t`最近翻译`}
      className="flex flex-1 min-h-0 flex-col overflow-hidden"
    >
      {/* 顶部标题行（极简，无搜索框与筛选条） */}
      <div className="flex shrink-0 items-baseline justify-between gap-2 px-2 pb-1.5">
        <span className="text-xs font-semibold uppercase tracking-wider text-foreground-muted">
          {t`最近翻译`}
        </span>
        {items.length > 0 && (
          <span className="font-mono text-xs tabular-nums text-foreground-muted">
            {items.length}
          </span>
        )}
      </div>

      {/* 可滚动精简列表 + 底部与外壳底色一致的柔和淡出遮罩 */}
      <div className="relative flex-1 min-h-0 overflow-hidden">
        {items.length === 0 ? (
          <div
            data-testid="recent-translations-empty"
            className="flex flex-col gap-1 px-2 py-3 text-xs text-foreground-secondary"
          >
            <span>{t`暂无最近翻译`}</span>
            <span className="text-foreground-muted">{t`完成翻译或划词后将在此展示`}</span>
          </div>
        ) : (
          <>
            <div className="h-full overflow-y-auto stable-scrollbar pr-0.5 pb-5">
              <div className="flex flex-col gap-0.5">
                {items.map((item) => {
                  const isWord = item.mode === 'word';
                  const isActive = activeId === item.id;
                  const preview = extractRecentPreview(item);
                  const ageLabel = renderRelativeAge(item.timestamp);

                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid="recent-translation-item"
                      data-active={isActive ? 'true' : 'false'}
                      data-source={item.source}
                      onClick={() => onSelect(item)}
                      className={clsx(
                        'group flex w-full flex-col gap-0.5 rounded-control px-2 py-1.5 text-left transition-[background-color,color] duration-150 cursor-pointer',
                        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring',
                        isActive
                          ? 'bg-background-sunken text-primary-text'
                          : 'text-foreground hover:bg-background-hover',
                      )}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        {isWord ? (
                          <BookOutlined
                            className={clsx(
                              'shrink-0 text-xs',
                              isActive ? 'text-primary-text' : 'text-foreground-secondary',
                            )}
                          />
                        ) : (
                          <TranslationOutlined
                            className={clsx(
                              'shrink-0 text-xs',
                              isActive ? 'text-primary-text' : 'text-foreground-secondary',
                            )}
                          />
                        )}
                        <EllipsisText
                          tooltip={item.text}
                          className={clsx(
                            'flex-1 truncate text-13',
                            isActive
                              ? 'font-semibold text-primary-text'
                              : 'font-medium text-foreground',
                          )}
                        >
                          {item.text}
                        </EllipsisText>
                        {item.source === 'card' && (
                          <span className="shrink-0 rounded-chip border border-split bg-background-sunken px-1 py-0.5 text-xs leading-none text-foreground-secondary">
                            {t`划词`}
                          </span>
                        )}
                      </div>

                      <div className="flex items-baseline justify-between gap-2 pl-4 min-w-0">
                        <EllipsisText
                          tooltip={preview || undefined}
                          className="flex-1 truncate text-xs text-foreground-secondary"
                        >
                          {preview || t`点击回看详情`}
                        </EllipsisText>
                        <span className="shrink-0 font-mono text-xs tabular-nums text-foreground-muted">
                          {ageLabel}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
            {/* 底部 20px 柔和淡出遮罩（止色与侧栏真实底色 --color-bg-shell 一致） */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-5 bg-gradient-to-t from-shell to-transparent"
            />
          </>
        )}
      </div>

      {/* 底部打开 Ctrl+P 统一历史检索面板入口 */}
      <div className="pt-2 shrink-0">
        <button
          type="button"
          data-testid="sidebar-open-history"
          onClick={onOpenHistoryPalette}
          className="flex h-8 w-full items-center justify-between gap-2 rounded-control border border-split bg-canvas px-2.5 text-xs text-foreground-secondary transition-[background-color,border-color,color] duration-150 hover:border-border hover:bg-background-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring cursor-pointer"
        >
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <HistoryOutlined className="shrink-0 text-xs" />
            <span className="truncate">{t`检索翻译历史`}</span>
          </span>
          <kbd className="kbd shrink-0">Ctrl+P</kbd>
        </button>
      </div>
    </section>
  );
};

// 4. Props 类型定义
export interface RecentTranslationsProps {
  items: readonly TranslationHistoryItem[];
  activeId: string | null;
  onSelect: (item: TranslationHistoryItem) => void;
  onOpenHistoryPalette: () => void;
}

// 5. 导出与 Memo
export const RecentTranslations = memo(_RecentTranslations);
