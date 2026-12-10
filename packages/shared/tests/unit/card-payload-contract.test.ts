import { cardOpenInHomeInputSchema } from '@app/shared/schemas/card';
import type { CardActionPayload, ClipboardFallbackSnapshot } from '@app/shared/types/card';
import { describe, expect, expectTypeOf, it } from 'vitest';

/**
 * spec #93 实施决策 §1 · 卡片载荷与交接契约。
 * - 兜底引导态经 CardActionPayload 携带结构化失败原因与剪贴板评估快照；
 * - 「在主窗口打开」携带在途请求 id 与已输出快照，供主窗口无缝续接。
 */
describe('CardActionPayload 动作集合', () => {
  it('auto_pin 动作已移除：仅剩 translate / notice', () => {
    expectTypeOf<CardActionPayload['action']>().toEqualTypeOf<'translate' | 'notice'>();
  });

  it('兜底引导载荷可携带失败原因、来源进程、输入来源与剪贴板快照', () => {
    const payload: CardActionPayload = {
      action: 'notice',
      notice: '当前区域不支持直接取词',
      failureCode: 'TextPatternNotSupported',
      processName: 'Code.exe',
      inputSource: 'selection',
      clipboardFallback: {
        status: 'ready_preview',
        preview: '"The quick brown fox jumps over the..."',
        text: 'The quick brown fox jumps over the lazy dog.',
        charCount: 48,
      },
    };
    expect(payload.failureCode).toBe('TextPatternNotSupported');
    expect(payload.inputSource).toBe('selection');
  });

  it('剪贴板快照状态限定四类引导态，自动降级原因仅长度上限', () => {
    expectTypeOf<ClipboardFallbackSnapshot['status']>().toEqualTypeOf<
      'empty' | 'non_english' | 'too_long' | 'ready_preview'
    >();
    const downgraded: ClipboardFallbackSnapshot = {
      status: 'ready_preview',
      charCount: 3200,
      autoDowngradedReason: 'length_limit',
    };
    expect(downgraded.autoDowngradedReason).toBe('length_limit');
  });
});

describe('cardOpenInHomeInputSchema 交接载荷', () => {
  it('接受在途请求 id、流式快照、查词阶段与输入来源', () => {
    const parsed = cardOpenInHomeInputSchema.parse({
      text: 'ephemeral',
      mode: 'word',
      requestId: 'req-9',
      inFlight: true,
      streamingText: '短暂的',
      lookupPhase: 'local_ready',
      inputSource: 'clipboard',
    });
    expect(parsed).toMatchObject({
      requestId: 'req-9',
      inFlight: true,
      streamingText: '短暂的',
      lookupPhase: 'local_ready',
      inputSource: 'clipboard',
    });
  });

  it('空载荷仍合法（双击顶栏打开空卡片）', () => {
    expect(cardOpenInHomeInputSchema.parse({})).toEqual({});
  });

  it('非法 lookupPhase / inputSource 被拒绝', () => {
    expect(cardOpenInHomeInputSchema.safeParse({ lookupPhase: 'unknown' }).success).toBe(false);
    expect(cardOpenInHomeInputSchema.safeParse({ inputSource: 'ocr' }).success).toBe(false);
  });

  it('废弃的 aborted 字段不再被接受（关窗不中止请求，无「已中止」交接态）', () => {
    expect(cardOpenInHomeInputSchema.safeParse({ aborted: true }).success).toBe(false);
  });
});
