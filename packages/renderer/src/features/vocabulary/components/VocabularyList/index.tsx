import { BookOutlined } from '@ant-design/icons';
import type { VocabularyRecordDto } from '@app/shared/schemas/vocabulary';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Empty, Tag } from 'antd';
import { memo } from 'react';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数

// 3. 组件本体
const _VocabularyList = (props: VocabularyListProps) => {
  useLingui();
  // ① 变量声明、解构
  const { words, loading, selectedId, onSelect } = props;

  // ⑦ 组件渲染
  if (loading && words.length === 0) {
    return (
      <div className="flex flex-col gap-2 py-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-11 rounded-control bg-background-sunken" />
        ))}
      </div>
    );
  }

  if (words.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center py-8 text-center">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={
            <div className="flex flex-col gap-1 text-sm text-foreground-secondary">
              <span className="font-semibold text-foreground">{t`还没有收藏的单词`}</span>
              <span>{t`在翻译卡片或翻译页点击收藏图标即可收藏至生词本`}</span>
            </div>
          }
        />
      </div>
    );
  }

  return (
    <div className="flex flex-1 min-h-0 flex-col gap-1 overflow-y-auto pr-1">
      {words.map((item) => {
        const phonetic = item.phoneticUs
          ? `/${item.phoneticUs}/`
          : item.phoneticUk
            ? `/${item.phoneticUk}/`
            : '';
        const active = item.id === selectedId;
        return (
          <button
            key={item.id}
            type="button"
            aria-current={active ? 'true' : undefined}
            onClick={() => onSelect?.(item)}
            className={`flex items-center gap-2 rounded-control border px-2 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              active
                ? 'bg-primary/10 border-primary/30'
                : 'border-transparent hover:bg-background-sunken'
            }`}
          >
            <BookOutlined className="shrink-0 text-primary" />
            <span className="shrink-0 font-semibold text-foreground">{item.word}</span>
            {phonetic && (
              <span className="shrink-0 font-mono text-xs text-foreground-secondary">
                {phonetic}
              </span>
            )}
            <span className="flex-1 truncate">
              {item.tags.slice(0, 2).map((tg) => (
                <Tag key={tg} className="m-0 ml-1 text-xs">
                  {tg}
                </Tag>
              ))}
            </span>
          </button>
        );
      })}
    </div>
  );
};

// 4. Props 类型定义
export interface VocabularyListProps {
  words: VocabularyRecordDto[];
  loading: boolean;
  selectedId?: number | null;
  onSelect?: (record: VocabularyRecordDto) => void;
  onDeleteWord: (record: VocabularyRecordDto) => void;
}

// 5. 导出与 Memo
export const VocabularyList = memo(_VocabularyList);
