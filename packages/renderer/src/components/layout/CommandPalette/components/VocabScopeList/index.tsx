import type { VocabularyRecordDto } from '@app/shared/schemas/vocabulary';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Skeleton } from 'antd';
import { clsx } from 'clsx';
import { ArrowRight, Star } from 'lucide-react';
import { memo } from 'react';
import { EllipsisText } from '@/components/ui/EllipsisText';
import { EmptyState } from '@/components/ui/EmptyState';
import { Icon } from '@/components/ui/Icon';
import {
  PALETTE_LIST_CLASS,
  paletteIconBoxClass,
  paletteRowDescriptionClass,
  paletteRowStateClass,
  paletteRowTitleClass,
} from '../../lib/palette-visual';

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
          className="no-drag shrink-0 flex items-center justify-between border-b border-split bg-background-sunken px-3.5 py-2 text-xs text-foreground-muted"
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
          className={PALETTE_LIST_CLASS}
        >
          {loading && total === 0 ? (
            <div className="px-2 py-3">
              <Skeleton active={false} title={false} paragraph={{ rows: 5 }} />
            </div>
          ) : total === 0 ? (
            <EmptyState
              className="h-full justify-center"
              title={t`生词本暂无收藏`}
              description={t`在划词卡片或翻译工作台收藏单词后，可在此快速检索定位。`}
            />
          ) : items.length === 0 ? (
            <EmptyState
              className="h-full justify-center"
              title={t`未找到匹配的生词`}
              description={t`试试更短的关键词，或按 # 重新检索。`}
            />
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
                    className={paletteRowStateClass({ isActive })}
                  >
                    <span aria-hidden="true" className={paletteIconBoxClass(isActive)}>
                      <Icon glyph={Star} size="sm" fill="currentColor" className="text-xs" />
                    </span>

                    <div className="flex flex-1 min-w-0 flex-col gap-0.5">
                      {/* 单词与标签同行：标签紧跟词后，不再单独占一行右侧栏 */}
                      <div className="flex items-baseline gap-1.5 min-w-0">
                        <EllipsisText
                          tooltip={record.word}
                          className={clsx(paletteRowTitleClass(isActive), 'flex-1')}
                        >
                          {record.word}
                        </EllipsisText>
                        {visibleTags.map((tag) => (
                          <span
                            key={tag}
                            className="shrink-0 rounded-chip bg-background-sunken px-1.5 py-0.5 text-xs leading-none text-foreground-secondary"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                      {preview && (
                        <span className={paletteRowDescriptionClass(isActive)}>{preview}</span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <Icon
                        glyph={ArrowRight}
                        size="sm"
                        className="text-xs text-foreground-muted"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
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
