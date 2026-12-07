import type { SentenceTranslationResult } from '@app/shared/schemas/translate';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { memo } from 'react';

interface TextSegment {
  type: 'text' | 'code';
  content: string;
}

/**
 * 将译文中的行内反引号片段解析为代码保护胶囊（.code-token）；
 * 流式阶段遇到尚未闭合的末尾反引号时按纯文本渲染，避免闪烁抖动。
 */
export function splitInlineCodeTokens(input: string): TextSegment[] {
  if (!input.includes('`')) {
    return [{ type: 'text', content: input }];
  }

  const segments: TextSegment[] = [];
  const pattern = /`([^`\r\n]+)`/g;
  let lastIndex = 0;

  for (const match of input.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      segments.push({ type: 'text', content: input.slice(lastIndex, start) });
    }
    segments.push({ type: 'code', content: match[1] });
    lastIndex = start + match[0].length;
  }

  if (lastIndex < input.length) {
    segments.push({ type: 'text', content: input.slice(lastIndex) });
  }

  return segments;
}

const _CardSentenceResult = (props: CardSentenceResultProps) => {
  useLingui();

  // ① 变量声明、解构
  const { streamingText, result, isLoading, isStopped } = props;

  // ④ 数据转换 / 派生
  const displayText = result?.text || streamingText;
  const segments = splitInlineCodeTokens(displayText);

  // ⑦ 组件渲染
  return (
    <div className="flex flex-col gap-2 px-3.5 py-3 select-text">
      <div className="text-xs font-semibold text-foreground-secondary">{t`中文译文`}</div>

      <div className="text-sm leading-relaxed text-foreground whitespace-pre-wrap break-words font-sans">
        {segments.map((segment, index) => {
          const key = `${index}-${segment.type}-${segment.content.slice(0, 12)}`;
          if (segment.type === 'code') {
            return (
              <code key={key} className="code-token mx-0.5 break-all">
                {segment.content}
              </code>
            );
          }
          return <span key={key}>{segment.content}</span>;
        })}
        {isLoading && (
          <span
            aria-hidden="true"
            className="ml-0.5 inline-block font-mono font-semibold text-primary-text"
          >
            ▌
          </span>
        )}
      </div>

      {isStopped && (
        <div className="text-xs text-foreground-muted">
          {t`已停止流式输出（保留当前已输出译文）`}
        </div>
      )}
    </div>
  );
};

export interface CardSentenceResultProps {
  streamingText: string;
  result: SentenceTranslationResult | null;
  isLoading: boolean;
  isStopped: boolean;
}

export const CardSentenceResult = memo(_CardSentenceResult);
