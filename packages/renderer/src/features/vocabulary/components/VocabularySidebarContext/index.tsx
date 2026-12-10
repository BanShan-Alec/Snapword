import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { clsx } from 'clsx';
import { Book, ClipboardList, Trash2 } from 'lucide-react';
import { memo } from 'react';
import { Icon } from '@/components/ui/Icon';
import type { GlossaryActionFilter } from '@/lib/glossary';
import type {
  VocabSortMode,
  VocabSubView,
  VocabTagFilter,
  VocabTagStats,
} from '../../lib/vocabularyHelpers';

// 1. 私有常量
const NAV_BTN_BASE =
  'flex w-full items-center justify-between gap-2 rounded-control px-2.5 py-1.5 text-left text-13 transition-[background-color,color,border-color] duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring border';

// 2. 可抽离的纯逻辑/子渲染函数

// 3. 组件本体
const _VocabularySidebarContext = (props: VocabularySidebarContextProps) => {
  useLingui();

  // ① 变量声明、解构
  const {
    activeSubView,
    onChangeSubView,
    vocabTotal,
    glossaryTotal,
    tagFilter,
    onChangeTagFilter,
    tagStats,
    sort,
    onChangeSort,
    onRequestClearAll,
    glossaryActionFilter,
    onChangeGlossaryActionFilter,
    glossaryKeepCount,
    glossaryTranslateCount,
  } = props;

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <div
      data-testid="vocab-sidebar-context"
      className="flex flex-1 min-h-0 flex-col gap-3 overflow-hidden"
    >
      {/* 视图切换：生词本 / 术语表 */}
      <div className="shrink-0 flex flex-col gap-1">
        <div className="px-2 pb-0.5 text-xs font-semibold uppercase tracking-wider text-foreground-muted">
          {t`词汇与术语`}
        </div>
        <button
          type="button"
          data-testid="vocab-tab-words"
          aria-pressed={activeSubView === 'words'}
          onClick={() => onChangeSubView('words')}
          className={clsx(
            NAV_BTN_BASE,
            activeSubView === 'words'
              ? 'bg-canvas border-border-accent text-primary-text font-semibold'
              : 'border-transparent text-foreground-secondary hover:bg-background-hover hover:text-foreground font-medium',
          )}
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <Icon glyph={Book} size="sm" className="shrink-0 text-xs" />
            <span className="truncate">{t`生词本`}</span>
          </span>
          <span className="shrink-0 font-mono text-xs tabular-nums text-foreground-muted">
            {vocabTotal}
          </span>
        </button>

        <button
          type="button"
          data-testid="vocab-tab-glossary"
          aria-pressed={activeSubView === 'glossary'}
          onClick={() => onChangeSubView('glossary')}
          className={clsx(
            NAV_BTN_BASE,
            activeSubView === 'glossary'
              ? 'bg-canvas border-border-accent text-primary-text font-semibold'
              : 'border-transparent text-foreground-secondary hover:bg-background-hover hover:text-foreground font-medium',
          )}
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <Icon glyph={ClipboardList} size="sm" className="shrink-0 text-xs" />
            <span className="truncate">{t`术语表`}</span>
          </span>
          <span className="shrink-0 font-mono text-xs tabular-nums text-foreground-muted">
            {glossaryTotal}
          </span>
        </button>
      </div>

      <div className="border-t border-split shrink-0" />

      {activeSubView === 'words' ? (
        <div className="flex flex-1 min-h-0 flex-col gap-3 overflow-hidden">
          {/* 标签筛选列表 */}
          <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
            <div className="px-2 pb-1 text-xs font-semibold uppercase tracking-wider text-foreground-muted shrink-0">
              {t`按标签筛选`}
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto stable-scrollbar flex flex-col gap-0.5 pr-0.5">
              <button
                type="button"
                data-testid="vocab-tag-filter-all"
                aria-pressed={tagFilter === 'all'}
                onClick={() => onChangeTagFilter('all')}
                className={clsx(
                  NAV_BTN_BASE,
                  tagFilter === 'all'
                    ? 'bg-background-sunken border-border-accent text-primary-text font-semibold'
                    : 'border-transparent text-foreground-secondary hover:bg-background-hover hover:text-foreground font-medium',
                )}
              >
                <span className="truncate">{t`全部生词`}</span>
                <span className="shrink-0 font-mono text-xs tabular-nums text-foreground-muted">
                  {tagStats.totalCount}
                </span>
              </button>

              {tagStats.untaggedCount > 0 && (
                <button
                  type="button"
                  data-testid="vocab-tag-filter-untagged"
                  aria-pressed={tagFilter === 'untagged'}
                  onClick={() => onChangeTagFilter('untagged')}
                  className={clsx(
                    NAV_BTN_BASE,
                    tagFilter === 'untagged'
                      ? 'bg-background-sunken border-border-accent text-primary-text font-semibold'
                      : 'border-transparent text-foreground-secondary hover:bg-background-hover hover:text-foreground font-medium',
                  )}
                >
                  <span className="truncate">{t`无标签`}</span>
                  <span className="shrink-0 font-mono text-xs tabular-nums text-foreground-muted">
                    {tagStats.untaggedCount}
                  </span>
                </button>
              )}

              {tagStats.tagCounts.map((item) => {
                const isActive = tagFilter === item.tag;
                return (
                  <button
                    key={item.tag}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => onChangeTagFilter(item.tag)}
                    className={clsx(
                      NAV_BTN_BASE,
                      isActive
                        ? 'bg-background-sunken border-border-accent text-primary-text font-semibold'
                        : 'border-transparent text-foreground-secondary hover:bg-background-hover hover:text-foreground font-medium',
                    )}
                  >
                    <span className="truncate"># {item.tag}</span>
                    <span className="shrink-0 font-mono text-xs tabular-nums text-foreground-muted">
                      {item.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 排序控制 */}
          <div className="shrink-0 flex flex-col gap-1.5">
            <div className="px-2 text-xs font-semibold uppercase tracking-wider text-foreground-muted">
              {t`排序方式`}
            </div>
            <fieldset
              aria-label={t`生词排序方式`}
              className="m-0 grid grid-cols-2 gap-1 rounded-control border border-split bg-background-sunken p-0.5"
            >
              <button
                type="button"
                data-testid="vocab-sort-time"
                aria-pressed={sort === 'time'}
                onClick={() => onChangeSort('time')}
                className={clsx(
                  'rounded-chip px-2 py-1 text-xs transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring',
                  sort === 'time'
                    ? 'bg-canvas text-primary-text font-semibold shadow-canvas'
                    : 'text-foreground-secondary hover:text-foreground',
                )}
              >
                {t`收藏时间`}
              </button>
              <button
                type="button"
                data-testid="vocab-sort-alpha"
                aria-pressed={sort === 'alpha'}
                onClick={() => onChangeSort('alpha')}
                className={clsx(
                  'rounded-chip px-2 py-1 text-xs transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring',
                  sort === 'alpha'
                    ? 'bg-canvas text-primary-text font-semibold shadow-canvas'
                    : 'text-foreground-secondary hover:text-foreground',
                )}
              >
                {t`字母顺序`}
              </button>
            </fieldset>
          </div>

          {/* 底部危险动作：清空生词本 */}
          <div className="pt-2 border-t border-split shrink-0">
            <button
              type="button"
              data-testid="sidebar-clear-vocab-btn"
              disabled={vocabTotal === 0}
              onClick={onRequestClearAll}
              className={clsx(
                'flex h-8 w-full items-center justify-center gap-1.5 rounded-control border bg-transparent text-xs font-medium transition-[background-color,border-color,color] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring',
                vocabTotal === 0
                  ? 'border-transparent text-foreground-muted opacity-50 cursor-not-allowed'
                  : 'border-transparent text-foreground-secondary cursor-pointer hover:border-danger-border hover:bg-danger-soft hover:text-danger',
              )}
            >
              <Icon glyph={Trash2} size="sm" className="text-xs" />
              <span>{t`清空生词本`}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 min-h-0 flex-col gap-3 overflow-hidden">
          <div className="flex flex-col gap-0.5">
            <div className="px-2 pb-1 text-xs font-semibold uppercase tracking-wider text-foreground-muted">
              {t`按处理方式筛选`}
            </div>
            <button
              type="button"
              aria-pressed={glossaryActionFilter === 'all'}
              onClick={() => onChangeGlossaryActionFilter('all')}
              className={clsx(
                NAV_BTN_BASE,
                glossaryActionFilter === 'all'
                  ? 'bg-background-sunken border-border-accent text-primary-text font-semibold'
                  : 'border-transparent text-foreground-secondary hover:bg-background-hover hover:text-foreground font-medium',
              )}
            >
              <span className="truncate">{t`全部规则`}</span>
              <span className="shrink-0 font-mono text-xs tabular-nums text-foreground-muted">
                {glossaryTotal}
              </span>
            </button>

            <button
              type="button"
              aria-pressed={glossaryActionFilter === 'keep'}
              onClick={() => onChangeGlossaryActionFilter('keep')}
              className={clsx(
                NAV_BTN_BASE,
                glossaryActionFilter === 'keep'
                  ? 'bg-background-sunken border-border-accent text-primary-text font-semibold'
                  : 'border-transparent text-foreground-secondary hover:bg-background-hover hover:text-foreground font-medium',
              )}
            >
              <span className="truncate">{t`保持不译`}</span>
              <span className="shrink-0 font-mono text-xs tabular-nums text-foreground-muted">
                {glossaryKeepCount}
              </span>
            </button>

            <button
              type="button"
              aria-pressed={glossaryActionFilter === 'translate'}
              onClick={() => onChangeGlossaryActionFilter('translate')}
              className={clsx(
                NAV_BTN_BASE,
                glossaryActionFilter === 'translate'
                  ? 'bg-background-sunken border-border-accent text-primary-text font-semibold'
                  : 'border-transparent text-foreground-secondary hover:bg-background-hover hover:text-foreground font-medium',
              )}
            >
              <span className="truncate">{t`固定译法`}</span>
              <span className="shrink-0 font-mono text-xs tabular-nums text-foreground-muted">
                {glossaryTranslateCount}
              </span>
            </button>
          </div>

          <div className="mt-auto rounded-control border border-split bg-background-sunken p-2.5 text-xs leading-relaxed text-foreground-secondary">
            {t`术语规则仅作用于句段翻译；修改后对新的翻译生效，进行中的请求不受影响。`}
          </div>
        </div>
      )}
    </div>
  );
};

// 4. Props 类型定义
export interface VocabularySidebarContextProps {
  activeSubView: VocabSubView;
  onChangeSubView: (view: VocabSubView) => void;
  vocabTotal: number;
  glossaryTotal: number;
  tagFilter: VocabTagFilter;
  onChangeTagFilter: (tag: VocabTagFilter) => void;
  tagStats: VocabTagStats;
  sort: VocabSortMode;
  onChangeSort: (sort: VocabSortMode) => void;
  onRequestClearAll: () => void;
  glossaryActionFilter: GlossaryActionFilter;
  onChangeGlossaryActionFilter: (filter: GlossaryActionFilter) => void;
  glossaryKeepCount: number;
  glossaryTranslateCount: number;
}

// 5. 导出与 Memo
export const VocabularySidebarContext = memo(_VocabularySidebarContext);
