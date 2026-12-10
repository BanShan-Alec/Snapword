import { HISTORY_MAX_ITEMS, type TranslationHistoryItem } from '@app/shared/schemas/history';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { clsx } from 'clsx';
import { Search } from 'lucide-react';
import { memo } from 'react';
import { EllipsisText } from '@/components/ui/EllipsisText';
import { EmptyState } from '@/components/ui/EmptyState';
import { Icon } from '@/components/ui/Icon';
import { Keycap } from '@/components/ui/Keycap';
import { formatHistoryPreview } from '@/lib/history-preview';
import { pickRecentItems, resolveRecentModeTone } from '../../lib/translation-workbench';

// 1. 私有常量
const MODE_BADGE_CLASS = Object.freeze({
  word: 'border-border-accent bg-primary-light text-primary-text',
  neutral: 'border-split bg-background-sunken text-foreground-secondary',
});

// 2. 可抽离的纯逻辑/子渲染函数
function renderModeBadgeText(mode: TranslationHistoryItem['mode']): string {
  return mode === 'word' ? t`词` : t`句`;
}

// 3. 组件本体
/**
 * 翻译页左侧语境侧栏「最近翻译」精简速览（DESIGN.md §3.2）：
 * 两行纸片行（原文 / 译文预览）+ 选中抬升纸面，无时间戳与行内图标噪声；
 * 标题行右端保留命令面板检索入口（`Search` 图标，`Ctrl+P` 唤起）。
 */
const _RecentTranslations = (props: RecentTranslationsProps) => {
  useLingui();

  // ① 变量声明、解构
  const { items, activeId, onSelect, onOpenHistoryPalette } = props;

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const recentItems = pickRecentItems(items);

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <section
      data-testid="translation-sidebar-recent"
      aria-label={t`最近翻译`}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      {/* 顶部标题行（无搜索框与筛选条；右端保留命令面板检索入口） */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-2 pb-1.5">
        <span className="text-xs font-semibold tracking-wider text-foreground-muted uppercase">
          {t`最近翻译`}
        </span>
        <button
          type="button"
          data-testid="recent-translations-search"
          aria-label={t`检索历史与命令`}
          title={t`检索历史与命令（Ctrl+P）`}
          onClick={onOpenHistoryPalette}
          className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-chip text-foreground-muted transition-colors duration-150 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          <Icon glyph={Search} size="md" />
        </button>
      </div>

      {/* 两行纸片速览列表 */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2">
        {recentItems.length === 0 ? (
          <div data-testid="recent-translations-empty">
            <EmptyState
              className="py-3"
              title={t`暂无最近翻译`}
              description={t`完成翻译或划词后将在此展示`}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            {recentItems.map((item) => {
              const isActive = activeId === item.id;
              const preview = formatHistoryPreview(item);
              const tone = resolveRecentModeTone(item.mode);

              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid="recent-translation-item"
                  data-active={isActive ? 'true' : 'false'}
                  data-source={item.source}
                  onClick={() => onSelect(item)}
                  className={clsx(
                    'group flex w-full cursor-pointer flex-col gap-1 rounded-row border px-2.5 py-2 text-left transition-[background-color,border-color,box-shadow,color] duration-150',
                    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring',
                    isActive
                      ? 'border-border-accent bg-canvas text-primary-text shadow-canvas'
                      : 'border-transparent text-foreground hover:border-split hover:bg-background-hover',
                  )}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span
                      className={clsx(
                        'shrink-0 rounded-chip border px-1 py-0.5 font-mono text-xs leading-none',
                        MODE_BADGE_CLASS[tone],
                      )}
                    >
                      {renderModeBadgeText(item.mode)}
                    </span>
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

                  <EllipsisText
                    tooltip={preview || undefined}
                    className="min-w-0 truncate text-xs text-foreground-secondary"
                  >
                    {preview || t`点击回看详情`}
                  </EllipsisText>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 底部轻量脚注：已存条数 / 容量 + 打开统一历史检索面板 */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-split px-2 pt-2">
        <span className="font-mono text-xs tabular-nums text-foreground-muted">
          {t`已存 ${items.length}/${HISTORY_MAX_ITEMS} 条`}
        </span>
        <button
          type="button"
          data-testid="sidebar-open-history"
          onClick={onOpenHistoryPalette}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-chip px-1 py-0.5 text-xs text-foreground-secondary transition-[background-color,color] duration-150 hover:bg-background-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          <span className="truncate">{t`检索全部`}</span>
          <Keycap variant="weak" className="shrink-0">
            Ctrl+P
          </Keycap>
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
