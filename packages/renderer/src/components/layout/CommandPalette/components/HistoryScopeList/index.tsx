import {
  AlignLeftOutlined,
  BookOutlined,
  DeleteOutlined,
  ExclamationCircleOutlined,
} from '@ant-design/icons';
import type { TranslationHistoryItem } from '@app/shared/schemas/history';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Empty, Skeleton, Tooltip } from 'antd';
import { clsx } from 'clsx';
import { memo } from 'react';
import { EllipsisText } from '@/components/ui/EllipsisText';
import {
  extractHistoryPreview,
  formatHistoryTime,
  groupHistoryByDay,
  type HistoryModeFilter,
  type HistorySourceFilter,
} from '../../lib/palette';

// 1. 私有常量
const TOOLTIP_CLASS_NAMES = { root: 'no-drag' } as const;

// 2. 可抽离的纯逻辑/子渲染函数
function renderFilterChipClass(active: boolean): string {
  return clsx(
    'no-drag inline-flex h-6 items-center rounded-chip px-2 text-xs transition-[background-color,border-color,color] duration-150 cursor-pointer',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring',
    active
      ? 'border border-border-accent bg-background-sunken text-primary-text font-semibold'
      : 'border border-transparent text-foreground-secondary hover:bg-background-hover hover:text-foreground font-medium',
  );
}

