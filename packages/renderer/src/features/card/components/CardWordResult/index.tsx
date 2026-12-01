import { SoundOutlined } from '@ant-design/icons';
import type { WordTranslationResult } from '@app/shared/schemas/translate';
import type { WordLookupPhase } from '@app/shared/types/translate';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Tag, Tooltip } from 'antd';
import type React from 'react';
import { useState } from 'react';
import { StatusTag } from '@/components/ui/StatusTag';

export interface CardWordResultProps {
  data: WordTranslationResult;
  phase?: WordLookupPhase;
}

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

export const CardWordResult: React.FC<CardWordResultProps> = ({ data, phase = 'decided' }) => {
  useLingui();
  const [showAllSenses, setShowAllSenses] = useState(false);
  const [playingVoice, setPlayingVoice] = useState<'us' | 'uk' | null>(null);

  const handleSpeak = (accent: 'us' | 'uk') => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    setPlayingVoice(accent);
    const utterance = new SpeechSynthesisUtterance(data.word);
    utterance.lang = accent === 'us' ? 'en-US' : 'en-GB';
    utterance.onend = () => setPlayingVoice(null);
    utterance.onerror = () => setPlayingVoice(null);
    window.speechSynthesis.speak(utterance);
  };

  const orderedSenses = buildOrderedSenses(data);
  const displayedSenses = showAllSenses ? orderedSenses : orderedSenses.slice(0, 3);
  const remainingCount = orderedSenses.length - 3;
  const sourceBadge = getSourceBadgeText(data, phase);

  return (
    <div
      className="flex flex-col gap-3 px-3 py-3 text-sm select-text"
      data-lookup-phase={phase}
      data-lookup-source={data.source ?? 'llm'}
    >
      {/* 1 & 2: 词头与音标 + 朗读按钮 */}
      <div className="flex items-baseline justify-between gap-2 border-b border-border/60 pb-2">
        <div className="flex items-baseline gap-2.5 flex-wrap min-w-0">
          <span className="text-2xl font-bold tracking-tight text-foreground leading-tight">
            {data.word}
          </span>
          <div className="flex items-center gap-2 text-sm text-foreground-secondary">
            {data.phonetic_us && (
              <span className="flex items-center gap-0.5 font-mono">
                <span>
                  {t`美`} /{data.phonetic_us}/
                </span>
                <Button
                  type="text"
                  size="small"
                  aria-label={t`美式发音`}
                  icon={<SoundOutlined className={playingVoice === 'us' ? 'text-primary' : ''} />}
                  onClick={() => handleSpeak('us')}
                  className="h-7 w-7 p-0"
                />
              </span>
            )}
            {data.phonetic_uk && (
              <span className="flex items-center gap-0.5 font-mono">
                <span>
                  {t`英`} /{data.phonetic_uk}/
                </span>
                <Button
                  type="text"
                  size="small"
                  aria-label={t`英式发音`}
                  icon={<SoundOutlined className={playingVoice === 'uk' ? 'text-primary' : ''} />}
                  onClick={() => handleSpeak('uk')}
                  className="h-7 w-7 p-0"
                />
              </span>
            )}
          </div>
        </div>
        <Tag className="m-0 shrink-0 text-xs text-foreground-secondary border-0 bg-background-sunken">
          {sourceBadge}
        </Tag>
      </div>

      {/* 3: 语境义 (置顶；local_ready 阶段使用静态占位，遵循交互规范禁 shimmer) */}
      <div className="rounded-control border-l-4 border-primary bg-primary-light p-2.5">
        <div className="text-xs font-semibold text-primary-text">{t`语境义`}</div>
        {phase === 'local_ready' ? (
          <div className="mt-1.5 flex flex-col gap-1.5" data-testid="context-sense-placeholder">
            <div className="h-4 w-3/4 rounded-chip bg-primary/20" />
            <div className="text-xs text-foreground-secondary">{t`正在结合语境分析…`}</div>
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
            <div className="text-base font-semibold leading-relaxed text-foreground">
              {data.context_sense}
            </div>
            {data.context_snippet && (
              <div className="mt-1 text-xs text-foreground-secondary italic">
                {t`原句：`}&ldquo;{data.context_snippet}&rdquo;
              </div>
            )}
          </div>
        ) : data.source === 'local_dict' && data.context_snippet ? (
          <div className="mt-1">
            <div className="text-xs text-foreground-secondary">
              {t`当前语境未匹配预设义项，请结合下方词典释义参考`}
            </div>
            <div className="mt-1 text-xs text-foreground-secondary italic">
              {t`原句：`}&ldquo;{data.context_snippet}&rdquo;
            </div>
          </div>
        ) : (
          <Tooltip title={t`未能读取所在上下文句子`}>
            <div className="mt-1 text-xs text-foreground-secondary">
              {t`未结合语境（未能获取上下文原句）`}
            </div>
          </Tooltip>
        )}
      </div>

      {/* 4: 全部义项 */}
      <div className="flex flex-col gap-1.5">
        <div className="text-xs font-semibold text-foreground-secondary">{t`全部义项`}</div>
        <div className="flex flex-col gap-1.5">
          {displayedSenses.map((sense) => (
            <div
              key={`${sense.pos}-${sense.originalIndex}`}
              data-sense-index={sense.originalIndex}
              data-matched={sense.isMatched ? 'true' : 'false'}
              className={
                sense.isMatched
                  ? 'flex flex-col gap-0.5 text-xs rounded-control p-2 bg-primary-light border border-primary/40 transition-colors matched-sense'
                  : 'flex flex-col gap-0.5 text-xs rounded-control p-1.5 hover:bg-background-sunken transition-colors'
              }
            >
              <div className="flex items-baseline gap-2">
                <span className="font-mono font-semibold text-primary-text min-w-6">
                  {sense.pos}
                </span>
                <span className="text-sm text-foreground flex-1">{sense.def}</span>
                {sense.isMatched && <StatusTag tone="info">{t`语境命中`}</StatusTag>}
              </div>
              {sense.example && (
                <div className="mt-0.5 pl-8 text-xs text-foreground-secondary italic">
                  {sense.example}
                </div>
              )}
            </div>
          ))}
        </div>

        {orderedSenses.length > 3 && !showAllSenses && (
          <Button
            type="link"
            size="small"
            onClick={() => setShowAllSenses(true)}
            className="self-start p-0 text-xs text-primary-text"
          >
            {t`展开剩余 ${remainingCount} 条义项`}
          </Button>
        )}
      </div>
    </div>
  );
};
