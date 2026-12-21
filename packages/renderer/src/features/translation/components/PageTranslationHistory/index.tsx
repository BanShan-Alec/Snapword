import type { PageTranslationHistoryItem } from '@app/shared/schemas/page-translation-history';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Tooltip } from 'antd';
import { ExternalLink } from 'lucide-react';
import { memo } from 'react';
import { EllipsisText } from '@/components/ui/EllipsisText';
import { EmptyState } from '@/components/ui/EmptyState';
import { Icon } from '@/components/ui/Icon';
import { StatusTag } from '@/components/ui/StatusTag';
import {
  PAGE_TRANSLATION_STATUS_TONES,
  pageTranslationCostText,
  pageTranslationStatusLabel,
} from '@/lib/page-translation-history';

// 1. 私有常量
const SOURCE_LINK_CLASS =
  'inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-chip text-foreground-muted transition-colors duration-150 hover:text-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring';

// 2. 可抽离的纯逻辑/子渲染函数

// 3. 组件本体
/**
 * 翻译页左侧语境侧栏的「网页翻译记录」只读摘要（spec 116 费用可见性闭环）：
 * 两行纸片行（页面标题 + 状态胶囊 / 消耗摘要 + 来源外链入口），
 * 不提供任何触发、停止或删除动作——桌面端只读展示网页翻译消耗。
 */
const _PageTranslationHistory = (props: PageTranslationHistoryProps) => {
  useLingui();

  // ① 变量声明、解构
  const { items, onOpenSource } = props;

  // ② 组件状态

  // ③ 网络IO

  // ④ 数据转换 / 派生

  // ⑤ 逻辑处理函数

  // ⑥ 组件 Effect

  // ⑦ 组件渲染
  return (
    <section
      data-testid="page-translation-history"
      aria-label={t`网页翻译记录`}
      className="flex shrink-0 flex-col gap-1.5 border-t border-split px-2 pt-2"
    >
      <div className="flex shrink-0 items-center justify-between gap-2">
        <span className="text-xs font-semibold tracking-wider text-foreground-muted uppercase">
          {t`网页翻译记录`}
        </span>
      </div>

      {items.length === 0 ? (
        <div data-testid="page-translation-history-empty">
          <EmptyState
            className="py-2"
            title={t`暂无网页翻译记录`}
            description={t`在浏览器扩展中翻译网页后，消耗将记录于此`}
          />
        </div>
      ) : (
        <ul className="flex flex-col gap-1">
          {items.map((item) => (
            <li
              key={item.recordId}
              data-testid="page-translation-history-item"
              data-status={item.status}
              className="flex flex-col gap-1 rounded-row border border-transparent px-2.5 py-2 transition-[background-color,border-color] duration-150 hover:border-split hover:bg-background-hover"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <EllipsisText
                  tooltip={item.title}
                  className="flex-1 truncate text-13 font-medium text-foreground"
                >
                  {item.title}
                </EllipsisText>
                <StatusTag tone={PAGE_TRANSLATION_STATUS_TONES[item.status]}>
                  {pageTranslationStatusLabel(item.status)}
                </StatusTag>
              </div>

              <div className="flex min-w-0 items-center gap-1.5">
                <EllipsisText
                  tooltip={item.url}
                  className="flex-1 truncate text-xs text-foreground-secondary"
                >
                  {pageTranslationCostText(item)}
                </EllipsisText>
                <Tooltip title={item.url}>
                  <button
                    type="button"
                    data-testid="page-translation-source-link"
                    data-page-url={item.url}
                    aria-label={t`打开来源页面`}
                    onClick={() => onOpenSource(item)}
                    className={SOURCE_LINK_CLASS}
                  >
                    <Icon glyph={ExternalLink} size="sm" />
                  </button>
                </Tooltip>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

// 4. Props 类型定义
export interface PageTranslationHistoryProps {
  items: readonly PageTranslationHistoryItem[];
  onOpenSource: (item: PageTranslationHistoryItem) => void;
}

// 5. 导出与 Memo
export const PageTranslationHistory = memo(_PageTranslationHistory);
