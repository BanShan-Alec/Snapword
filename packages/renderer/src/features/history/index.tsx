import { IPC_CHANNELS } from '@app/shared/constants/ipc-channels';
import type { TranslationHistoryItem } from '@app/shared/schemas/history';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import type { ThemeConfig } from 'antd';
import {
  App,
  Button,
  ConfigProvider,
  Empty,
  Input,
  Popconfirm,
  Radio,
  Skeleton,
  Tooltip,
} from 'antd';
import {
  Book,
  Check,
  Copy,
  Eraser,
  Info,
  Languages,
  Pencil,
  Search,
  Star,
  Trash2,
  Volume2,
} from 'lucide-react';
import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { Icon } from '@/components/ui/Icon';
import { PaperCard } from '@/components/ui/PaperCard';
import { StatusTag } from '@/components/ui/StatusTag';
import { callIpc, subscribeIpc } from '@/lib/ipc';
import { useAppStore } from '@/stores/useAppStore';
import { useHistory } from './hooks/useHistory';

// 私有常量

// 历史列表静态骨架局部 token：4 行 44px 高、8px 行距、6px 圆角、下沉面背景色（禁 shimmer）
const HISTORY_SKELETON_THEME: ThemeConfig = {
  token: { controlHeightXS: 8 },
  components: {
    Skeleton: {
      paragraphLiHeight: 44,
      blockRadius: 6,
      gradientFromColor: 'var(--color-bg-sunken)',
    },
  },
};

const HISTORY_SKELETON_PARAGRAPH = {
  rows: 4,
  width: ['100%', '100%', '100%', '100%'],
};

const HISTORY_SKELETON_STYLES = { root: { paddingBlock: 8 } };

// 可抽离的逻辑处理函数/组件
function resultTextOf(item: TranslationHistoryItem): string {
  if (item.mode === 'sentence' && 'text' in item.result.data) {
    return item.result.data.text;
  }
  if (item.mode === 'word' && 'senses' in item.result.data) {
    return item.result.data.senses.map((s) => `${s.pos} ${s.def}`).join('; ');
  }
  return '';
}

