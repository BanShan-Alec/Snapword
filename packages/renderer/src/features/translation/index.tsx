import { MAX_TRANSLATABLE_CHARS_LABEL } from '@app/shared/constants/preferences';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { App } from 'antd';
import { useEffect, useRef } from 'react';
import { useLocation } from 'wouter';
import { SidebarSlot } from '@/components/layout/Sidebar/SidebarSlotContext';
import { useAppStore } from '@/stores/useAppStore';
import { PageTranslationHistory } from './components/PageTranslationHistory';
import { RecentTranslations } from './components/RecentTranslations';
import { TranslationInput } from './components/TranslationInput';
import { TranslationResult } from './components/TranslationResult';
import { usePageTranslationHistory } from './hooks/usePageTranslationHistory';
import { useRecentTranslations } from './hooks/useRecentTranslations';
import { useTranslation } from './hooks/useTranslation';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数
function triggerCommandPaletteShortcut(): void {
  window.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'p',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
}

// 3. 组件本体
/**
 * 翻译工作台功能域入口（feature 唯一公开面）：
 * - 输入区自成一张纯白纸卡，结果直接排在内浮画布上（消除 AppCard 套娃）
 * - 阅读列收敛至 720px，滚动交给外壳（本层不新增 overflow 容器）
 * - 通过 <SidebarSlot> 向主窗口左侧语境侧栏注入精简「最近翻译」速览（6–8 条）
 */
function TranslationFeature() {
  useLingui();

  // ① 变量声明、解构
  const workbenchRef = useRef<HTMLDivElement>(null);
  const [, navigate] = useLocation();
  const { message } = App.useApp();
  const pendingReplay = useAppStore((s) => s.pendingReplay);
  const setPendingReplay = useAppStore((s) => s.setPendingReplay);
  const pendingDeepLinkTranslate = useAppStore((s) => s.pendingDeepLinkTranslate);
  const setPendingDeepLinkTranslate = useAppStore((s) => s.setPendingDeepLinkTranslate);

  // ② 组件状态

  // ③ 网络IO / 领域 hook
  const recentItems = useRecentTranslations();
  const { items: pageHistoryItems, openSource: handleOpenPageSource } = usePageTranslationHistory();
  const {
    text,
    handleTextChange,
    capturedContext,
    resultSource,
    mode,
    setMode,
    effectiveMode,
    longTextEstimate,
    personas,
    activePersona,
    isLocalPersonaOverride,
    handleSelectLocalPersona,
    resultPersonaName,
    activeHistoryId,
    apiKeyConfigured,
    lookupPhase,
    isLoading,
    isStopped,
    streamingText,
    wordResult,
    sentenceResult,
    error,
    errorCode,
    abortReason,
    resultFavorite,
    toggleResultFavorite,
    handleTranslate,
    handleRetranslate,
    handleAbort,
    handleClear,
    handleReplay,
  } = useTranslation();

  // ④ 数据转换 / 派生
  const hasResultOrError = Boolean(error || streamingText || wordResult || sentenceResult);

  // ⑤ 逻辑处理函数
  const handleOpenSettings = () => {
    try {
      sessionStorage.setItem('snapword:settings-section', 'models');
    } catch {
      // 忽略沙盒存储写入失败
    }
    window.dispatchEvent(
      new CustomEvent('snapword:navigate-settings-section', { detail: 'models' }),
    );
    navigate('/settings');
  };

  // ⑥ 组件 Effect
  // 消费「从历史 / 命令面板带回翻译页」的一次性交接载荷
  useEffect(() => {
    if (pendingReplay) {
      handleReplay(pendingReplay);
      // biome-ignore lint/nursery/useReactCompiler: 一次性消费跨页交接载荷后清空
      setPendingReplay(null);
    }
  }, [pendingReplay, handleReplay, setPendingReplay]);

  // 消费 `snapword://translate?text=...` 一次性填充载荷（只填不译，严禁调用翻译提交）
  useEffect(() => {
    if (pendingDeepLinkTranslate) {
      const hasText = pendingDeepLinkTranslate.text.length > 0;
      if (hasText) {
        handleTextChange(pendingDeepLinkTranslate.text);
      }
      if (pendingDeepLinkTranslate.truncated) {
        message.warning(t`输入内容超过 ${MAX_TRANSLATABLE_CHARS_LABEL} 字上限，已截断填入`);
      }
      // biome-ignore lint/nursery/useReactCompiler: 一次性消费深链填充载荷后清空
      setPendingDeepLinkTranslate(null);
      requestAnimationFrame(() => {
        const textarea = workbenchRef.current?.querySelector('textarea');
        if (!textarea) return;
        textarea.focus();
        if (hasText) {
          const end = textarea.value.length;
          textarea.setSelectionRange(end, end);
        }
      });
    }
  }, [pendingDeepLinkTranslate, handleTextChange, message, setPendingDeepLinkTranslate]);

  // ⑦ 组件渲染
  return (
    <>
      <SidebarSlot>
        <RecentTranslations
          items={recentItems}
          activeId={activeHistoryId}
          onSelect={handleReplay}
          onOpenHistoryPalette={triggerCommandPaletteShortcut}
        />
        <PageTranslationHistory items={pageHistoryItems} onOpenSource={handleOpenPageSource} />
      </SidebarSlot>

      <div
        ref={workbenchRef}
        data-testid="translation-workbench"
        className="mx-auto flex w-full min-w-0 max-w-[720px] flex-col gap-6"
      >
        <TranslationInput
          text={text}
          onTextChange={handleTextChange}
          mode={mode}
          onModeChange={setMode}
          effectiveMode={effectiveMode}
          longTextEstimate={longTextEstimate}
          personas={personas}
          activePersona={activePersona}
          isLocalPersonaOverride={isLocalPersonaOverride}
          onSelectPersona={handleSelectLocalPersona}
          isLoading={isLoading}
          hasResultOrError={hasResultOrError}
          onTranslate={handleTranslate}
          onAbort={handleAbort}
          onClear={handleClear}
        />

        <div data-testid="translation-result-stage">
          <TranslationResult
            sourceText={text}
            capturedContext={capturedContext}
            resultSource={resultSource}
            resultPersonaName={resultPersonaName}
            apiKeyConfigured={apiKeyConfigured}
            isLoading={isLoading}
            isStopped={isStopped}
            streamingText={streamingText}
            wordResult={wordResult}
            sentenceResult={sentenceResult}
            longTextEstimate={longTextEstimate}
            lookupPhase={lookupPhase}
            error={error}
            errorCode={errorCode}
            abortReason={abortReason}
            isFavorite={resultFavorite}
            onToggleFavorite={toggleResultFavorite}
            onRetry={handleRetranslate}
            onOpenSettings={handleOpenSettings}
          />
        </div>
      </div>
    </>
  );
}

// 4. Props 类型定义
export type TranslationFeatureProps = Record<string, never>;

// 5. 导出
export { TranslationFeature };
