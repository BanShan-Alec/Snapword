import { SoundOutlined, StarFilled, StarOutlined } from '@ant-design/icons';
import type {
  SentenceTranslationResult,
  WordTranslationResult,
} from '@app/shared/schemas/translate';
import type { WordLookupPhase } from '@app/shared/types/translate';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import {
  Alert,
  App,
  Badge,
  Button,
  Card,
  Divider,
  Empty,
  Flex,
  Skeleton,
  Space,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import { memo, useState } from 'react';
import { StatusTag } from '@/components/ui/StatusTag';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数

// 3. 组件本体
const _TranslationResult = (props: TranslationResultProps) => {
  useLingui();
  const { message } = App.useApp();

  // ① 变量声明、解构
  const {
    isLoading,
    streamingText,
    wordResult,
    sentenceResult,
    effectiveMode,
    lookupPhase = 'decided',
    error,
    isFavorite,
    onToggleFavorite,
  } = props;

  // ② 组件状态
  const [isPlaying, setIsPlaying] = useState(false);

  // ④ 数据转换 / 派生
  const hasContent = Boolean(streamingText) || Boolean(wordResult) || Boolean(sentenceResult);

  // ⑤ 逻辑处理函数
  const handleCopy = async (content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      message.success(t`已复制到剪贴板`);
    } catch {
      message.error(t`复制失败`);
    }
  };

  const handleSpeak = (content: string, lang: string) => {
    if (!content || !('speechSynthesis' in window)) return;
    if (isPlaying) {
      window.speechSynthesis.cancel();
      setIsPlaying(false);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(content);
    utterance.lang = lang;
    utterance.onend = () => setIsPlaying(false);
    utterance.onerror = () => setIsPlaying(false);
    setIsPlaying(true);
    window.speechSynthesis.speak(utterance);
  };

  const handleFavorite = async () => {
    const ok = await onToggleFavorite();
    if (ok) message.success(t`已加入生词本`);
  };

  // ⑥ 组件 Effect（见 ③）

  // ⑦ 组件渲染
  if (error) {
    return <Alert type="error" message={t`翻译出错`} description={error} showIcon />;
  }

  if (isLoading && !hasContent) {
    return (
      <Card size="small" className="bg-background-container">
        <Skeleton active paragraph={{ rows: 3 }} />
      </Card>
    );
  }

  if (!hasContent && !isLoading) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={t`暂无翻译结果，请在左侧输入后点击翻译`}
      />
    );
  }

  // 单词模式卡片展示
  if (effectiveMode === 'word' && wordResult) {
    const matchedIdx =
      typeof wordResult.matched_index === 'number' &&
      wordResult.matched_index >= 0 &&
      wordResult.matched_index < wordResult.senses.length
        ? wordResult.matched_index
        : null;
    const orderedSenses = wordResult.senses.map((sense, originalIndex) => ({
      ...sense,
      originalIndex,
      isMatched: matchedIdx === originalIndex,
    }));
    if (matchedIdx !== null && matchedIdx > 0) {
      const [matched] = orderedSenses.splice(matchedIdx, 1);
      orderedSenses.unshift(matched);
    }

    return (
      <Card size="small" className="bg-background-container border-border">
        {/* 词头与音标 */}
        <Flex justify="space-between" align="center" className="mb-2">
          <Space align="baseline" size="middle">
            <Typography.Title level={4} className="!mb-0 font-bold">
              {wordResult.word}
            </Typography.Title>
            {wordResult.phonetic_us && (
              <span className="text-sm text-foreground-secondary font-mono">
                US /{wordResult.phonetic_us}/
              </span>
            )}
            {wordResult.phonetic_uk && (
              <span className="text-sm text-foreground-secondary font-mono">
                UK /{wordResult.phonetic_uk}/
              </span>
            )}
          </Space>

          <Space size="small">
            {wordResult.source === 'local_dict' ? (
              <StatusTag tone={wordResult.offline_context ? 'info' : 'success'}>
                {lookupPhase === 'local_ready'
                  ? t`本地词典`
                  : wordResult.offline_context
                    ? t`离线词典`
                    : t`本地词典 · AI 语境`}
              </StatusTag>
            ) : (
              <Tag>{t`AI 生成`}</Tag>
            )}
            {wordResult.context_missing && <StatusTag tone="warning">{t`未结合语境`}</StatusTag>}
            {wordResult.example_missing && <Tag>{t`例句暂缺`}</Tag>}
            <Tooltip title={isPlaying ? t`停止朗读` : t`朗读`}>
              <Button
                size="small"
                type="text"
                icon={<SoundOutlined className={isPlaying ? 'text-primary' : ''} />}
                aria-label={t`朗读`}
                onClick={() => handleSpeak(wordResult.word, 'en-US')}
              />
            </Tooltip>
            <Tooltip title={isFavorite ? t`已在生词本` : t`加入生词本`}>
              <Button
                size="small"
                type="text"
                icon={isFavorite ? <StarFilled className="text-warning" /> : <StarOutlined />}
                aria-label={isFavorite ? t`已在生词本` : t`加入生词本`}
                onClick={handleFavorite}
              />
            </Tooltip>
            <Button size="small" type="text" onClick={() => handleCopy(wordResult.word)}>
              {t`复制`}
            </Button>
          </Space>
        </Flex>

        {/* 语境释义（支持两阶段占位与离线降级态） */}
        {lookupPhase === 'local_ready' ? (
          <div className="bg-primary/5 border border-primary/20 rounded-control p-2.5 mb-3">
            <div className="h-4 w-2/3 rounded bg-background-sunken opacity-70 mb-1" />
            <Typography.Text type="secondary" className="text-xs">
              {t`正在结合语境分析…`}
            </Typography.Text>
          </div>
        ) : wordResult.offline_context ? (
          <div className="bg-background-sunken border border-border rounded-control p-2.5 mb-3">
            <Typography.Text type="secondary" className="text-xs">
              {t`离线词典 · 语境理解暂不可用`}
            </Typography.Text>
          </div>
        ) : (
          wordResult.context_sense && (
            <div className="bg-primary/5 border border-primary/20 rounded-control p-2.5 mb-3">
              <Space align="center" size="small" className="mb-1">
                <Badge status="processing" color="var(--color-primary)" />
                <span className="text-xs font-semibold text-primary">{t`语境释义`}:</span>
                <span className="text-sm font-medium">{wordResult.context_sense}</span>
              </Space>
              {wordResult.context_snippet && (
                <Typography.Paragraph
                  type="secondary"
                  italic
                  className="!mb-0 text-xs pl-4 border-l-2 border-primary/30"
                >
                  "{wordResult.context_snippet}"
                </Typography.Paragraph>
              )}
            </div>
          )
        )}

        <Divider className="my-2" />

        {/* 常见义项列表 */}
        <Typography.Text strong className="text-xs text-foreground-secondary mb-2 block">
          {t`常用词典义项`}:
        </Typography.Text>

        <div className="flex flex-col gap-2.5">
          {orderedSenses.map((sense) => (
            <div
              key={`${sense.pos}-${sense.originalIndex}`}
              className={
                sense.isMatched
                  ? 'text-sm rounded-control p-1.5 bg-primary/5 border border-primary/30'
                  : 'text-sm'
              }
            >
              <Space align="start" size="small">
                <Tag className="font-mono text-xs font-medium">{sense.pos}</Tag>
                <div className="flex-1">
                  <div className="font-medium text-foreground flex items-center gap-2">
                    <span>{sense.def}</span>
                    {sense.isMatched && <StatusTag tone="info">{t`语境命中`}</StatusTag>}
                  </div>
                  {sense.example && (
                    <Typography.Text type="secondary" italic className="text-xs block mt-0.5">
                      {sense.example}
                    </Typography.Text>
                  )}
                </div>
              </Space>
            </div>
          ))}
        </div>
      </Card>
    );
  }

  // 句子模式流式展示
  return (
    <Card size="small" className="bg-background-container border-border">
      <Flex justify="space-between" align="center" className="mb-2">
        <Space size="small">
          <Typography.Text strong className="text-xs text-foreground-secondary">
            {t`译文结果`}
          </Typography.Text>
          {isLoading && <StatusTag tone="info">{t`生成中...`}</StatusTag>}
          {sentenceResult?.untranslated && <StatusTag tone="warning">{t`保留原文`}</StatusTag>}
          {sentenceResult?.length_anomaly && (
            <StatusTag tone="warning">{t`长度比例异常`}</StatusTag>
          )}
          {sentenceResult?.placeholder_mismatch && (
            <StatusTag tone="danger">{t`代码保护还原失败`}</StatusTag>
          )}
        </Space>

        <Space size="small">
          <Button
            size="small"
            type="text"
            icon={<SoundOutlined className={isPlaying ? 'text-primary' : ''} />}
            aria-label={t`朗读`}
            disabled={!streamingText}
            onClick={() => handleSpeak(streamingText, 'zh-CN')}
          />
          <Button
            size="small"
            type="text"
            disabled={!streamingText}
            onClick={() => handleCopy(streamingText)}
          >
            {t`复制译文`}
          </Button>
        </Space>
      </Flex>

      <div className="min-h-24 p-3 bg-background rounded border border-border/50 text-sm leading-relaxed whitespace-pre-wrap select-text font-sans">
        {streamingText}
        {isLoading && (
          <span className="inline-block w-2 h-4 ml-0.5 bg-primary animate-pulse align-middle" />
        )}
      </div>
    </Card>
  );
};

// 4. Props 类型定义
export interface TranslationResultProps {
  isLoading: boolean;
  streamingText: string;
  wordResult: WordTranslationResult | null;
  sentenceResult: SentenceTranslationResult | null;
  effectiveMode: 'word' | 'sentence';
  lookupPhase?: WordLookupPhase;
  error: string | null;
  isFavorite: boolean;
  onToggleFavorite: () => Promise<boolean>;
}

// 5. 导出与 Memo
export const TranslationResult = memo(_TranslationResult);
