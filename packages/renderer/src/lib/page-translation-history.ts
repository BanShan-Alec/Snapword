import type {
  PageTranslationHistoryItem,
  PageTranslationHistoryStatus,
} from '@app/shared/schemas/page-translation-history';
import { t } from '@lingui/core/macro';
import type { StatusTone } from '@/components/ui/StatusTag/tone';

/**
 * 网页翻译记录只读展示的文案与语义档位唯一产出点（工单 125 / spec 116）。
 *
 * 语境侧栏与 `Ctrl+P` 历史作用域共用同一份状态标识与消耗摘要，
 * 避免两处各写一遍后文案或档位漂移；`t` 宏是编译期宏（非运行时 lingui），
 * 故留在本文件由 `.tsx` 调用方取函数结果。
 */

/** 五种状态 → StatusTag 语义档位（running 进行中 / ok 完成 / partial 与触顶需注意 / aborted 用户中止） */
export const PAGE_TRANSLATION_STATUS_TONES: Readonly<
  Record<PageTranslationHistoryStatus, StatusTone>
> = Object.freeze({
  running: 'info',
  ok: 'success',
  partial: 'warning',
  aborted: 'neutral',
  'limit-reached': 'warning',
});

/** 状态中文标识（与划词历史的「已终止」刻意区分：网页翻译的中止来自用户停止或标签页关闭） */
export function pageTranslationStatusLabel(status: PageTranslationHistoryStatus): string {
  const labels: Record<PageTranslationHistoryStatus, string> = {
    running: t`翻译中`,
    ok: t`已完成`,
    partial: t`部分完成`,
    aborted: t`已中止`,
    'limit-reached': t`已达上限`,
  };
  return labels[status];
}

/**
 * 消耗摘要：合并触发次数 · 估算 token · 缓存命中段数。
 * 数值如实展示（含 0），不把「零缓存命中」改写成「无」。
 */
export function pageTranslationCostText(item: PageTranslationHistoryItem): string {
  return [
    t`触发 ${item.triggerCount} 次`,
    t`估算 ${item.estimatedTokens} token`,
    t`缓存命中 ${item.cacheHits} 段`,
  ].join(' · ');
}
