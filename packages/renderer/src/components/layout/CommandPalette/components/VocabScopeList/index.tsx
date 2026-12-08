import { ArrowRightOutlined, StarFilled } from '@ant-design/icons';
import type { VocabularyRecordDto } from '@app/shared/schemas/vocabulary';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Empty, Skeleton } from 'antd';
import { clsx } from 'clsx';
import { memo } from 'react';
import { EllipsisText } from '@/components/ui/EllipsisText';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数
function extractVocabPreview(record: VocabularyRecordDto): string {
  if (record.contextSense?.trim()) return record.contextSense.trim();
  const first = record.senses[0];
  if (!first) return '';
  return first.pos ? `${first.pos} ${first.def}` : first.def;
}

// 3. 组件本体
const _VocabScopeList = (props: VocabScopeListProps) => {
  useLingui();

  // ① 变量声明、解构
  const { items, total, loading, activeIndex, onHoverIndex, onSelectWord } = props;

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <div className="no-drag flex flex-1 min-h-0 flex-col overflow-hidden">
      {total > 0 && (
        <div
          data-testid="vocab-scope-header"
          className="no-drag shrink-0 flex items-center justify-between border-b border-split bg-canvas px-4 py-1.5 text-xs text-foreground-muted"
        >
          <span>{t`已收藏生词`}</span>
          <span className="font-mono tabular-nums">
            {items.length !== total ? `${items.length} / ${total}` : `${total}`}
          </span>
        </div>
      )}

      <div className="relative flex flex-1 min-h-0 flex-col overflow-hidden">
        <div
          id="palette-listbox"
          role="listbox"
          aria-label={t`生词本检索列表`}
          className="no-drag flex-1 min-h-0 overflow-y-auto stable-scrollbar px-2.5 py-2"
        >
          {loading && total === 0 ? (
            <div className="px-2 py-3">
              <Skeleton active={false} title={false} paragraph={{ rows: 5 }} />
            </div>
          ) : total === 0 ? (
            <div className="flex h-full flex-col items-center justify-center py-10 text-center">
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t`生词本暂无收藏`} />
              <p className="mt-1 max-w-sm text-xs text-foreground-muted">
                {t`在划词卡片或翻译工作台收藏单词后，可在此快速检索定位。`}
              </p>
            </div>
          ) : items.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center py-10">
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t`未找到匹配的生词`} />
            </div>
          ) : (
            <div className="flex flex-col gap-0.5 pb-4">
              {items.map((record, index) => {
                const isActive = index === activeIndex;
                const preview = extractVocabPreview(record);
                const visibleTags = record.tags.slice(0, 2);

                return (
                  <div
                    key={record.id}
                    id={`palette-option-${index}`}
                    role="option"
                    tabIndex={-1}
                    aria-selected={isActive}
                    data-testid="palette-vocab-item"
                    data-word={record.word}
                    data-active={isActive ? 'true' : 'false'}
                    onMouseEnter={() => onHoverIndex(index)}
                    onClick={() => onSelectWord(record)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        onSelectWord(record);
                      }
                    }}
                    className={clsx(
                      'no-drag flex items-center gap-2.5 rounded-control px-2.5 py-2 transition-[background-color,border-color] duration-150 cursor-pointer',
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
                          ? 'border-border-accent bg-canvas text-warning-icon'
                          : 'border-split bg-background-sunken text-warning-icon',
                      )}
                    >
                      <StarFilled className="text-xs" />
                    </span>

                    <div className="flex flex-1 min-w-0 flex-col gap-0.5">
                      <EllipsisText
                        tooltip={record.word}
                        className="truncate text-13 font-semibold text-foreground"
                      >
                        {record.word}
                      </EllipsisText>
                      {preview && (
                        <span className="truncate text-xs text-foreground-secondary">
                          {preview}
                        </span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {visibleTags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-chip border border-split bg-background-sunken px-1.5 py-0.5 text-xs text-foreground-secondary"
                        >
                          {tag}
                        </span>
                      ))}
                      <ArrowRightOutlined className="text-xs text-foreground-muted" />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <div aria-hidden="true" className="usb-scroll-fade usb-scroll-fade-bottom" />
      </div>
    </div>
  );
};

// 4. Props 类型定义
export interface VocabScopeListProps {
  items: VocabularyRecordDto[];
  total: number;
  loading: boolean;
  activeIndex: number;
  onHoverIndex: (index: number) => void;
  onSelectWord: (record: VocabularyRecordDto) => void;
}

// 5. 导出与 Memo
export const VocabScopeList = memo(_VocabScopeList);
