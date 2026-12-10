import { CLIPBOARD_AUTO_TRANSLATE_MAX_CHARS } from '@app/shared/constants/preferences';
import type { CaptureErrorCode } from '@app/shared/schemas/capture';
import type { ClipboardFallbackSnapshot } from '@app/shared/types/card';
import { t } from '@lingui/core/macro';
import { useLingui } from '@lingui/react';
import { Button, Tooltip } from 'antd';
import {
  Check,
  CircleX,
  ClipboardPaste,
  Copy,
  Info,
  LockKeyhole,
  Redo2,
  ScanText,
} from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import {
  captureFailureHint,
  captureFailureNotice,
  clipboardFallbackGuide,
} from '../../lib/notice-copy';

const TOOLTIP_NO_DRAG_CLASSNAMES = { root: 'no-drag' } as const;

const _CardNotice = (props: CardNoticeProps) => {
  useLingui();

  // ① 变量声明、解构
  const {
    notice,
    error,
    text,
    failureCode,
    clipboardFallback,
    inlineHint,
    processName,
    onRetry,
    onCopy,
    onClose,
    onTranslateClipboard,
    onReadClipboard,
  } = props;

  // ② 组件状态
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ④ 数据转换 / 派生
  const message = error || notice || t`未获取到选中文本`;
  const isError = Boolean(error);
  // 剪贴板有可翻译英文时展示预览盒与「翻译剪贴板内容」主按钮，否则回落单行读取引导
  const hasUsableClipboard =
    clipboardFallback?.status === 'ready_preview' && Boolean(clipboardFallback.text);
  // 自动开译模式下超过防呆阈值会回落到预览确认（spec #93 §1），不告知会让用户误以为配置失效
  const autoDowngradedByLength = clipboardFallback?.autoDowngradedReason === 'length_limit';

  // ⑤ 逻辑处理函数
  const handleCopyText = async () => {
    if (!text) return;
    try {
      if (onCopy) {
        await onCopy(text);
      } else {
        await navigator.clipboard.writeText(text);
      }
      setCopied(true);
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  // ⑥ 组件 Effect
  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // ⑦ 组件渲染
  // 分支顺序即语义优先级（spec #93 §6）：① 密码框硬拦截 → ② 划词失效兜底引导 → ③ 运行期错误 → ④ 纯提示
  if (failureCode === 'PasswordField') {
    return (
      <div
        data-testid="card-notice-password"
        className="flex flex-1 flex-col items-center justify-center gap-3 px-5 py-4 select-none"
      >
        <div className="flex w-full max-w-sm flex-col items-center gap-2.5 rounded-card border border-border-accent bg-background-sunken p-3.5 text-center">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-canvas text-primary-text">
            <Icon glyph={LockKeyhole} size="md" aria-hidden="true" />
          </div>
          <div className="text-sm font-semibold text-foreground break-words">
            {captureFailureNotice('PasswordField')}
          </div>
          <div className="text-xs leading-relaxed text-foreground-secondary">
            {captureFailureHint('PasswordField')}
          </div>
          <Button size="small" onClick={onClose} className="no-drag text-xs">
            {t`关闭`}
          </Button>
        </div>
      </div>
    );
  }

  if (failureCode) {
    return (
      <div
        data-testid="card-notice-fallback"
        className="flex flex-1 flex-col items-start gap-2.5 px-3.5 pt-3 select-none"
      >
        <div className="min-w-0 w-full">
          <div className="text-sm font-semibold text-foreground break-words">
            {captureFailureNotice(failureCode)}
          </div>
          <div className="mt-1 text-xs leading-relaxed text-foreground-secondary">
            {captureFailureHint(failureCode, processName)}
          </div>
        </div>

        {hasUsableClipboard ? (
          <div
            data-testid="card-notice-clipboard-preview"
            className="flex w-full flex-col items-start gap-1 rounded-row border border-split bg-background-sunken p-2.5"
          >
            <div className="text-xs font-medium text-foreground-secondary">
              {t`剪贴板预览 · ${clipboardFallback?.charCount ?? 0} 字`}
            </div>
            <div className="line-clamp-2 text-xs leading-relaxed text-foreground-secondary break-words">
              {clipboardFallback?.preview}
            </div>
            {autoDowngradedByLength && (
              <div
                data-testid="card-notice-auto-downgraded"
                className="text-xs text-foreground-muted"
              >
                {t`内容超过 ${CLIPBOARD_AUTO_TRANSLATE_MAX_CHARS.toLocaleString('en-US')} 字，已改为先预览确认`}
              </div>
            )}
            <Button
              type="primary"
              size="small"
              className="no-drag mt-1 text-xs font-semibold"
              onClick={() => onTranslateClipboard?.(clipboardFallback?.text ?? '')}
            >
              {t`翻译剪贴板内容`}
            </Button>
          </div>
        ) : (
          <div data-testid="card-notice-clipboard-empty" className="text-xs text-foreground-muted">
            {/* 引导行按评估状态差异化：empty / non_english / too_long 各有自己的原因（spec #93 §1） */}
            {clipboardFallbackGuide(clipboardFallback?.status)}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type={hasUsableClipboard ? 'default' : 'primary'}
            size="small"
            className="no-drag text-xs"
            icon={<Icon glyph={ClipboardPaste} size="sm" />}
            onClick={onReadClipboard}
          >
            {hasUsableClipboard ? t`重新读取剪贴板` : t`读取剪贴板`}
          </Button>

          {/* 禁用按钮自身不产生 hover 事件，外包 span 才吃得到 Tooltip（spec #93 §6） */}
          <Tooltip title={t`规划中`} classNames={TOOLTIP_NO_DRAG_CLASSNAMES}>
            <span data-testid="card-notice-ocr-wrapper" className="inline-flex">
              <Button
                size="small"
                disabled
                className="no-drag pointer-events-none text-xs"
                icon={<Icon glyph={ScanText} size="sm" />}
              >
                {t`截图 OCR 取词`}
              </Button>
            </span>
          </Tooltip>
        </div>

        {inlineHint && (
          <div data-testid="card-notice-inline-hint" className="text-xs text-warning-text">
            {inlineHint}
          </div>
        )}
      </div>
    );
  }

  // 错误态贴顶：红字标题贴顶占首行（不再居中大卡片），措施按钮紧随其下；提示态保持居中轻量卡片
  if (isError) {
    return (
      <div className="flex flex-1 flex-col items-start gap-2.5 px-3.5 pt-3 select-none">
        <div className="flex w-full items-start gap-2">
          <Icon
            glyph={CircleX}
            size="sm"
            className="mt-0.5 shrink-0 text-danger"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-danger-text break-words">{message}</div>
            <div className="mt-1 text-xs leading-relaxed text-foreground-secondary">
              {t`请检查网络连接或翻译接口配置，稍后重试或复制原文手动处理。`}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onRetry && (
            <Button
              type="primary"
              size="small"
              icon={<Icon glyph={Redo2} size="sm" />}
              onClick={onRetry}
              className="no-drag text-xs font-semibold"
            >
              {t`重试`}
            </Button>
          )}

          {text && (
            <Button
              size="small"
              icon={
                copied ? (
                  <Icon glyph={Check} size="sm" className="text-success" />
                ) : (
                  <Icon glyph={Copy} size="sm" />
                )
              }
              onClick={handleCopyText}
              className="no-drag text-xs"
            >
              {copied ? t`已复制原文` : t`复制原文`}
            </Button>
          )}

          <Button size="small" onClick={onClose} className="no-drag text-xs">
            {t`关闭`}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-5 py-4 select-none">
      <div className="flex w-full max-w-sm flex-col items-center gap-2.5 rounded-card border border-border-accent bg-background-sunken p-3.5 text-center">
        <div className="flex flex-col items-center gap-2">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-canvas text-primary-text">
            <Icon glyph={Info} size="md" className="text-base" aria-hidden="true" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-foreground break-words">{message}</div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          {text && (
            <Button
              size="small"
              icon={
                copied ? (
                  <Icon glyph={Check} size="sm" className="text-success" />
                ) : (
                  <Icon glyph={Copy} size="sm" />
                )
              }
              onClick={handleCopyText}
              className="no-drag text-xs"
            >
              {copied ? t`已复制原文` : t`复制原文`}
            </Button>
          )}

          <Button size="small" onClick={onClose} className="no-drag text-xs">
            {t`关闭`}
          </Button>
        </div>
      </div>
    </div>
  );
};

export interface CardNoticeProps {
  notice: string | null;
  error: string | null;
  text?: string;
  /** 划词失效原因码：存在即进入兜底引导态（`PasswordField` 走零剪贴板/零 OCR 的硬拦截态） */
  failureCode?: CaptureErrorCode | null;
  /** 剪贴板兜底评估快照：仅 `ready_preview` 且带文本时展示预览盒与主按钮 */
  clipboardFallback?: ClipboardFallbackSnapshot | null;
  /** 「读取剪贴板」点击后的卡内联反馈 */
  inlineHint?: string | null;
  /** 取词时前台进程名：仅在兜底态说明行里点名具体应用，不单独占行 */
  processName?: string;
  onRetry?: () => void;
  onCopy?: (content: string) => Promise<void>;
  onClose: () => void;
  /** 预览确认：翻译剪贴板原文 */
  onTranslateClipboard?: (text: string) => void;
  /** 单次读取剪贴板并评估 */
  onReadClipboard?: () => void;
}

export const CardNotice = memo(_CardNotice);
