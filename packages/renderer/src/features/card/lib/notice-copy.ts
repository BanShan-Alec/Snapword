import { MAX_TRANSLATABLE_CHARS_LABEL } from '@app/shared/constants/preferences';
import type { CaptureErrorCode } from '@app/shared/schemas/capture';
import type { ClipboardFallbackStatus } from '@app/shared/types/card';
import { t } from '@lingui/core/macro';

/**
 * 划词失效兜底引导态的文案映射（spec #93 §1「透传结构化失败原因」）。
 *
 * 四类原因归并为三档主文案 + 说明行：密码框由 `CardNotice` 的独立拦截态承接，
 * 本文件只负责「划词失效兜底引导态」与「剪贴板读取反馈」两类文案。
 * 纯映射零 IPC、零 React，供组件与无头单测直接复用； lingui 只认模板字面量，
 * 严禁改成 `t(code)` 之类的变量调用。
 */

/** 失败原因主文案（第一行，一级墨色） */
export function captureFailureNotice(code: CaptureErrorCode): string {
  switch (code) {
    case 'TextPatternNotSupported':
      return t`当前区域不支持直接取词`;
    case 'EmptySelection':
      return t`未检测到选中文字`;
    case 'PasswordField':
      return t`密码输入框已跳过，保护隐私`;
    default:
      return t`取词超时或取词服务暂不可用`;
  }
}

/** 失败原因说明行（第二行，二级墨色）；带进程名时在“切回原窗口”指引上点名具体应用 */
export function captureFailureHint(code: CaptureErrorCode, processName?: string): string {
  switch (code) {
    case 'TextPatternNotSupported':
      return t`图片、画布或特殊控件无法直接读取选区，可改用剪贴板或等待 OCR 能力上线。`;
    case 'EmptySelection':
      return t`目标内容不可选中，可复制原文后使用剪贴板翻译。`;
    case 'PasswordField':
      return t`出于隐私保护，不会读取密码框内容，也不会读取剪贴板。`;
    default:
      return processName
        ? t`可切回原窗口（${processName}）再按热键，或改用下方方案。`
        : t`可切回原窗口再按热键，或改用下方方案。`;
  }
}

/**
 * 兜底引导态里「剪贴板这一侧」的引导行（无可用预览时展示，按评估状态差异化）。
 *
 * 文案只在渲染层产出（spec #93 §1）：主进程只下发结构化 `clipboardFallback`，
 * 否则 `too_long`（含 20,000 字上限）这类原因在首次引导态就会被吞成一句笼统提示。
 */
export function clipboardFallbackGuide(status: ClipboardFallbackStatus | null | undefined): string {
  switch (status) {
    case 'non_english':
      return t`剪贴板里没有可翻译的英文，复制英文原文后再试`;
    case 'too_long':
      return t`剪贴板内容超过 ${MAX_TRANSLATABLE_CHARS_LABEL} 字，请重新复制较短片段后再试`;
    case 'ready_preview':
      return t`复制英文原文后，点击「读取剪贴板」或再按一次热键`;
    default:
      return t`剪贴板为空，复制英文原文后点击「读取剪贴板」或再按一次热键`;
  }
}

/** 「读取剪贴板」按钮点击后的卡内联反馈（读取失败或内容不可用时展示） */
export function clipboardFallbackHint(status: ClipboardFallbackStatus): string {
  switch (status) {
    case 'non_english':
      return t`剪贴板里没有可翻译的英文`;
    case 'too_long':
      return t`剪贴板内容过长，请重新复制较短片段后再试`;
    case 'ready_preview':
      return t`剪贴板内容已就绪`;
    default:
      return t`剪贴板为空，复制英文原文后再试`;
  }
}
