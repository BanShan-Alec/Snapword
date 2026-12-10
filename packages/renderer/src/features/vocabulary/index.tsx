import { useLingui } from '@lingui/react';
import { useEffect, useRef, useState } from 'react';
import { SidebarSlot } from '@/components/layout/Sidebar/SidebarSlotContext';
import { useGlossary } from '@/hooks/useGlossary';
import { ClearVocabularyModal } from './components/ClearVocabularyModal';
import { VocabularyDetail } from './components/VocabularyDetail';
import { VocabularyList } from './components/VocabularyList';
import { VocabularySidebarContext } from './components/VocabularySidebarContext';
import { VocabularyUndoBar } from './components/VocabularyUndoBar';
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

// 2. 可抽离的纯逻辑/子渲染函数

// 3. 组件本体
export function VocabularyFeature() {
  useLingui();

  // ① 变量声明、解构

  // ② 组件状态
  // 生词本已回归纯粹双栏（#79）：subView 仅用于向语境侧栏回传当前视图，不再切换页面内容。
  const [subView, setSubView] = useState<VocabSubView>(() => readAndClearVocabTab());
  const [clearModalOpen, setClearModalOpen] = useState(false);

  // ③ 网络IO / 领域 Hooks
  const undoBar = useUndoBar();

  const vocab = useVocabulary({
    onUndoStarted: undoBar.startUndo,
    onWordResaved: undoBar.dismissIfWordResaved,
  });

  // 术语表编辑 UI 已迁到设置域（#81）；此处仅复用跨域术语表 hook 供养语侧栏的规则计数。
  const glossary = useGlossary({
    onUndoStarted: (params) => undoBar.startUndo({ ...params, domain: 'glossary' }),
  });

  const focusWordRef = useRef(vocab.focusWord);
  useEffect(() => {
    focusWordRef.current = vocab.focusWord;
  }, [vocab.focusWord]);

  // ④ 数据转换 / 派生

  // ⑤ 逻辑处理函数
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

      {/* 生词本画布：300px 列表列 + 600px 详情区；5 秒撤销条以此根节点为定位锚 */}
      <div
        data-testid="vocabulary-view"
        className="relative h-full w-full min-h-0 min-w-0 flex overflow-hidden"
      >
        <VocabularyList
          words={vocab.filteredWords}
          totalCount={vocab.totalCount}
          loading={vocab.loading}
          search={vocab.search}
          onSearchChange={vocab.handleSearchChange}
          tagFilter={vocab.tagFilter}
          selectedId={vocab.selectedWord?.id ?? null}
          flashingId={vocab.flashingId}
          onResetFilters={vocab.handleResetFilters}
          onSelect={(record) => vocab.setSelectedId(record.id)}
        />
        <VocabularyDetail
          word={vocab.selectedWord}
          onRequestDelete={vocab.handleDeleteWord}
          onUpdateTags={vocab.handleUpdateTags}
        />
        <VocabularyUndoBar undoState={undoBar.undoState} onUndo={() => void handleUndoClick()} />
      </div>

      <ClearVocabularyModal
        open={clearModalOpen}
        totalCount={vocab.totalCount}
        onCancel={() => setClearModalOpen(false)}
        onConfirm={() => void handleConfirmClearAll()}
      />
    </>
  );
}
