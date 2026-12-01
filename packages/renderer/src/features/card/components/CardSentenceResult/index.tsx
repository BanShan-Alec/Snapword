import type { SentenceTranslationResult } from '@app/shared/schemas/translate';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type React from 'react';

export interface CardSentenceResultProps {
  streamingText: string;
  result: SentenceTranslationResult | null;
  isLoading: boolean;
  isStopped: boolean;
}

export const CardSentenceResult: React.FC<CardSentenceResultProps> = ({
  streamingText,
  result,
  isLoading,
  isStopped,
}) => {
  useLingui();
  const displayText = result?.text || streamingText;

  return (
    <div className="flex flex-col gap-2 px-3 py-3 select-text">
      <div className="text-xs font-semibold text-foreground-secondary">{t`中文译文`}</div>

      <div className="rounded-control bg-background-sunken p-3">
        <div className="text-base leading-normal text-foreground whitespace-pre-wrap font-sans">
          {displayText}
          {isLoading && (
            <span className="inline-block ml-0.5 font-bold text-primary-text animate-pulse">▌</span>
          )}
        </div>

        {isStopped && (
          <div className="mt-2 text-xs text-foreground-muted italic">
            {t`已停止流式输出（保留当前已输出译文）`}
          </div>
        )}
      </div>
    </div>
  );
};
