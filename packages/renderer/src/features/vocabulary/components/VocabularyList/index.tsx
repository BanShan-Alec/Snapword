import { BookOutlined } from '@ant-design/icons';
import type { VocabularyRecordDto } from '@app/shared/schemas/vocabulary';
import { Empty, Tag } from 'antd';
import type React from 'react';

export interface VocabularyListProps {
  words: VocabularyRecordDto[];
  loading: boolean;
  selectedId?: number | null;
  onSelect?: (record: VocabularyRecordDto) => void;
  onDeleteWord: (record: VocabularyRecordDto) => void;
}

export const VocabularyList: React.FC<VocabularyListProps> = ({
  words,
  loading,
  selectedId,
  onSelect,
}) => {
  if (loading && words.length === 0) {
    return (
      <div className="flex flex-col gap-2 py-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-11 rounded-control bg-background-sunken/60" />
        ))}
      </div>
    );
  }

  if (words.length === 0) {
    return (
      <div className="py-14 text-center">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={
            <div className="flex flex-col gap-1 text-sm text-foreground-secondary">
              <span className="font-medium text-foreground">还没有收藏的单词</span>
              <span>在翻译卡片或翻译页点击 ☆ 即可收藏至生词本</span>
            </div>
          }
        />
      </div>
    );
  }

  return (
    <div className="flex max-h-[60vh] flex-col gap-1 overflow-y-auto">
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
            onClick={() => onSelect?.(item)}
            className={`flex items-center gap-2 rounded-control px-2 py-2 text-left transition-colors ${
              active ? 'bg-primary/10 border border-primary/30' : 'hover:bg-background-sunken'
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
                <Tag key={tg} color="blue" className="ml-1 text-xs">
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
