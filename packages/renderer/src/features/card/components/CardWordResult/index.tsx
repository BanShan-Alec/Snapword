import type { WordTranslationResult } from '@app/shared/schemas/translate';
import type { WordLookupPhase } from '@app/shared/types/translate';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Tooltip } from 'antd';
import type React from 'react';
import { memo, useState } from 'react';
import { StatusTag } from '@/components/ui/StatusTag';

const TOOLTIP_NO_DRAG_CLASSNAMES = { root: 'no-drag' } as const;
const MAX_COLLAPSED_SENSES = 3;

interface IndexedSense {
  pos: string;
  def: string;
  example?: string;
  originalIndex: number;
  isMatched: boolean;
}

function buildOrderedSenses(data: WordTranslationResult): IndexedSense[] {
  const matchedIdx =
    typeof data.matched_index === 'number' &&
    data.matched_index >= 0 &&
    data.matched_index < data.senses.length
      ? data.matched_index
      : null;

  const indexed: IndexedSense[] = data.senses.map((sense, originalIndex) => ({
    ...sense,
    originalIndex,
    isMatched: matchedIdx === originalIndex,
  }));

  // 语境命中的义项前置，确保折叠状态下也能一眼看到最贴切义项
  if (matchedIdx !== null && matchedIdx > 0) {
    const [matched] = indexed.splice(matchedIdx, 1);
    indexed.unshift(matched);
  }

  return indexed;
}

function getSourceBadgeText(data: WordTranslationResult, phase: WordLookupPhase): string {
  if (data.source === 'local_dict') {
    if (phase === 'local_ready') return t`本地词典`;
    if (data.offline_context) return t`离线词典`;
    return t`本地词典 · AI 语境`;
  }
  return t`AI 生成`;
}

function renderHighlightedSnippet(snippet: string, word: string): React.ReactNode {
  const trimmedWord = word.trim();
  if (!trimmedWord) return snippet;
  const escaped = trimmedWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matcher = new RegExp(`(${escaped})`, 'ig');
  const parts = snippet.split(matcher);
  if (parts.length <= 1) return snippet;

  return parts.map((part, index) => {
    const isHit = part.toLowerCase() === trimmedWord.toLowerCase();
    const key = `${index}-${part}`;
    return isHit ? (
      <mark key={key} className="rounded-chip bg-mark px-0.5 text-foreground not-italic">
        {part}
      </mark>
    ) : (
      <span key={key}>{part}</span>
    );
  });
}

