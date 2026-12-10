import type { VocabularyRecordDto } from '@app/shared/schemas/vocabulary';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Input } from 'antd';
import { clsx } from 'clsx';
import { Search } from 'lucide-react';
import { memo } from 'react';
import { EllipsisText } from '@/components/ui/EllipsisText';
import { EmptyState } from '@/components/ui/EmptyState';
import { Icon } from '@/components/ui/Icon';
import type { VocabTagFilter } from '../../lib/vocabularyHelpers';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数
function formatActiveFilterLabel(tagFilter: VocabTagFilter): string {
  if (tagFilter === 'all') return t`全部标签`;
  if (tagFilter === 'untagged') return t`无标签`;
  return t`标签：${tagFilter}`;
}

// 3. 组件本体
const _VocabularyList = (props: VocabularyListProps) => {
  useLingui();

  // ① 变量声明、解构
  const {
    words,
    totalCount,
    loading,
    search,
    onSearchChange,
    tagFilter,
    selectedId,
    flashingId,
    onResetFilters,
    onSelect,
  } = props;

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const isEmptyLibrary = !loading && totalCount === 0 && !search && tagFilter === 'all';

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <aside
      data-testid="vocab-list-col"
      aria-label={t`生词列表`}
      className="w-[300px] shrink-0 border-r border-split bg-shell flex flex-col min-h-0"
    >
      {/* 空态隐藏无意义的筛选条（DESIGN.md §7） */}
      {!isEmptyLibrary && (
        <div className="shrink-0 flex flex-col gap-2.5 border-b border-split px-3.5 pt-3.5 pb-2.5">
          <Input
            size="middle"
            data-testid="vocab-search-input"
            prefix={<Icon glyph={Search} size="sm" className="text-foreground-muted" />}
            placeholder={t`搜索生词、释义或标签...`}
            allowClear
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
          />

          <div className="flex items-center justify-between gap-2 text-xs text-foreground-muted">
            <span className="tabular-nums truncate" data-testid="vocab-list-count">
              {t`显示 ${words.length} 个生词`}
            </span>
            <span className="truncate max-w-32 shrink-0">{formatActiveFilterLabel(tagFilter)}</span>
          </div>
        </div>
      )}

      {/* 列表体（唯一滚动区 + 底部淡出遮罩） */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        {loading && words.length === 0 ? (
          <div className="flex flex-col gap-2 p-3">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-14 rounded-row border border-split bg-background-sunken" />
            ))}
          </div>
        ) : isEmptyLibrary ? (
          <div className="flex flex-1 items-center justify-center px-4">
            <EmptyState
              title={t`还没有收藏的单词`}
              description={t`在翻译卡片或翻译工作台点击收藏图标即可加入生词本`}
            />
          </div>
        ) : words.length === 0 ? (
          <div className="flex flex-1 items-center justify-center px-4">
            <EmptyState
              title={t`没有匹配的生词`}
              description={t`当前搜索词或标签筛选条件下暂无结果`}
              action={
                <Button size="small" type="text" onClick={onResetFilters}>
                  {t`清除筛选`}
                </Button>
              }
            />
          </div>
        ) : (
          <div
            data-testid="vocab-scroll-list"
            className="flex-1 min-h-0 overflow-y-auto stable-scrollbar p-2 pb-6 flex flex-col gap-1"
          >
            {words.map((item) => {
              const active = item.id === selectedId;
              const flashing = item.id === flashingId;
              const summary = item.contextSense ?? item.senses[0]?.def ?? t`暂无释义预览`;

              return (
                <div
                  key={item.id}
                  data-testid={`vocab-row-${item.id}`}
                  className={clsx(
                    'flex items-start gap-2 rounded-row border px-2.5 py-2 transition-[background-color,border-color,box-shadow] duration-150',
                    flashing
                      ? 'bg-background-sunken border-primary shadow-canvas'
                      : active
                        ? 'bg-paper border-border-accent shadow-canvas'
                        : 'border-transparent hover:bg-paper hover:border-split',
                  )}
                >
                  <button
                    type="button"
                    aria-current={active ? 'true' : undefined}
                    onClick={() => onSelect(item)}
                    className="flex flex-1 min-w-0 flex-col gap-1 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring rounded-control"
                  >
                    <div className="flex items-center justify-between gap-2 w-full">
                      <span className="truncate text-sm font-bold text-foreground">
                        {item.word}
                      </span>
                      {item.tags.length > 0 && (
                        <span className="inline-flex shrink-0 items-center gap-1">
                          {item.tags.slice(0, 2).map((tg) => (
                            <span
                              key={tg}
                              className="rounded-chip bg-background-sunken px-1.5 py-0.5 text-xs font-medium text-foreground-secondary"
                            >
                              {tg}
                            </span>
                          ))}
                        </span>
                      )}
                    </div>
                    <EllipsisText
                      tooltip={summary}
                      className="block w-full truncate text-xs text-foreground-secondary"
                    >
                      {summary}
                    </EllipsisText>
                  </button>
                </div>
              );
            })}
          </div>
        )}
        <div
          aria-hidden="true"
          style={{
            background: 'linear-gradient(to top, var(--color-bg-shell), transparent)',
          }}
          className="pointer-events-none absolute inset-x-0 bottom-0 h-5"
        />
      </div>
    </aside>
  );
};

// 4. Props 类型定义
export interface VocabularyListProps {
  words: VocabularyRecordDto[];
  totalCount: number;
  loading: boolean;
  search: string;
  onSearchChange: (value: string) => void;
  tagFilter: VocabTagFilter;
  selectedId: number | null;
  flashingId: number | null;
  onResetFilters: () => void;
  onSelect: (record: VocabularyRecordDto) => void;
}

// 5. 导出与 Memo
export const VocabularyList = memo(_VocabularyList);
