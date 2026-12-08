import type { TermDto } from '@app/shared/schemas/terms';
import type { VocabularyRecordDto } from '@app/shared/schemas/vocabulary';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { useEffect, useRef, useState } from 'react';
import { SidebarSlot } from '@/components/layout/Sidebar/SidebarSlotContext';
import { ClearVocabularyModal } from './components/ClearVocabularyModal';
import { DeleteConfirmModal } from './components/DeleteConfirmModal';
import { GlossaryPanel } from './components/GlossaryPanel';
import { VocabularyDetail } from './components/VocabularyDetail';
import { VocabularyList } from './components/VocabularyList';
import { VocabularySidebarContext } from './components/VocabularySidebarContext';
import { VocabularyUndoBar } from './components/VocabularyUndoBar';
import { useGlossary } from './hooks/useGlossary';
import { useUndoBar } from './hooks/useUndoBar';
import { useVocabulary } from './hooks/useVocabulary';
import {
  parseVocabSubView,
  readAndClearVocabTab,
  VOCAB_FOCUS_EVENT,
  VOCAB_TAB_EVENT,
  type VocabFocusPayload,
  type VocabSubView,
} from './lib/vocabularyHelpers';

// 1. 私有常量
type PendingDeleteTarget =
  | { kind: 'vocab-single'; record: VocabularyRecordDto }
  | { kind: 'vocab-batch'; ids: number[]; sampleWords: string[] }
  | { kind: 'term-single'; record: TermDto }
  | { kind: 'term-batch'; ids: number[]; sampleTerms: string[] }
  | null;

// 2. 可抽离的纯逻辑/子渲染函数
function resolveConfirmModalCopy(target: PendingDeleteTarget): {
  title: string;
  scopeDescription: string;
  confirmLabel: string;
} {
  if (!target) {
    return { title: '', scopeDescription: '', confirmLabel: '' };
  }
  switch (target.kind) {
    case 'vocab-single':
      return {
        title: t`确认删除该生词？`,
        scopeDescription: t`即将移除生词「${target.record.word}」及其收藏语境与标签记录。`,
        confirmLabel: t`确认删除`,
      };
    case 'vocab-batch': {
      const preview = target.sampleWords.slice(0, 3).join('、');
      const suffix = target.ids.length > 3 ? t` 等 ${target.ids.length} 个生词` : '';
      return {
        title: t`确认批量删除 ${target.ids.length} 个生词？`,
        scopeDescription: t`即将移除「${preview}」${suffix}及其收藏语境记录。`,
        confirmLabel: t`确认批量删除`,
      };
    }
    case 'term-single':
      return {
        title: t`确认删除该术语规则？`,
        scopeDescription: t`即将移除术语规则「${target.record.term}」，后续翻译将不再应用该约束。`,
        confirmLabel: t`确认删除`,
      };
    case 'term-batch': {
      const preview = target.sampleTerms.slice(0, 3).join('、');
      const suffix = target.ids.length > 3 ? t` 等 ${target.ids.length} 条规则` : '';
      return {
        title: t`确认批量删除 ${target.ids.length} 条术语规则？`,
        scopeDescription: t`即将移除「${preview}」${suffix}，后续翻译将不再应用这些约束。`,
        confirmLabel: t`确认批量删除`,
      };
    }
  }
}

