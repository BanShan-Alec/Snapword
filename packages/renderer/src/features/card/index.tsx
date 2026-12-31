import type { ModelRef } from '@app/shared/schemas/model-providers';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { useEffect, useRef, useState } from 'react';
import { CardBottomBar } from './components/CardBottomBar';
import { CardHeader } from './components/CardHeader';
import { CardNotice } from './components/CardNotice';
import { CardSentenceResult } from './components/CardSentenceResult';
import { CardSkeleton } from './components/CardSkeleton';
import { CardSourceText } from './components/CardSourceText';
import { CardWordResult } from './components/CardWordResult';
import { useCardTranslation } from './hooks/useCardTranslation';
import { resolveCardEscapeAction } from './lib/escape-priority';

/** 重译气泡的稳定 DOM 标识：面板与气泡用同一份（气泡已展开时 Esc 先归它） */
const RETRANSLATE_BUBBLE_SELECTOR = '[data-testid="card-retranslate-bubble"]';

function shouldShowBottomFade(el: HTMLElement): boolean {
  return (
    el.scrollHeight > el.clientHeight + 2 && el.scrollTop + el.clientHeight < el.scrollHeight - 2
  );
}

export const CardFeature = () => {
  // ① 变量声明、解构
  useLingui();

  // ② 组件状态
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const scrollContentRef = useRef<HTMLDivElement>(null);
  const [showBottomFade, setShowBottomFade] = useState(false);

  // ③ 网络IO / 异步操作
  const {
    action,
    notice,
    text,
    context,
    mode,
    lookupPhase,
    isLoading,
    isSlow,
    isWakingLocalModel,
    streamingText,
    wordResult,
    sentenceResult,
    error,
    isStopped,
    isPinned,
    isFavorite,
    failureCode,
    processName,
    inputSource,
    clipboardFallback,
    inlineHint,
    personas,
    activePersonaId,
    activePersonaName,
    modelProviders,
    primaryModelRef,
    bubbleError,
    retranslateFromBubble,
    dismissBubbleError,
    stopTranslation,
    retry,
    togglePin,
    hideCard,
    openInHome,
    copyText,
    toggleFavorite,
    saveFavorite,
    translateFromClipboard,
    readClipboardAndTranslate,
  } = useCardTranslation();

  // ④ 数据转换 / 派生
  const showSkeleton = (isLoading || action === 'idle') && !streamingText && !wordResult;
  // 纯「未获取到选中文本」提示态不挂底栏；错误态仍需重译/复制入口（Issue #84：错误态保留底栏）
  const isNoticeOnly = action === 'notice' && !error && !wordResult && !streamingText;
  const isNoticeOrError = (action === 'notice' && !wordResult && !streamingText) || Boolean(error);

  const contentToCopy = (() => {
    if (mode === 'word' && wordResult) {
      const senses = wordResult.senses
        .map((s) => `${s.pos} ${s.def}${s.example ? ` (${s.example})` : ''}`)
        .join('\n');
      return `${wordResult.word}\n${
        wordResult.context_sense ? `${t`本句含义：`}${wordResult.context_sense}\n` : ''
      }${senses}`;
    }
    return sentenceResult?.text || streamingText;
  })();

  // ⑤ 逻辑处理函数
  const handleRetranslate = (
    nextText: string,
    nextPersonaId?: string,
    modelOverride?: ModelRef,
  ) => {
    // 透传当前语境句：单词重译依赖它做词义消歧（#70 回归修复）
    retranslateFromBubble(nextText, context, nextPersonaId, modelOverride);
  };

  // ⑥ 组件 Effect
  // 卡片获焦按 Esc 关窗（spec #93 §4）；重译气泡已展开时这一下归气泡，卡片不得越级关窗。
  // 监听必须挂 document（与气泡同层，挂 window 会被气泡的 stopPropagation 架空）。
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const bubbleOpen = document.querySelector(RETRANSLATE_BUBBLE_SELECTOR) !== null;
      if (resolveCardEscapeAction({ key: event.key, bubbleOpen }) === 'hide-card') {
        void hideCard();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [hideCard]);

  // 监测固定视口内容溢出状态，控制底部渐变淡出遮罩显隐
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const update = () => {
      setShowBottomFade(shouldShowBottomFade(el));
    };
    update();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    if (scrollContentRef.current) {
      observer.observe(scrollContentRef.current);
    }
    return () => observer.disconnect();
  }, []);

  // ⑦ 组件渲染
  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden border border-border bg-canvas text-foreground select-none">
      <CardHeader
        mode={mode}
        personaName={activePersonaName}
        isPinned={isPinned}
        inputSource={inputSource}
        onTogglePin={togglePin}
        onClose={hideCard}
        onOpenInHome={openInHome}
      />

      <div className="relative flex-1 min-h-0">
        <div
          ref={scrollContainerRef}
          onScroll={(event) => setShowBottomFade(shouldShowBottomFade(event.currentTarget))}
          className="h-full overflow-y-auto"
        >
          <div ref={scrollContentRef} className="flex min-h-full flex-col">
            {/* 原文条：仅句子模式保留单行可折叠条；单词模式不单独画原文框 */}
            {mode === 'sentence' && text && !isNoticeOrError && (
              <CardSourceText text={text} onCopy={copyText} />
            )}

            {/* 状态展示与结果区 */}
            {isNoticeOrError ? (
              <CardNotice
                notice={notice}
                error={error}
                text={text}
                failureCode={failureCode}
                clipboardFallback={clipboardFallback}
                inlineHint={inlineHint}
                processName={processName}
                onRetry={retry}
                onCopy={copyText}
                onClose={hideCard}
                onTranslateClipboard={translateFromClipboard}
                onReadClipboard={readClipboardAndTranslate}
              />
            ) : showSkeleton ? (
              <CardSkeleton mode={mode} isSlow={isSlow} isWakingLocalModel={isWakingLocalModel} />
            ) : mode === 'word' && wordResult ? (
              <div key="word-content" className="card-content-fade">
                <CardWordResult data={wordResult} phase={lookupPhase} />
              </div>
            ) : (
              <div key="sentence-content" className="card-content-fade">
                <CardSentenceResult
                  streamingText={streamingText}
                  result={sentenceResult}
                  isLoading={isLoading}
                  isStopped={isStopped}
                />
              </div>
            )}
          </div>
        </div>

        {/* 底部渐变淡出遮罩，提示下方仍有未展示内容 */}
        <div
          aria-hidden="true"
          className={`usb-scroll-fade usb-scroll-fade-bottom ${
            showBottomFade ? 'opacity-100' : 'opacity-0'
          }`}
        />
      </div>

      {/* 底部固定操作栏（仅在非纯提示态展示：错误态保留重译/复制入口） */}
      {!isNoticeOnly && (
        <CardBottomBar
          mode={mode}
          contentToCopy={contentToCopy}
          isLoading={isLoading}
          isStopped={isStopped}
          isFavorite={isFavorite}
          initialText={text}
          activePersonaId={activePersonaId}
          personas={personas}
          modelProviders={modelProviders}
          initialModelRef={primaryModelRef}
          bubbleError={bubbleError}
          onStop={stopTranslation}
          onRetry={retry}
          onCopy={copyText}
          onToggleFavorite={toggleFavorite}
          onUpdateFavorite={saveFavorite}
          onRetranslate={handleRetranslate}
          onClearBubbleError={dismissBubbleError}
        />
      )}
    </div>
  );
};
