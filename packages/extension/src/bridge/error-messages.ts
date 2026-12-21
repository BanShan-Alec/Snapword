import { ErrorCode, type ErrorCodeType } from '@app/shared/constants/error-codes';

/**
 * B-13 §11 错误码 → 面向用户的中文提示。
 *
 * 只做文案映射：`code` 由调用方原样保留并透传给上层，扩展内不建第二套错误分类。
 * 契约：docs/contracts/extension-bridge.md §11
 */

/** 宿主未注册：`chrome.runtime.connectNative` 直接抛错，尚未进入 B-13 协议层。 */
export const HOST_NOT_REGISTERED_MESSAGE =
  '未检测到 Snapword 桥接宿主，请先安装并启动 Snapword 桌面端完成注册。';

/** 能力缺失：B-13 §13 要求降级为功能关闭 + 一条说明，而不是报错。 */
export const CAPABILITY_MISSING_MESSAGE = '当前 Snapword 版本不支持网页翻译能力，请更新桌面端。';

const USER_MESSAGES: Partial<Record<ErrorCodeType, string>> = {
  [ErrorCode.BRIDGE_APP_NOT_RUNNING]:
    '未检测到 Snapword 桌面端正在运行，请先启动 Snapword 后重试。',
  [ErrorCode.BRIDGE_PROTOCOL_MISMATCH]: '扩展与 Snapword 版本不兼容，请更新扩展或桌面端。',
  [ErrorCode.BRIDGE_BUSY]: 'Snapword 桥接繁忙，请稍后重试。',
  [ErrorCode.TRANSLATION_AUTH_FAILED]: '模型凭据校验失败，请在 Snapword 桌面端检查服务商配置。',
  [ErrorCode.TRANSLATION_RATE_LIMITED]: '上游限流，请稍后重试。',
  [ErrorCode.TRANSLATION_UPSTREAM_ERROR]: '上游服务返回错误，请稍后重试。',
  [ErrorCode.TRANSLATION_NETWORK_ERROR]: '网络异常，无法连接上游服务。',
  [ErrorCode.TRANSLATION_TIMEOUT]: '翻译超时，请稍后重试。',
  [ErrorCode.TRANSLATION_EMPTY]: '翻译结果为空。',
  [ErrorCode.TRANSLATION_ABORTED]: '翻译已取消。',
  [ErrorCode.MODEL_NOT_CONFIGURED]: '尚未配置翻译模型，请在 Snapword 桌面端完成配置。',
  [ErrorCode.VALIDATION_ERROR]: '请求内容不符合规范（文本过长或格式有误）。',
  [ErrorCode.INVALID_PROTOCOL]: '桥接协议顺序错误。',
};

/** 取某个错误码的用户文案；未专门映射的码走兜底并原样带上原始 code。 */
export function describeBridgeError(code: ErrorCodeType): string {
  return USER_MESSAGES[code] ?? `翻译失败（${code}）。`;
}