// 3. 组件本体
export function VocabularyFeature() {
  useLingui();

  // ① 变量声明、解构

  // ② 组件状态
  const [subView, setSubView] = useState<VocabSubView>(() => readAndClearVocabTab());
  const [pendingDelete, setPendingDelete] = useState<PendingDeleteTarget>(null);
  const [clearModalOpen, setClearModalOpen] = useState(false);

  // ③ 网络IO / 领域 Hooks
  const undoBar = useUndoBar();

  const vocab = useVocabulary({
    onUndoStarted: undoBar.startUndo,
    onWordResaved: undoBar.dismissIfWordResaved,
  });

  const glossary = useGlossary({
    onUndoStarted: undoBar.startUndo,
  });

  const focusWordRef = useRef(vocab.focusWord);
  useEffect(() => {
    focusWordRef.current = vocab.focusWord;
  }, [vocab.focusWord]);

  // ④ 数据转换 / 派生
  const confirmCopy = resolveConfirmModalCopy(pendingDelete);

  // ⑤ 逻辑处理函数
  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    const current = pendingDelete;
    setPendingDelete(null);

    switch (current.kind) {
      case 'vocab-single':
        await vocab.handleDeleteWord(current.record);
        break;
      case 'vocab-batch':
        await vocab.handleBatchDelete(current.ids);
        break;
      case 'term-single':
        await glossary.handleDeleteTerms(current.record.id, current.record.term);
        break;
      case 'term-batch':
        await glossary.handleDeleteTerms(current.ids);
        break;
    }
  };

  const handleConfirmClearAll = async () => {
    setClearModalOpen(false);
    await vocab.handleClearAll();
  };

  const handleUndoClick = async () => {
    const restoredDomain = await undoBar.handleUndo();
    if (restoredDomain === 'vocabulary') {
      await vocab.refresh();
    } else if (restoredDomain === 'glossary') {
      await glossary.refresh();
    }
  };

  // ⑥ 组件 Effect
  // 监听来自设置页或 Ctrl+P 命令面板的深链事件（#37 / #38）
  useEffect(() => {
    const onTabEvent = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      const nextTab = parseVocabSubView(detail);
      if (nextTab) {
        setSubView(nextTab);
      }
    };

    const onFocusEvent = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (detail && typeof detail === 'object') {
        const payload = detail as VocabFocusPayload;
        setSubView('words');
        focusWordRef.current({
          id: typeof payload.id === 'number' ? payload.id : undefined,
          word: typeof payload.word === 'string' ? payload.word : undefined,
        });
      }
    };

    window.addEventListener(VOCAB_TAB_EVENT, onTabEvent);
    window.addEventListener(VOCAB_FOCUS_EVENT, onFocusEvent);
    return () => {
      window.removeEventListener(VOCAB_TAB_EVENT, onTabEvent);
      window.removeEventListener(VOCAB_FOCUS_EVENT, onFocusEvent);
    };
  }, []);

  // ⑦ 组件渲染
  return (
    <>
      <SidebarSlot>
        <VocabularySidebarContext
          activeSubView={subView}
          onChangeSubView={setSubView}
          vocabTotal={vocab.totalCount}
          glossaryTotal={glossary.totalCount}
          tagFilter={vocab.tagFilter}
          onChangeTagFilter={vocab.setTagFilter}
          tagStats={vocab.tagStats}
          sort={vocab.sort}
          onChangeSort={vocab.setSort}
          onRequestClearAll={() => setClearModalOpen(true)}
          glossaryActionFilter={glossary.actionFilter}
          onChangeGlossaryActionFilter={glossary.setActionFilter}
          glossaryKeepCount={glossary.keepCount}
          glossaryTranslateCount={glossary.translateCount}
        />
      </SidebarSlot>

      <div
        data-testid="vocabulary-view"
        className="h-full w-full min-h-0 min-w-0 flex overflow-hidden"
      >
        {subView === 'words' ? (
          <div className="flex flex-1 min-h-0 min-w-0 overflow-hidden">
            <VocabularyList
              words={vocab.filteredWords}
              totalCount={vocab.totalCount}
              loading={vocab.loading}
              search={vocab.search}
              onSearchChange={vocab.handleSearchChange}
              tagFilter={vocab.tagFilter}
              selectedId={vocab.selectedWord?.id ?? null}
              flashingId={vocab.flashingId}
              batchMode={vocab.batchMode}
              selectedIds={vocab.selectedIds}
              onToggleBatchMode={vocab.handleToggleBatchMode}
              onToggleBatchSelect={vocab.toggleBatchSelect}
              onToggleSelectAll={vocab.toggleSelectAllFiltered}
              onRequestBatchDelete={() =>
                setPendingDelete({
                  kind: 'vocab-batch',
                  ids: vocab.selectedIds,
                  sampleWords: vocab.words
                    .filter((w) => vocab.selectedIds.includes(w.id))
                    .map((w) => w.word),
                })
              }
              onResetFilters={vocab.handleResetFilters}
              onSelect={(record) => vocab.setSelectedId(record.id)}
            />
            <VocabularyDetail
              word={vocab.selectedWord}
              onRequestDelete={(record) => setPendingDelete({ kind: 'vocab-single', record })}
              onUpdateTags={vocab.handleUpdateTags}
            />
          </div>
        ) : (
          <GlossaryPanel
            terms={glossary.filteredTerms}
            allTerms={glossary.terms}
            totalCount={glossary.totalCount}
            loading={glossary.loading}
            isSaving={glossary.isSaving}
            search={glossary.search}
            onSearchChange={glossary.handleSearchChange}
            selectedIds={glossary.selectedIds}
            onToggleSelectId={glossary.toggleSelectId}
            onToggleSelectAll={glossary.toggleSelectAllFiltered}
            onResetFilters={glossary.handleResetFilters}
            onSaveTerm={glossary.handleSaveTerm}
            onToggleEnabled={glossary.handleToggleEnabled}
            onRequestDeleteSingle={(record) => setPendingDelete({ kind: 'term-single', record })}
            onRequestDeleteBatch={() =>
              setPendingDelete({
                kind: 'term-batch',
                ids: glossary.selectedIds,
                sampleTerms: glossary.terms
                  .filter((item) => glossary.selectedIds.includes(item.id))
                  .map((item) => item.term),
              })
            }
            onChangeSubView={setSubView}
          />
        )}
      </div>

      <DeleteConfirmModal
        open={pendingDelete !== null}
        title={confirmCopy.title}
        scopeDescription={confirmCopy.scopeDescription}
        confirmLabel={confirmCopy.confirmLabel}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => void handleConfirmDelete()}
      />

      <ClearVocabularyModal
        open={clearModalOpen}
        totalCount={vocab.totalCount}
        onCancel={() => setClearModalOpen(false)}
        onConfirm={() => void handleConfirmClearAll()}
      />

      <VocabularyUndoBar undoState={undoBar.undoState} onUndo={() => void handleUndoClick()} />
    </>
  );
}
