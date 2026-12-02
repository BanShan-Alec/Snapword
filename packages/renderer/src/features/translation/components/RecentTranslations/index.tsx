import { BookOutlined, HistoryOutlined, TranslationOutlined } from '@ant-design/icons';
import type { TranslationHistoryItem } from '@app/shared/schemas/history';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { memo, useEffect, useState } from 'react';
import { AppCard } from '@/components/ui/AppCard';
import { EllipsisText } from '@/components/ui/EllipsisText';
import { subscribeIpc } from '@/lib/ipc';

// 1. 私有常量

// 2. 可抽离的纯逻辑/子渲染函数
function extractPreview(item: TranslationHistoryItem): string {
  if (item.mode === 'sentence' && 'text' in item.result.data) {
    return item.result.data.text;
  }
  if (item.mode === 'word' && 'senses' in item.result.data) {
    return item.result.data.senses[0]?.def || '';
  }
  return '';
}

// 3. 组件本体
const _RecentTranslations = (props: RecentTranslationsProps) => {
  useLingui();
  // ① 变量声明、解构
  const { onSelect } = props;

  // ② 组件状态
  const [recentItems, setRecentItems] = useState<TranslationHistoryItem[]>([]);

  // ⑥ 组件 Effect
  useEffect(() => {
    let mounted = true;

    window.api?.history
      ?.get()
      .then((res) => {
        if (mounted && res?.success && Array.isArray(res.data)) {
          setRecentItems(res.data.slice(0, 5));
        }
      })
      .catch(() => {});

    const unbind = subscribeIpc('history.onChanged', (newItems) => {
      if (mounted && Array.isArray(newItems)) {
        setRecentItems(newItems.slice(0, 5));
      }
    });

    return () => {
      mounted = false;
      unbind();
    };
  }, []);

  // ⑦ 组件渲染
  if (recentItems.length === 0) {
    return null;
  }

  return (
    <AppCard
      title={
        <span className="flex items-center gap-1.5 text-sm font-semibold">
          <HistoryOutlined className="text-primary" />
          <span>{t`最近翻译（点击恢复展示）`}</span>
        </span>
      }
    >
      <div className="flex flex-col gap-1.5">
        {recentItems.map((item) => {
          const isWord = item.mode === 'word';
          const preview = extractPreview(item);

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item)}
              className="flex items-center gap-2.5 rounded-control border border-transparent bg-background-sunken/60 px-2.5 py-2 text-left transition-colors hover:border-border hover:bg-background-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary cursor-pointer group"
            >
              {isWord ? (
                <BookOutlined className="text-primary shrink-0" />
              ) : (
                <TranslationOutlined className="text-success shrink-0" />
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <EllipsisText
                  tooltip={item.text}
                  className="block text-sm font-semibold text-foreground truncate group-hover:text-primary-text transition-colors"
                >
                  {item.text}
                </EllipsisText>
                {preview && (
                  <EllipsisText
                    tooltip={preview}
                    className="block text-xs text-foreground-secondary truncate"
                  >
                    {preview}
                  </EllipsisText>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </AppCard>
  );
};

// 4. Props 类型定义
export interface RecentTranslationsProps {
  onSelect: (item: TranslationHistoryItem) => void;
}

// 5. 导出与 Memo
export const RecentTranslations = memo(_RecentTranslations);
