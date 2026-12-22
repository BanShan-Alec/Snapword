import type { TranslationHistoryItem } from '@app/shared/schemas/history';
import type { PageTranslationHistoryItem } from '@app/shared/schemas/page-translation-history';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Skeleton, Tooltip } from 'antd';
import { clsx } from 'clsx';
import { AlignLeft, Book, CircleAlert, ExternalLink, Globe, Trash2 } from 'lucide-react';
import { memo } from 'react';
import { EllipsisText } from '@/components/ui/EllipsisText';
import { EmptyState } from '@/components/ui/EmptyState';
import { Icon } from '@/components/ui/Icon';
import { StatusTag } from '@/components/ui/StatusTag';
import { historyAbortText } from '@/lib/history-abort-copy';
import { formatHistoryPreview } from '@/lib/history-preview';
import {
  PAGE_TRANSLATION_STATUS_TONES,
  pageTranslationCostText,
  pageTranslationStatusLabel,
} from '@/lib/page-translation-history';
import {
  formatHistoryTime,
  groupHistoryByDay,
  type HistoryModeFilter,
  type HistorySourceFilter,
} from '../../lib/palette';
import {
  PALETTE_GROUP_TITLE_CLASS,
  PALETTE_LIST_CLASS,
  paletteIconBoxClass,
  paletteRightGroupClass,
  paletteRowDescriptionClass,
  paletteRowStateClass,
  paletteRowTitleClass,
  paletteSubPillClass,
} from '../../lib/palette-visual';

// 1. 私有常量
const TOOLTIP_CLASS_NAMES = { root: 'no-drag' } as const;

