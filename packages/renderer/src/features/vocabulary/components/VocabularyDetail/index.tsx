import { DeleteOutlined, ReadOutlined, SoundOutlined } from '@ant-design/icons';
import type { VocabularyRecordDto } from '@app/shared/schemas/vocabulary';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Empty, Popconfirm, Tag, Tooltip } from 'antd';
import type React from 'react';

export interface VocabularyDetailProps {
  word: VocabularyRecordDto | null;
  onDeleteWord: (record: VocabularyRecordDto) => void;
}

export const VocabularyDetail: React.FC<VocabularyDetailProps> = ({ word, onDeleteWord }) => {
  useLingui();

  if (!word) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t`选择左侧生词查看详情`} />;
  }

  const phonetic = word.phoneticUs
    ? `/${word.phoneticUs}/`
    : word.phoneticUk
      ? `/${word.phoneticUk}/`
      : '';

  const handleSpeak = () => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(word.word);
    utterance.lang = 'en-US';
    window.speechSynthesis.speak(utterance);
  };

  const createdDate = word.createdAt
    ? new Date(word.createdAt).toLocaleString(undefined, {
        dateStyle: 'short',
        timeStyle: 'short',
      })
    : '';

  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex items-baseline justify-between gap-3">
        <div className="flex min-w-0 items-baseline gap-2.5 flex-wrap">
          <span className="text-2xl font-semibold tracking-tight text-foreground leading-tight">
            {word.word}
          </span>
          {phonetic && (
            <span className="font-mono text-xs text-foreground-secondary">{phonetic}</span>
          )}
          <Tooltip title={t`发音`}>
            <Button
              type="text"
              size="small"
              icon={<SoundOutlined />}
              aria-label={t`发音`}
              onClick={handleSpeak}
              className="h-7 w-7 p-0 self-center text-foreground-secondary hover:text-primary-text"
            />
          </Tooltip>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs text-foreground-secondary tabular-nums">{createdDate}</span>
          <Popconfirm
            title={t`确认删除该生词？`}
            description={t`删除后 5 秒内可在屏幕底部撤销`}
            okText={t`删除`}
            cancelText={t`取消`}
            okButtonProps={{ danger: true }}
            onConfirm={() => onDeleteWord(word)}
          >
            <Button
              type="text"
              size="small"
              danger
              icon={<DeleteOutlined />}
              aria-label={t`删除`}
              className="h-7 w-7 p-0"
            />
          </Popconfirm>
        </div>
      </div>

      {word.tags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {word.tags.map((tg) => (
            <Tag key={tg} className="m-0 text-xs">
              {tg}
            </Tag>
          ))}
        </div>
      )}

      {word.contextSense && (
        <div className="flex items-baseline gap-2 rounded-control border-l-4 border-primary bg-primary-light p-2.5">
          <span className="shrink-0 text-xs font-semibold text-primary-text">{t`语境义`}</span>
          <span className="font-semibold text-foreground">{word.contextSense}</span>
        </div>
      )}

      {word.senses && word.senses.length > 0 && (
        <div className="flex flex-col gap-1.5 max-w-prose">
          {word.senses.map((sense, idx) => (
            <div key={idx} className="text-sm leading-relaxed text-foreground-secondary">
              <span className="mr-1.5 font-mono font-semibold text-foreground">{sense.pos}</span>
              <span className="text-foreground">{sense.def}</span>
              {sense.example && (
                <span className="ml-2 text-xs italic text-foreground-secondary">
                  &ldquo;{sense.example}&rdquo;
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {word.contextSnippet && (
        <div className="mt-1 flex items-start gap-1.5 max-w-prose rounded-control border border-border/50 bg-background-sunken p-2.5 text-xs text-foreground-secondary">
          <ReadOutlined className="mt-0.5 shrink-0 text-primary" />
          <span className="italic">&ldquo;{word.contextSnippet}&rdquo;</span>
        </div>
      )}
    </div>
  );
};
