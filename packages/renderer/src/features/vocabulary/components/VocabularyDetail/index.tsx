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
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="text-lg font-semibold tracking-tight text-foreground">{word.word}</span>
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
              className="h-6 w-6 p-0 text-foreground-secondary hover:text-primary"
            />
          </Tooltip>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-foreground-secondary">{createdDate}</span>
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
            <Tag key={tg} color="blue" className="text-xs">
              {tg}
            </Tag>
          ))}
        </div>
      )}

      {word.contextSense && (
        <div className="flex items-baseline gap-2 rounded-control border-l-2 border-primary bg-primary/5 p-2">
          <span className="shrink-0 text-xs font-medium text-primary">{t`语境义`}</span>
          <span className="font-medium text-foreground">{word.contextSense}</span>
        </div>
      )}

      {word.senses && word.senses.length > 0 && (
        <div className="flex flex-col gap-1">
          {word.senses.map((sense, idx) => (
            <div key={idx} className="text-sm leading-relaxed text-foreground-secondary">
              <span className="mr-1.5 font-semibold italic text-foreground/80">{sense.pos}</span>
              <span>{sense.def}</span>
              {sense.example && (
                <span className="ml-2 text-xs italic text-foreground-secondary/70">
                  &ldquo;{sense.example}&rdquo;
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {word.contextSnippet && (
        <div className="mt-1 flex items-start gap-1.5 rounded-control border border-border/50 bg-background-elevated p-2 text-xs text-foreground-secondary">
          <ReadOutlined className="mt-0.5 shrink-0 text-primary" />
          <span className="italic">&ldquo;{word.contextSnippet}&rdquo;</span>
        </div>
      )}
    </div>
  );
};
