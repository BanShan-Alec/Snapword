import { ErrorCode } from '@app/shared/constants/error-codes';
import {
  appToExtensionMessageSchema,
  bridgeHelloSchema,
  bridgeProtocolVersionSchema,
  bridgeWelcomeSchema,
  EXTENSION_BRIDGE_MAX_SEGMENT_CHARS,
  EXTENSION_BRIDGE_PROTOCOL_VERSION,
  extensionToAppMessageSchema,
  historyRecordSchema,
  translateErrorSchema,
  translateSegmentSchema,
} from '@app/shared/schemas/extension-bridge';
import { describe, expect, it } from 'vitest';

describe('B-13 扩展桥接消息契约', () => {
  it('protocol 版本号要求 major.minor 格式，同时保留 minor 兼容与 major 协商空间', () => {
    expect(bridgeProtocolVersionSchema.safeParse(EXTENSION_BRIDGE_PROTOCOL_VERSION).success).toBe(
      true,
    );
    expect(bridgeProtocolVersionSchema.safeParse('1.2').success).toBe(true);
    expect(bridgeProtocolVersionSchema.safeParse('2.0').success).toBe(true);
    expect(bridgeProtocolVersionSchema.safeParse('1').success).toBe(false);
    expect(bridgeProtocolVersionSchema.safeParse('v1.0').success).toBe(false);
    expect(bridgeProtocolVersionSchema.safeParse('1.0.0').success).toBe(false);

    expect(
      bridgeHelloSchema.safeParse({
        type: 'bridge.hello',
        protocol: '1.1',
        extensionVersion: '0.1.0',
      }).success,
    ).toBe(true);
    expect(
      bridgeWelcomeSchema.safeParse({
        type: 'bridge.welcome',
        protocol: '1.0',
        appVersion: '1.0.0',
        capabilities: ['translate', 'history'],
        compatible: false,
      }).success,
    ).toBe(true);
  });

  it('translate.error.code 严格锚定 ErrorCode（含 3 个新增 BRIDGE_* 错误码）', () => {
    for (const code of [
      ErrorCode.BRIDGE_APP_NOT_RUNNING,
      ErrorCode.BRIDGE_PROTOCOL_MISMATCH,
      ErrorCode.BRIDGE_BUSY,
      ErrorCode.TRANSLATION_ABORTED,
    ]) {
      expect(
        translateErrorSchema.safeParse({
          type: 'translate.error',
          requestId: 'req-1',
          code,
          message: 'error',
          retryable: code === ErrorCode.BRIDGE_BUSY,
        }).success,
      ).toBe(true);
    }

    expect(
      translateErrorSchema.safeParse({
        type: 'translate.error',
        requestId: 'req-1',
        code: 'UNKNOWN_CUSTOM_CODE',
        message: 'bad',
        retryable: false,
      }).success,
    ).toBe(false);
  });

  it('translate.segment 执行单段字符上限约束', () => {
    expect(
      translateSegmentSchema.safeParse({
        type: 'translate.segment',
        requestId: 'req-1',
        text: 'a'.repeat(EXTENSION_BRIDGE_MAX_SEGMENT_CHARS),
      }).success,
    ).toBe(true);

    expect(
      translateSegmentSchema.safeParse({
        type: 'translate.segment',
        requestId: 'req-1',
        text: 'a'.repeat(EXTENSION_BRIDGE_MAX_SEGMENT_CHARS + 1),
      }).success,
    ).toBe(false);
  });

  it('history.record 限制 url 与 title 上限并接受 running 与终态枚举', () => {
    const base = {
      type: 'history.record' as const,
      recordId: 'rec-1',
      url: 'https://example.com/post',
      title: 'Example',
      chars: 1200,
      segments: 1,
      estimatedTokens: 300,
      cacheHits: 0,
      status: 'running' as const,
      triggerCount: 1,
    };

    expect(historyRecordSchema.safeParse(base).success).toBe(true);
    expect(
      historyRecordSchema.safeParse({ ...base, url: `https://example.com/${'a'.repeat(2048)}` })
        .success,
    ).toBe(false);
  });

  it('入站与出站联合 schema 正确区分消息方向', () => {
    expect(
      extensionToAppMessageSchema.safeParse({
        type: 'translate.abort',
        requestId: 'req-1',
      }).success,
    ).toBe(true);
    expect(
      appToExtensionMessageSchema.safeParse({
        type: 'translate.abort',
        requestId: 'req-1',
      }).success,
    ).toBe(false);
  });
});
