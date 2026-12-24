import { ErrorCode } from '@app/shared/constants/error-codes';
import { describe, expect, it } from 'vitest';
import {
  describeBridgeError,
  HOST_NOT_REGISTERED_MESSAGE,
  LAUNCH_TIMEOUT_MESSAGE,
  LAUNCHING_APP_MESSAGE,
} from '../../src/bridge/error-messages';

describe('B-13 错误码到中文用户提示', () => {
  it('桌面端未运行时引导点击「启动 Snapword」或手动启动后重试', () => {
    expect(describeBridgeError(ErrorCode.BRIDGE_APP_NOT_RUNNING)).toBe(
      '未检测到 Snapword 桌面端正在运行，请在扩展弹窗中点击「启动 Snapword」，或手动启动桌面端后重试。',
    );
  });

  it('协议主版本不兼容时给出「更新其一」的文案', () => {
    expect(describeBridgeError(ErrorCode.BRIDGE_PROTOCOL_MISMATCH)).toBe(
      '扩展与 Snapword 版本不兼容，请更新扩展或桌面端。',
    );
  });

  it('宿主未注册（connectNative 失败）引导点击「启动 Snapword」或手动安装启动', () => {
    expect(HOST_NOT_REGISTERED_MESSAGE).toBe(
      '未检测到 Snapword 桥接宿主，请在扩展弹窗中点击「启动 Snapword」，或手动安装并启动桌面端完成注册后重试。',
    );
  });

  it('冷启动等待与超时引导文案清晰可读', () => {
    expect(LAUNCHING_APP_MESSAGE).toBe('正在启动 Snapword，请稍候…');
    expect(LAUNCH_TIMEOUT_MESSAGE).toBe(
      '启动等待超时，未能连接 Snapword 桌面端。请确认已安装 Snapword 并在系统弹窗中允许打开，也可以手动启动后重试。',
    );
  });

  it('既有翻译错误码逐条给出面向用户的中文提示', () => {
    expect(describeBridgeError(ErrorCode.BRIDGE_BUSY)).toBe('Snapword 桥接繁忙，请稍后重试。');
    expect(describeBridgeError(ErrorCode.TRANSLATION_AUTH_FAILED)).toBe(
      '模型凭据校验失败，请在 Snapword 桌面端检查服务商配置。',
    );
    expect(describeBridgeError(ErrorCode.TRANSLATION_RATE_LIMITED)).toBe('上游限流，请稍后重试。');
    expect(describeBridgeError(ErrorCode.TRANSLATION_UPSTREAM_ERROR)).toBe(
      '上游服务返回错误，请稍后重试。',
    );
    expect(describeBridgeError(ErrorCode.TRANSLATION_NETWORK_ERROR)).toBe(
      '网络异常，无法连接上游服务。',
    );
    expect(describeBridgeError(ErrorCode.TRANSLATION_TIMEOUT)).toBe('翻译超时，请稍后重试。');
    expect(describeBridgeError(ErrorCode.TRANSLATION_EMPTY)).toBe('翻译结果为空。');
    expect(describeBridgeError(ErrorCode.TRANSLATION_ABORTED)).toBe('翻译已取消。');
    expect(describeBridgeError(ErrorCode.MODEL_NOT_CONFIGURED)).toBe(
      '尚未配置翻译模型，请在 Snapword 桌面端完成配置。',
    );
    expect(describeBridgeError(ErrorCode.VALIDATION_ERROR)).toBe(
      '请求内容不符合规范（文本过长或格式有误）。',
    );
    expect(describeBridgeError(ErrorCode.INVALID_PROTOCOL)).toBe('桥接协议顺序错误。');
  });

  it('未专门映射的错误码仍给出可读文案，且原样保留原始 code', () => {
    const message = describeBridgeError(ErrorCode.INTERNAL_ERROR);

    expect(message).toBe('翻译失败（INTERNAL_ERROR）。');
    expect(message).toContain(ErrorCode.INTERNAL_ERROR);
  });

  it('每个错误码都有非空文案，不会静默失败', () => {
    for (const code of Object.values(ErrorCode)) {
      expect(describeBridgeError(code).trim().length).toBeGreaterThan(0);
    }
  });
});
