import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { useEffect } from 'react';
import { AppCard } from '@/components/ui/AppCard';
import { useAppStore } from '@/stores/useAppStore';
import { RecentTranslations } from './components/RecentTranslations';
import { TranslationInput } from './components/TranslationInput';
import { TranslationResult } from './components/TranslationResult';
import { useTranslation } from './hooks/useTranslation';

// 私有常量

// 可抽离的逻辑处理函数/组件

/**
 * 翻译功能域入口（feature 唯一公开面）。
 * 方案 C：非对称 40% / 60% 工作区 —— 左栏源文本输入 + 最近五条，右栏全高结果舞台。
 */
function TranslationFeature() {
  useLingui();

  // 变量声明、解构
  const {
    text,
    setText,
    context,
    setContext,
    mode,
    setMode,
    effectiveMode,
    lookupPhase,
    isLoading,
    streamingText,
    wordResult,
    sentenceResult,
    error,
    resultFavorite,
    toggleResultFavorite,
    handleTranslate,
    handleAbort,
    handleClear,
    handleReplay,
  } = useTranslation();

  // 「从历史带回翻译页编辑」：消费一次性交接载荷
  const pendingReplay = useAppStore((s) => s.pendingReplay);
  const setPendingReplay = useAppStore((s) => s.setPendingReplay);
  useEffect(() => {
    if (pendingReplay) {
      handleReplay(pendingReplay);
      // biome-ignore lint/nursery/useReactCompiler: 一次性消费跨页交接载荷后清空
      setPendingReplay(null);
    }
  }, [pendingReplay, handleReplay, setPendingReplay]);

  // 组件渲染
  return (
    <div className="grid grid-cols-1 lg:grid-cols-[2fr_3fr] gap-4 items-start">
      {/* 左栏：源文本输入（模式/语境/翻译）+ 最近五条速览 */}
      <div className="flex min-w-0 flex-col gap-4">
        <AppCard
          title={<span className="text-sm font-semibold">{t`输入`}</span>}
          extra={
            <span className="text-xs text-foreground-secondary">{t`日日新 SenseNova LLM 驱动`}</span>
          }
        >
          <TranslationInput
            text={text}
            onTextChange={setText}
            context={context}
            onContextChange={setContext}
            mode={mode}
            onModeChange={setMode}
            effectiveMode={effectiveMode}
            isLoading={isLoading}
            onTranslate={handleTranslate}
            onAbort={handleAbort}
            onClear={handleClear}
          />
        </AppCard>

        <AppCard>
          <RecentTranslations onSelect={handleReplay} />
        </AppCard>
      </div>

      {/* 右栏：全高结果舞台 */}
      <div className="min-w-0">
        <AppCard
          title={<span className="text-sm font-semibold">{t`翻译结果`}</span>}
          className="h-full"
        >
          <TranslationResult
            isLoading={isLoading}
            streamingText={streamingText}
            wordResult={wordResult}
            sentenceResult={sentenceResult}
            effectiveMode={effectiveMode}
            lookupPhase={lookupPhase}
            error={error}
            isFavorite={resultFavorite}
            onToggleFavorite={toggleResultFavorite}
          />
        </AppCard>
      </div>
    </div>
  );
}

export { TranslationFeature };
export default TranslationFeature;