const _CardWordResult = (props: CardWordResultProps) => {
  useLingui();

  // ① 变量声明、解构
  const { data, phase = 'decided' } = props;

  // ② 组件状态
  const [showAllSenses, setShowAllSenses] = useState(false);

  // ④ 数据转换 / 派生
  const orderedSenses = buildOrderedSenses(data);
  const displayedSenses = showAllSenses
    ? orderedSenses
    : orderedSenses.slice(0, MAX_COLLAPSED_SENSES);
  const remainingCount = orderedSenses.length - MAX_COLLAPSED_SENSES;
  const sourceBadge = getSourceBadgeText(data, phase);

  // ⑦ 组件渲染
  return (
    <div
      className="flex flex-col gap-3 px-3.5 py-3 text-sm select-text"
      data-lookup-phase={phase}
      data-lookup-source={data.source ?? 'llm'}
    >
      {/* 1: 词头与来源标识（按 v1.0 范围不展示 IPA 音标与 TTS 朗读）
          Issue #84：词头 18px 独占一行，来源标下沉次行；去掉冗余分隔线与嵌套子卡 */}
      <div className="flex flex-col gap-1.5">
        <h1 className="m-0 min-w-0 break-words text-lg font-bold leading-snug tracking-tight text-foreground">
          {data.word}
        </h1>
        <div className="flex items-center gap-1.5">
          <StatusTag tone="neutral">{sourceBadge}</StatusTag>
        </div>
      </div>

      {/* 2: 语境义（中性纸感底 + 2px 品牌栗棕左刻线；local_ready 使用静态占位禁 shimmer） */}
      <div className="rounded-control border border-border-accent border-l-2 border-l-primary bg-background-sunken p-2.5">
        <div className="text-xs font-bold text-primary-text">{t`本句含义`}</div>
        {phase === 'local_ready' ? (
          <div className="mt-1.5 flex flex-col gap-1.5" data-testid="context-sense-placeholder">
            <div className="flex items-center gap-1.5">
              {/* 复用既有词条，避免新增 msgid（新词条与翻译由 #86 统一抽取） */}
              <StatusTag tone="warning">{t`本地词典`}</StatusTag>
              <span className="text-xs text-foreground-secondary">{t`正在结合语境分析…`}</span>
            </div>
            {data.context_snippet && (
              <div className="text-xs leading-relaxed text-foreground-secondary italic">
                {t`原句：`}&ldquo;{renderHighlightedSnippet(data.context_snippet, data.word)}&rdquo;
              </div>
            )}
          </div>
        ) : data.offline_context ? (
          <div
            className="mt-1 text-xs text-foreground-secondary"
            data-testid="offline-context-notice"
          >
            {t`离线词典 · 语境理解暂不可用`}
          </div>
        ) : data.context_sense ? (
          <div className="mt-1">
            <div className="text-sm font-semibold leading-relaxed text-foreground">
              {data.context_sense}
            </div>
            {data.context_snippet && (
              <div className="mt-1.5 text-xs leading-relaxed text-foreground-secondary italic">
                {t`原句：`}&ldquo;{renderHighlightedSnippet(data.context_snippet, data.word)}&rdquo;
              </div>
            )}
          </div>
        ) : data.source === 'local_dict' && data.context_snippet ? (
          <div className="mt-1">
            <div className="text-xs text-foreground-secondary">
              {t`当前语境未匹配预设义项，请结合下方词典释义参考`}
            </div>
            <div className="mt-1.5 text-xs leading-relaxed text-foreground-secondary italic">
              {t`原句：`}&ldquo;{renderHighlightedSnippet(data.context_snippet, data.word)}&rdquo;
            </div>
          </div>
        ) : (
          <Tooltip title={t`未能读取所在上下文句子`} classNames={TOOLTIP_NO_DRAG_CLASSNAMES}>
            <div className="mt-1 text-xs text-foreground-secondary">
              {t`未结合语境（未能获取上下文原句）`}
            </div>
          </Tooltip>
        )}
      </div>

      {/* 3: 编号义项列表 */}
      <div className="flex flex-col gap-1.5">
        <div className="text-xs font-semibold text-foreground-secondary">{t`全部义项`}</div>
        <ol className="m-0 flex list-none flex-col gap-1.5 p-0">
          {displayedSenses.map((sense, displayIdx) => (
            <li
              key={`${sense.pos}-${sense.originalIndex}`}
              data-sense-index={sense.originalIndex}
              data-matched={sense.isMatched ? 'true' : 'false'}
              className={
                sense.isMatched
                  ? 'matched-sense flex flex-col gap-0.5 rounded-control border border-border-accent bg-background-sunken p-2 text-xs transition-colors'
                  : 'flex flex-col gap-0.5 rounded-control p-1.5 text-xs transition-colors hover:bg-background-sunken'
              }
            >
              <div className="flex items-baseline gap-2">
                <span className="shrink-0 font-mono text-xs tabular-nums text-foreground-muted">
                  {displayIdx + 1}.
                </span>
                <span className="min-w-6 shrink-0 font-mono font-semibold text-primary-text">
                  {sense.pos}
                </span>
                <span className="flex-1 text-13 leading-relaxed text-foreground">{sense.def}</span>
                {sense.isMatched && <StatusTag tone="info">{t`语境命中`}</StatusTag>}
              </div>
              {sense.example && (
                <div className="mt-0.5 pl-6 text-xs leading-relaxed text-foreground-secondary italic">
                  {sense.example}
                </div>
              )}
            </li>
          ))}
        </ol>

        {orderedSenses.length > MAX_COLLAPSED_SENSES && !showAllSenses && (
          <Button
            type="link"
            size="small"
            onClick={() => setShowAllSenses(true)}
            className="no-drag self-start p-0 text-xs text-primary-text"
          >
            {t`展开剩余 ${remainingCount} 条义项`}
          </Button>
        )}
      </div>
    </div>
  );
};

export interface CardWordResultProps {
  data: WordTranslationResult;
  phase?: WordLookupPhase;
}

export const CardWordResult = memo(_CardWordResult);