// 3. 组件本体
const _HistoryScopeList = (props: HistoryScopeListProps) => {
  useLingui();

  // ① 变量声明、解构
  const {
    items,
    total,
    maxItems,
    loading,
    nowMs,
    modeFilter,
    sourceFilter,
    activeIndex,
    clearConfirmOpen,
    clearing,
    onModeFilterChange,
    onSourceFilterChange,
    onRequestClear,
    onCancelClear,
    onConfirmClear,
    onSelectItem,
    onDeleteItem,
    onHoverIndex,
  } = props;

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const hasActiveFilters = modeFilter !== 'all' || sourceFilter !== 'all';
  const dayGroups = groupHistoryByDay(items, nowMs, {
    today: t`今天`,
    yesterday: t`昨天`,
  });

  // 为每条记录分配稳定的扁平列表索引，用于 aria-activedescendant 与键盘上下定位
  const flatIndexById = new Map<string, number>();
  let cursor = 0;
  for (const group of dayGroups) {
    for (const item of group.items) {
      flatIndexById.set(item.id, cursor);
      cursor += 1;
    }
  }

  const modeOptions: Array<{ key: HistoryModeFilter; label: string; testId: string }> = [
    { key: 'all', label: t`全部`, testId: 'history-filter-mode-all' },
    { key: 'word', label: t`单词`, testId: 'history-filter-mode-word' },
    { key: 'sentence', label: t`句子`, testId: 'history-filter-mode-sentence' },
  ];

  const sourceOptions: Array<{ key: HistorySourceFilter; label: string; testId: string }> = [
    { key: 'all', label: t`全部来源`, testId: 'history-filter-source-all' },
    { key: 'card', label: t`划词`, testId: 'history-filter-source-card' },
    { key: 'home', label: t`手动`, testId: 'history-filter-source-home' },
  ];

  // ⑤ 逻辑处理函数
  const handleResetFilters = () => {
    onModeFilterChange('all');
    onSourceFilterChange('all');
  };

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <div className="no-drag flex flex-1 min-h-0 flex-col overflow-hidden">
      {/* 筛选与 500 条统计栏：空态时隐藏无意义筛选条（DESIGN.md §7） */}
      {total > 0 && (
        <div
          data-testid="history-toolbar"
          className="no-drag shrink-0 flex items-center justify-between gap-2 border-b border-split bg-canvas px-4 py-2"
        >
          <div className="flex min-w-0 items-center gap-1">
            <fieldset
              aria-label={t`按类型筛选`}
              className="m-0 flex items-center gap-0.5 border-0 p-0"
            >
              {modeOptions.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  data-testid={opt.testId}
                  aria-pressed={modeFilter === opt.key}
                  onClick={() => onModeFilterChange(opt.key)}
                  className={renderFilterChipClass(modeFilter === opt.key)}
                >
                  {opt.label}
                </button>
              ))}
            </fieldset>

            <span aria-hidden="true" className="mx-1 h-3.5 w-px bg-split shrink-0" />

            <fieldset
              aria-label={t`按来源筛选`}
              className="m-0 flex items-center gap-0.5 border-0 p-0"
            >
              {sourceOptions.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  data-testid={opt.testId}
                  aria-pressed={sourceFilter === opt.key}
                  onClick={() => onSourceFilterChange(opt.key)}
                  className={renderFilterChipClass(sourceFilter === opt.key)}
                >
                  {opt.label}
                </button>
              ))}
            </fieldset>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span
              data-testid="history-stats"
              className="font-mono text-xs tabular-nums text-foreground-muted"
            >
              {items.length !== total
                ? `${items.length} / ${total} (${maxItems})`
                : `${total} / ${maxItems}`}
            </span>
            <Button
              type="text"
              size="small"
              data-testid="history-clear-btn"
              onClick={onRequestClear}
              className="no-drag text-xs text-foreground-secondary hover:text-danger"
            >
              {t`清空`}
            </Button>
          </div>
        </div>
      )}

      {/* 清空历史二次确认条（DESIGN.md §8：仅在确认动作升格为实心危险色） */}
      {clearConfirmOpen && total > 0 && (
        <div
          role="alertdialog"
          aria-label={t`确认清空翻译历史`}
          data-testid="history-clear-confirm"
          className="no-drag shrink-0 flex items-center justify-between gap-3 border-b border-danger-border bg-danger-soft px-4 py-2"
        >
          <div className="flex min-w-0 items-center gap-2 text-xs text-danger-text">
            <ExclamationCircleOutlined className="shrink-0 text-danger" />
            <span className="truncate">
              {t`确认清空全部 ${total} 条翻译历史？此操作不可撤销。`}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              size="small"
              data-testid="history-clear-cancel-btn"
              onClick={onCancelClear}
              className="no-drag"
            >
              {t`取消`}
            </Button>
            <Button
              size="small"
              type="primary"
              danger
              loading={clearing}
              data-testid="history-clear-confirm-btn"
              onClick={onConfirmClear}
              className="no-drag"
            >
              {t`确认清空`}
            </Button>
          </div>
        </div>
      )}

      {/* 历史列表主体（单滚动区 + 底部渐隐遮罩） */}
      <div className="relative flex-1 min-h-0 overflow-hidden flex flex-col">
        <div
          id="palette-listbox"
          role="listbox"
          aria-label={t`翻译历史列表`}
          className="no-drag flex-1 min-h-0 overflow-y-auto stable-scrollbar px-2.5 py-2"
        >
          {loading && total === 0 ? (
            <div className="px-2 py-3">
              <Skeleton active={false} title={false} paragraph={{ rows: 5 }} />
            </div>
          ) : total === 0 ? (
            <div className="flex h-full flex-col items-center justify-center py-10 text-center">
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t`暂无翻译历史`} />
              <p className="mt-1 max-w-sm text-xs text-foreground-muted">
                {t`划词取词或在工作台翻译后，最近 ${maxItems} 条记录将自动留存于此。`}
              </p>
            </div>
          ) : dayGroups.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center py-10 text-center">
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t`未找到匹配的历史记录`} />
              {hasActiveFilters && (
                <Button size="small" onClick={handleResetFilters} className="no-drag mt-2">
                  {t`重置筛选条件`}
                </Button>
              )}
            </div>
          ) : (
            <div className="pb-4">
              {dayGroups.map((group) => (
                <div key={group.key} className="mb-2 last:mb-0">
                  <div className="px-2.5 py-1 text-xs font-semibold text-foreground-muted">
                    {group.label}
                  </div>
                  <div className="flex flex-col gap-0.5">
                    {group.items.map((item) => {
                      const flatIndex = flatIndexById.get(item.id) ?? -1;
                      const isActive = flatIndex === activeIndex;
                      const preview = extractHistoryPreview(item);
                      const isCapture = item.source === 'card';
                      const timeLabel = formatHistoryTime(item.timestamp);

                      return (
                        <div
                          key={item.id}
                          id={`palette-option-${flatIndex}`}
                          role="option"
                          tabIndex={-1}
                          aria-selected={isActive}
                          data-testid="palette-history-item"
                          data-history-id={item.id}
                          data-active={isActive ? 'true' : 'false'}
                          onMouseEnter={() => onHoverIndex(flatIndex)}
                          onClick={() => onSelectItem(item)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              onSelectItem(item);
                            }
                          }}
                          className={clsx(
                            'no-drag group flex items-center gap-2.5 rounded-control px-2.5 py-2 transition-[background-color,border-color] duration-150 cursor-pointer',
                            isActive
                              ? 'bg-background-sunken ring-1 ring-inset ring-border-accent'
                              : 'hover:bg-background-hover',
                          )}
                        >
                          <span
                            aria-hidden="true"
                            className={clsx(
                              'flex h-7 w-7 shrink-0 items-center justify-center rounded-control border',
                              isActive
                                ? 'border-border-accent bg-canvas text-primary-text'
                                : 'border-split bg-background-sunken text-foreground-secondary',
                            )}
                          >
                            {item.mode === 'word' ? (
                              <BookOutlined className="text-xs" />
                            ) : (
                              <AlignLeftOutlined className="text-xs" />
                            )}
                          </span>

                          <div className="flex flex-1 min-w-0 flex-col gap-0.5">
                            <div className="flex items-baseline gap-2 min-w-0">
                              <EllipsisText
                                tooltip={item.text}
                                className="flex-1 truncate text-13 font-medium text-foreground"
                              >
                                {item.text}
                              </EllipsisText>
                            </div>
                            {preview && (
                              <span className="truncate text-xs text-foreground-secondary">
                                {preview}
                              </span>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <span
                              className={clsx(
                                'rounded-chip px-1.5 py-0.5 text-xs font-medium leading-none',
                                isCapture
                                  ? 'bg-[var(--color-source-capture-bg)] text-[var(--color-source-capture-text)]'
                                  : 'border border-split bg-background-sunken text-foreground-secondary',
                              )}
                            >
                              {isCapture ? t`划词` : t`手动`}
                            </span>
                            <span className="font-mono text-xs tabular-nums text-foreground-muted">
                              {timeLabel}
                            </span>
                            <Tooltip
                              placement="left"
                              classNames={TOOLTIP_CLASS_NAMES}
                              title={t`删除此条历史`}
                            >
                              <Button
                                type="text"
                                size="small"
                                data-testid="history-item-delete"
                                aria-label={t`删除此条历史`}
                                icon={<DeleteOutlined />}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  onDeleteItem(item.id);
                                }}
                                className={clsx(
                                  'no-drag text-foreground-muted hover:text-danger transition-opacity duration-150',
                                  isActive
                                    ? 'opacity-100'
                                    : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
                                )}
                              />
                            </Tooltip>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        <div aria-hidden="true" className="usb-scroll-fade usb-scroll-fade-bottom" />
      </div>
    </div>
  );
};

// 4. Props 类型定义
export interface HistoryScopeListProps {
  items: TranslationHistoryItem[];
  total: number;
  maxItems: number;
  loading: boolean;
  nowMs: number;
  modeFilter: HistoryModeFilter;
  sourceFilter: HistorySourceFilter;
  activeIndex: number;
  clearConfirmOpen: boolean;
  clearing: boolean;
  onModeFilterChange: (mode: HistoryModeFilter) => void;
  onSourceFilterChange: (source: HistorySourceFilter) => void;
  onRequestClear: () => void;
  onCancelClear: () => void;
  onConfirmClear: () => void;
  onSelectItem: (item: TranslationHistoryItem) => void;
  onDeleteItem: (id: string) => void;
  onHoverIndex: (index: number) => void;
}

// 5. 导出与 Memo
export const HistoryScopeList = memo(_HistoryScopeList);