export const HistoryFeature: React.FC = () => {
  // ① 变量声明、解构
  useLingui();
  const { message } = App.useApp();
  const [, navigate] = useLocation();
  const setPendingReplay = useAppStore((s) => s.setPendingReplay);

  // ② 组件状态
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [favoriteWords, setFavoriteWords] = useState<Set<string>>(new Set());
  const checkWordsRef = useRef<(() => void) | null>(null);

  // ③ 网络IO / 异步操作
  const {
    items,
    historyData,
    error,
    rawCount,
    search,
    setSearch,
    modeFilter,
    setModeFilter,
    handleDeleteItem,
    handleClearHistory,
    refresh,
  } = useHistory();

  // ④ 数据转换 / 派生
  const showSkeleton = historyData === null && !error;
  const selectedItem = items.find((i) => i.id === selectedId) ?? items[0] ?? null;
  const selectedIsWord = selectedItem?.mode === 'word';
  const selectedIsSaved =
    selectedItem != null &&
    selectedIsWord &&
    favoriteWords.has(selectedItem.text.trim().toLowerCase());

  // ⑤ 逻辑处理函数
  const handleCopy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleSpeak = (text: string, lang = 'en-US') => {
    if (!text || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = lang;
    window.speechSynthesis.speak(utterance);
  };

  const handleToggleFavoriteWord = async (item: TranslationHistoryItem) => {
    if (item.mode !== 'word' || !('senses' in item.result.data)) return;
    const wordData = item.result.data;
    const norm = item.text.trim().toLowerCase();
    if (favoriteWords.has(norm)) return;
    try {
      await callIpc(IPC_CHANNELS.VOCABULARY_SAVE, {
        word: wordData.word,
        phoneticUs: wordData.phonetic_us,
        phoneticUk: wordData.phonetic_uk,
        contextSense: wordData.context_sense,
        contextSnippet: item.context,
        senses: wordData.senses,
      });
      setFavoriteWords((prev) => new Set([...prev, norm]));
    } catch (err) {
      message.error(err instanceof Error ? err.message : t`加入生词本失败`);
    }
  };

  const handleReplayToTranslation = (item: TranslationHistoryItem) => {
    setPendingReplay(item);
    navigate('/');
  };

  // ⑥ 组件 Effect
  // 同步检查原始历史列表中去重后的单词收藏状态（避免搜索/筛选触发重复查询）
  useEffect(() => {
    let mounted = true;
    const sourceItems = historyData ?? [];
    const wordsToCheck = Array.from(
      new Set(sourceItems.filter((i) => i.mode === 'word').map((i) => i.text.trim().toLowerCase())),
    );

    if (wordsToCheck.length === 0) {
      checkWordsRef.current = null;
      return;
    }

    const check = () =>
      Promise.all(
        wordsToCheck.map(async (w) => {
          try {
            const record = await callIpc(IPC_CHANNELS.VOCABULARY_GET_BY_WORD, { word: w });
            return { word: w, isSaved: Boolean(record && !record.deletedAt) };
          } catch {
            return { word: w, isSaved: false };
          }
        }),
      ).then((results) => {
        if (mounted) {
          const nextSet = new Set<string>();
          for (const r of results) {
            if (r.isSaved) nextSet.add(r.word);
          }
          setFavoriteWords(nextSet);
        }
      });

    checkWordsRef.current = () => {
      void check();
    };
    void check();

    return () => {
      mounted = false;
      checkWordsRef.current = null;
    };
  }, [historyData]);

  // 独立订阅生词本变更事件：避免过滤或列表刷新导致重复订阅/退订
  useEffect(() => {
    const unbind = subscribeIpc(IPC_CHANNELS.VOCABULARY_EVENT_CHANGED, () => {
      checkWordsRef.current?.();
    });
    return () => {
      unbind();
    };
  }, []);

  return (
    <div className="h-full min-h-0 grid grid-cols-1 grid-rows-[minmax(0,1fr)_minmax(0,1fr)] lg:grid-rows-1 lg:grid-cols-[2fr_3fr] gap-4">
      {/* 左栏：搜索 / 筛选 + 紧凑列表 */}
      <PaperCard
        className="h-full min-h-0"
        title={t`翻译历史`}
        extra={
          <span className="text-xs text-foreground-secondary tabular-nums">
            {t`共`} <strong className="text-primary-text font-semibold">{rawCount}</strong>{' '}
            {t`/ 20 条`}
          </span>
        }
      >
        <div className="flex flex-1 min-h-0 flex-col gap-3">
          {/* 安静单行提示：仅存内存 */}
          <div className="shrink-0 flex items-center gap-1.5 text-xs text-foreground-secondary">
            <Icon glyph={Info} size="sm" className="text-foreground-muted" />
            <span>{t`仅保留本次运行（上限 20 条），退出后清空`}</span>
          </div>

          {/* 工具栏 */}
          <div className="shrink-0 flex flex-wrap items-center gap-2 pb-2 border-b border-border/60 select-none">
            <Input
              placeholder={t`搜索原文或译文...`}
              prefix={<Icon glyph={Search} size="sm" className="text-foreground-secondary" />}
              allowClear
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="flex-1 min-w-36"
              size="small"
            />
            <Radio.Group
              value={modeFilter}
              onChange={(e) => setModeFilter(e.target.value)}
              optionType="button"
              buttonStyle="solid"
              size="small"
            >
              <Radio.Button value="all">{t`全部`}</Radio.Button>
              <Radio.Button value="word">{t`单词`}</Radio.Button>
              <Radio.Button value="sentence">{t`句子`}</Radio.Button>
            </Radio.Group>
            <Popconfirm
              title={t`确认清空翻译历史？`}
              description={t`将清空本次运行的全部记录，不会影响生词本。`}
              okText={t`清空`}
              cancelText={t`取消`}
              okButtonProps={{ danger: true }}
              onConfirm={handleClearHistory}
              disabled={rawCount === 0}
            >
              <Button
                danger
                size="small"
                icon={<Icon glyph={Eraser} size="sm" />}
                disabled={rawCount === 0}
                aria-label={t`清空历史`}
              />
            </Popconfirm>
          </div>

          {/* 列表：首拉未就绪时展示静态骨架，就绪后按数据渲染空态或列表，刷新与事件推送不闪骨架 */}
          <ConfigProvider theme={HISTORY_SKELETON_THEME}>
            <Skeleton
              loading={showSkeleton}
              active={false}
              title={false}
              paragraph={HISTORY_SKELETON_PARAGRAPH}
              styles={HISTORY_SKELETON_STYLES}
            >
              {historyData === null && error ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-3 py-6 text-center text-sm text-foreground-secondary">
                  <span className="font-semibold text-foreground">{t`加载历史记录失败`}</span>
                  <span>{error.message}</span>
                  <Button size="small" onClick={() => void refresh()}>
                    {t`重试`}
                  </Button>
                </div>
              ) : items.length === 0 ? (
                <div className="flex-1 flex items-center justify-center py-6 text-center">
                  <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={
                      <div className="flex flex-col gap-1 text-sm text-foreground-secondary">
                        <span className="font-semibold text-foreground">{t`还没有翻译记录`}</span>
                        <span>{t`在划词浮窗或主窗口发起的翻译将自动记录于此`}</span>
                      </div>
                    }
                  >
                    <Button type="primary" size="small" onClick={() => navigate('/')}>
                      {t`去翻译`}
                    </Button>
                  </Empty>
                </div>
              ) : (
                <div className="flex flex-1 min-h-0 flex-col gap-1 overflow-y-auto pr-1">
                  {items.map((item) => {
                    const isWord = item.mode === 'word';
                    const active = item.id === selectedItem?.id;
                    const timeStr = new Date(item.timestamp).toLocaleTimeString(undefined, {
                      hour: '2-digit',
                      minute: '2-digit',
                    });
                    return (
                      <button
                        key={item.id}
                        type="button"
                        aria-current={active ? 'true' : undefined}
                        onClick={() => setSelectedId(item.id)}
                        className={`flex items-center gap-2 rounded-control border px-2 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                          active
                            ? 'bg-primary/10 border-primary/30'
                            : 'border-transparent hover:bg-background-sunken'
                        }`}
                      >
                        {isWord ? (
                          <Icon glyph={Book} size="sm" className="shrink-0 text-primary" />
                        ) : (
                          <Icon glyph={Languages} size="sm" className="shrink-0 text-success" />
                        )}
                        <span className="flex-1 truncate text-sm text-foreground">{item.text}</span>
                        <span className="shrink-0 font-mono text-xs tabular-nums text-foreground-muted">
                          {timeStr}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </Skeleton>
          </ConfigProvider>
        </div>
      </PaperCard>

      {/* 右栏：详情 */}
      <PaperCard title={t`详情`} className="h-full min-h-0">
        {selectedItem ? (
          <div className="flex flex-1 min-h-0 flex-col gap-3 overflow-y-auto pr-1 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <StatusTag tone={selectedItem.source === 'card' ? 'info' : 'success'}>
                  {selectedItem.source === 'card' ? t`划词` : t`手动`}
                </StatusTag>
                <span className="font-mono text-xs tabular-nums text-foreground-secondary">
                  {new Date(selectedItem.timestamp).toLocaleString()}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <Tooltip title={t`带回翻译页编辑`}>
                  <Button
                    size="small"
                    type="text"
                    icon={<Icon glyph={Pencil} size="sm" />}
                    aria-label={t`带回翻译页编辑`}
                    onClick={() => handleReplayToTranslation(selectedItem)}
                  />
                </Tooltip>
                <Tooltip title={copiedId === selectedItem.id ? t`已复制` : t`复制译文`}>
                  <Button
                    size="small"
                    type="text"
                    icon={
                      copiedId === selectedItem.id ? (
                        <Icon glyph={Check} size="sm" className="text-success" />
                      ) : (
                        <Icon glyph={Copy} size="sm" />
                      )
                    }
                    aria-label={t`复制译文`}
                    onClick={() => handleCopy(selectedItem.id, resultTextOf(selectedItem))}
                  />
                </Tooltip>
                <Tooltip title={t`朗读原文`}>
                  <Button
                    size="small"
                    type="text"
                    icon={<Icon glyph={Volume2} size="sm" />}
                    aria-label={t`朗读原文`}
                    onClick={() => handleSpeak(selectedItem.text)}
                  />
                </Tooltip>
                {selectedIsWord && (
                  <Tooltip title={selectedIsSaved ? t`已在生词本` : t`加入生词本`}>
                    <Button
                      size="small"
                      type="text"
                      icon={
                        selectedIsSaved ? (
                          <Icon
                            glyph={Star}
                            size="sm"
                            fill="currentColor"
                            className="text-warning"
                          />
                        ) : (
                          <Icon glyph={Star} size="sm" />
                        )
                      }
                      aria-label={selectedIsSaved ? t`已在生词本` : t`加入生词本`}
                      onClick={() => handleToggleFavoriteWord(selectedItem)}
                    />
                  </Tooltip>
                )}
                <Tooltip title={t`删除此条`}>
                  <Button
                    size="small"
                    type="text"
                    danger
                    icon={<Icon glyph={Trash2} size="sm" />}
                    aria-label={t`删除此条`}
                    onClick={() => handleDeleteItem(selectedItem.id)}
                  />
                </Tooltip>
              </div>
            </div>

            {/* 原文 */}
            <div className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-foreground-secondary">{t`原文`}</span>
              <div className="select-text max-w-prose rounded-control border border-border/50 bg-background-sunken p-2.5 leading-relaxed">
                {selectedItem.text}
              </div>
            </div>

            {/* 译文 / 词义 */}
            <div className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-foreground-secondary">
                {selectedIsWord ? t`义项` : t`译文`}
              </span>
              {selectedIsWord && 'senses' in selectedItem.result.data ? (
                <div className="flex flex-col gap-2">
                  {'context_sense' in selectedItem.result.data &&
                    selectedItem.result.data.context_sense && (
                      <div className="rounded-control border-l-4 border-primary bg-primary-light p-2.5 text-sm">
                        <span className="text-xs font-semibold text-primary-text">
                          {t`语境义`}:{' '}
                        </span>
                        {selectedItem.result.data.context_sense}
                      </div>
                    )}
                  {selectedItem.result.data.senses.map((sense, idx) => (
                    <div key={`${sense.pos}-${idx}`} className="text-sm">
                      <span className="mr-1.5 font-mono font-semibold text-primary-text">
                        {sense.pos}
                      </span>
                      <span className="text-foreground">{sense.def}</span>
                      {sense.example && (
                        <span className="ml-2 text-xs italic text-foreground-secondary">
                          {sense.example}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="select-text max-w-prose whitespace-pre-wrap rounded-control border border-border/50 bg-background-sunken p-2.5 leading-relaxed">
                  {resultTextOf(selectedItem)}
                </div>
              )}
            </div>

            {selectedItem.context && (
              <div className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-foreground-secondary">{t`语境`}</span>
                <div className="max-w-prose rounded-control border border-border/40 bg-background-sunken p-2.5 text-xs italic text-foreground-secondary">
                  &ldquo;{selectedItem.context}&rdquo;
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center">
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t`选择左侧记录查看详情`} />
          </div>
        )}
      </PaperCard>
    </div>
  );
};

export default HistoryFeature;
