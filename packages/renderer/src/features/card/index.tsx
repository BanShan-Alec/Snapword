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

function shouldShowBottomFade(el: HTMLElement): boolean {
  return (
    el.scrollHeight > el.clientHeight + 2 && el.scrollTop + el.clientHeight < el.scrollHeight - 2
  );
}

export const CardFeature = () => {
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
    streamingText,
    wordResult,
    sentenceResult,
    error,
    isStopped,
    isPinned,
    isFavorite,
    autoPinNotice,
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
    dismissAutoPinNotice,
    hideCard,
    openInHome,
    copyText,
    toggleFavorite,
    saveFavorite,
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
  // 自动防误关轻提示：2.5 秒后自动消隐
  useEffect(() => {
    if (!autoPinNotice) return;
    const timer = setTimeout(() => dismissAutoPinNotice(), 2500);
    return () => clearTimeout(timer);
  }, [autoPinNotice, dismissAutoPinNotice]);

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
      {autoPinNotice && (
        <div
          role="status"
          aria-live="polite"
          data-testid="card-auto-pin-notice"
          className="pointer-events-none absolute inset-x-2.5 top-10 z-40 rounded-control bg-foreground px-2.5 py-1 text-center text-xs font-medium text-canvas shadow-popover"
        >
          {t`已拖离原位 · 自动开启防误关`}
        </div>
      )}

      <CardHeader
        mode={mode}
        personaName={activePersonaName}
        isPinned={isPinned}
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
                onRetry={retry}
                onCopy={copyText}
                onClose={hideCard}
              />
            ) : showSkeleton ? (
              <CardSkeleton mode={mode} isSlow={isSlow} />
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