// 2. 可抽离的纯逻辑/子渲染函数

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
    pageItems = [],
    pageTotal = 0,
    pageMaxItems = 0,
    pageLoading = false,
    onOpenPageItem,
  } = props;

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const hasActiveFilters = modeFilter !== 'all' || sourceFilter !== 'all';
  const hasRowActions = Boolean(onDeleteItem);
  const dayGroups = groupHistoryByDay(items, nowMs, {
    today: t`今天`,
    yesterday: t`昨天`,
  });

  // 为每条记录分配稳定的扁平列表索引，用于 aria-activedescendant 与键盘上下定位
  // 网页翻译记录（只读分组）置顶，先占前 N 个下标，其后才是划词 / 工作台历史
  const flatIndexById = new Map<string, number>();
  const pageFlatIndexById = new Map<string, number>();
  let cursor = 0;
  for (const item of pageItems) {
    pageFlatIndexById.set(item.recordId, cursor);
    cursor += 1;
  }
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
          className="no-drag shrink-0 flex items-center justify-between gap-2 border-b border-split bg-background-sunken px-3.5 py-2"
        >
          <div className="flex min-w-0 items-center gap-1.5">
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
                  className={paletteSubPillClass(modeFilter === opt.key)}
                >
                  {opt.label}
                </button>
              ))}
            </fieldset>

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
                  className={paletteSubPillClass(sourceFilter === opt.key)}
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
              {items.length !== total ? `${items.length} / ${maxItems}` : `${total} / ${maxItems}`}
            </span>
            <Button
              type="text"
              size="small"
              data-testid="history-clear-btn"
              onClick={onRequestClear}
              className="no-drag text-xs text-danger font-semibold hover:bg-danger-soft hover:text-danger"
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
            <Icon glyph={CircleAlert} size="sm" className="shrink-0 text-danger" />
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
          aria-label={t`翻译历史与网页翻译记录列表`}
          className={PALETTE_LIST_CLASS}
        >
          {/* 网页翻译记录：只读分组置顶（桌面端不承载网页翻译控制，仅核对消耗） */}
          <div className="mb-2">
            <div
              className={clsx(PALETTE_GROUP_TITLE_CLASS, 'flex items-center justify-between gap-2')}
            >
              <span>{t`网页翻译记录`}</span>
              {pageTotal > 0 && (
                <span
                  data-testid="palette-page-history-stats"
                  className="font-mono text-xs font-normal tabular-nums text-foreground-muted"
                >
                  {`${pageItems.length} / ${pageMaxItems}`}
                </span>
              )}
            </div>
            {pageLoading && pageItems.length === 0 ? (
              <div className="px-2 py-2">
                <Skeleton active={false} title={false} paragraph={{ rows: 2 }} />
              </div>
            ) : pageItems.length === 0 ? (
              <div data-testid="palette-page-history-empty" className="px-2.5 pb-2">
                {pageTotal > 0 ? (
                  // 有记录但关键词过滤后无匹配：不得误报成「暂无记录」
                  <EmptyState
                    title={t`未找到匹配的网页翻译记录`}
                    description={t`换个关键词再试一次`}
                  />
                ) : (
                  <EmptyState
                    title={t`暂无网页翻译记录`}
                    description={t`在浏览器扩展中翻译网页后，消耗将记录于此`}
                  />
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-0.5">
                {pageItems.map((item) => {
                  const flatIndex = pageFlatIndexById.get(item.recordId) ?? -1;
                  const isActive = flatIndex === activeIndex;

                  return (
                    <div
                      key={item.recordId}
                      id={`palette-option-${flatIndex}`}
                      role="option"
                      tabIndex={-1}
                      aria-selected={isActive}
                      data-testid="palette-page-history-item"
                      data-page-id={item.recordId}
                      data-active={isActive ? 'true' : 'false'}
                      data-status={item.status}
                      onMouseEnter={() => onHoverIndex(flatIndex)}
                      onClick={() => onOpenPageItem?.(item)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          onOpenPageItem?.(item);
                        }
                      }}
                      className={paletteRowStateClass({ isActive })}
                    >
                      <span aria-hidden="true" className={paletteIconBoxClass(isActive)}>
                        <Icon glyph={Globe} size="sm" className="text-xs" />
                      </span>

                      <div className="flex flex-1 min-w-0 flex-col gap-0.5">
                        <div className="flex items-baseline gap-2 min-w-0">
                          <EllipsisText
                            tooltip={item.title}
                            className={clsx(paletteRowTitleClass(isActive), 'flex-1')}
                          >
                            {item.title}
                          </EllipsisText>
                          <StatusTag tone={PAGE_TRANSLATION_STATUS_TONES[item.status]}>
                            {pageTranslationStatusLabel(item.status)}
                          </StatusTag>
                        </div>
                        <span className={paletteRowDescriptionClass(isActive)}>
                          {pageTranslationCostText(item)}
                        </span>
                      </div>

                      {/* 右侧区：只读条目无删除动作，常驻来源外链入口 */}
                      <span
                        className={paletteRightGroupClass({
                          mode: 'meta',
                          isActive,
                          hasActions: false,
                        })}
                      >
                        <Tooltip placement="left" classNames={TOOLTIP_CLASS_NAMES} title={item.url}>
                          <button
                            type="button"
                            data-testid="palette-page-history-source-link"
                            data-page-url={item.url}
                            aria-label={t`打开来源页面`}
                            onClick={(event) => {
                              event.stopPropagation();
                              onOpenPageItem?.(item);
                            }}
                            className="no-drag inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-chip text-foreground-muted transition-colors duration-150 hover:text-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                          >
                            <Icon glyph={ExternalLink} size="sm" />
                          </button>
                        </Tooltip>
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {loading && total === 0 ? (
            <div className="px-2 py-3">
              <Skeleton active={false} title={false} paragraph={{ rows: 5 }} />
            </div>
          ) : total === 0 ? (
            <EmptyState
              className="h-full justify-center"
              title={t`暂无翻译历史`}
              description={t`划词取词或在工作台翻译后，最近 ${maxItems} 条记录将自动留存于此。`}
            />
          ) : dayGroups.length === 0 ? (
            <EmptyState
              className="h-full justify-center"
              title={t`未找到匹配的历史记录`}
              action={
                hasActiveFilters ? (
                  <Button size="small" onClick={handleResetFilters} className="no-drag">
                    {t`重置筛选条件`}
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="pb-4">
              {dayGroups.map((group) => (
                <div key={group.key} className="mb-2 last:mb-0">
                  <div className={PALETTE_GROUP_TITLE_CLASS}>{group.label}</div>
                  <div className="flex flex-col gap-0.5">
                    {group.items.map((item) => {
                      const flatIndex = flatIndexById.get(item.id) ?? -1;
                      const isActive = flatIndex === activeIndex;
                      // 已终止记录可能没有部分译文：回退展示终止原因，避免描述行空白（spec #93）
                      const preview = formatHistoryPreview(item, historyAbortText());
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
                          data-status={item.status ?? 'completed'}
                          onMouseEnter={() => onHoverIndex(flatIndex)}
                          onClick={() => onSelectItem(item)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              onSelectItem(item);
                            }
                          }}
                          className={paletteRowStateClass({ isActive })}
                        >
                          <span aria-hidden="true" className={paletteIconBoxClass(isActive)}>
                            {item.mode === 'word' ? (
                              <Icon glyph={Book} size="sm" className="text-xs" />
                            ) : (
                              <Icon glyph={AlignLeft} size="sm" className="text-xs" />
                            )}
                          </span>

                          <div className="flex flex-1 min-w-0 flex-col gap-0.5">
                            <div className="flex items-baseline gap-2 min-w-0">
                              <EllipsisText
                                tooltip={item.text}
                                className={clsx(paletteRowTitleClass(isActive), 'flex-1')}
                              >
                                {item.text}
                              </EllipsisText>
                              {item.status === 'aborted' && (
                                <StatusTag tone="warning">{t`已终止`}</StatusTag>
                              )}
                            </div>
                            {preview && (
                              <span className={paletteRowDescriptionClass(isActive)}>
                                {preview}
                              </span>
                            )}
                          </div>

                          {/* 右侧区：静息展示来源与时间，悬停/激活原地换成删除动作 */}
                          <span
                            className={paletteRightGroupClass({
                              mode: 'meta',
                              isActive,
                              hasActions: hasRowActions,
                            })}
                          >
                            <span
                              className={clsx(
                                'rounded-chip px-1.5 py-0.5 text-xs font-medium leading-none',
                                isCapture
                                  ? 'bg-[var(--color-source-capture-bg)] text-[var(--color-source-capture-text)]'
                                  : 'bg-background-sunken text-foreground-secondary',
                              )}
                            >
                              {isCapture ? t`划词` : t`手动`}
                            </span>
                            <span className="font-mono text-xs tabular-nums text-foreground-muted">
                              {timeLabel}
                            </span>
                          </span>
                          <span
                            className={paletteRightGroupClass({
                              mode: 'actions',
                              isActive,
                              hasActions: hasRowActions,
                            })}
                          >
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
                                icon={<Icon glyph={Trash2} size="sm" />}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  onDeleteItem(item.id);
                                }}
                                className="no-drag text-foreground-muted hover:text-danger"
                              />
                            </Tooltip>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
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
  /** 网页翻译记录（只读分组，置于列表顶部；缺省视为无记录） */
  pageItems?: readonly PageTranslationHistoryItem[];
  pageTotal?: number;
  pageMaxItems?: number;
  pageLoading?: boolean;
  /** 打开来源页面外链（桌面端不做任何网页翻译控制） */
  onOpenPageItem?: (item: PageTranslationHistoryItem) => void;
}

// 5. 导出与 Memo
export const HistoryScopeList = memo(_HistoryScopeList);
