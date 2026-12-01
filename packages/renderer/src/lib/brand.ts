import { t } from '@lingui/core/macro';

/**
 * 品牌主句（应用自述）：更新窗口 tagline 使用。
 *
 * 为什么不放进 `APP_INFO`：`APP_INFO` 是**应用身份元数据**（名称/作者/协议/仓库），
 * 构建期由 `package.json` 注入；品牌句是**界面文案**，真源是 i18n 目录，
 * 一旦搬进注入链就再也翻译不了（英文字符串在构建期被内联，lingui 无从生成词条）。
 */
export function appTagline(): string {
  return t`桌面划词取词与流式翻译工具`;
}
