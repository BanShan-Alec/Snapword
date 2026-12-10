import type { HistoryAbortReason } from '@app/shared/schemas/history';
import type {
  SentenceTranslationResult,
  WordTranslationResult,
} from '@app/shared/schemas/translate';
import type { WordLookupPhase } from '@app/shared/types/translate';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { App, Button, Skeleton, Tooltip } from 'antd';
import { clsx } from 'clsx';
import { Check, CircleStop, CircleX, Code, Copy, Redo2, Settings, Star } from 'lucide-react';
import { memo, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { StatusTag } from '@/components/ui/StatusTag';
import { splitHighlightSegments } from '@/lib/highlight';
import { abortReasonLabel } from '@/lib/history-abort-copy';
import {
  buildOrderedSenses,
  classifyTranslationError,
  collectProtectedTokens,
  formatWordResultCopyText,
  type LongTextEstimate,
  shouldShowCapturedContext,
  type TranslationErrorKind,
  tokenizeCodeProtectedText,
} from '../../lib/translation-workbench';

// 1. 私有常量
const TOOLTIP_CLASS_NAMES = { root: 'no-drag' } as const;

interface ThreePartErrorCopy {
  what: string;
  why: string;
  action: string;
}

// 2. 可抽离的纯逻辑/子渲染函数
function resolveThreePartErrorCopy(kind: TranslationErrorKind): ThreePartErrorCopy {
  switch (kind) {
    case 'unconfigured':
      return {
        what: t`尚未配置翻译接口`,
        why: t`未检测到可用的主翻译模型 API Key，AI 语境分析与句子翻译暂不可用。`,
        action: t`前往「设置 → 模型与接口」填写 OpenAI 兼容接口与密钥，或先查常用英文单词使用离线本地词典。`,
      };
    case 'auth':
      return {
        what: t`翻译接口认证失败`,
        why: t`当前配置的 API Key 无效、已过期，或无权访问所选模型。`,
        action: t`打开「设置 → 模型与接口」核对 API Key 与模型名，执行测试连接后再重试。`,
      };
    case 'rate_limited':
      return {
        what: t`接口额度不足或触发限流`,
        why: t`当前接口返回频率限制或账户配额耗尽（HTTP 429）。`,
        action: t`稍等片刻后重试，或在「设置 → 模型与接口」切换可用模型与账户。`,
      };
    case 'timeout':
      return {
        what: t`翻译请求超时`,
        why: t`接口在设定的超时时间内未返回完整响应。`,
        action: t`检查网络连接、缩短长文分段后重试，或在设置中适当调大超时时间。`,
      };
    case 'network':
      return {
        what: t`无法连接翻译接口`,
        why: t`网络连接异常、代理阻断，或接口 Base URL 无法访问。`,
        action: t`检查网络与代理设置，并在「设置 → 模型与接口」核对 Base URL 后执行测试连接。`,
      };
    case 'invalid_json':
      return {
        what: t`词典结果格式解析异常`,
        why: t`模型未按词典结构化 JSON 契约返回完整字段。`,
        action: t`点击重试再次生成，或检查当前模型是否兼容结构化输出。`,
      };
    case 'delimiter_conflict':
      return {
        what: t`原文包含保留分隔标记`,
        why: t`输入内容与系统内部提示词分隔符冲突，为防指令注入已拦截本次请求。`,
        action: t`移除文本中的特殊尖括号标记（如 <<<END>>>）或分段改写后再翻译。`,
      };
    case 'empty':
      return {
        what: t`接口返回了空内容`,
        why: t`上游模型正常结束响应但未输出译文文本。`,
        action: t`点击重试重新请求，若持续出现请检查模型配置是否支持中英翻译。`,
      };
    case 'aborted':
      return {
        what: t`翻译请求已中止`,
        why: t`本次请求在完成前被手动停止或由划词卡片切回中断。`,
        action: t`点击重试立即在工作台继续翻译当前原文。`,
      };
    case 'upstream':
      return {
        what: t`翻译接口服务返回错误`,
        why: t`上游模型接口返回服务端异常或暂不可用状态。`,
        action: t`稍后点击重试，或在「设置 → 模型与接口」测试连接确认接口状态。`,
      };
    default:
      return {
        what: t`翻译未能完成`,
        why: t`执行翻译请求时遇到未预期的异常。`,
        action: t`查看下方错误详情后重试，或前往设置页核对接口配置。`,
      };
  }
}

// 3. 组件本体
const _TranslationResult = (props: TranslationResultProps) => {
  useLingui();
  const { message } = App.useApp();

  // ① 变量声明、解构
  const {
    sourceText,
    capturedContext,
    resultSource,
    resultPersonaName,
    apiKeyConfigured,
    isLoading,
    isStopped,
    streamingText,
    wordResult,
    sentenceResult,
    longTextEstimate,
    lookupPhase = 'decided',
    error,
    errorCode,
    abortReason = null,
    isFavorite,
    onToggleFavorite,
    onRetry,
    onOpenSettings,
  } = props;

  // ② 组件状态
  const [copiedTarget, setCopiedTarget] = useState<'word' | 'sentence' | 'source' | null>(null);

  // ③ 网络IO

  // ④ 数据转换 / 派生
  const displaySentenceText = sentenceResult?.text || streamingText;
  const hasWordContent = Boolean(wordResult);
  const hasSentenceContent = Boolean(displaySentenceText);
  const hasContent = hasWordContent || hasSentenceContent;
  // 已终止记录可能只落库空结构（`senses: []` / 空串译文）——「有内容」只算真能显示的部分
  const wordSenses = wordResult ? buildOrderedSenses(wordResult) : [];
  const hasWordDetail = Boolean(
    wordResult && (wordSenses.length > 0 || wordResult.context_sense?.trim()),
  );
  const hasPartialContent = hasWordDetail || hasSentenceContent;

  const sentenceSegments = hasSentenceContent ? tokenizeCodeProtectedText(displaySentenceText) : [];
  // 复用同一份切分结果，避免流式更新时每 chunk 重复 tokenize 一遍
  const protectedTokens = hasSentenceContent ? collectProtectedTokens(sentenceSegments) : [];

  const capturedSentence = capturedContext.trim() || wordResult?.context_snippet?.trim() || '';
  const showReadonlyQuote = shouldShowCapturedContext(resultSource, capturedSentence);
  const highlightedQuoteSegments =
    showReadonlyQuote && wordResult
      ? splitHighlightSegments(capturedSentence, wordResult.word)
      : [];

  // ⑤ 逻辑处理函数
  const handleCopy = async (content: string, target: 'word' | 'sentence' | 'source') => {
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      setCopiedTarget(target);
      message.success(t`已复制到剪贴板`);
      window.setTimeout(() => {
        setCopiedTarget((prev) => (prev === target ? null : prev));
      }, 1500);
    } catch {
      message.error(t`复制失败，请重试`);
    }
  };

  const handleFavorite = async () => {
    const ok = await onToggleFavorite();
    if (ok) {
      message.success(t`已加入生词本`);
    }
  };

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  // 已终止历史（spec #93）：中性/警示原因提示条 + 「重新翻译」（走 bypassCache）
  const abortNotice = abortReason ? (
    <div
      role="status"
      data-testid="translation-aborted-notice"
      data-abort-reason={abortReason}
      className="flex flex-wrap items-start justify-between gap-3 rounded-card border border-warning-border bg-warning-soft px-4 py-3"
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <Icon glyph={CircleStop} size="md" className="mt-0.5 shrink-0 text-warning-icon" />
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-sm font-semibold text-warning-text">
            {abortReasonLabel(abortReason)}
          </span>
          <span className="text-xs leading-relaxed text-foreground-secondary">
            {t`本次请求未跑完，仅保留终止前已生成的内容；可点「重新翻译」重新发起。`}
          </span>
        </div>
      </div>
      <Button
        size="small"
        data-testid="aborted-retranslate-btn"
        icon={<Icon glyph={Redo2} size="sm" />}
        onClick={onRetry}
      >
        {t`重新翻译`}
      </Button>
    </div>
  ) : null;

  // 异常态：严格遵循三段式排错规范（发生了什么 + 为什么 + 怎么办），并始终提供「复制原文」兜底
  if (error) {
    const errorInfo = classifyTranslationError(error, errorCode);
    const copy = resolveThreePartErrorCopy(errorInfo.kind);

    return (
      <div
        role="alert"
        data-testid="translation-error-panel"
        data-error-kind={errorInfo.kind}
        className="flex flex-col gap-3 rounded-card border border-danger-border bg-danger-soft p-4"
      >
        <div className="flex items-start gap-2.5">
          <Icon glyph={CircleX} size="md" className="mt-0.5 shrink-0 text-base text-danger" />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h3 className="m-0 text-sm font-semibold text-danger">{copy.what}</h3>
            <p className="m-0 text-13 leading-relaxed text-danger-text">{copy.why}</p>
            <p className="m-0 text-xs leading-relaxed text-foreground-secondary">{copy.action}</p>
          </div>
        </div>

        {(errorInfo.rawError || errorInfo.code) && (
          <div className="rounded-control border border-split bg-background-sunken px-3 py-2 font-mono text-xs text-foreground-secondary select-text break-words">
            {errorInfo.code ? `[${errorInfo.code}] ` : ''}
            {errorInfo.rawError}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          {errorInfo.canRetry && (
            <Button
              size="small"
              icon={<Icon glyph={Redo2} size="sm" />}
              onClick={onRetry}
              data-testid="error-retry-btn"
            >
              {t`重试`}
            </Button>
          )}
          {errorInfo.canOpenSettings && (
            <Button
              size="small"
              icon={<Icon glyph={Settings} size="sm" />}
              onClick={onOpenSettings}
              data-testid="error-settings-btn"
            >
              {t`前往设置`}
            </Button>
          )}
          {sourceText.trim() && (
            <Button
              size="small"
              icon={
                copiedTarget === 'source' ? (
                  <Icon glyph={Check} size="sm" />
                ) : (
                  <Icon glyph={Copy} size="sm" />
                )
              }
              onClick={() => handleCopy(sourceText, 'source')}
              data-testid="error-copy-source-btn"
            >
              {copiedTarget === 'source' ? t`已复制原文` : t`复制原文`}
            </Button>
          )}
        </div>
      </div>
    );
  }

  // 已终止历史但没有任何可显示内容：只留原因提示条，不退化为空闲空态
  if (abortReason && !hasPartialContent && !isLoading) {
    return <div className="flex flex-col gap-3">{abortNotice}</div>;
  }

  // 初始加载态：静态骨架屏（严禁 shimmer 闪烁动画）
  if (isLoading && !hasContent) {
    return (
      <div className="flex flex-col gap-3 py-2" data-testid="translation-loading-skeleton">
        <Skeleton active={false} title={{ width: '36%' }} paragraph={{ rows: 3 }} />
      </div>
    );
  }

  // 空态：区分未配置 API Key 引导与常规工作台空闲态
  if (!hasContent && !isLoading) {
    if (!apiKeyConfigured) {
      return (
        <div
          data-testid="translation-unconfigured-empty"
          className="flex flex-col items-start gap-3 rounded-card border border-split bg-background-sunken p-5"
        >
          <div className="flex flex-col gap-1">
            <h3 className="m-0 text-sm font-semibold text-foreground">{t`尚未配置翻译接口`}</h3>
            <p className="m-0 text-13 leading-relaxed text-foreground-secondary">
              {t`输入单个英文词可立即使用内置本地词典离线查词；配置 OpenAI 兼容 API Key 后，即可启用 AI 语境决策与长句流式翻译。`}
            </p>
          </div>
          <Button size="small" icon={<Icon glyph={Settings} size="sm" />} onClick={onOpenSettings}>
            {t`前往设置配置`}
          </Button>
        </div>
      );
    }

    return (
      <div
        data-testid="translation-idle-empty"
        className="flex flex-col items-center justify-center gap-2 py-10 text-center"
      >
        <p className="m-0 text-sm font-medium text-foreground-secondary">
          {t`在上方输入英文单词或长句，按 Ctrl+Enter 开始翻译`}
        </p>
        <p className="m-0 text-xs text-foreground-muted">
          {t`也可在浏览器中划词后点击圆点或按 Alt+W，或从左侧最近翻译点击回看`}
        </p>
      </div>
    );
  }

  // 单词模式结果区：词头独占一行 + 3px 栗棕左刻线中性语境义块 + 仅划词来源的只读原句 + 纯白义项卡
  // 按 v1.0 Backlog 范围，不渲染音标（IPA）、朗读（TTS）与「在悬浮卡片预览」
  if (wordResult) {
    const hasSenses = wordSenses.length > 0;

    return (
      <div
        className="card-content-fade flex flex-col gap-4 select-text"
        data-testid="translation-word-result"
        data-lookup-phase={lookupPhase}
        data-lookup-source={wordResult.source ?? 'llm'}
      >
        {abortNotice}
        {/* 词头独占一行（28px/700），来源与阶段胶囊、动作钮排在其下一行 */}
        <h2 className="m-0 text-2xl font-bold tracking-tight text-foreground break-words">
          {wordResult.word}
        </h2>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
            {wordResult.source === 'local_dict' ? (
              wordResult.offline_context ? (
                <StatusTag tone="neutral">{t`离线词典`}</StatusTag>
              ) : (
                <StatusTag tone="info">{t`本地词典`}</StatusTag>
              )
            ) : (
              <StatusTag tone="info">{t`AI 生成`}</StatusTag>
            )}
            {/* 阶段 2：本地词典首屏已就绪、AI 语境分析进行中以琥珀黄（warning）胶囊提示 */}
            {lookupPhase === 'local_ready' && (
              <span data-testid="word-analysis-pill">
                <StatusTag tone="warning">{t`正在结合语境分析…`}</StatusTag>
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <Tooltip
              classNames={TOOLTIP_CLASS_NAMES}
              title={isFavorite ? t`已在生词本` : t`收藏到生词本`}
            >
              <Button
                size="small"
                type="text"
                data-testid="word-favorite-btn"
                data-saved={isFavorite ? 'true' : 'false'}
                aria-label={isFavorite ? t`已在生词本` : t`收藏到生词本`}
                aria-pressed={isFavorite}
                icon={
                  isFavorite ? (
                    <Icon
                      glyph={Star}
                      size="sm"
                      fill="currentColor"
                      className="text-warning-icon"
                    />
                  ) : (
                    <Icon glyph={Star} size="sm" className="text-foreground-secondary" />
                  )
                }
                onClick={handleFavorite}
                className={clsx(
                  'size-8 shrink-0 p-0',
                  isFavorite && 'border border-warning-border bg-warning-soft',
                )}
              />
            </Tooltip>

            <Button
              size="small"
              type="text"
              data-testid="word-copy-btn"
              icon={
                copiedTarget === 'word' ? (
                  <Icon glyph={Check} size="sm" />
                ) : (
                  <Icon glyph={Copy} size="sm" />
                )
              }
              onClick={() => handleCopy(formatWordResultCopyText(wordResult), 'word')}
            >
              {copiedTarget === 'word' ? t`已复制` : t`复制释义`}
            </Button>
          </div>
        </div>

        {/* 语境义中性卡片（中性暖灰底 + 中性强调边 + 3px 栗棕左刻线） */}
        <section
          data-testid="word-context-sense-card"
          aria-label={t`本句含义`}
          className="rounded-panel border border-border-accent border-l-[3px] border-l-primary bg-background-sunken px-4 py-3 flex flex-col gap-2"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-2">
              <span className="text-xs font-bold text-primary-text">{t`本句含义`}</span>
              <span className="text-xs text-foreground-muted">
                {showReadonlyQuote ? t`由 AI 结合划词上下文判断` : t`由 AI 结合当前翻译角色判断`}
              </span>
            </div>
            {resultPersonaName && (
              <span className="text-xs font-medium text-foreground-secondary">
                {t`角色：${resultPersonaName}`}
              </span>
            )}
          </div>

          {lookupPhase === 'local_ready' ? (
            <div className="flex flex-col gap-1.5" data-testid="context-sense-analyzing">
              <div className="h-4 w-2/3 rounded-chip bg-background-hover" />
              <span className="text-xs text-foreground-secondary">{t`正在结合语境分析…`}</span>
            </div>
          ) : wordResult.offline_context ? (
            <p className="m-0 text-13 text-foreground-secondary" data-testid="word-offline-notice">
              {t`离线词典 · 语境理解暂不可用，请参考下方基础词典义项。`}
            </p>
          ) : wordResult.context_sense ? (
            <p className="m-0 text-base font-medium leading-relaxed text-foreground">
              {wordResult.context_sense}
            </p>
          ) : (
            <p className="m-0 text-13 text-foreground-secondary">
              {t`当前未命中特定语境义，请结合下方常用词典义项参考。`}
            </p>
          )}

          {/* 仅在来自划词取词时展示的只读捕获原句（绝不提供可编辑语境输入框） */}
          {showReadonlyQuote && (
            <blockquote
              data-testid="captured-context-quote"
              className="m-0 mt-1 rounded-control bg-paper px-3 py-2.5 text-13 leading-relaxed text-foreground-secondary"
            >
              <span className="mr-1.5 font-medium text-foreground-muted">{t`捕获原句`}</span>
              <span>“</span>
              {highlightedQuoteSegments.map((seg, idx) =>
                seg.highlighted ? (
                  <mark
                    key={`${seg.text}-${idx}`}
                    className="rounded-chip bg-mark px-1 font-medium text-foreground not-italic"
                  >
                    {seg.text}
                  </mark>
                ) : (
                  <span key={`${seg.text}-${idx}`}>{seg.text}</span>
                ),
              )}
              <span>”</span>
            </blockquote>
          )}
        </section>

        {hasSenses && (
          <>
            <div aria-hidden="true" className="border-t border-split" />

            {/* 义项纯白卡：浅底词性标签 + 无圆点命中胶囊 + 2px 左侧细竖线例句 */}
            <section
              data-testid="word-senses-list"
              aria-label={t`常用词典义项`}
              className="flex flex-col gap-2"
            >
              <div className="text-xs font-semibold uppercase tracking-wider text-foreground-muted">
                {t`常用词典义项`}
              </div>

              <ol className="m-0 flex list-none flex-col gap-2 p-0">
                {wordSenses.map((sense) => (
                  <li
                    key={`${sense.pos}-${sense.originalIndex}`}
                    data-sense-index={sense.originalIndex}
                    data-matched={sense.isMatched ? 'true' : 'false'}
                    className={clsx(
                      'flex flex-col gap-1.5 rounded-card border px-3.5 py-3 transition-[background-color,border-color] duration-150',
                      sense.isMatched ? 'border-border-accent bg-canvas' : 'border-split bg-paper',
                    )}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="shrink-0 rounded-chip border border-border-accent bg-background-sunken px-1.5 py-0.5 font-mono text-xs font-semibold leading-none text-primary-text">
                        {sense.pos}
                      </span>
                      <span className="text-sm leading-relaxed text-foreground">{sense.def}</span>
                      {sense.isMatched && <StatusTag tone="neutral">{t`语境命中`}</StatusTag>}
                    </div>
                    {sense.example && (
                      <p className="m-0 border-l-2 border-split pl-2.5 text-13 leading-relaxed text-foreground-secondary not-italic">
                        {sense.example}
                      </p>
                    )}
                  </li>
                ))}
              </ol>
            </section>
          </>
        )}
      </div>
    );
  }

  // 句子模式结果区：流式译文 + 长文分段提示 + 等宽代码占位符保护胶囊（.code-token）
  return (
    <div
      className="card-content-fade flex flex-col gap-3 select-text"
      data-testid="translation-sentence-result"
    >
      {abortNotice}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="text-xs font-semibold uppercase tracking-wider text-foreground-muted">
            {t`译文结果`}
          </span>
          {isLoading && <StatusTag tone="info">{t`流式生成中…`}</StatusTag>}
          {isStopped && !isLoading && <StatusTag tone="warning">{t`已停止`}</StatusTag>}
          {resultPersonaName && (
            <span
              data-testid="result-persona-badge"
              className="rounded-chip border border-split bg-background-sunken px-2 py-0.5 text-xs text-foreground-secondary"
            >
              {resultPersonaName}
            </span>
          )}
          {longTextEstimate.isLongText && (
            <span className="rounded-chip border border-split bg-background-sunken px-2 py-0.5 font-mono text-xs tabular-nums text-foreground-secondary">
              {t`长文 · 预计 ${longTextEstimate.chunkCount} 段`}
            </span>
          )}
          {sentenceResult?.untranslated && <StatusTag tone="warning">{t`保留原文`}</StatusTag>}
          {sentenceResult?.length_anomaly && (
            <StatusTag tone="warning">{t`长度比例异常`}</StatusTag>
          )}
          {sentenceResult?.placeholder_mismatch && (
            <StatusTag tone="danger">{t`代码保护还原失败`}</StatusTag>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {isStopped && !isLoading && (
            <Button
              size="small"
              type="text"
              icon={<Icon glyph={Redo2} size="sm" />}
              onClick={onRetry}
            >
              {t`重试`}
            </Button>
          )}
          <Button
            size="small"
            type="text"
            data-testid="sentence-copy-btn"
            icon={
              copiedTarget === 'sentence' ? (
                <Icon glyph={Check} size="sm" />
              ) : (
                <Icon glyph={Copy} size="sm" />
              )
            }
            disabled={!displaySentenceText}
            onClick={() => handleCopy(displaySentenceText, 'sentence')}
          >
            {copiedTarget === 'sentence' ? t`已复制` : t`复制译文`}
          </Button>
        </div>
      </div>

      {/* 流式译文正文：纯白纸面 + 等宽代码保护胶囊（.code-token）+ 受控可读行宽 */}
      <div
        data-testid="sentence-translation-body"
        className="min-h-24 rounded-card border border-split bg-paper px-4 py-3.5 text-base leading-relaxed text-foreground whitespace-pre-wrap font-sans"
      >
        {sentenceSegments.map((segment, index) =>
          segment.kind === 'code' ? (
            <code key={`${segment.value}-${index}`} className="code-token mx-0.5 break-words">
              {segment.value}
            </code>
          ) : (
            <span key={`${index}-${segment.value.length}`}>{segment.value}</span>
          ),
        )}
        {isLoading && (
          <span
            aria-hidden="true"
            className="ml-0.5 inline-block h-4 w-1.5 rounded-chip bg-primary align-text-bottom"
          />
        )}
      </div>

      {/* 代码保护胶囊条：原文受保护的标识符清单（顶部分隔细线，可换行） */}
      {!sentenceResult?.placeholder_mismatch && protectedTokens.length > 0 && (
        <div
          data-testid="sentence-protected-strip"
          className="flex flex-wrap items-center gap-1.5 border-t border-split pt-2"
        >
          <span className="inline-flex items-center gap-1 text-xs text-foreground-muted">
            <Icon glyph={Code} size="sm" className="text-xs" />
            {t`已保护 ${protectedTokens.length} 处代码`}
          </span>
          {protectedTokens.map((token, index) => (
            <code key={`${token}-${index}`} className="code-token break-words">
              {token}
            </code>
          ))}
        </div>
      )}

      {isStopped && !isLoading && (
        <p className="m-0 text-xs text-foreground-muted">
          {t`已停止流式输出，保留当前已生成译文。可点击右上角「重试」重新生成。`}
        </p>
      )}
    </div>
  );
};

// 4. Props 类型定义
export interface TranslationResultProps {
  sourceText: string;
  capturedContext: string;
  resultSource: 'card' | 'home' | null;
  resultPersonaName: string | null;
  apiKeyConfigured: boolean;
  isLoading: boolean;
  isStopped: boolean;
  streamingText: string;
  wordResult: WordTranslationResult | null;
  sentenceResult: SentenceTranslationResult | null;
  longTextEstimate: LongTextEstimate;
  lookupPhase?: WordLookupPhase;
  error: string | null;
  errorCode?: string;
  /** 已终止历史记录的终止原因（spec #93）；null/undefined 表示正常结果或实时停止态 */
  abortReason?: HistoryAbortReason | null;
  isFavorite: boolean;
  onToggleFavorite: () => Promise<boolean>;
  onRetry: () => void;
  onOpenSettings: () => void;
}

// 5. 导出与 Memo
export const TranslationResult = memo(_TranslationResult);
