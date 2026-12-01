import { SoundOutlined } from '@ant-design/icons';
import type { WordTranslationResult } from '@app/shared/schemas/translate';
import type { WordLookupPhase } from '@app/shared/types/translate';
import { Button, Tag, Tooltip } from 'antd';
import type React from 'react';
import { useState } from 'react';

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
    if (phase === 'local_ready') return '本地词典';
    if (data.offline_context) return '离线词典';
    return '本地词典 · AI 语境';
  }
  return 'AI 生成';
}

export const CardWordResult: React.FC<CardWordResultProps> = ({ data, phase = 'decided' }) => {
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
      className="flex flex-col gap-3 px-3 py-2.5 text-sm select-text"
      data-lookup-phase={phase}
      data-lookup-source={data.source ?? 'llm'}
    >
      {/* 1 & 2: 词头与音标 + 朗读按钮 */}
      <div className="flex items-baseline justify-between border-b border-border/60 pb-2">
        <div className="flex items-baseline gap-2.5 flex-wrap">
          <span className="text-2xl font-bold tracking-tight text-foreground">{data.word}</span>
          <div className="flex items-center gap-2 text-sm text-foreground-secondary">
            {data.phonetic_us && (
              <span className="flex items-center gap-1 font-mono">
                <span>美 /{data.phonetic_us}/</span>
                <Button
                  type="text"
                  size="small"
                  icon={<SoundOutlined className={playingVoice === 'us' ? 'text-primary' : ''} />}
                  onClick={() => handleSpeak('us')}
                  className="h-5 w-5 p-0"
                />
              </span>
            )}
            {data.phonetic_uk && (
              <span className="flex items-center gap-1 font-mono opacity-80">
                <span>英 /{data.phonetic_uk}/</span>
                <Button
                  type="text"
                  size="small"
                  icon={<SoundOutlined className={playingVoice === 'uk' ? 'text-primary' : ''} />}
                  onClick={() => handleSpeak('uk')}
                  className="h-5 w-5 p-0"
                />
              </span>
            )}
          </div>
        </div>
        <Tag className="m-0 text-xs text-foreground-muted border-0 bg-background-sunken">
          {sourceBadge}
        </Tag>
      </div>

      {/* 3: 本句含义 (语境义，置顶；local_ready 阶段使用静态灰条占位，遵循交互规范禁 shimmer) */}
      <div className="rounded-r-lg border-l-4 border-primary bg-primary-light p-2.5">
        <div className="text-xs font-semibold text-primary">▎本句含义</div>
        {phase === 'local_ready' ? (
          <div className="mt-1.5 flex flex-col gap-1.5" data-testid="context-sense-placeholder">
            <div className="h-4 w-3/4 rounded bg-background-sunken opacity-70" />
            <div className="text-xs text-foreground-muted">正在结合语境分析…</div>
          </div>
        ) : data.offline_context ? (
          <div className="mt-1 text-xs text-foreground-muted" data-testid="offline-context-notice">
            离线词典 · 语境理解暂不可用
          </div>
        ) : data.context_sense ? (
          <div className="mt-1">
            <div className="text-base font-medium leading-relaxed text-foreground">
              {data.context_sense}
            </div>
            {data.context_snippet && (
              <div className="mt-1 text-xs text-foreground-secondary italic">
                原句：&ldquo;{data.context_snippet}&rdquo;
              </div>
            )}
          </div>
        ) : data.source === 'local_dict' && data.context_snippet ? (
          <div className="mt-1">
            <div className="text-xs text-foreground-muted">
              当前语境未匹配预设义项，请结合下方词典释义参考
            </div>
            <div className="mt-1 text-xs text-foreground-secondary italic">
              原句：&ldquo;{data.context_snippet}&rdquo;
            </div>
          </div>
        ) : (
          <Tooltip title="未能读取所在上下文句子">
            <div className="mt-1 text-xs text-foreground-muted">
              未结合语境（未能获取上下文原句）
            </div>
          </Tooltip>
        )}
      </div>

      {/* 4: 全部义项 */}
      <div className="flex flex-col gap-2">
        <div className="text-xs font-semibold text-foreground-secondary">全部义项</div>
        <div className="flex flex-col gap-2">
          {displayedSenses.map((sense) => (
            <div
              key={`${sense.pos}-${sense.originalIndex}`}
              data-sense-index={sense.originalIndex}
              data-matched={sense.isMatched ? 'true' : 'false'}
              className={
                sense.isMatched
                  ? 'flex flex-col gap-0.5 text-xs rounded-md p-1.5 bg-primary-light border border-primary/40 transition-colors matched-sense'
                  : 'flex flex-col gap-0.5 text-xs rounded-md p-1.5 hover:bg-background-sunken transition-colors'
              }
            >
              <div className="flex items-baseline gap-2">
                <span className="font-semibold text-primary min-w-6">{sense.pos}</span>
                <span className="text-sm text-foreground flex-1">{sense.def}</span>
                {sense.isMatched && (
                  <Tag color="blue" className="m-0 text-xs leading-tight">
                    语境命中
                  </Tag>
                )}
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
            className="self-start p-0 text-xs text-primary"
          >
            展开剩余 {remainingCount} 条义项
          </Button>
        )}
      </div>
    </div>
  );
};
