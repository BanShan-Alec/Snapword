import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type React from 'react';
import { useState } from 'react';
import { AppCard } from '@/components/ui/AppCard';
import { VocabularyDetail } from './components/VocabularyDetail';
import { VocabularyList } from './components/VocabularyList';
import { VocabularyToolbar } from './components/VocabularyToolbar';
import { VocabularyUndoBar } from './components/VocabularyUndoBar';
import { useVocabulary } from './hooks/useVocabulary';

export const VocabularyFeature: React.FC = () => {
  useLingui();
  const {
    words,
    total,
    loading,
    search,
    setSearch,
    selectedTag,
    setSelectedTag,
    availableTags,
    sort,
    setSort,
    undoState,
    handleDeleteWord,
    handleUndo,
    handleClearAll,
    handleExportCsv,
  } = useVocabulary();

  const [selectedId, setSelectedId] = useState<number | null>(null);

  const selectedWord = words.find((w) => w.id === selectedId) ?? words[0] ?? null;

  return (
    <>
      <div className="grid grid-cols-1 lg:grid-cols-[2fr_3fr] gap-4 items-start">
        {/* 左栏：工具栏 + 紧凑列表 */}
        <AppCard
          title={t`生词本`}
          extra={
            <div className="flex items-center gap-2 text-xs text-foreground-secondary">
              <span>
                {t`已收藏`} <strong className="text-primary font-semibold">{total}</strong> {t`词`}
              </span>
            </div>
          }
        >
          <div className="flex flex-col gap-3">
            <VocabularyToolbar
              total={total}
              search={search}
              onSearchChange={setSearch}
              selectedTag={selectedTag}
              onTagChange={setSelectedTag}
              availableTags={availableTags}
              sort={sort}
              onSortChange={setSort}
              onExportCsv={handleExportCsv}
              onClearAll={handleClearAll}
            />
            <VocabularyList
              words={words}
              loading={loading}
              selectedId={selectedWord?.id ?? null}
              onSelect={(record) => setSelectedId(record.id)}
              onDeleteWord={handleDeleteWord}
            />
          </div>
        </AppCard>

        {/* 右栏：详情 */}
        <AppCard title={t`详情`}>
          <VocabularyDetail word={selectedWord} onDeleteWord={handleDeleteWord} />
        </AppCard>
      </div>

      {/* 5 秒软删除撤销 Bar (IA-37/38/39/40) */}
      <VocabularyUndoBar undoState={undoState} onUndo={handleUndo} />
    </>
  );
};

export default VocabularyFeature;
